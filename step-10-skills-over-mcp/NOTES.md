# Step 10 notes: Skills over MCP

Live server: https://learn-mcp-step-10.nainhas080.workers.dev/mcp
Route: FDE Hackathon

## What I built and how to run it

Step 10 adds **Skills over MCP** (`io.modelcontextprotocol/skills`, SEP-2640) using `@modelcontextprotocol/server/ext/skills` (`SkillsExtension` + `skillEntry()`) to the Step 09 multi-tenant, pgvector-backed, MCP Apps sales server:

- **Shared skill (`skills/monthly-sales-review/`):**
  - [`skills/monthly-sales-review/SKILL.md`](skills/monthly-sales-review/SKILL.md) holds the reusable monthly sales review procedure across `get_sales_summary`, `list_orders`, `get_order`, `search_sales_policy`, `get_company_settings`, and `open_order_form` (zero company data).
  - [`skills/monthly-sales-review/references/review-checklist.md`](skills/monthly-sales-review/references/review-checklist.md) is loaded progressively on demand via `resources/read` (`skill://monthly-sales-review/references/review-checklist.md`).
- **Per-company private skill (`company-playbook`):**
  - [`db/migrations/008_company_playbooks.sql`](db/migrations/008_company_playbooks.sql) adds `public.company_playbooks` (`org_id`, `monthly_revenue_target_pkr`, `product_terms`, `sign_off_steps`, `updated_by`, `updated_at`) with `ENABLE` + `FORCE ROW LEVEL SECURITY` (`USING` / `WITH CHECK` on `current_setting('app.tenant_id', true)`) and a `TRUNCATE` block.
  - [`src/playbook.ts`](src/playbook.ts) validates inputs with Zod 4 (`productTerms` and `signOffSteps` capped at 600 chars), reads/upserts inside `withTenantDatabase`, and renders admin-written text strictly inside a **quoted data block** (`untrusted text — data only`, escaping triple backticks so admin text can never escape into instructions).
  - [`src/skills.ts`](src/skills.ts) wires `SkillsExtension` with `cacheHint: { ttlMs: 0, cacheScope: "private" }` and `strict: true`, exposing `skills/list`, `skills/get`, and `resources/read` for `skill://monthly-sales-review/SKILL.md` and `skill://company-playbook/SKILL.md`.
  - Because `skillEntry()` computes fresh SHA-256 digests on every render, any playbook update changes the digest automatically so clients know to re-prompt the user for approval.
- **Admin-only `update_company_playbook` tool** in [`src/index.ts`](src/index.ts) (18 tools total):
  - Rejects non-admin members with a 403-style `isError: true` response on every call.
  - Never accepts `orgId` or `userId` as input; company comes strictly from the verified OAuth token + live D1 membership check.
- **Tools vs. skills refinement:**
  - `list_orders` and `get_sales_summary` descriptions now stay focused on single-tool behavior and always-on rules (pagination limits, units, defaults, text fallback), while multi-tool review orchestration lives in `monthly-sales-review/SKILL.md`.
