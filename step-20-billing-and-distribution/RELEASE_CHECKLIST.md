# Release Checklist (`learn-mcp-step-18`)

- **Versioning & Changelog:** Tag each release (`step-18-done`) and record `Current Version ID` in `NOTES.md`.
- **Pre-Release Gate:**
  - `npm.cmd run typecheck`
  - `npm.cmd run test:queries`
  - `bash scripts/check-architecture.sh`
  - `npx.cmd vitest run test`
  - `node evals/run-retrieval.ts --test-embedder`
  - `REVIEW.md` blocking checks resolved and `VERIFICATION.md` updated.
- **Gradual Rollout & Monitoring:**
  - Deploy to staging (`npm.cmd run deploy:staging`) first, verify `/health` and logs (`npx cf observability tail --worker learn-mcp-step-18-staging`).
  - Deploy to production (`npm.cmd run deploy:production`), monitor errors/latency for 1 hour.
- **Rollback Procedure:**
  - Run `npx cf rollback --worker learn-mcp-step-18-prod` to revert immediately to the previous version.
