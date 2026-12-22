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
		name: "learn-mcp-step-10",
		compatibilityDate: "2026-12-22",
		entrypoint,
		env: {
			AUTH_DB: bindings.d1({ id: "b622ff07-6de4-43b1-afc5-9e054dfd8428" }),
			SETTINGS_KV: bindings.kv({ id: "cb6ace22369c4def903d3ca2d9f797d5" }),
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			HYPERDRIVE: bindings.hyperdrive({
				id: readLocalDevVar("HYPERDRIVE_ID") ?? "e741456ca4564ca2a696de90173a006c",
				...(localHyperdriveConnectionString
					? { dev: { connectionString: localHyperdriveConnectionString } }
					: {}),
			}),
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: readLocalDevVar("HYPERDRIVE_ENTERPRISE_ID") ?? "711d45dadaed44bd8cb47f3dee72d866",
				...(localEnterpriseConnectionString
					? { dev: { connectionString: localEnterpriseConnectionString } }
					: {}),
			}),
		},
	},
});
