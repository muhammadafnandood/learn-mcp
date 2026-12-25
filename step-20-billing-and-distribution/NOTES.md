https://learn-mcp-step-20.nainhas080.workers.dev/mcp

# Step 20 Notes — Billing and Distribution

## What was built

- **Billing Plans & Neon Schema (`db/migrations/012_billing.sql`, `src/billing.ts`):**
  - Added `company_plans` (`free`: 100/mo, `pro`: 2000/mo, `team`: 10000/mo) with `FORCE ROW LEVEL SECURITY` (`org_id = current_setting('app.tenant_id', true)`), plus `stripe_checkout_sessions` and `stripe_webhook_events` for idempotent, out-of-order-safe Stripe webhook handling.
  - Added `CompanyUsage` Durable Object (`org:<orgId>`) for atomic per-company monthly usage counting, `verifyStripeWebhookSignature` (HMAC-SHA256), and `/stripe/webhook` endpoint.
- **Plan Tool, Widget & Distribution (`src/index.ts`, `widgets/my-plan.tsx`, `DISTRIBUTION.md`):**
  - Added `get_my_plan` and `MyPlan` widget (`ui://stockroom/my-plan.html`) showing usage and external Stripe Checkout link (never inside the chat), plus `LISTING_HIDE_UPGRADE_LINKS` support for ChatGPT Plugin Guidelines Section 5.1 compliance.
  - Prepared `DISTRIBUTION.md` with Claude Connectors Directory & ChatGPT Plugin submission checklists, privacy policy/terms draft, and reviewer test account plan.

## Test and verification status

- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards).
- [x] `npx.cmd vitest run test` passed (5 test files, 25 tests including `test/billing.test.ts`).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`10/10` + `2/2`).
- [x] Deployed to `https://learn-mcp-step-20.nainhas080.workers.dev` (Version ID `4c4a516a-f40f-4e3b-912f-f0425d88c662`).
- [x] Live `/health` endpoint verified (`{"ok":true,"service":"learn-mcp-step-20"}`).
- [x] Tested in claude.ai / Claude Desktop (`claude.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png` saved).

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-20.nainhas080.workers.dev/mcp`
  - `get_my_plan` (`claude.png`): returned `Get My Plan & Usage` widget and external Stripe Checkout upgrade link.
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-20.nainhas080.workers.dev/mcp`
  - `get_my_plan` (`chatgpt.png`): returned `Free` plan (`100` monthly limit, `0` used this month).

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- What I learned: Is step me mujhe billing aur distribution ka workflow samajhne ka mauqa mila, aur dekha ke system me in cheezon ko kaise manage kiya jata he.

- What was hard and how I got past it: Billing ke different parts ko samajhna thora hard tha, isliye mene files aur code ko dobara check kiya fir samajh aya .


- What I will learn next on my own: Me payment handling aur billing system ko real projects me implement karna seekhna chahta ho.