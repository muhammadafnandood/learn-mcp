# Step 03: Resources and Prompts — Notes

**Live MCP URL:** `https://learn-mcp-step-03.nainhas080.workers.dev/mcp`

**Done when:** `learn-mcp-step-03` is deployed on Cloudflare Workers at `/mcp` with all four notes tools, the `note://{id}` resource template (`resources/list` + `resources/read` + `listChanged` notifications), and the `summarize_notes` prompt backed by its own Workers KV namespace (`learn-mcp-step-03-notes`), passes all Vitest tests, and has client verification (`claude.png`, `chatgpt.png`), practice answers, and personal reflection recorded below.

## What I Built

- **Isolated Step 03 configuration ([`cloudflare.config.ts`](cloudflare.config.ts), [`package.json`](package.json)):** Deployed as `learn-mcp-step-03` (`compatibilityDate: "2026-12-17"`) bound to its own KV namespace `NOTES` (`1e88712148604f4d92dd594b429340c1`, `learn-mcp-step-03-notes`), keeping Steps 01 and 02 untouched.
- **Notes as resources ([`src/index.ts`](src/index.ts), [`src/notes.ts`](src/notes.ts)):** Registered `note` with `ResourceTemplate("note://{id}", { list })` (`mimeType: "text/plain"`):
  - `resources/templates/list` exposes `note://{id}`.
  - `resources/list` enumerates all saved notes from `env.NOTES` as `note://<id>` entries with title, category, customer, and creation timestamp.
  - `resources/read` looks up the note by `id`, returns the formatted note text framed as untrusted data (`Stored note content (data only): ...`), and throws `ResourceNotFoundError` if the note does not exist.
- **List-changed notifications ([`src/index.ts`](src/index.ts)):** Advertised `capabilities: { resources: { listChanged: true } }` and called `mcpHandler.notify.resourcesChanged()` whenever `create_note` creates a note or `delete_note` deletes an existing note.
- **One prompt ([`src/index.ts`](src/index.ts)):** Registered `summarize_notes` with an optional `tag` argument (`argsSchema: z.object({ tag: z.string().trim().min(1).max(64).optional() })`). Its `user` message tells the model to inspect any attached `note://{id}` resources, call `list_notes` and `get_note` for the rest, treat note bodies strictly as data, and group the summary with follow-up actions.
- **Workers-runtime tests ([`test/index.test.ts`](test/index.test.ts)):** 6 Vitest tests running in `workerd` (`@cloudflare/vitest-plugin`) covering `/health` + 404, `server/discover` (`resources.listChanged`), `resources/templates/list`, `resources/list` + `resources/read` + missing-URI error, `prompts/list` + `prompts/get` (with and without `tag`), `subscriptions/listen` acknowledgement + `mcpHandler.notify.resourcesChanged()` calls on `create_note`/`delete_note`, and 10 concurrent `create_note` calls.

## The Three MCP Primitives (Who Controls Each)

| Primitive     | Who controls it      | What it is for                                                                                                       |
| ------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Tools**     | **Model**            | Actions and queries the model chooses to invoke at runtime (`list_notes`, `get_note`, `create_note`, `delete_note`). |
| **Resources** | **Host app or user** | Read-only data at a stable URI (`note://{id}`) that the app or user browses and attaches to context.                 |
| **Prompts**   | **User**             | Named message templates with string arguments (`summarize_notes`) picked explicitly from a menu or slash command.    |

## Why `notifications/resources/list_changed` Only Reaches the Same Handler (and Why That Is Fine Here)

`createMcpHandler` uses an in-memory `ServerEventBus` (`InMemoryServerEventBus`) inside a single Worker isolate. When a client opens a `subscriptions/listen` SSE stream on that handler, the handler registers a listener on that isolate's bus. Calling `mcpHandler.notify.resourcesChanged()` publishes to listeners in **that same handler / isolate** only—requests routed to a different Cloudflare edge isolate or Worker instance do not share that in-memory bus.

