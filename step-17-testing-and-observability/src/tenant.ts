import { AsyncLocalStorage } from "node:async_hooks";
import type { AuthContextInfo } from "./auth.ts";
import { DatabaseConfigError } from "./db.ts";

export type TenantTier = "shared" | "dedicated";
export type TenantDatabaseBinding = "HYPERDRIVE" | "HYPERDRIVE_ENTERPRISE";

export interface TenantContext extends AuthContextInfo {
	/** Isolation tier from the control-plane registry in D1. */
	tier: TenantTier;
	/** Which Hyperdrive binding the tenant router must use for this company. */
	databaseBinding: TenantDatabaseBinding;
	/** One id per authenticated /mcp request, carried in background envelopes. */
	requestId: string;
	/** Trace ID propagated across tool calls, DB transactions, queues, and workflows. */
	traceId?: string;
	/** Server origin, used to build invitation accept links. */
	origin: string;
}

/**
 * The company and user a background job acts for. Every queue message,
 * Workflow param, task and event from later steps carries this envelope.
 */
export interface TenantEnvelope {
	orgId: string;
	userId: string;
	requestId: string;
	traceId?: string;
}

export interface TenantRegistryRow {
	tier: TenantTier;
	databaseBinding: TenantDatabaseBinding;
}

/**
 * Resolved once per authenticated request in the /mcp handler. Handlers read
 * the tenant from here instead of ever accepting a company or user ID as tool input.
 */
export const tenantStorage = new AsyncLocalStorage<TenantContext>();

export function getTenantContext(): TenantContext {
	const tenant = tenantStorage.getStore();
	if (!tenant) {
		throw new Error("Authenticated tenant context is missing.");
	}
	return tenant;
}

function sanitizeKeyPart(part: string | number): string {
	const cleaned = String(part)
		.trim()
		.replace(/[^A-Za-z0-9._-]+/g, "_")
		.replace(/^_+|_+$/g, "");
	if (!cleaned) {
		throw new Error(
			"Tenant-scoped key parts must contain at least one letter, digit, dot, dash or underscore.",
		);
	}
	return cleaned;
}

/**
 * Build a Workers KV key scoped to one company, e.g. `org:<orgId>:settings`.
 * Every cached or stored entry must use this helper so two companies can never share a key.
 */
export function tenantKey(
	ctx: Pick<TenantContext, "orgId">,
	...parts: Array<string | number>
): string {
	const orgId = sanitizeKeyPart(ctx.orgId);
	const suffix = parts.map(sanitizeKeyPart);
	return ["org", orgId, ...suffix].join(":");
}

/**
 * Build a Durable Object name scoped to one company (and optionally a sub-key),
 * e.g. `org:<orgId>:user:<userId>`. Collision-free with tenantKey by construction.
 */
export function tenantObjectName(
	ctx: Pick<TenantContext, "orgId">,
	...parts: Array<string | number>
): string {
	const orgId = sanitizeKeyPart(ctx.orgId);
	const suffix = parts.map(sanitizeKeyPart);
	return ["org", orgId, ...suffix].join(":");
}

/** Build the background-work envelope from the verified tenant context. */
export function tenantEnvelope(
	ctx: Pick<TenantContext, "orgId" | "userId" | "requestId" | "traceId">,
): TenantEnvelope {
	return {
		orgId: ctx.orgId,
		userId: ctx.userId,
		requestId: ctx.requestId,
		...(ctx.traceId ? { traceId: ctx.traceId } : {}),
	};
}

function isAllowedBinding(value: string): value is TenantDatabaseBinding {
	return value === "HYPERDRIVE" || value === "HYPERDRIVE_ENTERPRISE";
}

function isValidTier(value: string): value is TenantTier {
	return value === "shared" || value === "dedicated";
}

/**
 * Read (or lazily create) this company's control-plane row in D1.
 * The registry lives in the auth database so the router can pick a database
 * before it opens any Neon connection. New personal workspaces default to shared.
 */
export async function resolveTenantRegistry(
	db: D1Database,
	orgId: string,
): Promise<TenantRegistryRow> {
	const selectRow = () =>
		db
			.prepare("SELECT tier, database_binding AS databaseBinding FROM tenants WHERE org_id = ?")
			.bind(orgId)
			.first<{ tier: string; databaseBinding: string }>();

	let row = await selectRow();
	if (!row) {
		const now = new Date().toISOString();
		await db
			.prepare(
				`INSERT INTO tenants (org_id, tier, database_binding, createdAt, updatedAt)
				 VALUES (?, 'shared', 'HYPERDRIVE', ?, ?)
				 ON CONFLICT(org_id) DO NOTHING`,
			)
			.bind(orgId, now, now)
			.run();
		row = await selectRow();
	}

	if (!row) {
		throw new DatabaseConfigError("Tenant registry entry is missing for this company.");
	}
	if (!isValidTier(row.tier)) {
		throw new DatabaseConfigError(`Unknown tenant tier "${row.tier}" in the tenants registry.`);
	}
	if (!isAllowedBinding(row.databaseBinding)) {
		throw new DatabaseConfigError(
			`Unknown database binding "${row.databaseBinding}" in the tenants registry.`,
		);
	}
	if (row.tier === "dedicated" && row.databaseBinding !== "HYPERDRIVE_ENTERPRISE") {
		throw new DatabaseConfigError(
			"A dedicated-tier company must point at the HYPERDRIVE_ENTERPRISE binding.",
		);
	}
	if (row.tier === "shared" && row.databaseBinding !== "HYPERDRIVE") {
		throw new DatabaseConfigError("A shared-tier company must point at the HYPERDRIVE binding.");
	}

	return { tier: row.tier, databaseBinding: row.databaseBinding };
}

/**
 * Resolve the full tenant context once per request: the verified caller from
 * auth.ts plus the isolation tier and database binding from the D1 registry.
 */
export async function resolveTenantContext(
	db: D1Database,
	caller: AuthContextInfo,
	origin: string,
	requestId: string = crypto.randomUUID(),
	traceId?: string,
): Promise<TenantContext> {
	const registry = await resolveTenantRegistry(db, caller.orgId);
	return {
		...caller,
		...registry,
		requestId,
		...(traceId ? { traceId } : {}),
		origin,
	};
}

export function isAdminRole(role: string): boolean {
	return role === "admin" || role === "owner";
}
