# Step 01: Hello World — Notes

**Live MCP URL:** `https://learn-mcp-step-01.nainhas080.workers.dev/mcp`

**Done when:** `learn-mcp-step-01` is deployed on Cloudflare Workers at `/mcp` with `greet` and `get_time`, passes the 20-request concurrency test, and works in both Claude and ChatGPT (`claude.png` and `chatgpt.png` saved).

**By the end I want to understand:** Why `createMcpHandler` stays at module level while `createServer()` creates a fresh `McpServer` for every HTTP request.

## What I Built

- **Stateless remote MCP server** in [`src/index.ts`](src/index.ts) using `createMcpHandler` from `agents/mcp/server` and `McpServer` from `@modelcontextprotocol/server@2.4.0` (MCP SDK v2) with Zod 4 schemas.
- **Two tools:**
  - `greet` — takes a required `name` (`1..100` chars) and returns a friendly greeting in both `content` and `structuredContent`.
  - `get_time` — takes an optional IANA `timezone` (defaults to `UTC`) and returns formatted date/time plus ISO timestamp, or a recoverable `isError: true` message for invalid timezones.
- **Configuration:** [`cloudflare.config.ts`](cloudflare.config.ts) names the Worker `learn-mcp-step-01` with `compatibilityDate: "2026-12-17"` (UTC; Node.js compatibility is enabled by default without needing `nodejs_compat`).
- **Concurrency test:** [`test/index.test.ts`](test/index.test.ts) runs in the Workers runtime via `@cloudflare/vitest-plugin` and sends 20 concurrent `tools/call` requests to `greet` with distinct names, confirming no cross-request state mixing.

### Why `McpServer` Must Be Created Per Request

`createMcpHandler` holds no per-request state, so creating the handler wrapper once at module level is safe. However, if a single `McpServer` instance were created at module scope, it would live for the lifetime of the Worker isolate and share transport/request context across concurrent calls—causing responses or notifications for one caller to leak to another. Building a fresh `McpServer` inside `createServer()` on every request keeps each call isolated.

## How to Run, Test, and Deploy

Run all commands from inside `step-01-hello-world/` (on Windows PowerShell, use `npm.cmd` / `npx.cmd` if `.ps1` scripts are blocked):

```bash
cd step-01-hello-world
npm.cmd install
npm.cmd run typecheck   # runs cf workers types && tsc
npm.cmd test            # runs Vitest inside @cloudflare/vitest-plugin (workerd)
npm.cmd run dev         # starts local server at http://localhost:8787/mcp
npm.cmd run deploy      # builds and deploys to Cloudflare Workers
```

### Testing Locally with the MCP Inspector

1. Start the local server: `npm.cmd run dev` (serves `http://localhost:8787/mcp`).
2. In a second terminal, launch the MCP Inspector: `npx.cmd @modelcontextprotocol/inspector`
3. Choose **Streamable HTTP**, enter `http://localhost:8787/mcp`, click **Connect**, then run **List Tools** and call `greet` and `get_time`.

## Client Verification

- **Claude (`claude.ai`):** Added custom connector (`Nainhas080 MCP`) at `https://learn-mcp-step-01.nainhas080.workers.dev/mcp` exposing `get_time` and `greet` ([`claude_mcp.png`](claude_mcp.png)), and verified calling `greet` for `"Naina"` (`"Hello, Naina! Welcome to Stockroom's remote MCP server."`) ([`claude.png`](claude.png)).
- **ChatGPT:** Connected custom MCP server (`hack-01`) at `https://learn-mcp-step-01.nainhas080.workers.dev/mcp` ([`chatgpt_mcp.png`](chatgpt_mcp.png)), and verified calling `greet` for `"Naina"` (`"Hello, Naina! Welcome to Stockroom's remote MCP server."`) ([`chatgpt.png`](chatgpt.png)).

## Reflection

- **Learned:** In MCP SDK v2 on Cloudflare Workers, `createMcpHandler` is stateless across requests only because `createServer()` constructs a fresh `McpServer` per request, and Zod 4 schemas wrap inputs/outputs in `z.object(...)`.
- **Hard:** The first test in `@cloudflare/vitest-plugin` hit Vitest's default 5s timeout during `workerd` + Vite cold-start; setting `testTimeout: 20000` in `vitest.config.ts` and passing `Accept: application/json, text/event-stream` fixed the tests.
- **Next on my own:** Read [17.2 How does the model pick the right tool?](https://agentfactory.panaversity.org/building-ai-workers/connectors-and-mcp/a-tool-is-its-description/) before refactoring into the Step 02 notes toolset.
