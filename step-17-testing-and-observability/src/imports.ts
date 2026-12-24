import { z } from "zod";
import { withTenantDatabase } from "./db.ts";
import { createTraceContext, withSpan } from "./observability.ts";
import { getTenantContext, type TenantContext } from "./tenant.ts";

export const MAX_CSV_BYTES = 512 * 1024;
export const MAX_CSV_ROWS = 1000;
export const IMPORT_BATCH_SIZE = 50;

export interface ImportRowInput {
	rowNumber: number;
	customerId: string;
	orderDate: string;
	productSku: string;
	quantity: number;
	raw: string;
}

export interface OrderImportBatchMessage {
	importId: string;
	traceId?: string;
	tenant: {
		orgId: string;
		userId: string;
		role: string;
		tier: "shared" | "dedicated";
	};
	rows: ImportRowInput[];
}

export const BulkImportOrdersSchema = z.object({
	csv: z
		.string()
		.min(1, "CSV text is required.")
		.max(MAX_CSV_BYTES, `CSV exceeds the ${MAX_CSV_BYTES} byte limit.`),
});

export const BulkImportOrdersOutputSchema = z.object({
	importId: z.string(),
	status: z.string(),
	totalRows: z.number().int(),
	batchCount: z.number().int(),
	message: z.string(),
});

export const GetImportStatusSchema = z.object({
	importId: z.string().min(1, "importId is required."),
});

export const GetImportStatusOutputSchema = z.object({
	importId: z.string(),
	status: z.string(),
	finished: z.boolean(),
	totalRows: z.number().int(),
	rowsDone: z.number().int(),
	rowsFailed: z.number().int(),
	refusedReason: z.string().nullable(),
	errorSummary: z.array(
		z.object({
			rowNumber: z.number().int(),
			reason: z.string(),
		}),
	),
	truncatedErrors: z.boolean(),
});

function splitCsvLine(line: string): string[] {
	const cells: string[] = [];
	let current = "";
	let inQuotes = false;
	for (let i = 0; i < line.length; i += 1) {
		const ch = line[i]!;
		if (ch === '"') {
			if (inQuotes && line[i + 1] === '"') {
				current += '"';
				i += 1;
			} else {
				inQuotes = !inQuotes;
			}
		} else if (ch === "," && !inQuotes) {
			cells.push(current.trim());
			current = "";
		} else {
			current += ch;
		}
	}
	cells.push(current.trim());
	return cells;
}

export function parseImportCsv(csvText: string): ImportRowInput[] {
	const byteLength = new TextEncoder().encode(csvText).byteLength;
	if (byteLength > MAX_CSV_BYTES) {
		throw new Error(`CSV exceeds maximum size of ${MAX_CSV_BYTES} bytes.`);
	}

	const lines = csvText
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l.length > 0);

	if (lines.length < 2) {
		throw new Error(
			"CSV must include a header row (customer_id,order_date,product_sku,quantity) and at least one data row.",
		);
	}

	const header = splitCsvLine(lines[0]!).map((h) => h.toLowerCase());
	const expected = ["customer_id", "order_date", "product_sku", "quantity"];
	if (
		header.length < 4 ||
		expected.some((col, idx) => header[idx] !== col)
	) {
		throw new Error(
			"Invalid CSV header. Expected: customer_id,order_date,product_sku,quantity",
		);
	}

	const dataLines = lines.slice(1);
	if (dataLines.length > MAX_CSV_ROWS) {
		throw new Error(
			`CSV has ${dataLines.length} rows, which exceeds the limit of ${MAX_CSV_ROWS} rows per import.`,
		);
	}

	return dataLines.map((raw, index) => {
		const cols = splitCsvLine(raw);
		const qty = Number(cols[3] ?? "");
		return {
			rowNumber: index + 1,
			customerId: (cols[0] ?? "").trim(),
			orderDate: (cols[1] ?? "").trim(),
			productSku: (cols[2] ?? "").trim(),
			quantity: Number.isFinite(qty) ? Math.trunc(qty) : -1,
			raw: raw.slice(0, 240),
		};
	});
}

export function chunkRows<T>(items: T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		chunks.push(items.slice(i, i + size));
	}
	return chunks;
}

function generateImportId(): string {
	const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
	const suffix = crypto.randomUUID().slice(0, 8).toUpperCase();
	return `IMP-${date}-${suffix}`;
}

