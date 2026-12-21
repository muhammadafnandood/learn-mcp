# Tenancy decision record: Stockroom MCP sales server (Step 07)

This document records how the Step 07 server keeps one company's data away from another's, which isolation model we chose for each kind of customer, and the tests that prove it.

## The three isolation models

| Model | How isolation works | Isolation strength | Cost / operations | Migrations | Noisy neighbours | Backups and restore | Compliance fit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Shared schema + row-level security (pool)** | One set of tables. Every business row carries `org_id`. PostgreSQL `ENABLE` + `FORCE ROW LEVEL SECURITY` filters rows by `current_setting('app.tenant_id', true)`, set for one transaction. | Good when every query runs under the connector role (`NOBYPASSRLS`) with RLS forced and every tool also filters `org_id`. A missed `SET` fails closed. | Cheapest: one database and one set of migrations for most customers. | One migration run for all shared customers. | Shared CPU, connections and IO; needs per-company limits. | Restoring one customer means filtering/exporting their rows, not restoring a whole database. | Suitable for most SMB customers and standard data. |
| **Schema per tenant (bridge)** | Each customer gets its own schema in one database; connection/search path selects the schema. | Better table-level separation, but a wrong `search_path` or a shared connection can point at the wrong schema. | Medium: schema objects multiply; connection pooling must be careful with `search_path`. | Migration must be applied to every schema; one failure can leave tenants on different versions. | Still shares the database's CPU, memory and connections. | Better than pool for per-customer export, still not a clean database restore. | Helps where separation of tables is contractually required. |
| **Database (or Neon project/branch) per tenant (silo)** | Each enterprise customer gets its own Neon database and its own connection/Hyperdrive config. | Strongest: a query cannot read another company's rows because those rows are not in that database. | Highest cost and operations: one database, role, backup and connection config per customer. | The same migration files must be applied to every tenant database; an orchestrator is needed (see `db/migrate-all.ts`). | Isolated database resources; an enterprise customer can have its own limits. | Point-in-time restore or branch per customer is straightforward. | Best for enterprise contracts, regional/residency requirements and heavy workloads. |

## Decision

Stockroom uses **shared schema with forced RLS for standard companies** and a **dedicated Neon database for an enterprise tier**:

- Every new company workspace starts in the shared database with `tier = 'shared'` and `database_binding = 'HYPERDRIVE'`.
- An enterprise company can be moved to `tier = 'dedicated'` with `database_binding = 'HYPERDRIVE_ENTERPRISE'`. Its business rows then live in its own Neon database behind a separate Hyperdrive config.
- Both databases receive the **same numbered migrations** (`db/migrations/001` to `006`), and both run with the same forced RLS policies and `app_connector` role. Tool code never knows which tier it is using.

Why this split:

- Most small distributors and retailers do not need a dedicated database; a shared database keeps cost and operations low.
- Enterprise customers who need stronger isolation, their own backup/restore or dedicated resources can pay for a dedicated database without forking the application code.
- The control-plane registry lives in D1 (`tenants` table) so the tenant router can choose a Hyperdrive binding before opening any Neon connection. Business and settings data stay in Neon.

Schema-per-tenant was rejected as the default because connection pooling and `search_path` handling add risk without the full isolation of a dedicated database, and migrations still have to be applied once per tenant schema.

## Request and tenant context flow

1. The MCP client sends an OAuth access token to `/mcp`.
2. `requireMcpAuth` verifies the token. Its claims carry `sub` (user) and `org_id` (the company selected when the client connected).
3. `resolveVerifiedCaller` re-reads the user's membership, live role and company name from D1 on **every request**. A removed member or demoted admin loses access on the next call, even if the token has not expired.
4. `resolveTenantContext` adds the company's tier and database binding from the D1 `tenants` registry (lazily inserting `shared`/`HYPERDRIVE` for a new workspace) plus a per-request `requestId` and server origin.
5. The completed `TenantContext` (`orgId`, `userId`, `email`, `role`, `scopes`, `tier`, `databaseBinding`, `requestId`, `origin`) is stored in `AsyncLocalStorage` for that request only. Tool handlers read it with `getTenantContext()`.
6. No tool accepts a company ID, user ID or tenant ID as input. A token speaks for one company for its whole life: there is **no switch-company tool**. To work in another company, the user reconnects. When a user belongs to two or more companies, `selectAccount` routes the start of `/api/auth/oauth2/authorize` to `/select-company`, sets the chosen company active, and continues via `/api/auth/oauth2/continue` without looping—even when they already consented to their first company earlier.

