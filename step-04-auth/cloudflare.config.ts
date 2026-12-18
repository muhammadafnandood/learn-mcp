import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-04",
		compatibilityDate: "2026-12-17",
		entrypoint,
		env: {
			NOTES: bindings.kv({ id: "f91ce04deee7477e8e34f3e9123a8e55" }),
			AUTH_DB: bindings.d1({ id: "0892786f-a46e-4a5a-9568-2575cbf495e6" }),
			BETTER_AUTH_SECRET: bindings.secret(),
		},
	},
});