export async function startBulkOrderImport(
	env: Env,
	csvText: string,
): Promise<z.infer<typeof BulkImportOrdersOutputSchema>> {
	const tenant = getTenantContext();
	const rows = parseImportCsv(csvText);
	const importId = generateImportId();
	const batches = chunkRows(rows, IMPORT_BATCH_SIZE);

	await withTenantDatabase(tenant, env, async (client) => {
		await client.query(
			`INSERT INTO imports (import_id, org_id, started_by_user_id, status, total_rows)
			 VALUES ($1, $2, $3, 'queued', $4)`,
			[importId, tenant.orgId, tenant.userId, rows.length],
		);
	});

	if (!env.ORDER_IMPORTS_QUEUE) {
		throw new Error("ORDER_IMPORTS_QUEUE binding is not configured.");
	}

	const trace = tenant.traceId
		? { traceId: tenant.traceId, spanId: "0000000000000000", requestId: tenant.requestId }
		: createTraceContext(tenant.requestId);

	await withSpan(
		{
			component: "queue",
			operation: "enqueue_order_import_batches",
			trace,
			orgId: tenant.orgId,
			userId: tenant.userId,
			tool: "bulk_import_orders",
			meta: { importId, batches: batches.length, rows: rows.length },
		},
		() =>
			env.ORDER_IMPORTS_QUEUE.sendBatch(
				batches.map((batchRows) => ({
					body: {
						importId,
						traceId: trace.traceId,
						tenant: {
							orgId: tenant.orgId,
							userId: tenant.userId,
							role: tenant.role,
							tier: tenant.tier,
						},
						rows: batchRows,
					} satisfies OrderImportBatchMessage,
				})),
			),
	);

	return {
		importId,
		status: "queued",
		totalRows: rows.length,
		batchCount: batches.length,
		message: `Queued ${rows.length} row(s) in ${batches.length} batch(es). Use get_import_status with importId "${importId}" to track progress.`,
	};
}

async function isActiveImporterMember(
	env: Env,
	userId: string,
	orgId: string,
): Promise<{ allowed: boolean; reason?: string }> {
	if (!env.AUTH_DB) {
		return { allowed: true };
	}
	const row = await env.AUTH_DB.prepare(
		`SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1`,
	)
		.bind(userId, orgId)
		.first<{ role: string }>();

	if (!row) {
		return {
			allowed: false,
			reason: "User is no longer a member of this company.",
		};
	}
	const allowedRoles = new Set(["owner", "admin", "member"]);
	if (!allowedRoles.has(row.role.toLowerCase())) {
		return {
			allowed: false,
			reason: `Role "${row.role}" is not permitted to import orders.`,
		};
	}
	return { allowed: true };
}

async function syncImportProgress(
	client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
	importId: string,
	orgId: string,
): Promise<void> {
	const countsRes = await client.query(
		`SELECT
			(SELECT COUNT(*)::int FROM orders WHERE org_id = $1 AND import_id = $2) AS done_count,
			(SELECT COUNT(*)::int FROM import_row_errors WHERE org_id = $1 AND import_id = $2) AS failed_count,
			(SELECT total_rows FROM imports WHERE org_id = $1 AND import_id = $2) AS total_rows,
			(SELECT status FROM imports WHERE org_id = $1 AND import_id = $2) AS current_status`,
		[orgId, importId],
	);
	const row = countsRes.rows[0];
	if (!row) return;
	const done = Number(row.done_count ?? 0);
	const failed = Number(row.failed_count ?? 0);
	const total = Number(row.total_rows ?? 0);
	const currentStatus = String(row.current_status ?? "processing");
	if (currentStatus === "refused") return;

	let nextStatus = "processing";
	let completedAtSql = "NULL";
	if (done + failed >= total) {
		nextStatus = failed === 0 ? "completed" : done === 0 ? "failed" : "completed_with_errors";
		completedAtSql = "NOW()";
	}

	await client.query(
		`UPDATE imports
		 SET rows_done = $3,
		     rows_failed = $4,
		     status = $5,
		     updated_at = NOW(),
		     completed_at = ${completedAtSql}
		 WHERE org_id = $1 AND import_id = $2`,
		[orgId, importId, done, failed, nextStatus],
	);
}

