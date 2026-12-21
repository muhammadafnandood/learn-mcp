# Step 08 notes: Search by Meaning with pgvector (Answers That Cite or Abstain)

Live server: https://learn-mcp-step-08.nainhas080.workers.dev/mcp
Route: FDE Hackathon

## What I built and how to run it

Step 08 adds tenant-scoped semantic search with **pgvector** on Neon inside the same Step 07 multi-tenant server:

- `db/migrations/007_pgvector_policies_and_products.sql` enables the `vector` extension, creates `public.policy_documents` and `public.policy_passages` (`org_id`, `document_id`, `line_no`, `content`, `embedding vector(1024)`), adds `description` and `description_embedding vector(1024)` to `public.products`, creates HNSW cosine indexes (`vector_cosine_ops`), and enforces `ENABLE` + `FORCE ROW LEVEL SECURITY` (`USING` and `WITH CHECK` on `current_setting('app.tenant_id', true)`) plus `TRUNCATE` blocks.
- `src/embeddings.ts` adds `embedTexts()` / `embedOne()` using Workers AI `@cf/baai/bge-m3` (`AI` binding) and `assertVector1024()` so every vector is strictly 1,024 dimensions, plus `deterministicTestEmbed()` when `USE_TEST_EMBEDDER=1` for offline CI/unit tests (`remoteBindings: false` in `vitest.config.ts`). It also provides `splitPolicyRules()` so each numbered rule is stored with its 1-based line number for exact citations.
- `src/retrieval.ts` implements `searchSalesPolicy()`, `findProductsByMeaning()` (semantic cosine search plus exact SKU/keyword hybrid matching), and `upsertPolicyDocument()`.
- Three new MCP tools in `src/index.ts` (16 tools total):
  - `search_sales_policy` (read-only): embeds the question with `@cf/baai/bge-m3`, searches only the caller's company inside the `withTenantDatabase` transaction, returns up to 3 passages with `documentId`, `lineNo`, and `similarity`, or `abstained: true` below threshold (`0.42`).
  - `find_products` (read-only): searches product descriptions by meaning and exact SKU codes for the signed-in company.
  - `add_policy_document` (admin-only): splits a document into one passage per rule, embeds via `AI`, and replaces that document's passages for the caller's company in one transaction.
- `db/policies.ts` and `db/embed.ts` (`npm run embed`) load and embed policies for two company profiles (`alpha` and `beta`, where `beta` has a stricter 5% discount cap) and product descriptions.
- `evals/retrieval.json` and `evals/run-retrieval.ts` (`npm run eval:retrieval`) measure 12 questions (6 per company: 5 answerable + 1 off-topic `abstain`), failing CI if `found-in-top-3` or `abstentions` drops.

```powershell
cd step-08-semantic-search-pgvector
npm.cmd install
npm.cmd run db:migrate:all -- --test   # applies 001..007 to shared + dedicated prod and test DBs
npm.cmd run db:setup-connector         # verifies app_connector (NOBYPASSRLS) on all 4 DBs
npm.cmd run check                      # cf workers types && vp check
npm.cmd run typecheck                  # cf workers types && tsc
npm.cmd run test:queries               # audits all 40 tenant SQL queries for org_id guards
npm.cmd test                           # Vitest + live Postgres tenancy/pgvector + retrieval eval
npm.cmd run deploy                     # cf deploy
```

## Retrieval eval, index (`EXPLAIN`), and cost notes

