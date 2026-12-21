# Step 06 notes: Production Data Tools on Neon: Hyperdrive, Writes and Row-Level Security

Live server: https://learn-mcp-step-06.nainhas080.workers.dev/mcp
Route: FDE Hackathon
Hours: in class 2 · at home 6 · total 8

## What I built and how to run it

Upgraded the Step 05 Neon Postgres MCP server for production workloads using **Cloudflare Hyperdrive** connection pooling, a least-privilege **`app_connector`** SQL role (`NOBYPASSRLS`), **forced Row-Level Security (RLS)** on every business and staging table, transaction-scoped tenant isolation via `forTenant(ctx, env, fn)`, and four new production tools alongside the existing schema/analytics tools:

- `list_orders`: filtered order search (`dateFrom`, `dateTo`, `customerId`, `productId`, `status`) with keyset cursor pagination (`nextCursor`) and bounded page sizes (1–25).
- `get_order`: single-order detail view returning identical `NotFoundError` responses whether an order does not exist or belongs to another company.
- `get_sales_summary`: compact aggregated revenue and order counts grouped by `month`, `product`, or `customer`.
- `create_order`: strict Zod validation and a single atomic transaction inserting into `public.orders` and `public.order_items`, copying `products.catalog_price` into `order_items.unit_price`.

```powershell
cd step-06-neon-production
npm.cmd install
npm.cmd run db:migrate          # applies 001..005 (creates app_connector + FORCE RLS)
npm.cmd run db:setup-connector    # assigns password to app_connector & asserts rolbypassrls = false
npm.cmd run db:seed -- --org <your-org-id>
npm.cmd run typecheck             # cf workers types && tsc
npm.cmd test                  # Vitest in Cloudflare Workers runtime
npm.cmd run test:queries          # static SQL tenant-filter audit (catches Bug 3)
npm.cmd run test:db               # live Neon RLS, Data Matrix & planted-bug tests
npm.cmd run dev                   # local server using local Hyperdrive connection string
npm.cmd run deploy                # cf deploy
```

## My decisions

- **Two Neon branches + two roles:** Migrations (`001..005`) and `db:seed` run locally with the `owner` role (`DATABASE_URL` on production `step-06` branch, `TEST_DATABASE_URL` on `dev` branch), while the Cloudflare Worker connects exclusively via Hyperdrive as `app_connector` created in SQL (`005_connector_role_and_rls.sql`) with `NOBYPASSRLS`, no DDL rights, and no `TRUNCATE`. Creating the role in SQL instead of the Neon console avoids inheriting `neon_superuser` (which grants `BYPASSRLS`).
- **Hyperdrive with query caching disabled (`"caching": { "disabled": true }`):** Hyperdrive pools short-lived Worker connections to Postgres so concurrent MCP calls do not exhaust Neon connections. Query caching is explicitly disabled because Hyperdrive's cache keys on SQL text, not transaction-local `app.tenant_id`, so a shared cache could hand Company A's rows to Company B.
- **Transaction-local `forTenant` helper (`src/db.ts`):** Every Postgres-backed tool runs inside `forTenant(caller, env, fn)`, which starts a transaction (`BEGIN`), binds `SELECT set_config('app.tenant_id', $1, true)` from the OAuth token's verified `orgId`, executes the query, and ends with `COMMIT` or `ROLLBACK`. Setting `is_local = true` guarantees a pooled connection never leaks one tenant's context to the next request.
- **Closing lesson 19.10 gaps:**
  - Every `org_id` is in primary and foreign keys and set only from the verified token.
  - Missing vs cross-tenant `orderId`, `customerId`, and `productId` return identical `NotFoundError` messages.
  - `REVOKE TRUNCATE` on both `app_connector` and the table owner, plus `BEFORE TRUNCATE` triggers (`public.block_truncate()`), block `TRUNCATE` (which bypasses RLS).
  - `schema_migrations` and intermediate `staging.*_2nf` / `staging.sales_1nf` tables are revoked from `app_connector`; no `SECURITY DEFINER` functions, materialized views, or owner-rights views are exposed.
  - `sanitizeToolError` and `pg` error listeners log only error codes, never row values, SQL, or connection strings.

## Row-Level Security, Data Matrix, and Which Check Catches Which Bug

