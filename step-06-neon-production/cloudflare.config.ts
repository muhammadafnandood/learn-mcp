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

const localHyperdriveConnectionString =
	readLocalDevVar("CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE") ??
	(process.env.VITEST ? "postgresql://postgres:postgres@localhost:5432/neondb" : undefined);

export default defineConfig({
	worker: {
		name: "learn-mcp-step-06",
		compatibilityDate: "2026-12-20",
		entrypoint,
		env: {
			AUTH_DB: bindings.d1({ id: "33417d18-3558-42a0-9c41-f2410541f6a8" }),
			BETTER_AUTH_SECRET: bindings.secret(),
			HYPERDRIVE: bindings.hyperdrive({
				id: readLocalDevVar("HYPERDRIVE_ID") ?? "6ca5491f42404b138e18d5dec3e372d1",
				...(localHyperdriveConnectionString
					? { dev: { connectionString: localHyperdriveConnectionString } }
					: {}),
			}),
		},
	},
});
