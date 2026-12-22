import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

function readLocalDevVar(key: string): string | undefined {
	if (process.env[key]?.trim()) {
		return process.env[key].trim();
	}
	try {
		const raw = readFileSync(resolve(import.meta.dirname, ".dev.vars"), "utf8");
		for (const line of raw.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith("#")) continue;
			const eq = trimmed.indexOf("=");
			if (eq <= 0) continue;
			if (trimmed.slice(0, eq).trim() === key) {
				const value = trimmed
					.slice(eq + 1)
					.trim()
					.replace(/^["']|["']$/g, "");
				return value || undefined;
			}
		}
	} catch {
		return undefined;
	}
	return undefined;
}

const lm = readLocalDevVar("CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE");
const lmEnterprise = readLocalDevVar(
	"CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE",
);
const localHyperdriveConnectionString =
	lm ?? (process.env.VITEST ? "postgresql://postgres:postgres@localhost:5432/neondb" : undefined);
const localEnterpriseConnectionString =
	lmEnterprise ??
	(process.env.VITEST ? "postgresql://postgres:postgres@localhost:5432/neondb" : undefined);

export default defineConfig({
	worker: {
		name: "learn-mcp-step-09",
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			AUTH_DB: bindings.d1({ id: "58968ad3-d96d-4840-b74f-cbc65af16faa" }),
			SETTINGS_KV: bindings.kv({ id: "f24c8414191d448f85f66e4311eca234" }),
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			HYPERDRIVE: bindings.hyperdrive({
				id: readLocalDevVar("HYPERDRIVE_ID") ?? "06d685df627e4ee3a38e29bcdb7f7f92",
				...(localHyperdriveConnectionString
					? { dev: { connectionString: localHyperdriveConnectionString } }
					: {}),
			}),
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: readLocalDevVar("HYPERDRIVE_ENTERPRISE_ID") ?? "5d4295365a774d1ead7e96a4b740698b",
				...(localEnterpriseConnectionString
					? { dev: { connectionString: localEnterpriseConnectionString } }
					: {}),
			}),
		},
	},
});
