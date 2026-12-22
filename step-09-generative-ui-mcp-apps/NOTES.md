# Step 09 notes: Generative UI with MCP Apps

Live server: https://learn-mcp-step-09.nainhas080.workers.dev/mcp
Route: FDE Hackathon

## What I built and how to run it

Step 09 adds three interactive **React MCP Apps** widgets (`ui://` resources) to the Step 08 multi-tenant, pgvector-backed sales MCP server, using only the standard `@modelcontextprotocol/ext-apps` APIs (`@modelcontextprotocol/ext-apps@2.2.0` + `react@19.3.1` + `esbuild@0.28.2`) — nothing Claude-specific or ChatGPT-specific:

- **Widget build pipeline ([`scripts/build-widgets.mjs`](scripts/build-widgets.mjs)):**
  - `npm run build:widgets` bundles each React TSX entry under `widgets/` into a single self-contained HTML document (React + ReactDOM + `@modelcontextprotocol/ext-apps` + [`widgets/styles.css`](widgets/styles.css) inlined, zero external CDN fetches) and emits `src/widgets.generated.ts`.
  - Runs automatically before `dev`, `build`, `deploy`, `typecheck`, `check`, and `test`.
  - Bundle sizes: `orders-table` (~554.4 KiB), `sales-chart` (~553.0 KiB), `order-form` (~554.7 KiB).
- **Shared host bridge ([`widgets/host-bridge.ts`](widgets/host-bridge.ts)):**
  - `useMcpWidget()` wraps `useApp`, `useHostStyleVariables`, `useHostFonts`, and `useDocumentTheme` from `@modelcontextprotocol/ext-apps/react` with `autoResize: true`.
  - Registers `ontoolinput`, `ontoolresult`, and `ontoolcancelled` handlers before connecting, follows host light/dark theme + CSS tokens (`--color-*`, `--font-*`) + `safeAreaInsets`, uses `BroadcastChannel` to soften superseded instances, and routes server calls through `app.callServerTool()` (never direct fetches to `/mcp`).
- **Three fixed, model-selected widgets (book lesson 20.10):**
  - **Orders Table (`ui://widgets/orders-table.html`)** linked to `list_orders` via `registerAppTool`: sortable accessible HTML `<table>`, status badge with both text and colour, click any Order ID to call `get_order` via the host and show line items inline, keyset pagination via "Load more orders" (`callServerTool("list_orders", { ...toolInput, cursor })`), and a "+ New order" button (`sendMessage`).
  - **Sales Chart (`ui://widgets/sales-chart.html`)** linked to `get_sales_summary` via `registerAppTool`: 3 KPI cards (Orders, Units Sold, Total Revenue PKR), accessible inline SVG horizontal bar chart, Month / Product / Customer switcher buttons calling `get_sales_summary` via the host, and a toggleable accessible data table with exact values.
  - **Order Form (`ui://widgets/order-form.html`)** linked to the new read-only `open_order_form` tool via `registerAppTool`: loads the signed-in company's real customers and products catalog from Neon under forced RLS, supports multiple line items with live PKR totals, validates duplicate SKUs and quantities, submits via `app.callServerTool({ name: "create_order", ... })` through the host (re-checking auth, role, and company RLS on the server), and renders a confirmation card with "Create another order" and "Show updated orders table".
- **Strict sandbox & text fallback:**
  - All three resources declare `mimeType: "text/html;profile=mcp-app"` and strict CSP `{ connectDomains: [], resourceDomains: [] }`.
  - Every widget-linked tool returns both human-readable `content` text and `structuredContent` JSON so clients without MCP Apps still get complete answers.
  - Zero `dangerouslySetInnerHTML`, zero `window.openai`, zero `orgId`/`userId` inputs on any tool.