Every business and staging table enables and forces RLS (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`) with a permissive policy for all roles:

- `USING (org_id = current_setting('app.tenant_id', true))`
- `WITH CHECK (org_id = current_setting('app.tenant_id', true))`

Because `missing_ok` is `true`, a query outside `forTenant` reads `NULL` and **fails closed** (sees 0 rows, writes rejected with `42501`). Because `FORCE` applies to the table owner too, `db/seed.ts` and `db/test-db.ts` also run inside explicit `set_config` transactions.

| Planted Bug                                            | Caught by Data Matrix (`npm run test:db`)? | Caught by Query Audit (`npm run test:queries`)? | Why                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------ | ------------------------------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Policy with `WITH CHECK (true)`**                 | **Yes**                                    | No                                              | `USING` only filters reads/updates/deletes; `WITH CHECK (true)` lets Org B `INSERT` a row with `org_id = orgA`, which the Data Matrix cross-tenant `INSERT` check catches immediately.                                                                                                    |
| **2. Query outside `forTenant` / session `SET` bleed** | **Yes**                                    | Audited in `src/index.ts`                       | Without transaction-local `set_config(..., true)`, an unset connection sees 0 rows and a leftover session-level `SET app.tenant_id` leaks Org A's rows to the next caller on the pooled connection.                                                                                       |
| **3. Tool query missing `WHERE org_id = $1`**          | **No**                                     | **Yes**                                         | With `FORCE RLS` + `forTenant` active, Postgres RLS still hides Org A's rows, so the Data Matrix sees zero leakage. Only inspecting the SQL queries themselves (`db/check-queries.ts` / `npm run test:queries`) catches the missing second guard before an RLS or view change exposes it. |

## Client verification

- **Claude (`claude.ai`):**
  - Connector: `Nainhas080 MCP step 06` at `https://learn-mcp-step-06.nainhas080.workers.dev/mcp` (connected to `dood2's Workspace`, org `69381cd9-49e3-43fe-9306-ea77e4b33196`, role `admin`, [`claude-connector.png`](claude-connector.png) showing `7` read-only tools + `create_order` under `Write/delete tools`).
  - Screenshots: [`claude.png`](claude.png) (email redacted), [`claude-2.png`](claude-2.png), [`claude-3.png`](claude-3.png), [`claude-connector.png`](claude-connector.png).
  - Verified:
    - `list_company_members` (`workspaceId: 69381cd9-49e3-43fe-9306-ea77e4b33196`, `dood2's Workspace`) and `list_orders` (`limit: 5`, page 1 returning `ORD-2026-1016` through `ORD-2026-0912` with `nextCursor`, [`claude.png`](claude.png)).
    - `list_orders` cursor pagination (`nextCursor` returning page 2: `ORD-2026-0811` through `ORD-2026-0507` plus next cursor, [`claude-2.png`](claude-2.png)).
    - `get_sales_summary` grouped by `month` (`2025-11` to `2026-10`, headline total `15 orders, 487 units, PKR 1,661,900`, [`claude-2.png`](claude-2.png) & [`claude-3.png`](claude-3.png)).
    - `create_order` for `CUST-KHI` (`2 × SKU-RICE-25KG` at `PKR 6,800` each, `status: pending`, creating `ORD-20261220-D7E9FC` with total `PKR 13,600`, [`claude-3.png`](claude-3.png)).
- **ChatGPT (custom MCP server):**
  - Connector: `hack 06` connected to `https://learn-mcp-step-06.nainhas080.workers.dev/mcp` ([`chatgpt-connector.png`](chatgpt-connector.png), email redacted).
  - Screenshots: [`chatgpt.png`](chatgpt.png), [`chatgpt-2.png`](chatgpt-2.png).
  - Verified:
    - `list_orders` (`limit: 5`) page 1 returning `ORD-20261220-D7E9FC` (the order created in Claude) through `ORD-2026-0913` with `nextCursor`, followed by page 2 (`ORD-2026-0912` through `ORD-2026-0608`) ([`chatgpt.png`](chatgpt.png)).
    - `get_sales_summary` grouped by `product` (`limit: 3`, overall `16 orders, 489 units, PKR 1,675,500`, reflecting Claude's newly added rice order, [`chatgpt.png`](chatgpt.png) & [`chatgpt-2.png`](chatgpt-2.png)).
    - `create_order` for `CUST-MLT` (`3 × SKU-TEA-1KG` at `PKR 1,650`, `status: confirmed`, creating `ORD-20261220-1602FD` with total `PKR 4,950`, [`chatgpt-2.png`](chatgpt-2.png)).

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- What I learned: Maine Hyperdrive, caching, FORCE RLS aur secure database writes ke bare mein seekha he.

- What was hard: Database configuration aur security samajhna mushkil tha, lekin testing aur practice se samajh aa gaya. 

- What I will learn next: Main database performance, security aur advanced queries ke bare mein mazeed seekna he mujhe.
