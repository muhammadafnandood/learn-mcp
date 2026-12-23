import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createManagedClient, loadDevVars } from "./env.ts";
import { runMigrations } from "./migrate.ts";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);

export interface MigrationTarget {
	label: string;
	dsn: string;
}

async function migrateTarget(target: MigrationTarget): Promise<void> {
	const client = createManagedClient(target.dsn);
	await client.connect();
	try {
		const { applied, skipped } = await runMigrations(client);
		console.log(
			`[${target.label}] Migrations complete. Applied: ${applied.length}, Already applied: ${skipped.length}`,
		);
		for (const file of applied) {
			console.log(`  + ${file}`);
		}
	} finally {
		await client.end();
	}
}

/**
 * Apply every pending migration in `db/migrations` to every tenant database:
 * the shared database and the dedicated enterprise database (and, with `--test`,
 * the throwaway test databases). One script so no tenant database drifts behind.
 */
export async function migrateEveryTenantDatabase(options: {
	includeTest?: boolean;
	sharedOnly?: boolean;
}): Promise<void> {
	loadDevVars(STEP_ROOT);
	const targets: MigrationTarget[] = [];

	const prodShared = process.env.DATABASE_URL?.trim();
	if (!prodShared) {
		throw new Error(
			"Missing DATABASE_URL (shared production database owner connection string) in .dev.vars or environment.",
		);
	}
	targets.push({ label: "shared/production", dsn: prodShared });

	const prodDedicated = process.env.DEDICATED_DATABASE_URL?.trim();
	if (prodDedicated) {
		targets.push({ label: "dedicated/production", dsn: prodDedicated });
	} else if (!options.sharedOnly) {
		throw new Error(
			"Missing DEDICATED_DATABASE_URL (dedicated enterprise database owner connection string). Set it in .dev.vars, or pass --shared-only to migrate only the shared database.",
		);
	} else {
		console.warn("[skip] DEDICATED_DATABASE_URL not set; enterprise database not migrated.");
	}

	if (options.includeTest) {
		const testShared = process.env.TEST_DATABASE_URL?.trim();
		const testDedicated = process.env.TEST_ENTERPRISE_DATABASE_URL?.trim();
		if (!testShared || !testDedicated) {
			throw new Error(
				"Missing TEST_DATABASE_URL or TEST_ENTERPRISE_DATABASE_URL for --test migrations.",
			);
		}
		targets.push({ label: "shared/test", dsn: testShared });
		targets.push({ label: "dedicated/test", dsn: testDedicated });
	}

	for (const target of targets) {
		await migrateTarget(target);
	}
}

async function main(): Promise<void> {
	const args = new Set(process.argv.slice(2));
	await migrateEveryTenantDatabase({
		includeTest: args.has("--test") || args.has("--all"),
		sharedOnly: args.has("--shared-only"),
	});
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main().catch((err: unknown) => {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	});
}