```powershell
cd step-09-generative-ui-mcp-apps
npm.cmd install
npm.cmd run build:widgets              # bundles widgets/*.tsx -> src/widgets.generated.ts
npm.cmd run db:migrate:all -- --test   # applies 001..007 to shared + dedicated prod & test DBs
npm.cmd run db:setup-connector         # verifies app_connector (NOBYPASSRLS) on all 4 DBs
npm.cmd run typecheck                  # build:widgets && cf workers types && tsc
npm.cmd run check                      # build:widgets && cf workers types && vp check
npm.cmd run test:queries               # audits all tenant SQL queries for explicit org_id guards
npm.cmd test                           # build:widgets + Vitest + live Neon tenancy + retrieval eval
npm.cmd run deploy                     # build:widgets && cf deploy
```

## My decisions

- **Separate `open_order_form` tool instead of hijacking `create_order`:** Keeping one focused widget per tool lets the model open an interactive form (`open_order_form`, read-only) when a user asks to enter an order without exact SKUs, while `create_order` stays a clean write tool callable both directly by the model and by the widget via `app.callServerTool`.
- **Self-contained HTML bundles (no CDN):** Bundling React 19, ReactDOM, and `@modelcontextprotocol/ext-apps` directly into each `ui://` resource avoids CSP `script-src` failures and blank iframes inside Claude and ChatGPT sandboxes.
- **Inline SVG chart over a chart library:** Keeps the bundle smaller, inherits host CSS tokens (`--sr-accent`, `--sr-ink`, `--sr-muted`) automatically in light and dark mode, and pairs cleanly with a toggleable accessible data table.
- **Server-side tenant checks on every widget callback:** Every `callServerTool` call (`get_order`, `list_orders`, `get_sales_summary`, `create_order`) runs through `/mcp` with full OAuth verification, live D1 membership check, `withTenantDatabase`, and forced RLS — widgets never hold tokens or pass `orgId`.

## Prompts to test widget selection

- **Orders Table (`list_orders`):** `"Show me my company's recent sales orders in a table."`
- **Sales Chart (`get_sales_summary`):** `"Show me a chart of monthly sales revenue."` (then click Product / Customer inside the widget)
- **Order Form (`open_order_form` -> `create_order`):** `"Open the order entry form so I can place a new order."`

## Test and verification status

