# Step 14 Notes — Long-Running Work with Tasks

## What was built

- **MCP Tasks extension (`src/tasks.ts`, `src/index.ts`):**
  - Exposed `generate_sales_report` as a task-based tool backed by `GenerateSalesReportWorkflow` (`generate_sales_report_step_14` in `cloudflare.config.ts`).
  - Added `getMcpTask`, `cancelMcpTask`, and `updateMcpTask` with strict company (`org_id`) ownership checks, Workflow termination on cancel, and `input_required` confirmation for reports covering > 12 months (re-checking D1 membership when the answer arrives).
  - Kept `start_sales_report`, `get_report_status`, and `approve_report` from step 13 as the fallback for clients without Tasks support.
- **TaskStatus widget (`widgets/task-status.tsx`, `scripts/build-widgets.mjs`):**
  - Built `TASK_STATUS_HTML` (`ui://stockroom/task-status.html`) with CSP metadata and linked it to `generate_sales_report`.

## Test and verification status

- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards).
- [x] `npx.cmd vitest run test` passed (2 test files, 16 tests including 28 tools and 4 `ui://` widgets).
- [x] `npm.cmd run test:tenancy` passed against live Neon `shared` & `dedicated` DBs as `app_connector` (`NOBYPASSRLS`).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`10/10` + `2/2`).
- [x] Deployed to `https://learn-mcp-step-14.nainhas080.workers.dev` (Version ID `9651d29a-cc0f-49c9-9719-365b26206e86`).
- [x] Live `/health` endpoint verified (`{"ok":true,"service":"learn-mcp-step-14"}`).
- [x] Tested in claude.ai / Claude Desktop (`claude.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png`, `chatgpt-2.png` saved).

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-14.nainhas080.workers.dev/mcp`
  - `generate_sales_report`, `get_report_status`, & `approve_report` (`claude.png`): started `RPT-2026-C747C507`, reached `awaiting_approval`, approved, and confirmed `published`.
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-14.nainhas080.workers.dev/mcp`
  - `generate_sales_report` (`chatgpt.png`, `chatgpt-2.png`): created task `RPT-2026-15B3E32F` (`working`).

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- What I learned: Is step mein long-running tasks ko manage karne aur unki progress handle karne ka idea mila he mujhe is me.

- What was hard and how I got past it: Tasks ka flow samajhne mein thora time laga, phir code ko parts mein dekh kar practice ki to agya ye bi.

- What I will learn next on my own: Main different tasks ko real projects mein use karne ki practice karna chahta hoon alag alag tarike se.
