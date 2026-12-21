import { Client } from "pg";

export class DatabaseConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DatabaseConfigError";
	}
}

export interface TenantContext {
	orgId: string;
}

export interface HyperdriveEnv {
	HYPERDRIVE?: Hyperdrive;
}

/**
 * Connect through Cloudflare Hyperdrive (or its local dev connection string) inside a
 * single transaction scoped to `ctx.orgId` via `set_config('app.tenant_id', $1, true)`.
 *
 * The transaction-local setting resets automatically on COMMIT/ROLLBACK so a pooled
 * Hyperdrive connection can never leak one company's tenant context to the next caller.
 */
export async function forTenant<T>(
	ctx: TenantContext,
	runtimeEnv: HyperdriveEnv,
	fn: (client: Client) => Promise<T>,
): Promise<T> {
	const orgId = ctx.orgId?.trim();
	if (!orgId) {
		throw new DatabaseConfigError("Authenticated company ID (orgId) is missing.");
	}

	const dsn = runtimeEnv.HYPERDRIVE?.connectionString?.trim();
	if (!dsn || dsn.includes("REPLACE_WITH_HYPERDRIVE")) {
		throw new DatabaseConfigError(
			"Hyperdrive is not configured. Set the HYPERDRIVE binding id in cloudflare.config.ts (or CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE in .dev.vars for local dev).",
		);
	}

	const client = new Client({ connectionString: dsn });
	client.on("error", (err) => {
		// Log only safe diagnostic code/type — never log rows, queries, or connection strings.
		const code = (err as { code?: string }).code ?? "PG_CLIENT_ERROR";
		console.error(`[pg] client error (${code})`);
	});

	await client.connect();
	try {
		await client.query("BEGIN");
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
		const result = await fn(client);
		await client.query("COMMIT");
		return result;
	} catch (error) {
		await client.query("ROLLBACK").catch(() => {});
		throw error;
	} finally {
		await client.end().catch(() => {
			console.error("[pg] client close warning");
		});
	}
}
