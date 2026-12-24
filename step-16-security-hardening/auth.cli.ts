import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { buildAuthPlugins } from "./src/auth.ts";

// CLI-only entrypoint used by `npx auth generate` to emit D1 SQL migrations
// using Node's built-in SQLite dialect without needing a live D1 binding.
export const auth = betterAuth({
	baseURL: "http://localhost:5173",
	basePath: "/api/auth",
	secret: "cli-schema-generation-placeholder-secret",
	database: new DatabaseSync(":memory:"),
	emailAndPassword: { enabled: true },
	plugins: buildAuthPlugins("http://localhost:5173/mcp"),
});
