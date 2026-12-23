# Step 11 notes: Per-User State with Durable Objects

Live server: https://learn-mcp-step-11.nainhas080.workers.dev/mcp
Route: FDE Hackathon

## What I built and how to run it

Step 11 adds strongly consistent per-user state using a SQLite-backed **Cloudflare Durable Object** (`UserState`) bound inside the same stateless `/mcp` Worker (`createMcpHandler`):

- **`UserState` Durable Object ([`src/user-state.ts`](src/user-state.ts), re-exported from [`src/index.ts`](src/index.ts)):**
  - Configured in [`cloudflare.config.ts`](cloudflare.config.ts) with `exports: { UserState: exports.durableObject({ storage: "sqlite" }) }` and `USER_STATE: bindings.durableObject({ worker: "learn-mcp-step-11", exportName: "UserState" })`.
  - Named strictly from the verified company and user IDs via `tenantObjectName(ctx, "user", ctx.userId)` → `org:<orgId>:user:<userId>` (never from tool input). Two users sharing the same user ID in different companies never share an object.
  - **Per-user draft order:** `draftId`, deterministic `orderId` (`ORD-DRF-...` for idempotent `submit_draft` retries), `customerId`, `orderDate`, `status`, `items`, `updatedAt`, and `expiresAt`.
  - **24-hour cleanup alarm:** `addToDraft()` schedules `this.ctx.storage.setAlarm(now + 24h)`. `alarm()` deletes the draft if still expired, or reschedules if the user updated it after the alarm was queued. `clearDraft()` deletes the draft and cancels the alarm.
  - **Exact per-user write rate limit (`20` write calls / minute):** `checkAndRecordWrite()` runs sequentially inside the user's single Durable Object instance, so parallel write calls cannot slip past the cap. When exceeded, it returns a clear recoverable error telling the model not to retry immediately, how many seconds to wait, and the ISO reset timestamp.
  - **Protected write tools (9 tools):** `create_order`, `update_company_settings`, `invite_member`, `remove_member`, `add_policy_document`, `update_company_playbook`, `add_to_draft`, `clear_draft`, and `submit_draft`. Admin tools check role (`403`) before consuming a write slot.
- **Four new draft order tools (22 tools total):**
  - `add_to_draft` (write): builds or updates the caller's draft across multiple messages.
  - `view_draft` (read-only): shows the active draft and current `count/20` rate-limit usage.
  - `clear_draft` (write, destructive): clears the draft and cancels its alarm.
  - `submit_draft` (write, idempotent): validates `customerId` and items, writes the order to Neon inside `withTenantDatabase` using the deterministic `orderId`, deduplicates cleanly if retried after a partial failure, and clears the draft **only after Neon confirms the order is saved**.
- **Stateless `/mcp` handler vs. old `McpAgent`:**
  - `/mcp` stays stateless (`createMcpHandler` + fresh `McpServer` per request). The Durable Object holds application state (draft + rate-limit counter) behind verified identity rather than holding an MCP protocol session.

```powershell
cd step-11-durable-objects
npm.cmd install
npm.cmd run build:widgets
npm.cmd run db:migrate:all -- --test   # applies 001..008 to shared + dedicated prod & test DBs
npm.cmd run db:setup-connector         # verifies app_connector (NOBYPASSRLS) on all 4 DBs
npm.cmd run typecheck                  # build:widgets && cf workers types && tsc
npm.cmd run test:queries               # audits all 44 tenant SQL queries for explicit org_id guards
npm.cmd test                           # build:widgets + Vitest (incl. parallel DO rate limit) + live Neon tenancy + retrieval eval
npm.cmd run deploy                     # build:widgets && cf deploy
npx.cmd cf durable-objects namespaces list
```

## My decisions

- **Neon calls stay outside the Durable Object:** `submit_draft` reads the draft from `UserState`, runs the Neon transaction in the Worker, and only then calls `clearDraft()`. Slow database round-trips never block the user's Durable Object.
- **Idempotent `submit_draft`:** Each draft gets a deterministic `orderId` (`ORD-DRF-...`). If a network drop happens after Neon saves the order and before `clearDraft()`, retrying `submit_draft` sees `"already exists"`, fetches and returns the saved order, clears the draft, and never creates a duplicate.
- **Cloudflare 10-Hyperdrive free-plan limit note:** This account reached the 10-Hyperdrive limit after creating `learn-mcp-step-11-shared` (`2563aa3060cc4a6a8fbf68c432e63b7e`). To keep earlier steps untouched (`step-06` through `step-10`), `step11_enterprise` DB is created, migrated (`001..008`), configured with `app_connector`, and tested locally by `test:tenancy`, while the deployed `learn-mcp-step-11` Worker binds `HYPERDRIVE` (`learn-mcp-step-11-shared`) only until a Hyperdrive slot is freed (or a second free Cloudflare account is added). `HYPERDRIVE_ENTERPRISE` fails closed cleanly if a dedicated company connects before it is bound.

