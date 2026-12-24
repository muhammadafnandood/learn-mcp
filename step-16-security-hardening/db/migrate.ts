import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Client } from "pg";
import { createManagedClient, loadDevVars } from "./env.ts";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);
const MIGRATIONS_DIR = resolve(STEP_ROOT, "db", "migrations");

export async function runMigrations(
	client: Client,
	migrationsDir = MIGRATIONS_DIR,
): Promise<{ applied: string[]; skipped: string[] }> {
	await client.query(`
		CREATE TABLE IF NOT EXISTS public.schema_migrations (
			filename TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);
	`);

	const files = readdirSync(migrationsDir)
		.filter((name) => /^\d+_.+\.sql$/i.test(name))
		.sort((a, b) => a.localeCompare(b));

	const existingResult = await client.query<{ filename: string }>(
		"SELECT filename FROM public.schema_migrations",
	);
	const alreadyApplied = new Set(existingResult.rows.map((row) => row.filename));

	const applied: string[] = [];
	const skipped: string[] = [];

	for (const file of files) {
		if (alreadyApplied.has(file)) {
			skipped.push(file);
			continue;
		}

		const sql = readFileSync(resolve(migrationsDir, file), "utf8");
		await client.query("BEGIN");
		try {
			await client.query(sql);
			await client.query("INSERT INTO public.schema_migrations (filename) VALUES ($1)", [file]);
			await client.query("COMMIT");
			applied.push(file);
		} catch (error) {
			await client.query("ROLLBACK");
			throw new Error(
				`Migration ${file} failed: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}

	return { applied, skipped };
}

async function migrateTarget(label: string, dsn: string): Promise<void> {
	const client = createManagedClient(dsn);
	await client.connect();
	try {
		const { applied, skipped } = await runMigrations(client);
		console.log(
			`[${label}] Migrations complete. Applied: ${applied.length}, Already applied: ${skipped.length}`,
		);
		for (const file of applied) {
			console.log(`  + ${file}`);
		}
	} finally {
		await client.end();
	}
}

async function main(): Promise<void> {
	loadDevVars(STEP_ROOT);
	const args = new Set(process.argv.slice(2));
	const includeAll = args.has("--all");
	const testOnly = args.has("--test") || args.has("--dev");

	const prodDsn = process.env.DATABASE_URL?.trim();
	const testDsn = process.env.TEST_DATABASE_URL?.trim();

	if (testOnly) {
		if (!testDsn) {
			console.error("Missing TEST_DATABASE_URL in .dev.vars or environment.");
			process.exit(1);
		}
		await migrateTarget("dev/test", testDsn);
		return;
	}

	if (!prodDsn) {
		console.error(
			"Missing DATABASE_URL. Set DATABASE_URL in .dev.vars or pass it in your environment before running npm run db:migrate.",
		);
		process.exit(1);
	}

	await migrateTarget("production", prodDsn);
	if (includeAll && testDsn && testDsn !== prodDsn) {
		await migrateTarget("dev/test", testDsn);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main().catch((err: unknown) => {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	});
}
