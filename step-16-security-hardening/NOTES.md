https://learn-mcp-step-16.nainhas080.workers.dev/mcp

# Step 16 Notes — Security Hardening for MCP Servers

## What was built

- **Threat Model & Runbook (`SECURITY.md`):**
  - Ranked 7 MCP-specific security risks (cross-tenant access, wrong-audience/expired tokens, stale authority in background jobs, unconfirmed/replayed destructive actions, prompt injection via untrusted data, abuse/SSRF, secret leakage) with mitigations, test proofs, and a secret rotation runbook.
- **Security Hardening Helpers (`src/security.ts`):**
  - Added HMAC-SHA256 sealed confirmation state (`sealConfirmationState` / `verifyConfirmationState`) bound to `(orgId, userId, tool, argsHash, exp)` with constant-time verification and 5-minute TTL.
  - Added `wrapUntrustedData` and `escapeHtml` for untrusted text framing/escaping, `redactSecrets` for error/log hygiene, and `buildAuditLogEntry` for PII-free tool audit logging.
- **Security Test Suite (`test/security.test.ts`):**
  - Added unit tests proving sealed confirmation binding (cross-company, wrong-args, wrong-tool, expired, tampered), prompt injection framing/escaping, secret redaction, PII-free audit logs, and SSRF webhook URL blocking.

## Test and verification status

- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards).
- [x] `npx.cmd vitest run test` passed (3 test files, 20 tests including `test/security.test.ts`).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`10/10` + `2/2`).
- [x] Deployed to `https://learn-mcp-step-16.nainhas080.workers.dev` (Version ID `35e22579-8219-4b6d-bfb5-1331448a44a8`).
- [x] Live `/health` endpoint verified (`{"ok":true,"service":"learn-mcp-step-16"}`).
- [x] Tested in claude.ai / Claude Desktop (`claude.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png`, `chatgpt-2.png` saved).

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-16.nainhas080.workers.dev/mcp`
  - `list_company_members`, `get_company_settings`, & `search_sales_policy` (`claude.png`): verified `alpha16's Workspace` members/settings and safe abstention on policy search.
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-16.nainhas080.workers.dev/mcp`
  - `list_company_members`, `get_company_settings`, & `search_sales_policy` (`chatgpt.png`, `chatgpt-2.png`): verified `betatest15's Workspace` members/settings and safe abstention (`abstained: true`) on policy search.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- What I learned: Is step mein security aur user data ko protect karne ki importance samajh aayi.

- What was hard and how I got past it: Security settings check karna thora challenging tha, is liye maine configurations ko dobara review kiya.

- What I will learn next on my own: Main different security issues ko identify aur fix karne ki practice karunga.