- **Retrieval eval (`evals/retrieval.json`):**
  - Threshold chosen: `0.42` (`POLICY_SIMILARITY_THRESHOLD`).
  - CI run (`node evals/run-retrieval.ts --test-embedder`): `found-in-top-3=10/10`, `abstentions=2/2`, `threshold=0.42`.
  - GitHub Actions workflow: `.github/workflows/step-08-ci.yml` runs `typecheck`, `test:queries`, `npx vitest run test`, and `node evals/run-retrieval.ts --test-embedder` on changes to `step-08-semantic-search-pgvector/**` with `USE_TEST_EMBEDDER=1` (fails if top-3 or abstentions drops).
  - Note: Real-model CLI eval (`npm run eval:retrieval` with `@cf/baai/bge-m3`) has not been run locally yet because `WORKERS_AI_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are not set in `.dev.vars`.
- **Vector index (`EXPLAIN`):**
  - `idx_policy_passages_hnsw` (`USING hnsw (embedding vector_cosine_ops)`) and `idx_products_description_hnsw` (`USING hnsw (description_embedding vector_cosine_ops)`) are created in Postgres (`pg_indexes` verified on the Neon test database).
  - Actual `EXPLAIN (ANALYZE, BUFFERS)` run on the Neon test database as `app_connector` inside a rolled-back tenant transaction (with `0` rows in `public.policy_passages` and `8` rows in `public.products`):
    - Planner chose `Limit` -> `Sort (quicksort, 25kB)` -> `Result (One-Time Filter: current_setting('app.tenant_id', true) = ...)` -> `Bitmap Heap Scan on policy_passages` -> `Bitmap Index Scan on policy_passages_pkey` (`Index Cond: org_id = ...`), `Planning Time: 2.694 ms`, `Execution Time: 0.622 ms`.
    - It does **not** use `idx_policy_passages_hnsw` at this size because reading a few rows filtered by `org_id` is faster and exact; HNSW starts to matter when a company's corpus grows to tens of thousands of passages.
- **Storage & Workers AI cost estimate (per 1,000 passages):**
  - Storage: `1,000` × `1,024` float4 values ≈ `4 MB` raw vector data (~`8–10 MB` with row metadata and HNSW index).
  - Workers AI (`@cf/baai/bge-m3`): ~`1,000` short passages (~30–50 tokens each) ≈ `40,000` tokens total, well inside Workers AI's free daily Neuron allowance (`10,000` Neurons/day).

## Test and verification status

- [x] `npm.cmd run check` passed (27 files formatted; 0 errors, 0 warnings across 26 files).
- [x] `npm.cmd run typecheck` passed (`cf workers types && tsc`).
- [x] `npm.cmd run test:queries` passed (40 tenant SQL queries audited; planted missing-`org_id` bug caught).
- [x] `npx.cmd vitest run test` passed (2 files, 14 tests).
- [x] `npm.cmd run test:tenancy` passed against live Neon `step08_shared` & `step08_enterprise` test databases as `app_connector` (`NOBYPASSRLS`), proving pgvector cross-tenant isolation and abstention.
- [x] `node evals/run-retrieval.ts --test-embedder` passed (`found-in-top-3=10/10`, `abstentions=2/2`, `threshold=0.42`).
- [x] GitHub Actions CI workflow created at `.github/workflows/step-08-ci.yml` (runs offline with `USE_TEST_EMBEDDER=1`).
- [x] Secret scan passed on non-ignored text files in `step-08-semantic-search-pgvector/`.
- [x] Live Neon `EXPLAIN (ANALYZE, BUFFERS)` verified (`idx_policy_passages_hnsw` and `idx_products_description_hnsw` exist; planner uses `Bitmap Index Scan on policy_passages_pkey` + `Sort` at small size).
- [x] Deployed to `https://learn-mcp-step-08.nainhas080.workers.dev` with `AI`, `AUTH_DB`, `SETTINGS_KV`, `HYPERDRIVE`, `HYPERDRIVE_ENTERPRISE`, and `BETTER_AUTH_SECRET` (returns `HTTP 401` unauthenticated, expected for OAuth `/mcp`).
- [x] Deployed `https://learn-mcp-step-08.nainhas080.workers.dev/mcp` tested in Claude and ChatGPT (cited policy answer, abstention, product search by meaning, and two companies receiving their own rules).
- [ ] Project defence recorded (up to 5 minutes) and link added below.
- [x] Screenshots `claude.png` and `chatgpt.png` saved in this folder.

## Defence recording

- Link: <!-- Add your <=5 minute project defence video link here -->

## Client verification (fill after deploying)

- **Claude (`claude.ai` / Claude Desktop):**
  - Connector URL: `https://learn-mcp-step-08.nainhas080.workers.dev/mcp`
  - Company (`alpha's Workspace`): `add_policy_document` indexed `discounts.md` (`3` rules).
  - Cited policy answer verified: `search_sales_policy` cited `discounts.md` line `2` (rule 1) and line `4` (rule 3) for the 10% discount rule.
  - Abstention verified: Wi-Fi password / gate code question abstained cleanly ("your company's sales policies don't cover them").
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-08.nainhas080.workers.dev/mcp`
  - Company (`6a3de19e-2125-42cf-90eb-b13676aaf486`): `add_policy_document` stored `discounts.md` (`3` passages).
  - Cited policy answer verified: `search_sales_policy` cited `discounts.md` line `2` (and line `4`) for the 10% discount rule.
  - Abstention verified: Wi-Fi password / gate code question abstained cleanly without inventing a rule.

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

<!-- Replace these draft lines with your own words in three lines: what you learned, what was hard and how you got past it, and what you will learn next on your own. -->

- What I learned: Maine semantic search aur pgvector ke zariye relevant information find karna seekhliya.

- What was hard and how I got past it: Search aur citations samajhna mushkil tha, lekin testing se samajh aa gaya he mujhe .

- What I will learn next on my own: Main AI search, embeddings aur RAG ke bare mein mazeed seekhungame.