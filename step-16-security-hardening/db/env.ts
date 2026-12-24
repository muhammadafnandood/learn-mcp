import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";

/**
 * Load key=value pairs from `.dev.vars` into `process.env` only when a variable
 * is not already set in the shell environment (so CI or shell overrides win).
 */
export function loadDevVars(stepRoot: string): void {
	const devVarsPath = resolve(stepRoot, ".dev.vars");
	let raw: string;
	try {
		raw = readFileSync(devVarsPath, "utf8");
	} catch {
		return;
	}

	for (const line of raw.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const eq = trimmed.indexOf("=");
		if (eq <= 0) continue;
		const key = trimmed.slice(0, eq).trim();
		const value = trimmed
			.slice(eq + 1)
			.trim()
			.replace(/^["']|["']$/g, "");
		if (key && !process.env[key]) {
			process.env[key] = value;
		}
	}
}

export function createManagedClient(connectionString: string): Client {
	const client = new Client({ connectionString });
	client.on("error", (err) => {
		console.error("[pg] client error:", err.message);
	});
	return client;
}