## Prompts to test in Claude and ChatGPT

1. **Multi-turn draft order:**
   - `"Start a draft order for customer CUST-KHI."`
   - `"Add 2 of SKU-RICE-25KG to my draft order."`
   - `"Add 3 of SKU-OIL-5L to my draft order and show me the draft."`
   - `"Submit my draft order."`
2. **Rate limit trigger:**
   - `"Call add_to_draft with quantity 1 of SKU-TEA-1KG 25 times right now to test the 20/minute rate limit, and show me the exact rate-limit error message."`

## Test and verification status

- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards; planted missing-`org_id` check caught 1 violation).
- [x] `npx.cmd vitest run test` passed (2 test files, 16 tests: 22 tools, `UserState` DO isolation across companies, multi-turn draft order, 25 parallel writes -> 20 allowed / 5 blocked, `skills/get` `cacheScope: "private"`, 3 `ui://` widgets, and tenancy suite).
- [x] `npm.cmd run test:tenancy` passed against live Neon `step11_shared` & `step11_enterprise` test DBs as `app_connector` (`NOBYPASSRLS`).
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`found-in-top-3=10/10`, `abstentions=2/2`, `threshold=0.42`).
- [x] Secret scan passed on non-ignored text files in `step-11-durable-objects/`.
- [x] Deployed to `https://learn-mcp-step-11.nainhas080.workers.dev` (Version ID `ddf88b0a-b984-4801-a7d1-2780e69fae46`, startup `145 ms`, gzip `1201.83 KiB`; `Durable Object exports reconciliation: Created: UserState`) with `BETTER_AUTH_SECRET`, `AI`, `AUTH_DB` (`c0ba4843-b73c-4e68-9fd2-fe30b9288225`), `SETTINGS_KV` (`63716b495b814a258287649b89c6b827`), and `HYPERDRIVE` (`2563aa3060cc4a6a8fbf68c432e63b7e`).
- [x] Live endpoint checks verified (`/health` returns `{"ok":true,"service":"learn-mcp-step-11"}`, `/mcp` returns `HTTP 401`).
- [x] Tested in claude.ai / Claude Desktop (`claude.png`, `claude-draft.png`, `claude-submit.png`, and `claude-connector.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png`, `chatgpt-ratelimit.png`, and `chatgpt-connector.png` saved).

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-11.nainhas080.workers.dev/mcp` (`claude-connector.png`, `22` tools detected including `add_to_draft`, `view_draft`, `clear_draft`, `submit_draft`).
  - Multi-turn draft flow (`claude-draft.png`): built `DRF-20261222-258AC268` across 3 messages (`CUST-KHI`, `SKU-RICE-25KG` x2, `SKU-OIL-5L` x3) with 24h expiry.
  - Rate limit (`claude.png`): 25 rapid `add_to_draft` calls triggered the exact recoverable error (`Rate limit reached: you used 20/20 write-tool calls in this minute. Do not retry immediately — wait 31 second(s) and try again after 2026-12-22T21:28:51.023Z.`).
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-11.nainhas080.workers.dev/mcp` (`chatgpt-connector.png`, connected as `beta11@test.com` / `hack-11`).
  - Draft flow & rate-limit error (`chatgpt.png`, `chatgpt-ratelimit.png`): built `DRF-20261222-98B69434` (`CUST-KHI`, `SKU-RICE-25KG` x2, `SKU-OIL-5L` x3), verified draft preservation on failed submit, and triggered the 20/min write rate limit (`Rate limit reached: you used 20/20 write-tool calls in this minute. Do not retry immediately - wait 33 second(s)`).

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

<!-- Replace these draft lines with your own words in three lines: what you learned, what was hard and how you got past it, and what you will learn next on your own. -->

- What I learned: Maine Durable Objects se har user ka separate state manage karna seekha.

- What was hard and how I got past it: User state aur storage samajhna thora mushkil tha, lekin testing se samajh aa gaya.

- What I will learn next on my own: Main Durable Objects aur real-time state management mazeed seekhunga in sha allah.