export async function processOrderImportBatch(
	batch: MessageBatch<OrderImportBatchMessage>,
	env: Env,
): Promise<void> {
	for (const message of batch.messages) {
		const payload = message.body;
		const trace = payload.traceId
			? { traceId: payload.traceId, spanId: "0000000000000000", requestId: payload.importId }
			: createTraceContext(payload.importId);
		const tenantCtx: TenantContext = {
			orgId: payload.tenant.orgId,
			userId: payload.tenant.userId,
			email: "",
			orgName: "",
			role: payload.tenant.role,
			scopes: [],
			tier: payload.tenant.tier,
			databaseBinding:
				payload.tenant.tier === "dedicated"
					? "HYPERDRIVE_ENTERPRISE"
					: "HYPERDRIVE",
			requestId: payload.importId,
			traceId: trace.traceId,
			origin: "",
		};

		try {
			await withSpan(
				{
					component: "queue",
					operation: "consume_order_import_batch",
					trace,
					orgId: tenantCtx.orgId,
					userId: tenantCtx.userId,
					meta: { importId: payload.importId, rowCount: payload.rows.length },
				},
				async () => {
			const memberCheck = await isActiveImporterMember(
				env,
				tenantCtx.userId,
				tenantCtx.orgId,
			);

			await withTenantDatabase(tenantCtx, env, async (client) => {
				const impRes = await client.query(
					`SELECT import_id, status FROM imports WHERE org_id = $1 AND import_id = $2 LIMIT 1`,
					[tenantCtx.orgId, payload.importId],
				);
				if (impRes.rows.length === 0) {
					return;
				}
				if (impRes.rows[0]?.status === "refused") {
					return;
				}

				if (!memberCheck.allowed) {
					await client.query(
						`UPDATE imports
						 SET status = 'refused',
						     refused_reason = $3,
						     updated_at = NOW(),
						     completed_at = NOW()
						 WHERE org_id = $1 AND import_id = $2`,
						[
							tenantCtx.orgId,
							payload.importId,
							memberCheck.reason ?? "Import refused.",
						],
					);
					return;
				}

				for (const row of payload.rows) {
					if (!row.customerId) {
						await client.query(
							`INSERT INTO import_row_errors (import_id, org_id, row_number, reason, raw_row)
							 VALUES ($1, $2, $3, $4, $5)
							 ON CONFLICT (import_id, row_number) DO NOTHING`,
							[payload.importId, tenantCtx.orgId, row.rowNumber, "Missing customer_id.", row.raw],
						);
						continue;
					}
					if (!/^\d{4}-\d{2}-\d{2}$/.test(row.orderDate) || Number.isNaN(Date.parse(row.orderDate))) {
						await client.query(
							`INSERT INTO import_row_errors (import_id, org_id, row_number, reason, raw_row)
							 VALUES ($1, $2, $3, $4, $5)
							 ON CONFLICT (import_id, row_number) DO NOTHING`,
							[payload.importId, tenantCtx.orgId, row.rowNumber, `Invalid order_date "${row.orderDate}" (expected YYYY-MM-DD).`, row.raw],
						);
						continue;
					}
					if (!row.productSku) {
						await client.query(
							`INSERT INTO import_row_errors (import_id, org_id, row_number, reason, raw_row)
							 VALUES ($1, $2, $3, $4, $5)
							 ON CONFLICT (import_id, row_number) DO NOTHING`,
							[payload.importId, tenantCtx.orgId, row.rowNumber, "Missing product_sku.", row.raw],
						);
						continue;
					}
					if (!Number.isInteger(row.quantity) || row.quantity <= 0) {
						await client.query(
							`INSERT INTO import_row_errors (import_id, org_id, row_number, reason, raw_row)
							 VALUES ($1, $2, $3, $4, $5)
							 ON CONFLICT (import_id, row_number) DO NOTHING`,
							[payload.importId, tenantCtx.orgId, row.rowNumber, `Invalid quantity "${row.quantity}" (must be a positive integer).`, row.raw],
						);
						continue;
					}

					const custRes = await client.query(
						`SELECT customer_id FROM customers WHERE org_id = $1 AND customer_id = $2 LIMIT 1`,
						[tenantCtx.orgId, row.customerId],
					);
					if (custRes.rows.length === 0) {
						await client.query(
							`INSERT INTO import_row_errors (import_id, org_id, row_number, reason, raw_row)
							 VALUES ($1, $2, $3, $4, $5)
							 ON CONFLICT (import_id, row_number) DO NOTHING`,
							[payload.importId, tenantCtx.orgId, row.rowNumber, `Customer "${row.customerId}" was not found.`, row.raw],
						);
						continue;
					}

					const prodRes = await client.query(
						`SELECT product_sku, unit_price_pkr FROM products WHERE org_id = $1 AND product_sku = $2 LIMIT 1`,
						[tenantCtx.orgId, row.productSku],
					);
					if (prodRes.rows.length === 0) {
						await client.query(
							`INSERT INTO import_row_errors (import_id, org_id, row_number, reason, raw_row)
							 VALUES ($1, $2, $3, $4, $5)
							 ON CONFLICT (import_id, row_number) DO NOTHING`,
							[payload.importId, tenantCtx.orgId, row.rowNumber, `Product "${row.productSku}" was not found.`, row.raw],
						);
						continue;
					}

					const unitPrice = Number(prodRes.rows[0]!.unit_price_pkr);
					const orderId = `ORD-${payload.importId}-${row.rowNumber}`;

					const insertOrderRes = await client.query(
						`INSERT INTO orders (order_id, org_id, customer_id, order_date, status, import_id, import_row_number)
						 VALUES ($1, $2, $3, $4::date, 'pending', $5, $6)
						 ON CONFLICT (org_id, import_id, import_row_number)
						 WHERE import_id IS NOT NULL AND import_row_number IS NOT NULL
						 DO NOTHING
						 RETURNING order_id`,
						[
							orderId,
							tenantCtx.orgId,
							row.customerId,
							row.orderDate,
							payload.importId,
							row.rowNumber,
						],
					);

					if (insertOrderRes.rows.length > 0) {
						await client.query(
							`INSERT INTO order_items (order_id, org_id, product_sku, quantity, unit_price_pkr)
							 VALUES ($1, $2, $3, $4, $5)
							 ON CONFLICT DO NOTHING`,
							[orderId, tenantCtx.orgId, row.productSku, row.quantity, unitPrice],
						);
					}
				}

				await syncImportProgress(client, payload.importId, tenantCtx.orgId);
			});
				},
			);

			message.ack();
		} catch (error) {
			console.error("Order import batch error; retrying message:", error);
			message.retry();
		}
	}
}

