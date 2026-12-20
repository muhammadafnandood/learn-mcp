import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-05",
		compatibilityDate: "2026-12-18",
		entrypoint,
		env: {
			AUTH_DB: bindings.d1({ id: "f2751c80-55c6-483d-8795-579d11336e39" }),
			BETTER_AUTH_SECRET: bindings.secret(),
			DATABASE_URL: bindings.secret(),
		},
	},
});
