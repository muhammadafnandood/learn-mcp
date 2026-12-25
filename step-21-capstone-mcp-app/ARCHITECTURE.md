# Architecture & Boundaries (`learn-mcp-step-17`)

These rules govern the structure of the MCP server. Every change is checked against them in CI via `scripts/check-architecture.sh`.

## Rules

1. **Single Database Transaction & Tenant Context Module (`src/db.ts`):**
   - Only `src/db.ts` may import `pg` / `Client` at runtime in `src/`, open database connections, or call `set_config('app.tenant_id', ...)`.
   - Tools, resources, prompts, and widgets must never import `pg` directly.
2. **Single Tenant Scoping Module (`src/tenant.ts`):**
   - Only `src/tenant.ts` may construct KV cache keys (`tenantKvKey`) or Durable Object instance names (`tenantObjectName`).
3. **No Tenant or User IDs in Tool Input Schemas:**
   - No MCP tool input schema in `src/` may declare `orgId`, `org_id`, `userId`, or `user_id` fields; identity always comes from the verified OAuth token (`getTenantContext()`).
4. **Widgets Stay Isolated (`widgets/`):**
   - Browser widgets in `widgets/` must never import from `src/` or reference `process.env` / Worker bindings.
5. **Centralized Secret Reading:**
   - Secrets (`BETTER_AUTH_SECRET`, `DATABASE_URL`) are read only from Cloudflare `env` or `db/env.ts` — never hardcoded in `src/` or `widgets/`.
