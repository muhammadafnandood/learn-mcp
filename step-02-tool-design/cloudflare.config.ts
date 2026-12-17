import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "learn-mcp-step-02",
		compatibilityDate: "2026-12-17",
		entrypoint,
		env: {
			NOTES: bindings.kv({ id: "7bfe357dc7a4475581c9469669da3054" }),
		},
	},
});
