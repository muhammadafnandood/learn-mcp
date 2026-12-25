# Release Review Rules (`learn-mcp-step-18`)

Every release must pass these checks before production approval:
1. **Plan Adherence (Blocking):** Changes match `plan.md` with no unapproved scope.
2. **Tenant Isolation & Secrets (Blocking):** `npm run test:queries` and `test/tenancy/tenancy.test.ts` pass; no secrets in git or logs.
3. **Architecture Boundaries (Blocking):** `scripts/check-architecture.sh` passes cleanly.
4. **Schemas & Annotations (Important):** All 29 tools have Zod schemas, accurate `readOnlyHint`/`destructiveHint` annotations, and no `orgId`/`userId` inputs.
5. **Verification Evidence (Blocking):** `VERIFICATION.md` matches the release commit, including Claude & ChatGPT manual verification.