export async function processOrderImportDlqBatch(
	batch: MessageBatch<OrderImportBatchMessage>,
	env: Env,
): Promise<void> {
	for (const message of batch.messages) {
		const payload = message.body;
		const tenantCtx: TenantContext = {
			orgId: payload.tenant.orgId,
			userId: payload.tenant.userId,
			email: "",
			orgName: "",
			role: payload.tenant.role,
			scopes: [],
			tier: payload.tenant.tier,
			databaseBinding:
				payload.tenant.tier === "dedicated"
					? "HYPERDRIVE_ENTERPRISE"
					: "HYPERDRIVE",
			requestId: payload.importId,
			origin: "",
		};

		try {
			await withTenantDatabase(tenantCtx, env, async (client) => {
				for (const row of payload.rows) {
					const existingOrder = await client.query(
						`SELECT 1 FROM orders WHERE org_id = $1 AND import_id = $2 AND import_row_number = $3 LIMIT 1`,
						[tenantCtx.orgId, payload.importId, row.rowNumber],
					);
					if (existingOrder.rows.length > 0) continue;

					await client.query(
						`INSERT INTO import_row_errors (import_id, org_id, row_number, reason, raw_row)
						 VALUES ($1, $2, $3, $4, $5)
						 ON CONFLICT (import_id, row_number) DO NOTHING`,
						[
							payload.importId,
							tenantCtx.orgId,
							row.rowNumber,
							"Exceeded maximum queue retries (moved to dead-letter queue).",
							row.raw,
						],
					);
				}
				await syncImportProgress(client, payload.importId, tenantCtx.orgId);
			});
			message.ack();
		} catch (error) {
			console.error("Order import DLQ error:", error);
			message.ack();
		}
	}
}

export async function getImportStatus(
	env: Env,
	importId: string,
): Promise<z.infer<typeof GetImportStatusOutputSchema>> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const impRes = await client.query(
			`SELECT import_id, status, total_rows, rows_done, rows_failed, refused_reason
			 FROM imports
			 WHERE org_id = $1 AND started_by_user_id = $2 AND import_id = $3
			 LIMIT 1`,
			[tenant.orgId, tenant.userId, importId],
		);
		if (impRes.rows.length === 0) {
			throw new Error(`Import "${importId}" was not found for your account.`);
		}
		const imp = impRes.rows[0]!;
		const errRes = await client.query(
			`SELECT row_number, reason
			 FROM import_row_errors
			 WHERE org_id = $1 AND import_id = $2
			 ORDER BY row_number ASC
			 LIMIT 21`,
			[tenant.orgId, importId],
		);
		const truncatedErrors = errRes.rows.length > 20;
		const errorSummary = errRes.rows.slice(0, 20).map((r) => ({
			rowNumber: Number(r.row_number),
			reason: String(r.reason),
		}));

		const status = String(imp.status);
		const finished =
			status === "completed" ||
			status === "completed_with_errors" ||
			status === "refused" ||
			status === "failed";

		return {
			importId: String(imp.import_id),
			status,
			finished,
			totalRows: Number(imp.total_rows),
			rowsDone: Number(imp.rows_done),
			rowsFailed: Number(imp.rows_failed),
			refusedReason: imp.refused_reason ? String(imp.refused_reason) : null,
			errorSummary,
			truncatedErrors,
		};
	});
}
