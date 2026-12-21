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
		name: "learn-mcp-step-08",
		compatibilityDate: "2026-12-21",
		entrypoint,
		env: {
			AUTH_DB: bindings.d1({ id: "001105fe-7f5f-487a-986f-72c72779fb31" }),
			SETTINGS_KV: bindings.kv({ id: "6a93ac759fc14bd19d0fa25577ebfea0" }),
			AI: bindings.ai(),
			BETTER_AUTH_SECRET: bindings.secret(),
			HYPERDRIVE: bindings.hyperdrive({
				id: readLocalDevVar("HYPERDRIVE_ID") ?? "b8fedb179628482cb72f207c04186414",
				...(localHyperdriveConnectionString
					? { dev: { connectionString: localHyperdriveConnectionString } }
					: {}),
			}),
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: readLocalDevVar("HYPERDRIVE_ENTERPRISE_ID") ?? "ba9a53f98ecb4682af0921d1763735d5",
				...(localEnterpriseConnectionString
					? { dev: { connectionString: localEnterpriseConnectionString } }
					: {}),
			}),
		},
	},
});