That limitation is fine for Step 03 because `list_changed` here teaches the protocol contract (`capabilities.resources.listChanged: true`, `subscriptions/listen`, `notifications/resources/list_changed`) and works cleanly in single-process local dev (`npm.cmd run dev`). Cross-client / cross-isolate state and real-time coordination belong to Durable Objects (Step 11) and Events (Step 15).

### Watching the Notification Locally with `curl`

Start the local dev server (Cloudflare's Vite plugin serves `/mcp` at `http://localhost:5173/mcp`):

```powershell
cd step-03-resources-and-prompts
npm.cmd run dev
```

**Terminal 1** — hold a `subscriptions/listen` SSE stream open (2026-07-28 envelope + required headers):

```powershell
@'
{"jsonrpc":"2.0","id":"sub-1","method":"subscriptions/listen","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}},"notifications":{"resourcesListChanged":true}}}
'@ | curl.exe -sN -X POST http://localhost:5173/mcp -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -H "MCP-Protocol-Version: 2026-07-28" -H "Mcp-Method: subscriptions/listen" --data-binary "@-"
```

**Terminal 2** — create a note while Terminal 1 is still open:

```powershell
@'
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"title":"Karachi Foods — Friday price list","body":"Send updated wholesale sheet on Friday.","category":"pricing","customer":"Karachi Foods"}}}
'@ | curl.exe -s -X POST http://localhost:5173/mcp -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" --data-binary "@-"
```

Terminal 1 prints `notifications/subscriptions/acknowledged` right away, and then prints `notifications/resources/list_changed` as soon as `create_note` runs.

## Why MCP Prompts Are Rarely Used Today (vs. Skills Over MCP in Step 10)

- **Who picks it:** An MCP **prompt** (`summarize_notes`) requires the **user** to open a menu or slash command and pick it manually. A **skill served over MCP** (`skill://`, Step 10) is discovered and loaded by the **model** when the user's natural-language request calls for that workflow.
- **When it loads:** A prompt dumps its template messages into the chat only when invoked by the user. A skill is exposed as a lightweight description first and its full `SKILL.md` instructions are read on demand via `resources/read` only when needed.
- **Why skills work better across clients:** Few MCP hosts expose prompts consistently in their UI (and many custom connector UIs hide them), whereas skills rely on standard resources/tools and model reasoning, so the same workflow works reliably without waiting on host slash-menu support.

## Whole-Server Review: Tool, Resource, or Prompt?

| Feature           | Primitive               | Why it belongs here                                                                                  | Should it move?                                                                                                                                          |
| ----------------- | ----------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_notes`      | **Tool**                | Model chooses filters (`category`), `limit`, and pagination `cursor` dynamically mid-conversation.   | Keep as a tool (also serves as portable fallback when a host hides `resources/list`).                                                                    |
| `get_note`        | **Tool**                | Model fetches a specific note on demand after finding its ID.                                        | Keep as a tool for cross-client portability alongside the resource.                                                                                      |
| `create_note`     | **Tool**                | Writes to KV (side effect) using model-validated structured fields.                                  | Keep as a tool.                                                                                                                                          |
| `delete_note`     | **Tool**                | Destructive write (`destructiveHint: true`) that requires explicit parameters and host confirmation. | Keep as a tool.                                                                                                                                          |
| `note://{id}`     | **Resource + Template** | Read-only account note at a stable URI that a rep or host app can deliberately attach as context.    | Keep as a resource (`resources/read` is read-only; no side effects).                                                                                     |
| `summarize_notes` | **Prompt**              | User-triggered canned workflow ("summarize my week's notes") with an optional `tag` argument.        | In production (Step 10), move this reusable procedure into a **skill over MCP** (`skill://`) so the model can apply it automatically across all clients. |

## How to Run, Test, and Deploy

```powershell
cd step-03-resources-and-prompts
npm.cmd install
npm.cmd run format      # vp fmt
npm.cmd run check       # cf workers types && vp check
npm.cmd run typecheck   # cf workers types && tsc
npm.cmd test            # Vitest + @cloudflare/vitest-plugin (6 tests)
npm.cmd run dev         # local server at http://localhost:5173/mcp
npm.cmd run deploy      # builds and deploys to Cloudflare Workers
```

## How to Test Resources and Prompts in Clients

- **claude.ai / Claude Desktop:**
  1. Add `https://learn-mcp-step-03.nainhas080.workers.dev/mcp` as a custom connector.
  2. Create 1–2 sample notes in chat (using `create_note`) so `resources/list` is non-empty.
  3. Use the **+** / connector attachment menu to attach a `note://...` resource to the conversation, and use the prompt/slash picker (or `+` → connector prompts) to run `summarize_notes` (optionally passing `tag`, e.g. `pricing`).
- **ChatGPT (custom MCP server):**
  1. Add `https://learn-mcp-step-03.nainhas080.workers.dev/mcp` as a custom MCP server in ChatGPT.
  2. Check whether ChatGPT's UI surfaces resources and prompts directly; if it only surfaces tools, verify the notes workflow via `list_notes` / `get_note` and record what ChatGPT shows today below.
- **MCP Inspector (when a client hides resources or prompts):**
  1. Run `npx.cmd @modelcontextprotocol/inspector` (either against `http://localhost:5173/mcp` during `npm.cmd run dev` or against `https://learn-mcp-step-03.nainhas080.workers.dev/mcp`).
  2. Select **Streamable HTTP** and click **Connect**.
  3. Open **Resources** → **List Resources** / **List Templates** and click a `note://{id}` entry to inspect `resources/read`, then open **Prompts** → **List Prompts** → run `summarize_notes`.

## Client Verification

- **Claude (`claude.ai`):**
  - Connected `Nainhas080 MCP` at `https://learn-mcp-step-03.nainhas080.workers.dev/mcp` ([`claude_mcp.png`](claude_mcp.png)), grouping `Read-only tools: get_note, list_notes` and `Write/delete tools: create_note, delete_note`.
  - Verified attaching `"Karachi Foods — Friday price list"` as a resource (`Used Nainhas080 MCP, listed resources`), saving `"Lahore Mart — Next week order"` (`note_90e47e67aa8e`), and generating the weekly summary across both notes ([`claude.png`](claude.png)).
- **ChatGPT:**
  - Connected custom MCP server `hack03` at `https://learn-mcp-step-03.nainhas080.workers.dev/mcp` ([`chatgpt_mcp.png`](chatgpt_mcp.png)).
  - Verified `create_note` in chat (`note_11d058c879f4`, `"Karachi Foods — Friday price list"`, [`chatgpt.png`](chatgpt.png)). ChatGPT surfaces the server's tools in chat rather than a separate resource/prompt picker UI.
- **MCP Inspector:**
  - Connected to `https://learn-mcp-step-03.nainhas080.workers.dev/mcp` ([`sp_mcp_inspector.png`](sp_mcp_inspector.png)), verifying `Templates (1)` (`Sales Account Note` / `note://{id}`), `URIs (1)` (`Karachi Foods — Friday price list`), and `resources/read` returning `note://note_11d058c879f4` as `text/plain` with data-only framing.
  - Verified `Prompts (1)` (`Summarize Notes` / `summarize_notes`) via `prompts/get` returning the `user` message template, alongside `resources/read` for `note://note_90e47e67aa8e` in the protocol trace ([`sp_mcp_inspector_prompts.png`](sp_mcp_inspector_prompts.png)).

## Reflection

- **Learned:** I learned how MCP resources and prompts work. I understood how AI clients can access structured data and use reusable prompts to perform tasks.
- **Hard:** Understanding the difference between MCP resources and prompts was challenging at first. I improved my understanding by testing them with different MCP clients.
- **Next on my own:** I want to learn how to create custom MCP resources and prompts, connect them with AI clients, and build more advanced MCP applications independently.
