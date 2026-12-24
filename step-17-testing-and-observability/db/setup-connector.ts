import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { createManagedClient, loadDevVars } from "./env.ts";
import { runMigrations } from "./migrate.ts";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);

async function promptPassword(): Promise<string> {
	const rl = createInterface({ input: process.stdin, output: process.stderr });
	try {
		const answer = await rl.question("Enter password to assign to SQL role `app_connector`: ");
		return answer.trim();
	} finally {
		rl.close();
	}
}

function extractConnectorPasswordFrom(dsnKey: string): string {
	const raw = process.env[dsnKey]?.trim();
	if (!raw) return "";
	try {
		const parsed = new URL(raw);
		if (
			parsed.username === "app_connector" &&
			parsed.password &&
			!/placeholder|connector_password|example/i.test(parsed.password)
		) {
			return decodeURIComponent(parsed.password);
		}
	} catch {
		return "";
	}
	return "";
}

async function configureConnectorRole(
	label: string,
	ownerDsn: string,
	password: string,
	ensureMigrated = false,
): Promise<void> {
	const client = createManagedClient(ownerDsn);
	await client.connect();
	try {
		if (ensureMigrated) {
			await runMigrations(client);
		}

		const escaped = client.escapeLiteral(password);
		await client.query(
			`ALTER ROLE app_connector WITH LOGIN PASSWORD ${escaped} NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT`,
		);

		const check = await client.query<{
			rolname: string;
			rolcanlogin: boolean;
			rolbypassrls: boolean;
			rolsuper: boolean;
			rolcreatedb: boolean;
			rolcreaterole: boolean;
		}>(
			`SELECT rolname, rolcanlogin, rolbypassrls, rolsuper, rolcreatedb, rolcreaterole
			 FROM pg_roles
			 WHERE rolname = 'app_connector'`,
		);

		const role = check.rows[0];
		assert.ok(role, `[${label}] app_connector role not found — run \`npm run db:migrate\` first.`);
		assert.equal(role.rolcanlogin, true, `[${label}] app_connector must be able to log in`);
		assert.equal(role.rolbypassrls, false, `[${label}] app_connector MUST NOT bypass RLS`);
		assert.equal(role.rolsuper, false, `[${label}] app_connector must not be superuser`);
		assert.equal(role.rolcreatedb, false, `[${label}] app_connector must not have CREATEDB`);
		assert.equal(role.rolcreaterole, false, `[${label}] app_connector must not have CREATEROLE`);

		console.log(
			`[${label}] Configured \`app_connector\` with LOGIN and verified rolbypassrls=false.`,
		);
	} finally {
		await client.end();
	}
}

async function main(): Promise<void> {
	loadDevVars(STEP_ROOT);
	const prodShared = process.env.DATABASE_URL?.trim();
	if (!prodShared) {
		console.error("Missing DATABASE_URL (owner role) in .dev.vars or environment.");
		process.exit(1);
	}

	const prodDedicated = process.env.DEDICATED_DATABASE_URL?.trim();
	const testShared = process.env.TEST_DATABASE_URL?.trim();
	const testDedicated = process.env.TEST_ENTERPRISE_DATABASE_URL?.trim();

	let connectorPassword =
		process.env.CONNECTOR_PASSWORD?.trim() ||
		extractConnectorPasswordFrom("CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE") ||
		extractConnectorPasswordFrom(
			"CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_ENTERPRISE",
		);
	if (!connectorPassword) {
		connectorPassword = await promptPassword();
	}

	if (connectorPassword.length < 12) {
		console.error("Connector password must be at least 12 characters.");
		process.exit(1);
	}

	const seen = new Set<string>();
	const run = async (label: string, dsn: string | undefined, ensureMigrated: boolean) => {
		if (!dsn || seen.has(dsn)) return;
		seen.add(dsn);
		await configureConnectorRole(label, dsn, connectorPassword, ensureMigrated);
	};

	await run("shared/production", prodShared, false);
	await run("dedicated/production", prodDedicated, false);
	await run("shared/test", testShared, true);
	await run("dedicated/test", testDedicated, true);

	if (!prodDedicated) {
		console.warn(
			"[skip] DEDICATED_DATABASE_URL not set; dedicated production database not configured.",
		);
	}
}

main().catch((err: unknown) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
