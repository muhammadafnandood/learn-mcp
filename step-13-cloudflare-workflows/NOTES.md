# Step 13 Notes — Durable Jobs with Cloudflare Workflows

## What was built

- **Cloudflare Workflow (`src/sales-report-workflow.ts`, `cloudflare.config.ts`):**
  - Defined `GenerateSalesReportWorkflow` (`exports.workflow({ name: "generate_sales_report" })`) and bound `SALES_REPORT_WORKFLOW` (`bindings.workflow`).
  - Split the job into named durable steps:
    1. `init-report-record`: idempotent `INSERT ... ON CONFLICT (run_id) DO NOTHING` into `sales_reports`.
    2. `fetch-and-compute-sales`: reads a year of orders from Neon in 500-row pages via `withTenantDatabase` and aggregates totals by month, product, and customer.
    3. `save-draft-report`: saves the computed summary and sets status to `awaiting_approval`.
    4. `wait-for-admin-approval`: pauses with `step.waitForEvent("wait-for-admin-approval", { type: "report-approval", timeout: "7 days" })` using zero CPU while waiting.
    5. `publish-report`: re-checks in D1 (`AUTH_DB`) that both the run starter and the approver still hold valid roles, then publishes or marks the run `refused`.
- **Neon migration (`db/migrations/010_sales_reports.sql`):**
  - Added `sales_reports` table with `FORCE ROW LEVEL SECURITY` (`org_id = current_setting('app.tenant_id', true)`).
- **MCP tools (`src/index.ts`):**
  - `start_sales_report`: starts a `GenerateSalesReportWorkflow` instance with the step 7 tenant envelope and returns `runId` immediately.
  - `get_report_status`: returns `status`, `currentStep`, totals, summary, and `refusedReason` scoped to the signed-in company.
  - `approve_report`: admin-only tool that sends the `report-approval` event to the waiting Workflow instance.

## Test and verification status

- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards).
- [x] `npx.cmd vitest run test` passed (2 test files, 16 tests including 27 tools).
- [x] `npm.cmd run test:tenancy` passed against live Neon `shared` & `dedicated` DBs as `app_connector` (`NOBYPASSRLS`).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`10/10` + `2/2`).
- [x] Deployed to `https://learn-mcp-step-13.nainhas080.workers.dev` (Version ID `69e30d50-64ba-4c97-85bc-332623d2f5af`).
- [x] Live `/health` endpoint verified (`{"ok":true,"service":"learn-mcp-step-13"}`).
- [x] Tested in claude.ai / Claude Desktop (`claude.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png` saved).

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-13.nainhas080.workers.dev/mcp`
  - `start_sales_report`, `get_report_status`, & `approve_report` (`claude.png`): started `RPT-2026-CC87B3CB`, reached `awaiting_approval`, approved, and confirmed `published`.
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-13.nainhas080.workers.dev/mcp`
  - `start_sales_report` & `get_report_status` (`chatgpt.png`): started `RPT-2026-F4D681C2` and reached `awaiting_approval`.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- What I learned: Is step mein mujhe pata chala ke Workflows se long-running tasks ko step by step handle kiya ja sakta hai.

- What was hard and how I got past it: Workflow ka flow pehle confusing laga, is liye maine code ko dhyan se dekha aur har part ko alag samjha.

- What I will learn next on my own: Ab main koshish karunga ke apne kisi project mein Workflows use karke dekhoon.