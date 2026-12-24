https://learn-mcp-step-17.nainhas080.workers.dev/mcp

# Step 17 Notes — Testing, Evals and Observability

## Test Plan

| Area | Unit / Static | Integration / Cross-Tenant | Eval / Browser / Oracle |
| --- | --- | --- | --- |
| Auth, OAuth & tenant context | `test/index.test.ts`, `R4` in `check-architecture.sh` | `/mcp` 401/403 checks, two-user signup/token isolation | Oracle `O08`, `O09` |
| Sales tools, 3NF DB & RLS | `test/index.test.ts`, `npm run test:queries` | `test/tenancy/tenancy.test.ts`, `db/test-tenancy.ts` | Evals `E01`–`E12`, Oracle `O01`–`O06` |
| Semantic search & playbooks | `evals/run-retrieval.ts --test-embedder` | Company-scoped retrieval & abstention tests | Evals `E19`–`E22`, Oracle `O07` |
| MCP Apps widgets | Build check (`npm run build:widgets`), `R2` check | Resource URI & CSP metadata assertions | Manual pass + browser screenshots (`verification/browser/`) |
| Durable Objects, Queues, Workflows, Tasks, Events | `test/security.test.ts`, `test/observability.test.ts` | Rate limit, draft isolation, trace propagation spans | Evals `E23`–`E30` |
| Security & observability | `test/security.test.ts`, `test/observability.test.ts` | Redaction & PII-free tool logs | Live `cf observability tail` / `cf o11y telemetry query` |

## What Was Built

- **Structured Observability (`src/observability.ts`, `OBSERVABILITY.md`):**
  - Wrapped every MCP tool via `instrumentMcpTools()` in `src/index.ts` to emit structured JSON `mcp.tool_call` logs (`traceId`, `requestId`, `orgId`, `userId`, `tool`, `outcome`, `durationMs`, `errorType`) without arguments, tokens, or row data.
  - Added `withSpan()` and `traceId` propagation across `src/db.ts` (Hyperdrive transactions), `src/imports.ts` (Cloudflare Queues), and `src/sales-report-workflow.ts` (Cloudflare Workflows).
- **Architecture Governance (`ARCHITECTURE.md`, `scripts/check-architecture.sh`):**
  - Documented hard boundaries `R1`–`R8` and enforced `R1`–`R7` in CI (fail-closed if folders/grep fail, with top comment stating what static search cannot catch).
- **Eval Set (`evals/prompts.json`, `evals/run-evals.ts`, `evals/results.md`):**
  - Created 30 realistic sales manager and staff prompts with expected tool, arguments, and widget.
  - Implemented `npm run evals` (Part 1 choice-only via `tools/list` + Claude API, Part 2 live read-only MCP connector run, plus `--validate-only` for CI).
- **CI Workflow (`.github/workflows/step-17-ci.yml`):**
  - Runs `scripts/check-architecture.sh`, `npm run typecheck`, `npm run test:queries`, `npx vitest run test`, `evals/run-retrieval.ts --test-embedder`, and `evals/run-evals.ts --validate-only` on every push.
- **Verification Package (`VERIFICATION.md`, `verification/oracle.md`, `verification/check-oracle.ts`):**
  - Added four-level verification template and live oracle comparison script (no oracle answers pre-computed).

## Deliberate Architecture Check Failure Test

Paste the exact output printed by `bash scripts/check-architecture.sh` after temporarily adding a direct `import { Client } from "pg"` to a tool module (and reverting it):

```text
ARCH-FAIL [R1-pg-runtime-import]: Runtime import from 'pg' is only allowed in src/db.ts.
  -> src/events.ts:1:import { Client } from "pg";

Architecture check FAILED with 1 violation(s).
```

After reverting the temporary import:

```text
Architecture check PASSED (R1-R7 verified across src/ and widgets/).
```

## Manual Steps Still Needed

- [x] Deployed to `https://learn-mcp-step-17.nainhas080.workers.dev` (Version ID `9a46ba27-864c-4949-bfee-2c2c1891d7ae`) with fresh `BETTER_AUTH_SECRET`, new `UserState` Durable Object, and separate `generate_sales_report_step_17` Workflow. Reused existing `learn-mcp-step-11-auth` D1, `learn-mcp-step-11-cache` KV, `learn-mcp-step-11-shared` Hyperdrive (free plan at `10/10` Hyperdrive configs), and `learn-mcp-step-12-order-imports` Queue (producer-only, matching steps 13–16).
- [x] Live `/health` verified (`{"ok":true,"service":"learn-mcp-step-17"}`).
- [ ] Run `npx cf observability tail --worker learn-mcp-step-17` while calling tools from Claude & ChatGPT, and save a trace/CI/eval screenshot.
- [ ] Run `npm run evals` (or complete the full manual 30-prompt pass in claude.ai/Claude Desktop and ChatGPT in `evals/results.md` if you have no Anthropic API credits, noting the reason here).
- [ ] Compute oracle answers yourself in `verification/oracle.md`, create `verification/oracle.cases.json`, run `npm run verify:oracle`, and capture browser widget screenshots in `verification/browser/`.
- [ ] Save `claude.png` and `chatgpt.png` in `step-17-testing-and-observability/`.
- [ ] Complete `VERIFICATION.md` with the final commit hash, CI link, browser findings, and oracle results.
- [ ] Commit, tag `step-17-done`, and push in GitHub Desktop.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

<!-- Replace with three lines in your own words: what you learned, what was hard and how you got past it, and what you will learn next on your own. -->
