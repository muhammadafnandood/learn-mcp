# Architecture & Boundaries (`learn-mcp-step-17`)

This file documents the invariants every change to `step-17-testing-and-observability/` must keep. `scripts/check-architecture.sh` enforces the mechanically checkable rules in CI.

> **Governance rule:** An agent may propose a change to a rule in this file, but **never** change a rule and the code it governs in the same commit. Rule changes get their own review.

## Module Responsibilities

| Module | Sole responsibility |
| --- | --- |
| `src/auth.ts` | Better Auth configuration, OAuth/CIMD verification, `requireMcpAuth`, `resolveVerifiedCaller`, and reading `BETTER_AUTH_SECRET`. |
| `src/tenant.ts` | `TenantContext` (`AsyncLocalStorage`), `resolveTenantRegistry`, `resolveTenantContext`, `tenantKey()`, `tenantObjectName()`, `tenantEnvelope()`, and `isAdminRole()`. |
| `src/db.ts` | Opening Postgres connections via Hyperdrive (`new Client`), starting/committing/rolling back transactions, and calling `SELECT set_config('app.tenant_id', $1, true)`. |
| `src/settings.ts` | Company settings Zod schema, Neon CRUD, and KV cache keys built exclusively via `tenantKey()`. |
| `src/user-state.ts` | `UserState` Durable Object (draft orders + per-user write rate limit) with names built exclusively via `tenantObjectName()`. |
| `src/imports.ts` | Bulk CSV order imports via Cloudflare Queues, carrying `orgId`/`userId`/`traceId` envelopes and re-checking active membership before writes. |
| `src/sales-report-workflow.ts` | Durable multi-step sales report generation via Cloudflare Workflows, re-checking membership and admin role before publishing. |
| `src/tasks.ts` | MCP Tasks wrapper backed by the sales report Workflow. |
| `src/events.ts` | Transactional event outbox (`order.created`, `sales.threshold_reached`) and SSRF-safe webhook URL validation (`isSafeWebhookUrl`). |
| `src/security.ts` | HMAC-SHA256 sealed confirmation state, untrusted data framing, HTML escaping, secret redaction, and PII-free audit entries. |
| `src/observability.ts` | Structured JSON logging, error classification, secret sanitization, trace/span propagation (`withSpan`, `buildToolCallLog`). |
| `src/index.ts` | HTTP routes (`/health`, `/login`, `/select-company`, `/consent`, `/accept-invitation`, `/api/auth/*`, `/mcp`), MCP tool/resource registration, `instrumentMcpTools`, and Queue export. |
| `widgets/*.tsx` | Browser-only React MCP Apps widgets (no server or database imports). |

## Hard Boundaries

1. **R1 — Single database driver & transaction boundary:**
   - Only `src/db.ts` may import `pg` at runtime (`import { ... } from "pg"`), call `new Client(...)`, or call `set_config('app.tenant_id', ...)`.
   - Domain modules (`sales.ts`, `settings.ts`, `retrieval.ts`, `playbook.ts`) may only use `import type { Client } from "pg"`.
2. **R2 — No `pg` or server driver imports in `widgets/`:**
   - Widgets render strictly inside a sandboxed iframe and communicate only over MCP Apps bridge messages.
3. **R3 — Single KV key and Durable Object naming helpers:**
   - `tenantKey()` is defined only in `src/tenant.ts` and called by `src/settings.ts`.
   - `tenantObjectName()` is defined only in `src/tenant.ts` and called by `src/user-state.ts`.
   - Other `src/` modules must not call `SETTINGS_KV.get/put/delete` with hand-built keys outside `src/settings.ts` (except through `settingsCacheKey`).
4. **R4 — No `orgId` or `userId` in tool input schemas:**
   - The company and user come exclusively from the verified OAuth token resolved once per request in `src/tenant.ts`.
   - Output schemas may return `userId` (for example `remove_member` confirming who was removed), but no `*InputSchema` or tool input may accept `orgId`, `org_id`, `userId`, or `user_id`.
5. **R5 — Secrets isolated to `src/auth.ts`:**
   - Only `src/auth.ts` reads `BETTER_AUTH_SECRET` from `env`.
6. **R6 — No deprecated MCP v1 SDK or `McpAgent`:**
   - Use `@modelcontextprotocol/server` (v2) and stateless `createMcpHandler` only. Never import `@modelcontextprotocol/sdk` or `McpAgent`.
7. **R7 — Layering: domain modules never import `src/index.ts`:**
   - `src/index.ts` is the composition root; importing it from helpers creates cycles and breaks isolation.
8. **R8 — Structured observability without raw secrets:**
   - Tool call logs flow through `src/observability.ts` (`instrumentMcpTools`), emitting metadata only (never raw tool arguments, access tokens, DSNs, or database rows).

## What Automated Checks Cannot Catch

`scripts/check-architecture.sh` uses static text searches. It **cannot** catch:
- Logic bugs inside an allowed file (for example a missing `WHERE org_id = $1` clause inside `src/sales.ts` — `npm run test:queries` and RLS tests cover that).
- Dynamic imports (`await import("p" + "g")`) or obfuscated property access.
- Whether a tool description actually leads the model to pick the right tool (`npm run evals` covers that).
- Whether rendered widgets display accurate figures in real browsers (`VERIFICATION.md` levels 3 and 4 cover that).
