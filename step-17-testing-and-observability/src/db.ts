import { Client } from "pg";
import { createTraceContext, withSpan } from "./observability.ts";
import type { TenantContext } from "./tenant.ts";

export class DatabaseConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "DatabaseConfigError";
	}
}

export interface TenantDatabaseEnv {
	HYPERDRIVE?: Hyperdrive;
	HYPERDRIVE_ENTERPRISE?: Hyperdrive;
}

/**
 * The one place that turns a tenant context into a database connection string.
 * Shared-tier companies use the shared Hyperdrive config; dedicated-tier companies
 * use their own Hyperdrive config. Tool code never sees which one it got.
 */
export function tenantConnectionString(
	ctx: Pick<TenantContext, "databaseBinding">,
	runtimeEnv: TenantDatabaseEnv,
): string {
	const bindingName = ctx.databaseBinding;
	if (bindingName !== "HYPERDRIVE" && bindingName !== "HYPERDRIVE_ENTERPRISE") {
		throw new DatabaseConfigError("Tenant registry points at an unknown database binding.");
	}

	const dsn = runtimeEnv[bindingName]?.connectionString?.trim();
	if (!dsn || dsn.includes("REPLACE_WITH_HYPERDRIVE")) {
		throw new DatabaseConfigError(
			`Hyperdrive binding ${bindingName} is not configured. Set its id in cloudflare.config.ts (or CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${bindingName} in .dev.vars for local dev).`,
		);
	}
	return dsn;
}

/**
 * Run `fn` inside one transaction scoped to the tenant's database.
 * The tenant context decides the binding; the caller cannot pass a company ID.
 *
 * The transaction-local setting resets automatically on COMMIT/ROLLBACK so a pooled
 * Hyperdrive connection can never leak one company's tenant context to the next caller.
 */
export async function withTenantDatabase<T>(
	ctx: Pick<TenantContext, "orgId" | "databaseBinding"> & {
		userId?: string;
		requestId?: string;
		traceId?: string;
	},
	runtimeEnv: TenantDatabaseEnv,
	fn: (client: Client) => Promise<T>,
): Promise<T> {
	const dsn = tenantConnectionString(ctx, runtimeEnv);
	const trace = ctx.traceId
		? { traceId: ctx.traceId, spanId: "0000000000000000", requestId: ctx.requestId ?? ctx.orgId }
		: createTraceContext(ctx.requestId);
	return withSpan(
		{
			component: "db",
			operation: "tenant_transaction",
			trace,
			orgId: ctx.orgId,
			userId: ctx.userId,
			meta: { binding: ctx.databaseBinding },
		},
		() => runInTenantTransaction(ctx.orgId, dsn, fn),
	);
}

/**
 * Open a transaction on an explicit connection string, set `app.tenant_id` for that
 * transaction only, and run `fn`. Used by the tenant router and by local DB scripts
 * that need to act inside a specific tenant on a known database.
 */
export async function runInTenantTransaction<T>(
	orgId: string,
	dsn: string,
	fn: (client: Client) => Promise<T>,
): Promise<T> {
	const tenantId = orgId?.trim();
	if (!tenantId) {
		throw new DatabaseConfigError("Authenticated company ID (orgId) is missing.");
	}
	if (!dsn?.trim()) {
		throw new DatabaseConfigError("Database connection string is missing.");
	}

	const client = new Client({ connectionString: dsn });
	client.on("error", (err) => {
		// Log only a safe diagnostic code/type — never log rows, queries, or connection strings.
		const code = (err as { code?: string }).code ?? "PG_CLIENT_ERROR";
		console.error(`[pg] client error (${code})`);
	});

	await client.connect();
	try {
		await client.query("BEGIN");
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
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