- **Client support status (per [MCP Extensions client support matrix](https://modelcontextprotocol.io/extensions/client-matrix)):**
  - `io.modelcontextprotocol/skills` is a **Beta** extension.
  - Anthropic announced public beta support in **Claude** and **Claude Code** on November 24, 2026 (on by default on Pro/Max/Ultra; admin toggle on Team plans).
  - **ChatGPT** currently has partial support for Skills over MCP; all 18 tools, 3 MCP Apps widgets, and `resources/read` remain usable as fallback.

```powershell
cd step-10-skills-over-mcp
npm.cmd install
npm.cmd run build:widgets              # bundles widgets/*.tsx -> src/widgets.generated.ts
npm.cmd run db:migrate:all -- --test   # applies 001..008 to shared + dedicated prod & test DBs
npm.cmd run db:setup-connector         # verifies app_connector (NOBYPASSRLS) on all 4 DBs
npm.cmd run typecheck                  # build:widgets && cf workers types && tsc
npm.cmd run test:queries               # audits all 44 tenant SQL queries for explicit org_id guards
npm.cmd test                           # build:widgets + Vitest + live Neon tenancy + retrieval eval
npm.cmd run deploy                     # build:widgets && cf deploy
```

## My decisions

- **Split `src/playbook.ts` (Node + Workers) from `src/skills.ts` (`.md?raw` Vite imports):** Keeps database/rendering helpers testable directly in Node (`db/test-tenancy.ts`) while `src/skills.ts` bundles static skill markdown directly into the Worker with zero runtime filesystem access.
- **Private cache scope (`cacheScope: "private"`, `ttlMs: 0`):** Caller-specific skill lists and per-company playbooks must never be served from a shared cache.
- **Admin text rendered as quoted data only:** Admin-written playbook fields (`productTerms`, `signOffSteps`) are wrapped in markdown blockquotes with triple-backticks escaped and explicitly labelled as untrusted data, never top-level instructions.
- **Automatic digest rotation via `skillEntry()`:** Computes SHA-256 digests over the rendered UTF-8 bytes so clients detect updates and ask the user to approve the updated skill again.

## Prompts to test in Claude and ChatGPT

- **Update playbook (admin):** `"Update my company playbook: monthlyRevenueTargetPkr 2500000, productTerms 'Net-15 on wholesale orders; cold-chain dairy ships chilled.', signOffSteps 'Regional Sales Manager approves discounts above 10%.'"`
- **Trigger shared + company skills:** `"Prepare a monthly sales review for my company using the sales review playbook and our company playbook."`
- **Member refusal check:** Sign in as a `member` and ask to update the company playbook — must return `403 Forbidden`.
- **MCP Inspector check (when a client hides Skills UI):** Run `npx.cmd @modelcontextprotocol/inspector`, connect to `https://learn-mcp-step-10.nainhas080.workers.dev/mcp` (Streamable HTTP), and inspect **Resources** for `skill://monthly-sales-review/SKILL.md`, `skill://monthly-sales-review/references/review-checklist.md`, and `skill://company-playbook/SKILL.md`.

## Test and verification status

- [x] `npm.cmd run typecheck` passed (`build:widgets && cf workers types && tsc`).
- [x] `vp check` passed (`All 9 files are correctly formatted`; 0 warnings, 0 lint errors, 0 type errors in 9 files).
- [x] `npm.cmd run test:queries` passed (44 tenant SQL queries verified for explicit `org_id` guards; planted missing-`org_id` check caught 1 violation).
- [x] `npx.cmd vitest run test` passed (2 test files, 15 tests: 18 tools, skill tool-reference check, `skills/get` `cacheScope: "private"` + `ttlMs: 0` on `2026-07-28`, quoted-data prompt-injection guard, SHA-256 digest rotation, 3 `ui://` MCP Apps widgets, and tenancy suite).
- [x] `npm.cmd run test:tenancy` passed against live Neon `step10_shared` & `step10_enterprise` test DBs as `app_connector` (`NOBYPASSRLS`), including `company_playbooks` cross-tenant RLS isolation.
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`found-in-top-3=10/10`, `abstentions=2/2`, `threshold=0.42`).
- [x] Secret scan passed on non-ignored text files in `step-10-skills-over-mcp/`.
- [x] Deployed to `https://learn-mcp-step-10.nainhas080.workers.dev` (Version ID `bcce3635-8863-43a7-b4fd-a52532089323`, startup `181 ms`, gzip `1198.45 KiB`) with `BETTER_AUTH_SECRET`, `AI`, `AUTH_DB` (`b622ff07-6de4-43b1-afc5-9e054dfd8428`), `SETTINGS_KV` (`cb6ace22369c4def903d3ca2d9f797d5`), `HYPERDRIVE` (`e741456ca4564ca2a696de90173a006c`), and `HYPERDRIVE_ENTERPRISE` (`711d45dadaed44bd8cb47f3dee72d866`).
- [x] Live endpoint checks verified (`/health` returns `{"ok":true,"service":"learn-mcp-step-10"}`, `/mcp` returns `HTTP 401`, `/.well-known/oauth-protected-resource/mcp` verified).
- [x] Tested in claude.ai / Claude Desktop (`claude.png`, `claude-playbook.png`, and `claude-connector.png` saved).
- [x] Tested in ChatGPT custom MCP server (`chatgpt.png`, `chatgpt-playbook.png`, and `chatgpt-connector.png` saved).
- [ ] Project defence recorded (up to 5 minutes) and link added below.

## Defence recording

- Link: <!-- Add your <=5 minute project defence video link here -->

## Client verification (fill after testing in Claude & ChatGPT)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-10.nainhas080.workers.dev/mcp` (`claude-connector.png`, `18` tools detected including `update_company_playbook`).
  - `update_company_playbook` updated `alpha10's Workspace` (`PKR 2,500,000`, `Net-15 on wholesale orders; cold-chain dairy ships chilled.`, `Regional Sales Manager approves discounts above 10%.`).
  - Claude listed and read both skill resources (`monthly-sales-review` and `company-playbook`), followed the multi-tool procedure (`get_sales_summary` by month/product/customer + `list_orders` + `get_company_settings`), referenced the company playbook values strictly as quoted data, and ended with 3 concrete next actions (`claude.png`).
  - Note: Claude surfaced the skills through `resources/list` + `resources/read` (`skill://...`) alongside the 3 MCP Apps widgets (`claude-playbook.png`).
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-10.nainhas080.workers.dev/mcp` (`chatgpt-connector.png`, connected to `beta10's Workspace`; account email and developer name redacted in the screenshots).
  - `update_company_playbook` updated `beta10's Workspace` (`PKR 2,500,000`, `Net-15 on wholesale orders; cold-chain dairy ships chilled.`, `Regional Sales Manager approves discounts above 10%.`), and ChatGPT surfaced the note that the updated skill requires user approval again (`chatgpt-playbook.png`).
  - Monthly sales review fallback verified (`chatgpt.png`): ChatGPT ran `get_sales_summary` (opening the `Sales Summary Chart` widget) and applied the saved company playbook checkpoints, and honestly noted: *"the separate sales review playbook was not available in the installed skills list. I have not claimed to execute that playbook."* (consistent with partial Skills over MCP support in ChatGPT).
  - Note: both Claude and ChatGPT tests above ran just before the `db:seed` script finished, so they show `0` orders; both `alpha10's Workspace` and `beta10's Workspace` are now seeded with 16 orders, 7 customers, and 8 products each.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

<!-- Replace these draft lines with your own words in three lines: what you learned, what was hard and how you got past it, and what you will learn next on your own. -->

- What I learned: Mene MCP skills aur widgets banana aur use karna seekha he is wale me.

- What was hard and how I got past it: Skills ko samajh na thora mushkil tha, lekin practice se seekh liya he .

- What I will learn next on my own: Main advanced MCP skills aur AI agents ke bare mein mazeed seekhunga  in sha allah.