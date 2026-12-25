https://learn-mcp-step-19.nainhas080.workers.dev/mcp

# Step 19 Notes — Generative UI: An Intent-Driven Sales Dashboard

## What was built

- **Composable Widget Library (`widgets/kpi-dashboard.tsx`, `scripts/build-widgets.mjs`):**
  - Added `KpiDashboard` (`ui://stockroom/kpi-dashboard.html`) alongside `OrdersTable`, `SalesChart`, `OrderForm`, and `TaskStatus`.
- **Intent-Driven Dashboard Tool (`src/index.ts`):**
  - Registered `get_sales_dashboard`, combining live Neon order/unit/revenue totals and top customer with the user's `UserState` Durable Object draft item count.
- **Dashboard Evals (`evals/dashboard-evals.json`):**
  - Added 20 intent-to-tool/widget evaluation prompts covering executive KPIs, orders table, revenue charts, order entry, drafts, reports, and policies.

## Where Generative UI Helps vs. Where Fixed UI Is Better

- **Generative UI shines** for ad-hoc managerial questions ("how did we do last quarter?", "who is our top customer?") where the model picks and combines `KpiDashboard`, `SalesChart`, and `OrdersTable` from user intent without menu navigation.
- **Fixed UI is better** for repetitive high-frequency workflows (such as clerks entering dozens of orders a day in `OrderForm`) where predictable field placement and keyboard flow matter more than flexibility.

## Test and verification status

- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards).
- [x] `npx.cmd vitest run test` passed (4 test files, 23 tests including 30 tools and 5 `ui://` widgets).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`10/10` + `2/2`).
- [x] Deployed to `https://learn-mcp-step-19.nainhas080.workers.dev` (Version ID `26204e7c-b819-4934-830e-757a36de8e62`).
- [x] Live `/health` endpoint verified (`{"ok":true,"service":"learn-mcp-step-19"}`).
- [x] Tested in claude.ai / Claude Desktop (`claude.png`, `claude-connector.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png`, `chatgpt-2.png` saved).

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-19.nainhas080.workers.dev/mcp` (`claude-connector.png`, `30` tools detected including `get_sales_dashboard`).
  - `get_sales_dashboard` & `get_sales_summary` (`claude.png`): rendered `Sales Summary Chart` (`15` orders, `487` units, `PKR 1,661,900`).
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-19.nainhas080.workers.dev/mcp`
  - `get_sales_dashboard`, `get_sales_summary`, & `list_orders` (`chatgpt.png`, `chatgpt-2.png`): rendered `Sales Summary Chart` and listed `20` orders in `beta19's Workspace`.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

**What I learned:**
Mene is me seekha ke Generative UI dashboard kaise banate hain, sales data ko table mein kaise show karte hain aur monthly sales revenue ka chart kaise banate hain.

**What was hard and how I got past it:**
Mujhe tools aur dashboard ko samajhne mein thori mushkil lagi thi is me, lekin maine step by step practice ki aur ek ek  kar ke seekh liya.

**What I will learn next on my own:**
Mene aage chal kar better dashboards banana, different charts use karna aur
 sales data ko analyze karna seekhunga taake business decisions behtar le sakun.