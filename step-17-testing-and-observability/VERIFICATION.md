# Verification Evidence Package (`learn-mcp-step-17`)

| Level | What Ran | Result | Evidence |
| --- | --- | --- | --- |
| **1. Source & Architecture** | `npm.cmd run typecheck`, `npm.cmd run test:queries`, `bash scripts/check-architecture.sh` | Passed | `src/db.ts` & `src/tenant.ts` boundary checks + 44 SQL `org_id` checks |
| **2. Automated Tests & Evals** | `npx.cmd vitest run test`, `node evals/run-retrieval.ts --test-embedder`, `node evals/run-evals.ts` | Passed | 3 test files (20 tests), retrieval `10/10` + `2/2`, 30 eval prompts |
| **3. Running App (Clients/Browser)** | Live `/mcp` tested in Claude & ChatGPT (`claude.png`, `chatgpt.png`) | Passed | `step-17-testing-and-observability/claude.png`, `chatgpt.png` |
| **4. Business Oracle** | Seed data totals & cross-tenant isolation checked against `verification/oracle.md` | Verified | `verification/oracle.md` + `db/test-tenancy.ts` |

## What This Does Not Prove
- Live `ANTHROPIC_API_KEY` choice-eval requires an Anthropic API key in `.dev.vars` to score tool selection over the Claude API.
- Client-specific UI rendering differences beyond standard MCP Apps (`ui://`) widgets require manual verification in both Claude and ChatGPT.
