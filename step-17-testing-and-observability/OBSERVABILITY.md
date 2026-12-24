# Observability Guide (`learn-mcp-step-17`)

Where to look when something breaks in production, staging, or local dev.

## What Is Instrumented

Every request, MCP tool call, DB transaction, Queue batch, and Workflow step emits single-line structured JSON logs through [src/observability.ts](./src/observability.ts):

| Event | Component | Key fields |
| --- | --- | --- |
| `mcp.tool_call` | `mcp_tool` | `ts`, `service`, `level`, `traceId`, `requestId`, `orgId`, `userId`, `tool`, `outcome` (`ok`/`error`), `durationMs`, `errorType` |
| `span.db` / `span.db.error` | `db` | `traceId`, `spanId`, `parentSpanId`, `requestId`, `orgId`, `operation` (`tenant_transaction`), `durationMs`, `meta.binding` (`HYPERDRIVE`/`HYPERDRIVE_ENTERPRISE`) |
| `span.queue` / `span.queue.error` | `queue` | `traceId`, `spanId`, `requestId`, `orgId`, `operation` (`enqueue_order_import_batches`/`consume_order_import_batch`), `meta.importId` |
| `span.workflow` / `span.workflow.error` | `workflow` | `traceId`, `spanId`, `requestId`, `orgId`, `operation` (`sales_report.create`/`sales_report.init`), `meta.runId` |
| `tenant.resolve_error` | `mcp_tool` | `errorType`, sanitized `errorMessage` |

**Privacy / Security guarantee:** Logs never contain raw tool arguments, returned database rows, OAuth bearer tokens, Hyperdrive/Neon connection strings, or API keys. `sanitizeLogString()` redacts `Bearer ...`, `postgres://...`, `sk-ant-...`, and `sk-...` tokens automatically.

## Trace Propagation Across Services

1. `/mcp` generates a `traceId` (16 random bytes hex) and `requestId` (UUID) inside `resolveTenantContext()`.
2. `withTenantDatabase()` creates a child span (`span.db`) carrying the same `traceId` and `requestId`.
3. `bulk_import_orders` includes `traceId` in every `OrderImportBatchMessage` sent to `ORDER_IMPORTS_QUEUE`. The consumer reads `payload.traceId` so queue processing logs link straight back to the originating tool call.
4. `start_sales_report` includes `traceId` in `SalesReportWorkflowParams`. Each workflow step logs with the same `traceId`.

## Quick Diagnostic Commands (`cf` CLI)

### 1. Live tail while testing in Claude / ChatGPT

```bash
npx cf observability tail --worker learn-mcp-step-17
```

Filter to a single tool or error in PowerShell:

```powershell
npx cf observability tail --worker learn-mcp-step-17 | Select-String "mcp.tool_call|error"
```

### 2. Query historical logs & traces (`cf o11y`)

```bash
# Recent errors across the Worker
npx cf o11y telemetry query --worker learn-mcp-step-17 --limit 50

# Follow one request by traceId or requestId (replace <id>)
npx cf o11y telemetry query --worker learn-mcp-step-17 --filter "traceId == '<id>'"
```

### 3. Cloudflare Dashboard — Metrics & Traces

In **Cloudflare Dashboard → Workers & Pages → `learn-mcp-step-17`**:
- **Metrics:** Requests/sec, error rate (4xx/5xx), CPU time (p50/p95/p99), wall time.
- **Logs / Observability:** Filter JSON fields (`orgId`, `tool`, `outcome`, `errorType`, `durationMs`).
- **Queues:** `learn-mcp-step-17-order-imports` queue depth, retries, and DLQ (`learn-mcp-step-17-order-imports-dlq`).
- **Workflows:** `generate_sales_report_step_17` instance status and waiting approval events.

## Triage Runbook

| Symptom | Where to look first | Likely cause |
| --- | --- | --- |
| Tool returns error, user sees generic message | Filter `event == "mcp.tool_call"` and `outcome == "error"` → check `errorType` | `ForbiddenError` (role/membership), `NotFoundError`, `RateLimitError` (20 writes/min DO limit), or `DatabaseError` |
| Slow tool call (> 3s) | Compare `mcp.tool_call.durationMs` with child `span.db.durationMs` | Cold Neon branch waking up, missing Hyperdrive config, or unindexed query |
| Bulk import stuck in `queued` | Search `traceId` for `span.queue` (`enqueue_*` vs `consume_*`) | Queue consumer error, removed/demoted user (`status = 'refused'`), or message moved to DLQ |
| Report stuck in `awaiting_approval` | Check `generate_sales_report_step_17` workflow instance | Waiting on `approve_report` from an `admin` or `owner` |
| Cross-tenant report / leak suspicion | Search `orgId` on `mcp.tool_call` + `span.db`; verify `npm run test:tenancy` & `npm run test:queries` | Stop and follow rotation/incident steps in `SECURITY.md` |
