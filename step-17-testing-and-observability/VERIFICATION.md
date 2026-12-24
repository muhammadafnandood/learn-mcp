# Verification: `learn-mcp-step-17`, 2026-12-24, commit `<pending>`

> Evidence package following [docs/agentic-app-verification.md](../docs/agentic-app-verification.md). Update the commit hash, CI run link, browser results, and oracle results before tagging `step-17-done`.

| Level | What ran | Result | Evidence |
| --- | --- | --- | --- |
| 1. Source code | `npm run typecheck` (`build:widgets && cf workers types && tsc`), `bash scripts/check-architecture.sh` (plus deliberate `pg` import failure test) | PASS (exit 0); deliberate `pg` import caught (`EXIT=1`) | Local run + `.github/workflows/step-17-ci.yml` + [NOTES.md](./NOTES.md) |
| 2. Automated tests | Vitest in Workers runtime (`4` files, `26` tests incl. observability, security, tenancy), `db/check-queries.ts` (`44` SQL queries), retrieval eval (`10/10` + `2/2`), 30-prompt eval dataset validation (`30` prompts) | PASS (`26/26` tests, `44` SQL queries, `10/10` retrieval, `30` eval prompts valid); live API/manual eval run pending | Local run + [evals/results.md](./evals/results.md) |
| 3. Browser | `<!-- Chosen driver: Claude in Chrome | chrome-devtools-mcp | Playwright -->` on deployed server as two test users | Pending manual sign-in & browser pass | `verification/browser/*.png` |
| 4. Domain | 10 oracle cases in [verification/oracle.md](./verification/oracle.md) | Pending learner-computed oracle answers | `verification/oracle.md`, `npm run verify:oracle` |

## What failed and what I changed

- Live deployment verified at `https://learn-mcp-step-17.nainhas080.workers.dev` (Version ID `9a46ba27-864c-4949-bfee-2c2c1891d7ae`, `/health` OK).
- Record every mismatch found by the architecture check (deliberate `pg` import test — caught `R1-pg-runtime-import` in `src/events.ts`), evals, browser verification, and oracle comparison — plus what you changed to fix it.

## What this does not prove

- Automated CI tests run with `remoteBindings: false` and `USE_TEST_EMBEDDER=1`; live Hyperdrive, Neon RLS, Queues, Workflows, and Workers AI embeddings must be verified against the deployed Worker.
- API evals verify tool choice only, not widget rendering or confirmation dialogs across Claude and ChatGPT.
- Browser checks cover test-company seed volumes, not production traffic or load.
