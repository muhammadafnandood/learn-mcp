# Directory Distribution Package (`learn-mcp-step-20`)

## 1. Claude Connectors Directory Checklist
- [x] Streamable HTTP `/mcp` endpoint with OAuth 2.1 + PKCE (`@better-auth/mcp` + CIMD).
- [x] All 31 tools have clear Zod schemas, accurate `readOnlyHint` / `destructiveHint` / `idempotentHint` annotations, and zero `orgId`/`userId` inputs.
- [x] Checkout stays outside the chat (URL-mode Stripe Checkout link only; no card forms in widgets).
- [x] Privacy Policy & Terms URLs drafted below.
- [x] Reviewer test account plan prepared (`alpha20@test.com`, `beta20@test.com`).
- [x] Screenshots captured (`claude.png`, `chatgpt.png`).

## 2. ChatGPT Plugin Directory Compliance (Section 5.1)
- OpenAI Plugin Guidelines Section 5.1 prohibits promoting upgrades or linking to checkout inside listed ChatGPT plugins.
- Setting `LISTING_HIDE_UPGRADE_LINKS=true` in ChatGPT-listed mode enforces monthly limits on the server while omitting `upgradeUrl` from `get_my_plan`.

## 3. Privacy Policy & Terms (Draft)
- **Data collected:** Authenticated user email, company workspace ID, and sales records entered by the user.
- **Data isolation:** Every database query runs inside a transaction-local `app.tenant_id` with `FORCE ROW LEVEL SECURITY` in Neon Postgres.
- **Retention & deletion:** Users can clear drafts anytime and request workspace removal.