## Tenant router (`src/db.ts`)

`withTenantDatabase(tenant, env, fn)` is the only way tools reach Postgres:

- Shared tier → `HYPERDRIVE` binding (shared Neon database).
- Dedicated tier → `HYPERDRIVE_ENTERPRISE` binding (that company's Neon database).
- Unknown tier or binding → `DatabaseConfigError` (fail closed).
- Each call opens a transaction, runs `SELECT set_config('app.tenant_id', $1, true)`, executes the query callback, then `COMMIT`s or `ROLLBACK`s. `is_local = true` resets the setting at transaction end, so a pooled Hyperdrive connection cannot leak one company's context to the next caller.

Hyperdrive query caching is disabled for both configs. Hyperdrive caches on SQL text, not on the transaction's tenant setting, so caching an identical query could hand one company another's rows.

## Tenant-scoped helpers (`src/tenant.ts`)

- `tenantKey(ctx, ...parts)` builds KV keys such as `org:<orgId>:settings`. Company settings are stored in KV under that key with a 300-second TTL and are cleared on update.
- `tenantObjectName(ctx, ...parts)` builds Durable Object names such as `org:<orgId>:user:<userId>` for later steps.
- `TenantEnvelope` (`{ orgId, userId, requestId }`) is the shape later queue messages, Workflow params, tasks and events must carry; handlers will re-check membership and role before acting.
- `getTenantContext()`, `resolveTenantContext()` and `tenantStorage` keep the resolved context per request.

## Where company data is touched

| Place | Tenant scoping |
| --- | --- |
| `src/sales.ts` tool queries | Receive `tenant.orgId`; every query filters or inserts `org_id`; RLS enforces the same company inside Postgres. |
| `src/settings.ts` (`company_settings`) | `org_id` primary key, forced RLS `USING` + `WITH CHECK`, explicit `org_id = $1` in reads/upserts. |
| Workers KV (`SETTINGS_KV`) | Keys always built with `tenantKey(ctx, "settings")`, for example `org:<orgId>:settings`. |
| D1 control plane (`organization`, `member`, `invitation`, `tenants`, `session`) | Membership and role are read from the verified user/company pair; company tools always act on `tenant.orgId`. |
| Logs and errors | `sanitizeToolError` returns safe messages and the `pg` client listener logs only error codes. No row values, SQL or connection strings are logged. |
| Resources and prompts | This server does not register any MCP resources or prompts, so there are no resource URIs or prompt handlers to leak across companies. |

## Company settings, invitations and member lifecycle

- `get_company_settings` reads the company's cached settings from KV, falling back to the `company_settings` table in the tenant's Neon database, then defaults (`PKR`, fiscal year starts in July, threshold `0`). The cache is written back under `org:<orgId>:settings`.
- `update_company_settings` is admin-only (`admin` or `owner`). It merges the partial update, upserts the row inside the tenant transaction and deletes the KV cache key.
- `invite_member` and `remove_member` are admin-only and check the caller's live role from the verified tenant context. Members get a clear `403 Forbidden` error.
- Invitations are written to the D1 `invitation` table with a 48-hour expiry. Better Auth's HTTP endpoints expect a signed-in browser session, so the MCP tool writes the invitation row (after checking the caller's admin role) and returns an accept URL. The invitee opens `/accept-invitation`, signs in, and accepts on a server page that calls Better Auth's `acceptInvitation`, which updates the invitation to `accepted` and creates the `member` row.
- **No email is sent by the server.** That is a deliberate limitation for this step: an admin must share the accept link themselves. Acceptance is allowed only when the signed-in user's email matches the invitation email, the invitation is still `pending` and it has not expired.
- `remove_member` deletes the membership row and the removed user's sessions. Because `/mcp` re-checks membership on every request, the removed user's existing OAuth token is refused on its next call even before it expires. Admins cannot remove themselves, and the last admin cannot be removed.
- `list_my_companies` lists the signed-in user's companies with live role and tier, and explains that changing company requires reconnecting the MCP client. The consent page already lists the user's companies and sets the chosen company before issuing the token.

## Optional per-company SSO

Per-company OIDC single sign-on through Better Auth's SSO plugin is **not implemented in this step**. If added, an enterprise company's OIDC provider would be linked to its `organization` row; staff signing in through it would land in that company with the `member` role, while admins would keep the `admin` role. Someone who belongs to two companies would still choose the company on the consent page during each connection: SSO proves who they are, and the connection's `org_id` decides which company that token speaks for.

