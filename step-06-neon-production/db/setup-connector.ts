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

function extractLocalHyperdrivePassword(): string {
	const localHd = process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE?.trim();
	if (!localHd) return "";
	try {
		const parsed = new URL(localHd);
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
		assert.equal(role.rolcanlogin, true);
		assert.equal(role.rolbypassrls, false, `[${label}] app_connector MUST NOT bypass RLS`);
		assert.equal(role.rolsuper, false);
		assert.equal(role.rolcreatedb, false);
		assert.equal(role.rolcreaterole, false);

		console.log(
			`[${label}] Configured \`app_connector\` with LOGIN and verified rolbypassrls=false.`,
		);
	} finally {
		await client.end();
	}
}

async function main(): Promise<void> {
	loadDevVars(STEP_ROOT);
	const ownerDsn = process.env.DATABASE_URL?.trim();
	const testOwnerDsn = process.env.TEST_DATABASE_URL?.trim();
	if (!ownerDsn) {
		console.error("Missing DATABASE_URL (owner role) in .dev.vars or environment.");
		process.exit(1);
	}

	let connectorPassword =
		process.env.CONNECTOR_PASSWORD?.trim() || extractLocalHyperdrivePassword();
	if (!connectorPassword) {
		connectorPassword = await promptPassword();
	}

	if (connectorPassword.length < 12) {
		console.error("Connector password must be at least 12 characters.");
		process.exit(1);
	}

	await configureConnectorRole("production", ownerDsn, connectorPassword, false);

	if (testOwnerDsn && testOwnerDsn !== ownerDsn) {
		const devPassword = extractLocalHyperdrivePassword() || connectorPassword;
		await configureConnectorRole("dev/test", testOwnerDsn, devPassword, true);
	}
}

main().catch((err: unknown) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
