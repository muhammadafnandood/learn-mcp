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
		name: "learn-mcp-step-07",
		compatibilityDate: "2026-12-21",
		entrypoint,
		env: {
			AUTH_DB: bindings.d1({ id: "178569c5-fc55-43b6-91fe-3d81efafe051" }),
			SETTINGS_KV: bindings.kv({ id: "4c61aab777a745ddbfb98cad5b5270f1" }),
			BETTER_AUTH_SECRET: bindings.secret(),
			HYPERDRIVE: bindings.hyperdrive({
				id: readLocalDevVar("HYPERDRIVE_ID") ?? "65b7260b81f243f2a410e26896028419",
				...(localHyperdriveConnectionString
					? { dev: { connectionString: localHyperdriveConnectionString } }
					: {}),
			}),
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: readLocalDevVar("HYPERDRIVE_ENTERPRISE_ID") ?? "11849048e4174416972a0b313e11c5ab",
				...(localEnterpriseConnectionString
					? { dev: { connectionString: localEnterpriseConnectionString } }
					: {}),
			}),
		},
	},
});