## Cross-tenant tests and results

### In `test/tenancy/tenancy.test.ts` (runs in the Cloudflare Workers runtime)

- `tenantKey`, `tenantObjectName` and `tenantEnvelope` produce company-scoped values that differ between companies, and reject empty key parts.
- `tenantConnectionString` picks `HYPERDRIVE` for shared and `HYPERDRIVE_ENTERPRISE` for dedicated, and fails closed when a binding is missing.
- The D1 registry defaults a new company to `shared`/`HYPERDRIVE`, stores a dedicated tier per company, rejects an unknown binding/registry value, and resolves the full tenant context.
- Two signed-up companies (Alice shared, Bob dedicated):
  - every one of the 13 tools has no company/user ID input property;
  - `list_my_companies` shows only each caller's own company and the correct tier;
  - a user in two companies hits `/select-company` on reconnect and switches cleanly between Company A → Company B → Company A without skipping the picker or looping;
  - calling `set-active` for another company's ID is refused;
  - a token with a forged `org_id` claim for another company resolves to no caller;
  - settings cached in KV under `org:<orgId>:settings` are distinct per company;
  - Charlie accepts Alice's invitation on the signed-in page, gets member role, and is refused by all admin tools;
  - Eve cannot accept an invitation issued for another email;
  - Alice cannot remove herself;
  - after Alice removes Charlie, Charlie's existing token receives `403` on its next `/mcp` call;
  - after Alice is demoted to member, every admin tool returns `403`.

### In `db/test-tenancy.ts` (live Postgres, shared and dedicated test branches)

When the test-branch connection strings are configured in `.dev.vars`, `npm test` also runs the live suite as `app_connector` (`NOBYPASSRLS`):

- seeds one company in the shared database, another shared company in the same database, and one dedicated company in the dedicated database;
- verifies the router picks each company's own database and each company can read its own order;
- guessed order IDs from the other company return the same `NotFoundError` as a missing ID (including across shared → dedicated);
- forcing the wrong Hyperdrive binding cannot reach a dedicated company's data;
- an unguarded `SELECT ... FROM public.orders WHERE order_id = $1` (no `org_id` filter) returns 0 rows for another shared company because of RLS;
- a cross-tenant raw `INSERT` fails with SQLSTATE `42501`;
- a raw connector query with no `app.tenant_id` set sees 0 rows (fail closed);
- `company_settings` inserts/reads are isolated per company and protected from cross-tenant writes;
- KV cache keys are distinct per company and reading the other company's key returns `null`.

### Results recorded in this workspace (2026-12-21)

| Command | Result |
| --- | --- |
| `npm.cmd run check` | Passed (`cf workers types && vp check`: formatting, lint, and typecheck) |
| `npm.cmd run typecheck` | Passed (`cf workers types && tsc`, exit 0) |
| `npm.cmd run test:queries` | Passed: 35 tenant SQL queries have explicit `org_id` guards; tenant-router-only routing verified; planted missing-`org_id` bug caught (1 violation) |
| `npx.cmd vitest run test` | Passed: 2 files, 13 tests (includes `test/index.test.ts` and `test/tenancy/tenancy.test.ts`; fixed `invite_member` hang by reusing the request's `auth` instance via `requestAuthStorage` and checking `forbiddenToolError` first) |
| `node db/test-tenancy.ts` (`npm.cmd run test:tenancy`) | **Passed (2026-12-21)** against live Neon `step-07-test` shared (`neondb`) and dedicated (`enterprise_db`) databases as `app_connector` (`NOBYPASSRLS`). |

Live `npm.cmd run test:tenancy` output (2026-12-21):

```text
[migrations] shared applied=0; dedicated applied=0
[pass] shared and dedicated companies each reach their own database
[pass] guessed IDs, missing WHERE clause and cross-tenant writes are blocked
[pass] RLS settings isolation and company-scoped KV cache keys
[pass] live cross-tenant suite completed (shared=test_shared_a_mxxf2gvu, dedicated=test_dedicated_b_mxxf2gvu)
```

Hyperdrive configs (both with `caching.disabled = true`):

- `learn-mcp-step-07-shared` (`HYPERDRIVE`): `65b7260b81f243f2a410e26896028419` → `neondb`
- `learn-mcp-step-07-enterprise` (`HYPERDRIVE_ENTERPRISE`): `11849048e4174416972a0b313e11c5ab` → `enterprise_db`
