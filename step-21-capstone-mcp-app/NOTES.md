https://learn-mcp-step-21.nainhas080.workers.dev/mcp

# Step 21 Capstone Notes — Stockroom Inventory

## 1. Architecture Diagram

```mermaid
flowchart LR
  Client["Claude / ChatGPT"] -->|Streamable HTTP + OAuth| Worker["Cloudflare Worker (learn-mcp-step-21)"]
  Worker --> Auth["Better Auth + D1 (orgs, roles)"]
  Worker --> DO["Durable Objects (UserState, CompanyUsage)"]
  Worker --> Hyperdrive["Hyperdrive -> Neon Postgres (RLS)"]
  Worker --> AI["Workers AI (bge-m3 + pgvector)"]
```

## 2. Core & Justified Extras

- **Core (all built):** Multi-tenant remote MCP server on Cloudflare Workers, Better Auth + D1 organization roles, Neon Postgres 3NF schema (`suppliers`, `purchase_orders`, `stock_movements`, `orders`, `products`, `customers`) with `FORCE ROW LEVEL SECURITY`, intent-driven widgets (`StockTable`, `KpiDashboard`, `OrdersTable`, `SalesChart`, `OrderForm`, `TaskStatus`, `MyPlan`), security hardening (`SECURITY.md`), tests (`26` passing), staging/prod modes, and pricing (`CLIENT.md`: **$49/mo per company**).
- **Chosen Extras (and why simpler isn't enough):**
  1. **Durable Objects (`UserState`, `CompanyUsage`):** Staff build multi-turn purchase orders and enforce strict 20/min write rate limits + atomic monthly plan quotas; KV is eventually consistent and cannot prevent concurrent quota races. Cost: included in Workers paid/free DO tier.
  2. **Search by Meaning (`pgvector` + `bge-m3`):** Staff ask plain-language supplier/discount policy questions requiring cited passages or abstention; keyword `LIKE` misses synonyms. Cost: Workers AI free/low-cost + existing Neon storage.
  3. **Self-Serve Billing & Directory Pack (`billing.ts`, `DISTRIBUTION.md`):** Stockroom sells to multiple distributors on Free/Pro/Team tiers via external Stripe Checkout.
- **Extras Left Out:**
  - **Enterprise SSO (`@better-auth/sso`) & Dedicated DB:** Target SMB distributors use standard email sign-in and shared RLS tables; can be enabled per tenant tier later.

## 3. Three-Minute Demo Script
1. Show `StockTable` via `list_stock` in Claude & ChatGPT.
2. Show `get_sales_dashboard` (`KpiDashboard`) + `get_my_plan` (`MyPlan`) with external Stripe Checkout link.
3. Show `test/tenancy/tenancy.test.ts` + `SECURITY.md` proving cross-tenant isolation.

## Test and verification status

- [x] `db/migrations/013_inventory_capstone.sql` applied to shared & dedicated Neon DBs.
- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards).
- [x] `npx.cmd vitest run test` passed (6 test files, 26 tests including `test/inventory.test.ts`).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`10/10` + `2/2`).
- [x] Deployed to `https://learn-mcp-step-21.nainhas080.workers.dev` (Version ID `4e0d80e3-46c7-4abe-8be7-db596555d469`).
- [x] Live `/health` endpoint verified (`{"ok":true,"service":"learn-mcp-step-21"}`).
- [x] Tested in claude.ai / Claude Desktop (`claude.png`, `claude-connector.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png`, `chatgpt-connector.png` saved).
- [ ] Project defence recorded (up to 5 minutes) and link added below.
  - Link: <!-- Add your <=5 minute project defence video link here -->

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-21.nainhas080.workers.dev/mcp` (`claude-connector.png`, `33` tools detected including `list_stock` and `create_purchase_order`).
  - `list_stock` & `get_my_plan` (`claude.png`): both `List Inventory Stock` and `Get My Plan & Usage` widgets executed cleanly (`Free` plan, `100` calls available).
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-21.nainhas080.workers.dev/mcp` (`chatgpt-connector.png`, connected as `beta21@test.com` / `hack-21`).
  - `list_stock` & `get_my_plan` (`chatgpt.png`): both `list_stock` and `get_my_plan` (`Free` plan, `100` monthly limit, `0` used) executed cleanly.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- What I learned: Is step me mujhe Stockroom Inventory app ke different parts ko 
ek saath connect karne ka idea mila.

- What was hard and how I got past it: Sab cheezon ko properly
 manage karna thora challenging tha, lekin files aur code ko check karke aage barha or AI se bi thora thora pucha is me .

- What I will learn next on my own: Ab me frontend ko backend ke saath connect karna aur 
app ko real users ke liye better banana seekh na chahta hoon.