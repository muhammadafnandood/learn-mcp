# Step 04 notes: Adding Authorization with Better Auth and D1

Live server: https://learn-mcp-step-04.nainhas080.workers.dev/mcp
Route: FDE Hackathon 
Hours: in class 2 · at home 3.75 · total 5.75
Defence video: https://youtu.be/JRXo7hDgpT4?si=1VrF8IL7BBYAmWSB

## What I built and how to run it

Added OAuth 2.1 / OIDC authentication and multi-company tenant/role isolation to the Stockroom MCP Notes server using **Better Auth** (`@better-auth/mcp`, `@better-auth/cimd`, `better-auth/plugins` `jwt()` + `organization()`) backed by **Cloudflare D1** (`AUTH_DB`), while keeping notes in **Workers KV** (`NOTES`).

- **OAuth server & discovery ([`src/auth.ts`](src/auth.ts), [`src/index.ts`](src/index.ts)):**
  - Configured `mcp()` with `loginPage: "/login"`, `consentPage: "/consent"`, `resource: "${origin}/mcp"`, CIMD (`metadataProfile: "mcp-2026-07-28"`), and Dynamic Client Registration fallback.
  - Exposed RFC 9728 protected-resource metadata (`/.well-known/oauth-protected-resource/mcp`), RFC 8414 authorization-server metadata (`/.well-known/oauth-authorization-server` and `/.well-known/oauth-authorization-server/api/auth`), and OpenID discovery (`/.well-known/openid-configuration`).
  - Added `/login` and `/consent` HTML pages ([`src/pages.ts`](src/pages.ts)) supporting sign-up, sign-in, and company workspace selection before consent.
- **Protected `/mcp` & per-request identity ([`src/index.ts`](src/index.ts), [`src/auth.ts`](src/auth.ts)):**
  - Wrapped `/mcp` with `requireMcpAuth`, returning `401` with `WWW-Authenticate: Bearer resource_metadata=...` when no valid token is sent.
  - On every authenticated request, `resolveVerifiedCaller` reads `sub` and `org_id` from the verified JWT (never from tool arguments), queries live membership and role from D1 `member`, and binds the caller via `AsyncLocalStorage` (returning `403` if membership was removed).
- **Per-company, per-user notes & admin tool ([`src/notes.ts`](src/notes.ts), [`src/index.ts`](src/index.ts)):**
  - Scoped every KV key as `org:<orgId>:user:<userId>:note:<noteId>` across `list_notes`, `get_note`, `create_note`, `delete_note`, and `note://{id}` resources.
  - Added `list_company_members`, which checks `caller.role === "admin" || caller.role === "owner"` on every call and returns a `403`-style `isError: true` response for regular members.
- **Security hardening ([`src/cimd-fetch.ts`](src/cimd-fetch.ts), [`src/index.ts`](src/index.ts)):**
  - Workers-safe CIMD fetcher enforces HTTPS, non-credential/non-fragment URLs, public-routable hosts, and refuses `301/302/303/307/308` and opaque redirects while allowing `304 Not Modified` for `If-None-Match` revalidation.
  - Disabled `/api/auth/token` and `set-auth-jwt` headers so session cookies cannot be exchanged/confused with OAuth bearer tokens.
  - Enabled public CORS + `OPTIONS` preflight only for `/mcp`, `/.well-known/*`, `/api/auth/oauth2/token`, `/api/auth/oauth2/register`, and `/api/auth/jwks` (leaving cookie-authenticated endpoints restricted to `origin`).

```powershell
cd step-04-auth
npm.cmd install
npm.cmd run check       # cf workers types && vp check
npm.cmd run typecheck   # cf workers types && tsc
npm.cmd test            # Vitest + @cloudflare/vitest-plugin (4 tests)
npm.cmd run dev         # local server at http://localhost:5173/mcp
```

## My decisions

- **Personal workspace creation in `session.create.before`:** During sign-up, Better Auth can create the first session before queued `user.create.after` hooks complete. Calling `ensurePersonalOrganization` from `session.create.before` (when no membership exists yet) guarantees `activeOrganizationId` is set immediately on the first session.
- **Direct `/consent` org selection without `postLogin` redirect loop:** `postLogin.shouldRedirect` returns `false` while `consentReferenceId` remains configured, because `/consent` already lets users switch active organization and calls `/api/auth/oauth2/consent` rather than `/api/auth/oauth2/continue`.
- **Auth in D1, notes in KV:** Keeping users, sessions, organizations, and OAuth state in D1 separate from business data isolates auth migrations and secrets from app records.

## Client verification

- **Claude (`claude.ai`):**
  - Connector URL: `https://learn-mcp-step-04.nainhas080.workers.dev/mcp` (connected via CIMD `https://claude.ai/oauth/mcp-oauth-client-metadata`, personal workspace `muhammad afnan's Workspace`)
  - Screenshot: [`claude.png`](claude.png)
  - Verified: Created note `note_1b7b73d4783c` (`"Karachi Foods — Friday price list"` `[pricing]`), listed saved notes (`1` note), and verified `list_company_members` as `admin`.
- **ChatGPT (custom MCP server):**
  - Connector URL: `https://learn-mcp-step-04.nainhas080.workers.dev/mcp`
  - Screenshot: [`chatgpt.png`](chatgpt.png)
  - Verified: Signed into the same account/workspace, listed the existing note created from Claude (`note_1b7b73d4783c`), created `note_cac777520a58` (`"Lahore Mart — Next week order"` `[order]`), and verified `list_company_members` (`muhammad afnan`, `Admin`).

## Practice

Practice: <!-- Answer all 15 questions on your own first without AI or code open, e.g. 1 B, 2 D, 3 A, ... -->

## Reflection

- I learned how: OAuth authentication works in MCP servers. I understood how Better Auth and Cloudflare D1 manage users, sessions, and secure access. I also learned how roles and tenant isolation protect company data.
- What was hard, and how I got past it: Understanding OAuth flows, configuring Better Auth with Cloudflare D1, and implementing user permissions was challenging. I got past these difficulties by studying the documentation, following the steps carefully, and testing authentication and access control.
- What I will learn next on my own: I will learn more about advanced OAuth security, company Single Sign-On (SSO), role-based access control, and how to build secure multi-tenant MCP applications independently.
