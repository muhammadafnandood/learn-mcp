# Step 07 notes: Multi-Tenancy: Shared RLS and Dedicated Databases

Live server: https://learn-mcp-step-07.nainhas080.workers.dev/mcp
Route: FDE Hackathon

## What I built and how to run it

Step 07 turns the Step 06 sales server into a multi-tenant server:

- `src/tenant.ts` resolves one `TenantContext` (`orgId`, `userId`, `role`, `tier`, `databaseBinding`, `requestId`, `origin`) per authenticated `/mcp` request from the OAuth token's verified company and live D1 membership. It also exports `tenantKey()`, `tenantObjectName()`, `TenantEnvelope` and `tenantEnvelope()`.
- `src/db.ts` is now a tenant router. Shared companies use the `HYPERDRIVE` binding; dedicated enterprise companies use `HYPERDRIVE_ENTERPRISE`. Every query runs in a transaction with `set_config('app.tenant_id', $1, true)` so the setting never leaks through a pooled connection. Tool code never knows which tier it is using.
- The D1 `tenants` registry (`migrations/0002_tenants.sql`) stores each company's `tier` and `database_binding`; a new company defaults lazily to `shared` / `HYPERDRIVE`.
- `db/migrations/006_company_settings.sql` adds `public.company_settings` with forced RLS and `app_connector` grants. `src/settings.ts` reads/upserts settings inside the tenant transaction and caches them in Workers KV under `org:<orgId>:settings`.
- Five new MCP tools: `list_my_companies`, `get_company_settings`, `update_company_settings` (admin only), `invite_member` (admin only) and `remove_member` (admin only). There is no switch-company tool: to switch companies, reconnect—users in 2+ companies are routed through `/select-company` (`selectAccount` + `/api/auth/oauth2/continue`) so they can switch between companies without looping or skipping consent.
- `src/company.ts` handles company listing, invitations and member removal in D1. `/accept-invitation` (GET and POST) is the signed-in page where an invitee accepts using Better Auth's `acceptInvitation`; the signed-in email must match the invitation email. No email is sent by the server.
- `src/index.ts` registers the new tools, wraps `/mcp` in the tenant context, and exposes `/accept-invitation`. The login page supports a same-origin `next` path so an invited user returns to the invitation after signing in.
- `db/migrate-all.ts` applies all pending migrations to every tenant database (shared and dedicated, plus test databases with `--test`). `db/setup-connector.ts` configures `app_connector` on all configured databases.
- `TENANCY.md` has the isolation-model comparison, our decision, data-touchpoint map and test results.

```powershell
cd step-07-multi-tenancy
npm.cmd install
npm.cmd run db:migrate          # applies 001..006 to shared + dedicated owner databases from .dev.vars
npm.cmd run db:setup-connector  # sets app_connector password and asserts NOBYPASSRLS on every database
npm.cmd run typecheck           # cf workers types && tsc
npm.cmd test                    # Vitest app/tenant suite + live Postgres cross-tenant suite
npm.cmd run test:queries        # static org_id query audit
npm.cmd run dev                 # local Worker using local Hyperdrive connection strings
npm.cmd run deploy              # cf deploy
```

## My decisions

- **Shared schema + forced RLS by default, dedicated Neon database for enterprise.** `TENANCY.md` compares shared schema/RLS, schema-per-tenant and database-per-tenant. Shared schema keeps cost and migrations low for most customers; dedicated databases give enterprise customers physical separation, their own backup/restore and noisy-neighbour isolation. Both databases use the same migrations and connector role.
- **Control plane in D1, business data in Neon.** `tenants` lives in the D1 auth/control database so the router can pick a Hyperdrive binding before opening any Neon connection. `company_settings` and all sales tables live in Neon under forced RLS.
- **Transaction-local tenant setting.** `set_config('app.tenant_id', $1, true)` plus `COMMIT`/`ROLLBACK` resets the tenant at the end of each transaction, so Hyperdrive connection pooling cannot leak one company's context. Hyperdrive query caching is off because its cache key ignores the transaction setting.
- **Membership re-checked on every request.** `resolveVerifiedCaller` reads the current `member` row for the token's verified `org_id`. Removal or demotion takes effect on the next MCP call; removal also deletes the user's sessions. Tokens are never trusted for the role.
- **No company-ID inputs.** No tool takes an org, company or tenant ID as an argument. Company selection happens only at OAuth consent time. `list_my_companies` tells the user to reconnect to use another company.
- **Invitations without email.** The server sends no email. `invite_member` returns an accept link that expires after 48 hours. `/accept-invitation` accepts only when the signed-in Better Auth session's email matches the invitation, the invitation is still `pending` and it has not expired. A wrong signed-in email gets a 403 page.
- **Optional per-company SSO left out.** It is optional in the step; the plan for how the Better Auth SSO plugin would link a company's OIDC provider is noted in `TENANCY.md`.

## Row-Level Security and tenant routing checks