- [x] `npm.cmd run build:widgets` passed (`orders-table` 554.4 KiB, `sales-chart` 553.0 KiB, `order-form` 554.7 KiB; self-contained HTML, zero CDNs).
- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `vp check` passed (`All 13 files are correctly formatted`; 0 warnings, 0 lint errors, 0 type errors in 11 files).
- [x] `npm.cmd run test:queries` passed (42 tenant SQL queries verified for explicit `org_id` guards; planted missing-`org_id` check caught 1 violation).
- [x] `npx.cmd vitest run test` passed (2 test files, 14 tests: 17 tools, 3 `ui://` MCP Apps resources, `text/html;profile=mcp-app`, strict CSP, portability invariants, and tenancy suite).
- [x] `npm.cmd run test:tenancy` passed against live Neon `step09_shared` & `step09_enterprise` test DBs as `app_connector` (`NOBYPASSRLS`).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`found-in-top-3=10/10`, `abstentions=2/2`, `threshold=0.42`).
- [x] Secret scan passed on non-ignored text files in `step-09-generative-ui-mcp-apps/`.
- [x] Deployed to `https://learn-mcp-step-09.nainhas080.workers.dev` (Version ID `c380b771-b70e-47df-a162-268a85fd63c8`, startup `108 ms`, gzip `1176.35 KiB`) with `BETTER_AUTH_SECRET`, `AI`, `AUTH_DB` (`58968ad3-d96d-4840-b74f-cbc65af16faa`), `SETTINGS_KV` (`f24c8414191d448f85f66e4311eca234`), `HYPERDRIVE` (`06d685df627e4ee3a38e29bcdb7f7f92`), and `HYPERDRIVE_ENTERPRISE` (`5d4295365a774d1ead7e96a4b740698b`).
- [x] Live endpoint checks verified (`/health` returns `{"ok":true,"service":"learn-mcp-step-09"}`, `/mcp` returns `HTTP 401`, `/.well-known/oauth-protected-resource/mcp` returns exact metadata).
- [x] Tested in claude.ai / Claude Desktop (`claude.png`, `claude-chart.png`, `claude-form.png`, and `claude-connector.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png`, `chatgpt-chart.png`, `chatgpt-table.png`, and `chatgpt-connector.png` saved).

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-09.nainhas080.workers.dev/mcp` (`claude-connector.png` shows `Interactive tools: get_sales_summary, list_orders, open_order_form` out of 17 tools).
  - **Orders Table (`claude.png`):** Rendered 10 real orders (`ali's Workspace`) with sortable columns, text+colour status badges (`Pending`, `Cancelled`, `Confirmed`, `Shipped`, `Delivered`), `Load more orders` pagination, and `+ New order` (`sendMessage` -> opened `Open Order Entry Form` in chat).
  - **Sales Chart (`claude-chart.png`):** Rendered inline SVG horizontal bar chart with KPIs (`15` orders, `487` units, `PKR 1,661,900` across Karachi Foods → Quetta Mart after toggling `Customer`), `Month / Product / Customer` host callbacks, and `Show accessible data table`.
  - **Order Form (`claude-form.png`):** Loaded `7` customers and `8` products, submitted via `callServerTool("create_order", ...)` through the host, displayed confirmation for `ORD-20261222-4CD4B5` (`Faisalabad Cash & Carry`, `PKR 1,650`), and triggered `Show updated orders table` (`sendMessage`). Note: a second identical order (`ORD-20261222-83D1C9`) also appeared in the table when submitted twice/from two test actions.
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-09.nainhas080.workers.dev/mcp` (`chatgpt-connector.png`, connected to `ali ka beta's Workspace`; account email and developer name redacted in the screenshot).
  - **Orders Table (`chatgpt.png`, `chatgpt-table.png`):** Rendered the updated orders table with `ORD-20261222-CDF248` at the top, status badges, `Load more orders`, and clickable Order IDs.
  - **Sales Chart (`chatgpt-chart.png`):** Rendered monthly horizontal SVG bars (`2025-11` through `2026-10`, peak `2026-08` at `PKR 224,500`), KPIs (`15` orders, `487` units, `PKR 1,661,900`), `Show accessible data table`, and `View orders table`.
  - **Order Form (`chatgpt.png`):** Loaded `7` customers and `8` products, submitted via `callServerTool("create_order", ...)` through the host, displayed confirmation for `ORD-20261222-CDF248` (`Faisalabad Cash & Carry`, `PKR 1,650`), and triggered `Show updated orders table` (`sendMessage`).
  - **Portability differences (Claude vs ChatGPT):**
    - All three standard `@modelcontextprotocol/ext-apps` widgets rendered and executed `callServerTool` + `sendMessage` identically in both clients with zero client-specific code.
    - When a widget calls `app.sendMessage(...)`, Claude labels the turn `"Started by a message from the app"`, while ChatGPT posts it directly as a user chat message bubble.
    - Claude lists widget tools under `Interactive tools` in connector settings and adds expand/source controls on the card frame; ChatGPT renders `@ Opened ...` headers above each widget.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

<!-- Replace these draft lines with your own words in three lines: what you learned, what was hard and how you got past it, and what you will learn next on your own. -->

- What I learned: Maine MCP Apps ke through interactive UI aur widgets banana seekha he is me.

- What was hard and how I got past it: ChatGPT aur Claude mein widgets test karna thora mushkil tha, lekin practice se samajh aa gaya mujhe.

- What I will learn next on my own: Main interactive AI apps aur MCP tools ke bare mein mazeed learn karna chahta hu.