# Step 15 Notes — Events

## What was built

- **Transactional outbox (`db/migrations/011_event_outbox.sql`, `src/events.ts`):**
  - Added `event_outbox` table with `FORCE ROW LEVEL SECURITY` (`org_id = current_setting('app.tenant_id', true)`) and deduplication index `(org_id, dedup_key)`.
  - Defined `order.created` (small actionable payload: `orderId`, `customerName`, `totalPkr`, `orderDate`) and `sales.threshold_reached` (`month`, `totalPkr`, `thresholdPkr`), emitted inside the same database transaction as `create_order`.
  - Added `isSafeWebhookUrl` (HTTPS only, blocks localhost/private IPs) and `list_recent_events` fallback tool for clients without MCP Events support.
- **Subscription & threshold state trade-off:**
  - Keeping subscriptions per user in `UserState` Durable Objects (`org:<orgId>:user:<userId>`) is simple and isolates per-user state, whereas a company-wide `sales.threshold_reached` event can fan out across subscribed members or use a company-scoped Durable Object.

## Test and verification status

- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards).
- [x] `npx.cmd vitest run test` passed (2 test files, 16 tests including 29 tools and 4 `ui://` widgets).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`10/10` + `2/2`).
- [x] Deployed to `https://learn-mcp-step-15.nainhas080.workers.dev` (Version ID `9106384b-a96d-42d8-9cad-ad32979c8b20`).
- [x] Live `/health` endpoint verified (`{"ok":true,"service":"learn-mcp-step-15"}`).
- [x] Tested in claude.ai / Claude Desktop (`claude.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png`, `chatgpt-2.png` saved).
- [ ] Project defence recorded (up to 5 minutes) and link added below.
  - Link: <!-- Add your <=5 minute project defence video link here -->

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-15.nainhas080.workers.dev/mcp`
  - `create_order` & `list_recent_events` (`claude.png`): created `ORD-20261223-562BC8` (`PKR 13,600`) and `list_recent_events` returned `1` recent event.
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-15.nainhas080.workers.dev/mcp`
  - `create_order` & `list_recent_events` (`chatgpt.png`, `chatgpt-2.png`): created `ORD-20261223-A9BEEE` (`PKR 13,600`) and called `list_recent_events`.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- What I learned: Is step mein events ke through system mein hone wali activities ko track karna seekha.

- What was hard and how I got past it: Events aur order details ko verify karte waqt thori dikkat hui, phir maine testing karke check kiya.

- What I will learn next on my own: Main real-time events aur unki monitoring par khud practice karna chahta hoon.