# Step 00: Readiness Check — Notes

**Done when:** My fork (`muhammadafnandood/learn-mcp`) is set up locally, all required CLI tools print valid versions, all seven readiness checks are verified, and `NOTES.md` is committed, tagged `step-00-done`, and pushed.

**By the end I want to understand:** How the local-first, human-in-the-loop workflow and `cf` CLI fit together across the bootcamp before writing Step 01's MCP server.

## Tool Versions

| Tool | Command | Version / Status |
| --- | --- | --- |
| Node.js | `node --version` | `v26.15.0` (meets `>= 24.22.1`) |
| npm | `npm.cmd --version` | `11.21.3` (PowerShell blocks `npm.ps1`; use `npm.cmd`) |
| Git | `git --version` | `git version 2.56.1.windows.2` |
| Cloudflare CLI | `npx.cmd --yes cf --version` | `1.1.0` (not yet authenticated via `cf auth whoami`) |
| Fork Remote | `git remote -v` | `https://github.com/muhammadafnandood/learn-mcp.git` |
| Bundled Skills | `.claude/skills/` | `build-mcp-server`, `build-mcp-app`, `build-mcpb` |

## Readiness Checks

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Yes | Verified local clone of fork `muhammadafnandood/learn-mcp` on `main`; committed `NOTES.md`, tagged `step-00-done`, and pushed to `origin` |
| 2. The terminal | Yes | Checked `node`, `npm.cmd`, `git`, and `npx cf` versions; verified PowerShell session env var `$env:STOCKROOM_ENV = "dev"` (process-scoped) |
| 3. Reading TypeScript | Yes | Read `checkStock`: decimal `2.5` fails Zod `.int()` before `fetch`, `await` resolves the response `Promise`, and `404` returns `{ ok: false, message: "Stock service answered 404" }` |
| 4. HTTP, JSON and APIs | Yes | Ran `curl.exe -i -s https://api.github.com/repos/panaversity/learn-mcp`: `HTTP/1.1 200 OK`, `Content-Type: application/json; charset=utf-8`, `"default_branch": "main"`; missing repo returns `404` |
| 5. SQL basics | Yes | Traced `JOIN`, `WHERE o.total > 100`, and `GROUP BY c.name`: returns `Karachi Foods \| 500` (order `12` with `50` is filtered out) |
| 6. Keeping secrets safe | Yes | Checked `.gitignore` (lines 11–18 and 23 ignore `.dev.vars`, `.env`, and `hyperdrive.json`); local secrets use `.dev.vars`, deployed secrets use `cf workers secrets update <NAME>`, leaked keys must be rotated first |
| 7. Working with Claude in a Claude project | Yes | Verified `AGENTS.md` / `CLAUDE.md` rules and `.claude/skills/` (`build-mcp-server`, `build-mcp-app`, `build-mcpb`) |

## Reflection

- **Learned:** Why `cf` 1.0 replaces Wrangler (`cloudflare.config.ts` and `cf workers secrets update`), and how `.gitignore` + human-in-the-loop Git commits protect public forks from leaked secrets.
- **Hard:** On Windows PowerShell, `npm` and `npx` fail on `npm.ps1` due to execution policy, and `npx cf --version` downloads `workerd` (~280 MB) on first run; using `npm.cmd` and `npx.cmd --yes` resolved both.
- **Next on my own:** Review [Field guide F1 & F2](https://agentfactory.panaversity.org/building-ai-workers/connectors-and-mcp/field-guide-connectors/#f1-cloudflare-from-zero-and-running-the-servers-on-your-computer) before deploying Step 01 with `createMcpHandler`.
