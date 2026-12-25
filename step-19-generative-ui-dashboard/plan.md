# Production Deployment Plan (`learn-mcp-step-18`)

- **Environments (`cloudflare.config.ts` modes):**
  - Default (`learn-mcp-step-18`), `staging` (`learn-mcp-step-18-staging`), and `production` (`learn-mcp-step-18-prod`).
  - Bindings in each mode: `AUTH_DB` (D1), `SETTINGS_KV` (KV), `HYPERDRIVE` (Neon), `AI`, `UserState` (Durable Object), `ORDER_IMPORTS_QUEUE`, `SALES_REPORT_WORKFLOW`, and `BETTER_AUTH_SECRET` (Worker secret).
- **CI/CD Gate (`.github/workflows/step-18-cd.yml`):**
  - Every push runs `typecheck`, `test:queries`, `scripts/check-architecture.sh`, `vitest run test`, `run-retrieval.ts`, and `cf build`.
  - Merges to `main` deploy the prebuilt artifact to staging (`cf deploy --prebuilt --mode staging`), run evals, and wait for manual approval before `cf deploy --prebuilt --mode production`.
- **Safe Rollback:**
  - Use `npx cf rollback --worker learn-mcp-step-18` (or Cloudflare Dashboard Deployments) to revert immediately to the previous version if error rates or latencies spike.