- `npm.cmd run test:queries` audits SQL queries in `src/sales.ts` and `src/settings.ts` for the explicit `org_id` guard, verifies `src/index.ts` routes Postgres through `withTenantDatabase`, and proves a planted missing-`org_id` query is caught.
- `test/tenancy/tenancy.test.ts` runs in the Cloudflare Workers runtime. It covers tenant helpers, router binding selection, D1 tier registry, the absence of company/user ID tool inputs, `list_my_companies`, refused company switching, forged `org_id` tokens, cache key isolation, invitation acceptance with matching email, admin-only errors, demotion, self-removal refusal, and immediate 403 after removal.
- `db/test-tenancy.ts` is the live Postgres cross-tenant suite for the two tenant databases. It runs as `app_connector` and checks guessed order IDs, a query with its `WHERE` clause removed (RLS still blocks it), cross-tenant inserts, fail-closed reads with no tenant set, settings isolation and KV cache keys. It runs with `npm.cmd test` after the test branch URLs are set in `.dev.vars`.

## Test and verification status

- [x] `npm.cmd run check` passed (formatting, lint, and types).
- [x] `npm.cmd run typecheck` passed.
- [x] `npm.cmd run test:queries` passed (35 tenant SQL queries audited; planted bug caught).
- [x] `npx.cmd vitest run test` passed (2 test files, 13 tests; fixed `invite_member` deadlock in the Workers runtime by reusing the request's `auth` instance via `requestAuthStorage` and checking `forbiddenToolError` upfront).
- [x] D1 migrations `0001_better_auth.sql` and `0002_tenants.sql` applied to `learn-mcp-step-07-auth` (`178569c5-fc55-43b6-91fe-3d81efafe051`) locally and remotely.
- [x] Neon `enterprise_db` created on both `step-07` and `step-07-test`; migrations `001..006` applied to all 4 databases; `app_connector` configured with `rolbypassrls = false` on all 4 databases.
- [x] Live `npm.cmd run test:tenancy` passed (2026-12-21) against shared and dedicated test branches; `[pass]` output recorded in `TENANCY.md`.
- [x] Both Hyperdrive configs created with `caching.disabled = true`: `learn-mcp-step-07-shared` (`65b7260b81f243f2a410e26896028419`) and `learn-mcp-step-07-enterprise` (`11849048e4174416972a0b313e11c5ab`).
- [x] Deployed to `https://learn-mcp-step-07.nainhas080.workers.dev` (Version ID `06c3fd87-3775-4ccc-af19-fef6e8a2ee85`) with `BETTER_AUTH_SECRET`.
- [x] Deployed `https://learn-mcp-step-07.nainhas080.workers.dev/mcp` tested in Claude and ChatGPT with two users in different companies (including a user in two companies picking each one on the deployed consent page).
- [x] Screenshots `claude.png` and `chatgpt.png` (plus `chatgpt-dedicated.png`) saved in this folder showing each company's data isolation and a refusal of a cross-company request.

## Client verification (fill after deploying)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-07.nainhas080.workers.dev/mcp`
  - Company A user: `company-a@test.com` (`testt's Workspace`, `aa8af9ee-4c90-4973-a693-ad6f5766404a`, `shared` tier, `admin`)
  - Company B user: `beta@test.com` (`beta's Workspace`, `64a5f684-1b88-453a-bd59-f21044e83bb7`, `dedicated` tier, `admin`)
  - Confirmed: `list_orders` and `get_company_settings` show only the active company's data; `get_order` with the other company's order ID is refused/not found; `update_company_settings` as member is refused and as admin works.
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-07.nainhas080.workers.dev/mcp`
  - Company A user: `company-a@test.com` (`testt's Workspace`, `shared` tier)
  - Company B user: `beta@test.com` (`beta's Workspace`, `dedicated` tier; also invited as `member` to `testt's Workspace` and switched via `/select-company`)
  - Confirmed: `beta's Workspace` showed `dedicated` tier, default `PKR` settings, and `ORD-BETA-9001` (from `enterprise_db`); `get_order` for `ORD-ALPHA-8001` returned `Order "ORD-ALPHA-8001" was not found`; switching to `testt's Workspace` as `member` and calling `update_company_settings` (`EUR`) returned `403 Forbidden`.
- **How to confirm which database each company's queries reached:** check the `tier` in `list_my_companies` (`shared` uses the shared Hyperdrive config/database `neondb`; `dedicated` uses `HYPERDRIVE_ENTERPRISE` / `enterprise_db`), and query each Neon database separately for the test order ID. `ORD-ALPHA-8001` exists only in `neondb`, and `ORD-BETA-9001` exists only in `enterprise_db`.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

<!-- Replace these draft lines with your own words in three lines: what you learned, what was hard and how you got past it, and what you will learn next on your own. -->

- What I learned: Maine multi-tenancy aur different users ka data separate aur secure rakhna seekha.

- What was hard: Tenant isolation samajhna thora mushkil tha, lekin practice se samajh aa gaya.

- What I will learn next: Main multi-tenant security aur database management mazeed seekhunga in sha allah.