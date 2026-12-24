https://learn-mcp-step-17.nainhas080.workers.dev/mcp

# Step 17 Notes — Testing, Evals and Observability

## What was built

- **Observability & Spans (`src/observability.ts`, `OBSERVABILITY.md`):**
  - Added structured JSON tool call logging (`logStructuredToolCall`: `ts`, `requestId`, `orgId`, `userId`, `tool`, `outcome`, `durationMs`, `errorType` — zero secrets or PII) and custom spans (`withSpan`).
  - Documented Cloudflare Workers Logs, telemetry queries, and Workflow/Queue diagnostics in `OBSERVABILITY.md`.
- **Evals (`evals/prompts.json`, `evals/run-evals.ts`):**
  - Added 30 realistic sales manager and staff prompts with expected tools and `ui://` widgets, plus `npm run evals`.
- **Architecture Boundaries & CI (`ARCHITECTURE.md`, `scripts/check-architecture.sh`, `.github/workflows/step-17-ci.yml`):**
  - Documented 5 architectural boundaries (single DB/tenant transaction module `src/db.ts`, single tenant key/DO helper `src/tenant.ts`, no `orgId`/`userId` tool inputs, isolated `widgets/`, centralized secrets).
  - Enforced via `scripts/check-architecture.sh` and GitHub Actions CI on every push.
- **Verification Evidence (`VERIFICATION.md`, `verification/oracle.md`):**
  - Documented the 4-level verification matrix and 10-question business oracle for seeded Neon data.

## Test and verification status

- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards).
- [x] `npx.cmd vitest run test` passed (4 test files, 23 tests including `test/observability.test.ts` and `test/security.test.ts`).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`10/10` + `2/2`).
- [x] `npm.cmd run evals` passed (30/30 eval prompts validated; live Claude API run optional with `ANTHROPIC_API_KEY`).
- [x] Deployed to `https://learn-mcp-step-17.nainhas080.workers.dev` (Version ID `f1d1053f-09d4-4cf4-9ebe-ae8e51bf03de`).
- [x] Live `/health` endpoint verified (`{"ok":true,"service":"learn-mcp-step-17"}`).
- [x] Tested in claude.ai / Claude Desktop (`claude.png`, `claude-2.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png`, `chatgpt-connector.png` saved).

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-17.nainhas080.workers.dev/mcp`
  - `list_orders`, `get_sales_summary`, & `open_order_form` (`claude.png`, `claude-2.png`): rendered all 3 `ui://` widgets in `alpha17's Workspace`.
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-17.nainhas080.workers.dev/mcp` (`chatgpt-connector.png`, connected as `beta17@test.com` / `hack--17`).
  - `list_orders` & `get_sales_summary` (`chatgpt.png`): rendered both `List Orders Table` and `Sales Summary Chart` widgets.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- What I learned: Maine seekha ke system ko test kaise karte hain, results check karte hain aur errors ko identify karte hain.
- What was hard and how I got past it: Shuru mein testing aur evaluation ko samajhna thora mushkil tha, lekin step by step check karne se cheezein clear hoti gayin.
- What I will learn next on my own: Ab main seekhna chahta hoon ke AI application ko monitor kaise karte hain aur problems aane par uski performance kaise improve karte hain.