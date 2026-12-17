# Step 02: Designing Good Tools — Notes

**Live MCP URL:** `https://learn-mcp-step-02.nainhas080.workers.dev/mcp`

**Done when:** `learn-mcp-step-02` is deployed on Cloudflare Workers at `/mcp` with `list_notes`, `get_note`, `create_note`, and `delete_note` backed by Workers KV (`NOTES`), passes all Vitest tests, includes the bad-vs-good design comparison, and works in both Claude and ChatGPT (`claude.png` and `chatgpt.png` saved).

**By the end I want to understand:** How tool names, descriptions, Zod 4 schemas, annotations, and recoverable errors steer model tool selection without keeping state in Worker memory.

## What I Built

- **Notes storage (`src/notes.ts`):** Workers KV-backed CRUD helpers (`listNotes`, `getNote`, `createNote`, `deleteNote`) using Zod 4 schemas (`NoteCategorySchema`, `NoteSummarySchema`, `NoteSchema`).
- **Four focused MCP tools (`src/index.ts`):**
  - `list_notes` — paginated note summaries (`id`, `title`, `category`, `customer`, `createdAt`) with optional `category` enum filter (`readOnlyHint: true`, `destructiveHint: false`).
  - `get_note` — fetches the full body of one note by ID, framing stored text as data only (`readOnlyHint: true`, `destructiveHint: false`).
  - `create_note` — validates `title`, `body`, `category` enum, and optional `customer`, saving to `env.NOTES` (`readOnlyHint: false`, `destructiveHint: false`).
  - `delete_note` — removes a note by ID (`readOnlyHint: false`, `destructiveHint: true` so hosts can prompt for confirmation).
- **Recoverable errors:** Missing IDs in `get_note` and `delete_note` return `isError: true` with a next-step hint pointing to `list_notes`.
- **KV binding (`cloudflare.config.ts`):** Bound `NOTES` (`7bfe357dc7a4475581c9469669da3054`, namespace `learn-mcp-step-02-notes`) with `compatibilityDate: "2026-12-17"`.
- **Bad vs. good comparison:** Kept a deliberately flawed [`manage_data`](src/bad-tool-example.ts) example unregistered and documented why focused tools win in [`DESIGN_COMPARISON.md`](DESIGN_COMPARISON.md).

### Why Workers KV Instead of Worker Memory

Cloudflare may run multiple Worker isolates across requests and locations. Any note kept in a module-level `Map` or array would vanish or exist in only one isolate, causing newly created notes to disappear on the next call. Storing notes in `env.NOTES` (Workers KV) keeps them readable from every Worker copy.

## How to Run, Test, and Deploy

```bash
cd step-02-tool-design
npm.cmd install
npm.cmd run typecheck   # cf workers types && tsc
npm.cmd test            # Vitest + @cloudflare/vitest-plugin (4 tests)
npm.cmd run dev         # local server at http://localhost:8787/mcp
npm.cmd run deploy      # builds and deploys to Cloudflare Workers
```

## Client Verification

- **Claude (`claude.ai`):** Connected `Nainhas080 MCP` at `https://learn-mcp-step-02.nainhas080.workers.dev/mcp` ([`claude_mcp.png`](claude_mcp.png)), grouping `Read-only tools: get_note, list_notes` and `Write/delete tools: create_note, delete_note` from the tool annotations. Verified in chat ([`claude.png`](claude.png)) creating (`note_921406d59a0a`), fetching, listing, and deleting a note, then listing again to confirm deletion.
- **ChatGPT:** Connected `hack_02` at `https://learn-mcp-step-02.nainhas080.workers.dev/mcp` ([`chatgpt_mcp.png`](chatgpt_mcp.png)), and verified in chat ([`chatgpt.png`](chatgpt.png)) creating (`note_1d6b34f788a3`) and fetching the note via the custom MCP server.

## Reflection

- **Learned:** Tool names and opening description lines act as search keys and contracts for the model, while Zod 4 enums, bounds, `structuredContent`, and `readOnlyHint`/`destructiveHint` annotations give hosts clear guardrails.
- **Hard:** Storing non-ASCII titles (such as `—`) inside KV `metadata` triggered a `CF-KV-Metadata` non-ASCII header warning in `workerd`; storing the full JSON payload directly in KV values and fetching page entries in parallel eliminated the warning.
- **Next on my own:** Read [Field guide F8, The protocol in detail](https://agentfactory.panaversity.org/building-ai-workers/connectors-and-mcp/field-guide-connectors/#f8-the-protocol-in-detail) before adding resources and prompts in Step 03.
