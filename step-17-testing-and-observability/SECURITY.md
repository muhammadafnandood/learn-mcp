# Threat Model & Security Hardening (`learn-mcp-step-16`)

## 1. Assets to Protect
- **Tenant business data (Neon Postgres):** orders, line items, customers, products, sales reports, company settings, playbooks, policy documents, and event outbox rows.
- **Identity & auth state (Cloudflare D1 & Better Auth):** user accounts, organization memberships, roles (`admin` / `member`), OAuth tokens, and signing secrets (`BETTER_AUTH_SECRET`).
- **Per-user & background state:** `UserState` Durable Objects (`org:<orgId>:user:<userId>`), Cloudflare Queues messages, and Cloudflare Workflow instances (`GenerateSalesReportWorkflow`).
- **Secrets & credentials:** `BETTER_AUTH_SECRET`, `DATABASE_URL`, `DEDICATED_DATABASE_URL`, and Hyperdrive connection strings.

## 2. Attackers & Entry Points
- **Attackers:** Unauthenticated callers, authenticated users from another company (`orgB`), demoted/removed members with stale tokens or mid-run jobs, malicious data/CSV uploaders (prompt injection), and compromised downstream clients replaying tokens or confirmation state.
- **Entry points:** `/mcp` JSON-RPC endpoint, OAuth endpoints (`/authorize`, `/token`, `/register`), `bulk_import_orders` CSV text, `create_order` / `add_policy_document` / `update_company_playbook`, `remove_member` / destructive actions, queue consumers, Workflow steps, and MCP App `ui://` widgets.

## 3. Ranked Risks, Mitigations & Verification

| Rank | Risk | Mitigation | Proof / Test |
| --- | --- | --- | --- |
| 1 | **Cross-tenant data access** (guessed `orderId`, `runId`, `importId`, or `orgId` override) | No `orgId`/`userId` inputs on tool schemas; `withTenantDatabase` sets `app.tenant_id` per transaction + `FORCE ROW LEVEL SECURITY` + `NOBYPASSRLS` role; explicit `org_id` filter audit (`test:queries`). | `test/tenancy/tenancy.test.ts` + `npm run test:queries` |
| 2 | **Wrong-audience or expired OAuth token replay** | `requireMcpAuth` verifies `iss`, `aud` (this server's `/mcp` resource URL), and `exp` on every request; user tokens are never passed through to downstream services. | `test/index.test.ts` + `test/security.test.ts` (wrong-audience / expired token refused with `401`) |
| 3 | **Stale authority in background jobs / mid-run** | `queue()` consumer, Workflow `publish-report` step, and `tasks/update` re-check live D1 `member` table for membership and role right before consequential writes. | `test/security.test.ts` (removed/demoted member refused) |
| 4 | **Unconfirmed or replayed destructive actions** | Destructive tools (`remove_member`) require HMAC-SHA256 sealed confirmation state (`sealConfirmationState` / `verifyConfirmationState` using `BETTER_AUTH_SECRET`) bound to `(orgId, userId, tool, args, exp)` with constant-time verification and 5-minute TTL. | `test/security.test.ts` (missing, tampered, expired, cross-company, and cross-argument confirmations refused) |
| 5 | **Prompt injection via untrusted data** (CSV imports, customer/product names, playbooks) | Imported/stored text is framed as untrusted quoted data (`wrapUntrustedData`) and escaped (`escapeHtml`) before widget rendering; server enforces role checks independently of model behavior. | `test/security.test.ts` (injected instruction in customer/product name cannot trigger a write) |
| 6 | **Abuse & cost exhaustion** | Strict Zod size/range validation, `UserState` Durable Object 20/min write rate limit, and `isSafeWebhookUrl` (HTTPS only, blocks private/localhost IPs). | `test/index.test.ts` (rate limit & SSRF checks) |
| 7 | **Secret leakage & missing audit trail** | Secrets kept in Worker secrets (`.dev.vars` gitignored); `logAuditEvent` logs `(requestId, orgId, userId, tool, outcome, durationMs)` with zero secrets or customer PII. | `test/security.test.ts` (secret redaction & audit log schema) |

## 4. Secret Rotation Runbook
1. Generate a new `BETTER_AUTH_SECRET` (`openssl rand -hex 32`).
2. Update the Worker secret via `npx cf workers secrets update --worker learn-mcp-step-16 --type secret_text`.
3. Rotate Neon `app_connector` password in Neon Console, update Hyperdrive config, and redeploy.
