# Observability Guide (`learn-mcp-step-17`)

## 1. Structured Logs
Every MCP tool call and request emits structured JSON logs via `src/observability.ts` (`logStructuredEvent`) containing:
- `ts`, `requestId`, `orgId`, `userId`, `tool`, `outcome` (`allowed` | `denied` | `error`), `durationMs`, and `errorType` (when applicable).
- **Never logged:** OAuth bearer tokens, `BETTER_AUTH_SECRET`, database URLs, or full customer personal data.

## 2. Custom Spans & Tracing
- Database queries, Queue producers/consumers, and Workflow steps are wrapped with `withSpan(name, attributes, fn)` in `src/observability.ts`, recording timing and status per span.

## 3. Where to Look When Something Breaks
- **Live Worker logs:**
  ```powershell
  npx cf observability tail --worker learn-mcp-step-17
  ```
- **Telemetry & metrics query:**
  ```powershell
  npx cf o11y telemetry query --worker learn-mcp-step-17
  ```
- **Workflow run history:**
  ```powershell
  npx cf workflows instances list --workflow-name generate_sales_report_step_17
  ```
- **Queue backlog & DLQ:**
  ```powershell
  npx cf queues metrics get --queue-name learn-mcp-step-12-order-imports
  ```
