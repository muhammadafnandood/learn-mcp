import { z } from "zod";
import { withTenantDatabase } from "./db.ts";
import { getTenantContext } from "./tenant.ts";

const BASELINE_OPENING_STOCK = 25;

export const ListStockSchema = z.object({
	lowStockThreshold: z.number().int().min(0).max(10000).optional().default(20),
	search: z.string().trim().max(120).optional(),
	categoryId: z.string().trim().max(64).optional(),
	lowStockOnly: z.boolean().optional().default(false),
});

export const StockItemSchema = z.object({
	productId: z.string(),
	name: z.string(),
	categoryId: z.string().nullable(),
	categoryName: z.string(),
	stockOnHand: z.number().int(),
	reorderPoint: z.number().int(),
	unitPricePkr: z.number(),
	stockValuePkr: z.number(),
	needsReorder: z.boolean(),
	lastMovementAt: z.string().nullable(),
});

export const ListStockOutputSchema = z.object({
	items: z.array(StockItemSchema),
	lowStockCount: z.number().int(),
	totalProducts: z.number().int(),
	totalUnitsOnHand: z.number().int(),
	totalInventoryValuePkr: z.number(),
});

export const GetProductDetailSchema = z.object({
	productId: z.string().trim().min(1).max(64),
});

export const StockMovementRowSchema = z.object({
	movementId: z.string(),
	productId: z.string(),
	productName: z.string(),
	delta: z.number().int(),
	reason: z.string(),
	createdAt: z.string(),
});

export const GetProductDetailOutputSchema = z.object({
	productId: z.string(),
	name: z.string(),
	categoryId: z.string().nullable(),
	categoryName: z.string(),
	unitPricePkr: z.number(),
	stockOnHand: z.number().int(),
	reorderPoint: z.number().int(),
	stockValuePkr: z.number(),
	needsReorder: z.boolean(),
	recentMovements: z.array(StockMovementRowSchema),
});

export const AdjustStockSchema = z.object({
	productId: z.string().trim().min(1).max(64),
	delta: z.number().int().min(-10000).max(10000).refine((n) => n !== 0, {
		message: "Stock adjustment delta must be non-zero.",
	}),
	reason: z.string().trim().min(2).max(240),
	reorderPoint: z.number().int().min(0).max(10000).optional(),
});

export const AdjustStockOutputSchema = z.object({
	movementId: z.string(),
	productId: z.string(),
	productName: z.string(),
	delta: z.number().int(),
	stockOnHand: z.number().int(),
	reorderPoint: z.number().int(),
	needsReorder: z.boolean(),
	reason: z.string(),
	createdAt: z.string(),
});

export const ListStockMovementsSchema = z.object({
	productId: z.string().trim().max(64).optional(),
	limit: z.number().int().min(1).max(100).optional().default(30),
});

export const ListStockMovementsOutputSchema = z.object({
	movements: z.array(StockMovementRowSchema),
	count: z.number().int(),
});

export const ListSuppliersSchema = z.object({
	search: z.string().trim().max(120).optional(),
});

export const SupplierRowSchema = z.object({
	supplierId: z.string(),
	name: z.string(),
	contactEmail: z.string().nullable(),
	leadTimeDays: z.number().int(),
	openPoCount: z.number().int(),
	totalPoValuePkr: z.number(),
});

export const ListSuppliersOutputSchema = z.object({
	suppliers: z.array(SupplierRowSchema),
	count: z.number().int(),
});

export const CreateSupplierSchema = z.object({
	supplierId: z.string().trim().min(2).max(64).optional(),
	name: z.string().trim().min(2).max(120),
	contactEmail: z.string().trim().email().optional(),
	leadTimeDays: z.number().int().min(1).max(90).optional().default(3),
});

export const CreateSupplierOutputSchema = z.object({
	supplier: SupplierRowSchema,
	created: z.boolean(),
});

export const PurchaseOrderLineInputSchema = z.object({
	productId: z.string().trim().min(1).max(64),
	quantity: z.number().int().min(1).max(10000),
	unitCostPkr: z.number().min(0).max(10_000_000).optional(),
});

export const CreatePurchaseOrderSchema = z.object({
	supplierId: z.string().trim().min(1).max(64),
	productId: z.string().trim().min(1).max(64).optional(),
	quantity: z.number().int().min(1).max(10000).optional(),
	items: z.array(PurchaseOrderLineInputSchema).min(1).max(25).optional(),
	status: z.enum(["draft", "submitted"]).optional().default("submitted"),
	notes: z.string().trim().max(400).optional(),
});

export const CreatePurchaseOrderOutputSchema = z.object({
	poId: z.string(),
	supplierId: z.string(),
	supplierName: z.string(),
	status: z.string(),
	totalPkr: z.number(),
	lineCount: z.number().int(),
});

export const ListPurchaseOrdersSchema = z.object({
	status: z.enum(["all", "draft", "submitted", "approved", "received", "cancelled"]).optional().default("all"),
	search: z.string().trim().max(120).optional(),
	limit: z.number().int().min(1).max(100).optional().default(30),
});

export const PurchaseOrderSummarySchema = z.object({
	poId: z.string(),
	supplierId: z.string(),
	supplierName: z.string(),
	status: z.string(),
	totalPkr: z.number(),
	lineCount: z.number().int(),
	notes: z.string().nullable(),
	createdAt: z.string(),
	receivedAt: z.string().nullable(),
});

export const ListPurchaseOrdersOutputSchema = z.object({
	purchaseOrders: z.array(PurchaseOrderSummarySchema),
	count: z.number().int(),
});

export const GetPurchaseOrderSchema = z.object({
	poId: z.string().trim().min(1).max(64),
});

export const PurchaseOrderLineDetailSchema = z.object({
	lineNo: z.number().int(),
	productId: z.string(),
	productName: z.string(),
	quantity: z.number().int(),
	unitCostPkr: z.number(),
	lineTotalPkr: z.number(),
	receivedQuantity: z.number().int(),
});

export const GetPurchaseOrderOutputSchema = z.object({
	poId: z.string(),
	supplierId: z.string(),
	supplierName: z.string(),
	supplierEmail: z.string().nullable(),
	leadTimeDays: z.number().int(),
	status: z.string(),
	totalPkr: z.number(),
	notes: z.string().nullable(),
	createdAt: z.string(),
	receivedAt: z.string().nullable(),
	items: z.array(PurchaseOrderLineDetailSchema),
});

export const UpdatePurchaseOrderStatusSchema = z.object({
	poId: z.string().trim().min(1).max(64),
	status: z.enum(["submitted", "approved", "received", "cancelled"]),
});

export const UpdatePurchaseOrderStatusOutputSchema = z.object({
	poId: z.string(),
	previousStatus: z.string(),
	status: z.string(),
	receivedAt: z.string().nullable(),
	stockMovementsCreated: z.number().int(),
});

export const InventoryAnalyticsOutputSchema = z.object({
	kpis: z.object({
		totalProducts: z.number().int(),
		totalUnitsOnHand: z.number().int(),
		totalInventoryValuePkr: z.number(),
		lowStockCount: z.number().int(),
		outOfStockCount: z.number().int(),
		openPoCount: z.number().int(),
		openPoValuePkr: z.number(),
		supplierCount: z.number().int(),
	}),
	categoryBreakdown: z.array(
		z.object({
			categoryName: z.string(),
			productCount: z.number().int(),
			unitsOnHand: z.number().int(),
			stockValuePkr: z.number(),
		}),
	),
	lowStockItems: z.array(StockItemSchema),
});

export async function listStockLevels(
	env: Env,
	options: number | z.input<typeof ListStockSchema> = 20,
): Promise<z.infer<typeof ListStockOutputSchema>> {
	const parsed =
		typeof options === "number"
			? ListStockSchema.parse({ lowStockThreshold: options })
			: ListStockSchema.parse(options ?? {});
	const tenant = getTenantContext();

	return withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT p.product_id,
			        p.name,
			        p.category_id,
			        COALESCE(c.name, 'Uncategorized') AS category_name,
			        p.catalog_price AS unit_price_pkr,
			        COALESCE(p.reorder_point, 20)::int AS reorder_point,
			        (${BASELINE_OPENING_STOCK} + COALESCE(SUM(sm.delta), 0))::int AS stock_on_hand,
			        MAX(sm.created_at) AS last_movement_at
			 FROM public.products p
			 LEFT JOIN public.categories c
			   ON c.org_id = p.org_id AND c.category_id = p.category_id
			 LEFT JOIN public.stock_movements sm
			   ON sm.org_id = p.org_id AND sm.product_id = p.product_id
			 WHERE p.org_id = $1
			 GROUP BY p.product_id, p.name, p.category_id, c.name, p.catalog_price, p.reorder_point
			 ORDER BY stock_on_hand ASC, p.product_id ASC`,
			[tenant.orgId],
		);

		const searchNeedle = parsed.search?.toLowerCase();
		const allItems = res.rows.map((r) => {
			const stockOnHand = Number(r.stock_on_hand);
			const unitPricePkr = Number(r.unit_price_pkr);
			const reorderPoint = Number(r.reorder_point ?? parsed.lowStockThreshold);
			const threshold =
				parsed.lowStockThreshold !== 20 ? parsed.lowStockThreshold : reorderPoint;
			return {
				productId: String(r.product_id),
				name: String(r.name),
				categoryId: r.category_id ? String(r.category_id) : null,
				categoryName: String(r.category_name ?? "Uncategorized"),
				stockOnHand,
				reorderPoint,
				unitPricePkr,
				stockValuePkr: Math.round(stockOnHand * unitPricePkr * 100) / 100,
				needsReorder: stockOnHand <= threshold,
				lastMovementAt: r.last_movement_at
					? new Date(String(r.last_movement_at)).toISOString()
					: null,
			};
		});

		const filtered = allItems.filter((item) => {
			if (parsed.categoryId && item.categoryId !== parsed.categoryId) return false;
			if (parsed.lowStockOnly && !item.needsReorder) return false;
			if (searchNeedle) {
				const hay = `${item.productId} ${item.name} ${item.categoryName}`.toLowerCase();
				if (!hay.includes(searchNeedle)) return false;
			}
			return true;
		});

		return {
			items: filtered,
			lowStockCount: filtered.filter((i) => i.needsReorder).length,
			totalProducts: filtered.length,
			totalUnitsOnHand: filtered.reduce((sum, i) => sum + i.stockOnHand, 0),
			totalInventoryValuePkr: Math.round(
				filtered.reduce((sum, i) => sum + i.stockValuePkr, 0) * 100,
			) / 100,
		};
	});
}

export async function getProductDetail(
	env: Env,
	productId: string,
): Promise<z.infer<typeof GetProductDetailOutputSchema>> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const prodRes = await client.query(
			`SELECT p.product_id,
			        p.name,
			        p.category_id,
			        COALESCE(c.name, 'Uncategorized') AS category_name,
			        p.catalog_price AS unit_price_pkr,
			        COALESCE(p.reorder_point, 20)::int AS reorder_point,
			        (${BASELINE_OPENING_STOCK} + COALESCE(SUM(sm.delta), 0))::int AS stock_on_hand
			 FROM public.products p
			 LEFT JOIN public.categories c
			   ON c.org_id = p.org_id AND c.category_id = p.category_id
			 LEFT JOIN public.stock_movements sm
			   ON sm.org_id = p.org_id AND sm.product_id = p.product_id
			 WHERE p.org_id = $1 AND p.product_id = $2
			 GROUP BY p.product_id, p.name, p.category_id, c.name, p.catalog_price, p.reorder_point
			 LIMIT 1`,
			[tenant.orgId, productId],
		);
		if (prodRes.rows.length === 0) {
			throw new Error(`Product "${productId}" was not found for your company.`);
		}
		const row = prodRes.rows[0]!;
		const stockOnHand = Number(row.stock_on_hand);
		const unitPricePkr = Number(row.unit_price_pkr);
		const reorderPoint = Number(row.reorder_point ?? 20);

		const movRes = await client.query(
			`SELECT sm.movement_id, sm.product_id, p.name AS product_name, sm.delta, sm.reason, sm.created_at
			 FROM public.stock_movements sm
			 JOIN public.products p
			   ON p.org_id = sm.org_id AND p.product_id = sm.product_id
			 WHERE sm.org_id = $1 AND sm.product_id = $2
			 ORDER BY sm.created_at DESC
			 LIMIT 15`,
			[tenant.orgId, productId],
		);

		return {
			productId: String(row.product_id),
			name: String(row.name),
			categoryId: row.category_id ? String(row.category_id) : null,
			categoryName: String(row.category_name ?? "Uncategorized"),
			unitPricePkr,
			stockOnHand,
			reorderPoint,
			stockValuePkr: Math.round(stockOnHand * unitPricePkr * 100) / 100,
			needsReorder: stockOnHand <= reorderPoint,
			recentMovements: movRes.rows.map((m) => ({
				movementId: String(m.movement_id),
				productId: String(m.product_id),
				productName: String(m.product_name),
				delta: Number(m.delta),
				reason: String(m.reason),
				createdAt: new Date(String(m.created_at)).toISOString(),
			})),
		};
	});
}

export async function adjustStock(
	env: Env,
	input: z.infer<typeof AdjustStockSchema>,
): Promise<z.infer<typeof AdjustStockOutputSchema>> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		await client.query("BEGIN");
		try {
			const prodRes = await client.query(
				`SELECT p.product_id, p.name, COALESCE(p.reorder_point, 20)::int AS reorder_point,
				        (${BASELINE_OPENING_STOCK} + COALESCE(SUM(sm.delta), 0))::int AS stock_on_hand
				 FROM public.products p
				 LEFT JOIN public.stock_movements sm
				   ON sm.org_id = p.org_id AND sm.product_id = p.product_id
				 WHERE p.org_id = $1 AND p.product_id = $2
				 GROUP BY p.product_id, p.name, p.reorder_point
				 LIMIT 1`,
				[tenant.orgId, input.productId],
			);
			if (prodRes.rows.length === 0) {
				throw new Error(`Product "${input.productId}" was not found for your company.`);
			}
			const prod = prodRes.rows[0]!;
			const currentStock = Number(prod.stock_on_hand);
			const nextStock = currentStock + input.delta;
			if (nextStock < 0) {
				throw new Error(
					`Insufficient stock for ${input.productId}: current stock is ${currentStock}, cannot adjust by ${input.delta}.`,
				);
			}

			let reorderPoint = Number(prod.reorder_point ?? 20);
			if (typeof input.reorderPoint === "number") {
				reorderPoint = input.reorderPoint;
				await client.query(
					`UPDATE public.products SET reorder_point = $3 WHERE org_id = $1 AND product_id = $2`,
					[tenant.orgId, input.productId, reorderPoint],
				);
			}

			const movementId = `MOV-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
			const insertRes = await client.query(
				`INSERT INTO public.stock_movements (movement_id, org_id, product_id, delta, reason)
				 VALUES ($1, $2, $3, $4, $5)
				 RETURNING created_at`,
				[movementId, tenant.orgId, input.productId, input.delta, input.reason],
			);

			await client.query("COMMIT");
			return {
				movementId,
				productId: String(prod.product_id),
				productName: String(prod.name),
				delta: input.delta,
				stockOnHand: nextStock,
				reorderPoint,
				needsReorder: nextStock <= reorderPoint,
				reason: input.reason,
				createdAt: new Date(String(insertRes.rows[0]!.created_at)).toISOString(),
			};
		} catch (err) {
			await client.query("ROLLBACK");
			throw err;
		}
	});
}

export async function listStockMovements(
	env: Env,
	options: z.input<typeof ListStockMovementsSchema> = {},
): Promise<z.infer<typeof ListStockMovementsOutputSchema>> {
	const parsed = ListStockMovementsSchema.parse(options ?? {});
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const res = parsed.productId
			? await client.query(
					`SELECT sm.movement_id, sm.product_id, p.name AS product_name, sm.delta, sm.reason, sm.created_at
					 FROM public.stock_movements sm
					 JOIN public.products p
					   ON p.org_id = sm.org_id AND p.product_id = sm.product_id
					 WHERE sm.org_id = $1 AND sm.product_id = $2
					 ORDER BY sm.created_at DESC
					 LIMIT $3`,
					[tenant.orgId, parsed.productId, parsed.limit],
				)
			: await client.query(
					`SELECT sm.movement_id, sm.product_id, p.name AS product_name, sm.delta, sm.reason, sm.created_at
					 FROM public.stock_movements sm
					 JOIN public.products p
					   ON p.org_id = sm.org_id AND p.product_id = sm.product_id
					 WHERE sm.org_id = $1
					 ORDER BY sm.created_at DESC
					 LIMIT $2`,
					[tenant.orgId, parsed.limit],
				);

		const movements = res.rows.map((m) => ({
			movementId: String(m.movement_id),
			productId: String(m.product_id),
			productName: String(m.product_name),
			delta: Number(m.delta),
			reason: String(m.reason),
			createdAt: new Date(String(m.created_at)).toISOString(),
		}));
		return { movements, count: movements.length };
	});
}

export async function listSuppliers(
	env: Env,
	options: z.input<typeof ListSuppliersSchema> = {},
): Promise<z.infer<typeof ListSuppliersOutputSchema>> {
	const parsed = ListSuppliersSchema.parse(options ?? {});
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT s.supplier_id,
			        s.name,
			        s.contact_email,
			        s.lead_time_days,
			        COUNT(po.po_id) FILTER (WHERE po.status IN ('draft', 'submitted', 'approved'))::int AS open_po_count,
			        COALESCE(SUM(po.total_pkr) FILTER (WHERE po.status <> 'cancelled'), 0)::numeric AS total_po_value_pkr
			 FROM public.suppliers s
			 LEFT JOIN public.purchase_orders po
			   ON po.org_id = s.org_id AND po.supplier_id = s.supplier_id
			 WHERE s.org_id = $1
			 GROUP BY s.supplier_id, s.name, s.contact_email, s.lead_time_days
			 ORDER BY s.name ASC`,
			[tenant.orgId],
		);

		const needle = parsed.search?.toLowerCase();
		const suppliers = res.rows
			.map((r) => ({
				supplierId: String(r.supplier_id),
				name: String(r.name),
				contactEmail: r.contact_email ? String(r.contact_email) : null,
				leadTimeDays: Number(r.lead_time_days),
				openPoCount: Number(r.open_po_count ?? 0),
				totalPoValuePkr: Number(r.total_po_value_pkr ?? 0),
			}))
			.filter((s) => {
				if (!needle) return true;
				return `${s.supplierId} ${s.name} ${s.contactEmail ?? ""}`
					.toLowerCase()
					.includes(needle);
			});

		return { suppliers, count: suppliers.length };
	});
}

export async function createSupplier(
	env: Env,
	input: z.infer<typeof CreateSupplierSchema>,
): Promise<z.infer<typeof CreateSupplierOutputSchema>> {
	const tenant = getTenantContext();
	const supplierId =
		input.supplierId?.trim() ||
		`SUP-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

	return withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`INSERT INTO public.suppliers (org_id, supplier_id, name, contact_email, lead_time_days)
			 VALUES ($1, $2, $3, $4, $5)
			 ON CONFLICT (org_id, supplier_id) DO UPDATE
			   SET name = EXCLUDED.name,
			       contact_email = EXCLUDED.contact_email,
			       lead_time_days = EXCLUDED.lead_time_days
			 RETURNING supplier_id, name, contact_email, lead_time_days`,
			[
				tenant.orgId,
				supplierId,
				input.name,
				input.contactEmail ?? null,
				input.leadTimeDays,
			],
		);
		const row = res.rows[0]!;
		return {
			supplier: {
				supplierId: String(row.supplier_id),
				name: String(row.name),
				contactEmail: row.contact_email ? String(row.contact_email) : null,
				leadTimeDays: Number(row.lead_time_days),
				openPoCount: 0,
				totalPoValuePkr: 0,
			},
			created: true,
		};
	});
}

export async function createPurchaseOrder(
	env: Env,
	input: z.infer<typeof CreatePurchaseOrderSchema>,
): Promise<z.infer<typeof CreatePurchaseOrderOutputSchema>> {
	const tenant = getTenantContext();
	const lines =
		input.items && input.items.length > 0
			? input.items
			: input.productId && input.quantity
				? [{ productId: input.productId, quantity: input.quantity }]
				: null;

	if (!lines || lines.length === 0) {
		throw new Error("Provide at least one product line item (productId and quantity) to create a purchase order.");
	}

	return withTenantDatabase(tenant, env, async (client) => {
		await client.query("BEGIN");
		try {
			const supRes = await client.query(
				`SELECT supplier_id, name FROM public.suppliers WHERE org_id = $1 AND supplier_id = $2 LIMIT 1`,
				[tenant.orgId, input.supplierId],
			);
			if (supRes.rows.length === 0) {
				throw new Error(`Supplier "${input.supplierId}" was not found for your company.`);
			}
			const supplierName = String(supRes.rows[0]!.name);

			let totalPkr = 0;
			const resolvedLines: Array<{
				lineNo: number;
				productId: string;
				quantity: number;
				unitCostPkr: number;
			}> = [];

			for (let idx = 0; idx < lines.length; idx += 1) {
				const line = lines[idx]!;
				const prodRes = await client.query(
					`SELECT product_id, catalog_price AS unit_price_pkr FROM public.products WHERE org_id = $1 AND product_id = $2 LIMIT 1`,
					[tenant.orgId, line.productId],
				);
				if (prodRes.rows.length === 0) {
					throw new Error(`Product "${line.productId}" was not found for your company.`);
				}
				const unitCostPkr =
					typeof line.unitCostPkr === "number"
						? line.unitCostPkr
						: Number(prodRes.rows[0]!.unit_price_pkr);
				totalPkr += Math.round(unitCostPkr * line.quantity);
				resolvedLines.push({
					lineNo: idx + 1,
					productId: line.productId,
					quantity: line.quantity,
					unitCostPkr,
				});
			}

			const poId = `PO-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

			await client.query(
				`INSERT INTO public.purchase_orders (po_id, org_id, supplier_id, status, total_pkr, notes, created_by_user_id)
				 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
				[
					poId,
					tenant.orgId,
					input.supplierId,
					input.status,
					totalPkr,
					input.notes ?? null,
					tenant.userId,
				],
			);

			for (const line of resolvedLines) {
				await client.query(
					`INSERT INTO public.purchase_order_items (po_id, org_id, line_no, product_id, quantity, unit_cost_pkr, received_quantity)
					 VALUES ($1, $2, $3, $4, $5, $6::numeric, 0)`,
					[
						poId,
						tenant.orgId,
						line.lineNo,
						line.productId,
						line.quantity,
						line.unitCostPkr,
					],
				);
			}

			await client.query("COMMIT");
			return {
				poId,
				supplierId: input.supplierId,
				supplierName,
				status: input.status,
				totalPkr,
				lineCount: resolvedLines.length,
			};
		} catch (err) {
			await client.query("ROLLBACK");
			throw err;
		}
	});
}

export async function listPurchaseOrders(
	env: Env,
	options: z.input<typeof ListPurchaseOrdersSchema> = {},
): Promise<z.infer<typeof ListPurchaseOrdersOutputSchema>> {
	const parsed = ListPurchaseOrdersSchema.parse(options ?? {});
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT po.po_id,
			        po.supplier_id,
			        s.name AS supplier_name,
			        po.status,
			        po.total_pkr,
			        po.notes,
			        po.created_at,
			        po.received_at,
			        COUNT(poi.line_no)::int AS line_count
			 FROM public.purchase_orders po
			 JOIN public.suppliers s
			   ON s.org_id = po.org_id AND s.supplier_id = po.supplier_id
			 LEFT JOIN public.purchase_order_items poi
			   ON poi.org_id = po.org_id AND poi.po_id = po.po_id
			 WHERE po.org_id = $1
			 GROUP BY po.po_id, po.supplier_id, s.name, po.status, po.total_pkr, po.notes, po.created_at, po.received_at
			 ORDER BY po.created_at DESC
			 LIMIT $2`,
			[tenant.orgId, parsed.limit],
		);

		const needle = parsed.search?.toLowerCase();
		const purchaseOrders = res.rows
			.map((r) => ({
				poId: String(r.po_id),
				supplierId: String(r.supplier_id),
				supplierName: String(r.supplier_name),
				status: String(r.status),
				totalPkr: Number(r.total_pkr),
				lineCount: Number(r.line_count ?? 0),
				notes: r.notes ? String(r.notes) : null,
				createdAt: new Date(String(r.created_at)).toISOString(),
				receivedAt: r.received_at ? new Date(String(r.received_at)).toISOString() : null,
			}))
			.filter((po) => {
				if (parsed.status !== "all" && po.status !== parsed.status) return false;
				if (needle) {
					const hay = `${po.poId} ${po.supplierId} ${po.supplierName} ${po.notes ?? ""}`.toLowerCase();
					if (!hay.includes(needle)) return false;
				}
				return true;
			});

		return { purchaseOrders, count: purchaseOrders.length };
	});
}

export async function getPurchaseOrder(
	env: Env,
	poId: string,
): Promise<z.infer<typeof GetPurchaseOrderOutputSchema>> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const poRes = await client.query(
			`SELECT po.po_id, po.supplier_id, s.name AS supplier_name, s.contact_email, s.lead_time_days,
			        po.status, po.total_pkr, po.notes, po.created_at, po.received_at
			 FROM public.purchase_orders po
			 JOIN public.suppliers s
			   ON s.org_id = po.org_id AND s.supplier_id = po.supplier_id
			 WHERE po.org_id = $1 AND po.po_id = $2
			 LIMIT 1`,
			[tenant.orgId, poId],
		);
		if (poRes.rows.length === 0) {
			throw new Error(`Purchase order "${poId}" was not found for your company.`);
		}
		const po = poRes.rows[0]!;
		const itemsRes = await client.query(
			`SELECT poi.line_no, poi.product_id, p.name AS product_name,
			        poi.quantity, poi.unit_cost_pkr, poi.received_quantity
			 FROM public.purchase_order_items poi
			 JOIN public.products p
			   ON p.org_id = poi.org_id AND p.product_id = poi.product_id
			 WHERE poi.org_id = $1 AND poi.po_id = $2
			 ORDER BY poi.line_no ASC`,
			[tenant.orgId, poId],
		);

		return {
			poId: String(po.po_id),
			supplierId: String(po.supplier_id),
			supplierName: String(po.supplier_name),
			supplierEmail: po.contact_email ? String(po.contact_email) : null,
			leadTimeDays: Number(po.lead_time_days),
			status: String(po.status),
			totalPkr: Number(po.total_pkr),
			notes: po.notes ? String(po.notes) : null,
			createdAt: new Date(String(po.created_at)).toISOString(),
			receivedAt: po.received_at ? new Date(String(po.received_at)).toISOString() : null,
			items: itemsRes.rows.map((item) => {
				const quantity = Number(item.quantity);
				const unitCostPkr = Number(item.unit_cost_pkr);
				return {
					lineNo: Number(item.line_no),
					productId: String(item.product_id),
					productName: String(item.product_name),
					quantity,
					unitCostPkr,
					lineTotalPkr: Math.round(quantity * unitCostPkr * 100) / 100,
					receivedQuantity: Number(item.received_quantity ?? 0),
				};
			}),
		};
	});
}

export async function updatePurchaseOrderStatus(
	env: Env,
	input: z.infer<typeof UpdatePurchaseOrderStatusSchema>,
): Promise<z.infer<typeof UpdatePurchaseOrderStatusOutputSchema>> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		await client.query("BEGIN");
		try {
			const poRes = await client.query(
				`SELECT po_id, status FROM public.purchase_orders WHERE org_id = $1 AND po_id = $2 LIMIT 1`,
				[tenant.orgId, input.poId],
			);
			if (poRes.rows.length === 0) {
				throw new Error(`Purchase order "${input.poId}" was not found for your company.`);
			}
			const previousStatus = String(poRes.rows[0]!.status);
			if (previousStatus === "received" || previousStatus === "cancelled") {
				throw new Error(
					`Purchase order "${input.poId}" is already ${previousStatus} and cannot be changed.`,
				);
			}

			const isReceiving = input.status === "received";
			const updRes = await client.query(
				`UPDATE public.purchase_orders
				 SET status = $3,
				     received_at = CASE WHEN $4 THEN NOW() ELSE received_at END
				 WHERE org_id = $1 AND po_id = $2
				 RETURNING received_at`,
				[tenant.orgId, input.poId, input.status, isReceiving],
			);

			let stockMovementsCreated = 0;
			if (isReceiving) {
				const itemsRes = await client.query(
					`SELECT line_no, product_id, quantity
					 FROM public.purchase_order_items
					 WHERE org_id = $1 AND po_id = $2`,
					[tenant.orgId, input.poId],
				);
				for (const item of itemsRes.rows) {
					const qty = Number(item.quantity);
					const prodId = String(item.product_id);
					const movId = `MOV-PO-${input.poId.slice(-8)}-${item.line_no}`;
					await client.query(
						`INSERT INTO public.stock_movements (movement_id, org_id, product_id, delta, reason)
						 VALUES ($1, $2, $3, $4, $5)
						 ON CONFLICT (movement_id) DO NOTHING`,
						[movId, tenant.orgId, prodId, qty, `Received PO ${input.poId}`],
					);
					await client.query(
						`UPDATE public.purchase_order_items
						 SET received_quantity = $4
						 WHERE org_id = $1 AND po_id = $2 AND line_no = $3`,
						[tenant.orgId, input.poId, Number(item.line_no), qty],
					);
					stockMovementsCreated += 1;
				}
			}

			await client.query("COMMIT");
			const receivedAt = updRes.rows[0]?.received_at
				? new Date(String(updRes.rows[0].received_at)).toISOString()
				: null;

			return {
				poId: input.poId,
				previousStatus,
				status: input.status,
				receivedAt,
				stockMovementsCreated,
			};
		} catch (err) {
			await client.query("ROLLBACK");
			throw err;
		}
	});
}

export async function getInventoryAnalytics(
	env: Env,
): Promise<z.infer<typeof InventoryAnalyticsOutputSchema>> {
	const tenant = getTenantContext();
	const stock = await listStockLevels(env, {});

	return withTenantDatabase(tenant, env, async (client) => {
		const poStatsRes = await client.query(
			`SELECT COUNT(*) FILTER (WHERE status IN ('draft', 'submitted', 'approved'))::int AS open_po_count,
			        COALESCE(SUM(total_pkr) FILTER (WHERE status IN ('draft', 'submitted', 'approved')), 0)::numeric AS open_po_value_pkr
			 FROM public.purchase_orders
			 WHERE org_id = $1`,
			[tenant.orgId],
		);
		const supCountRes = await client.query(
			`SELECT COUNT(*)::int AS supplier_count FROM public.suppliers WHERE org_id = $1`,
			[tenant.orgId],
		);

		const categoryMap = new Map<
			string,
			{ categoryName: string; productCount: number; unitsOnHand: number; stockValuePkr: number }
		>();
		for (const item of stock.items) {
			const existing = categoryMap.get(item.categoryName) ?? {
				categoryName: item.categoryName,
				productCount: 0,
				unitsOnHand: 0,
				stockValuePkr: 0,
			};
			existing.productCount += 1;
			existing.unitsOnHand += item.stockOnHand;
			existing.stockValuePkr = Math.round((existing.stockValuePkr + item.stockValuePkr) * 100) / 100;
			categoryMap.set(item.categoryName, existing);
		}

		const poStats = poStatsRes.rows[0];
		const supStats = supCountRes.rows[0];

		return {
			kpis: {
				totalProducts: stock.totalProducts,
				totalUnitsOnHand: stock.totalUnitsOnHand,
				totalInventoryValuePkr: stock.totalInventoryValuePkr,
				lowStockCount: stock.lowStockCount,
				outOfStockCount: stock.items.filter((i) => i.stockOnHand <= 0).length,
				openPoCount: Number(poStats?.open_po_count ?? 0),
				openPoValuePkr: Number(poStats?.open_po_value_pkr ?? 0),
				supplierCount: Number(supStats?.supplier_count ?? 0),
			},
			categoryBreakdown: Array.from(categoryMap.values()).sort(
				(a, b) => b.stockValuePkr - a.stockValuePkr,
			),
			lowStockItems: stock.items.filter((i) => i.needsReorder),
		};
	});
}

export async function seedDemoCatalogForTenant(env: Env): Promise<{
	categories: number;
	products: number;
	suppliers: number;
	stockMovements: number;
	purchaseOrders: number;
}> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		await client.query("BEGIN");
		try {
			const cats = [
				{ id: "CAT-GRAINS", name: "Grains & Staples" },
				{ id: "CAT-OILS", name: "Cooking Oils & Ghee" },
				{ id: "CAT-BEV", name: "Tea & Beverages" },
				{ id: "CAT-DAIRY", name: "Dairy & Essentials" },
			];
			let categories = 0;
			for (const c of cats) {
				const res = await client.query(
					`INSERT INTO public.categories (org_id, category_id, name)
					 VALUES ($1, $2, $3)
					 ON CONFLICT (org_id, category_id) DO NOTHING`,
					[tenant.orgId, c.id, c.name],
				);
				categories += res.rowCount ?? 0;
			}

			const prods = [
				{ id: "SKU-RICE-25KG", cat: "CAT-GRAINS", name: "Super Kernel Basmati Rice 25kg", price: 6850, reorder: 20, delta: -16 },
				{ id: "SKU-FLOUR-20KG", cat: "CAT-GRAINS", name: "Fine Chakki Atta 20kg", price: 2950, reorder: 25, delta: -12 },
				{ id: "SKU-OIL-5L", cat: "CAT-OILS", name: "Pure Canola Cooking Oil 5L", price: 2650, reorder: 18, delta: 15 },
				{ id: "SKU-GHEE-5KG", cat: "CAT-OILS", name: "Banaspati Ghee Tin 5kg", price: 2780, reorder: 15, delta: -14 },
				{ id: "SKU-TEA-900G", cat: "CAT-BEV", name: "Tapal Danedar Black Tea 900g", price: 1580, reorder: 20, delta: 22 },
				{ id: "SKU-SUGAR-50KG", cat: "CAT-GRAINS", name: "Refined White Sugar 50kg", price: 7200, reorder: 12, delta: -18 },
				{ id: "SKU-MILK-12L", cat: "CAT-DAIRY", name: "UHT Full Cream Milk Carton 12x1L", price: 3360, reorder: 20, delta: 10 },
				{ id: "SKU-SALT-24PK", cat: "CAT-GRAINS", name: "Iodized Pink Salt 24x800g", price: 1440, reorder: 15, delta: -11 },
			];
			let products = 0;
			let stockMovements = 0;
			for (const p of prods) {
				const pRes = await client.query(
					`INSERT INTO public.products (org_id, product_id, category_id, name, catalog_price, reorder_point)
					 VALUES ($1, $2, $3, $4, $5::numeric, $6)
					 ON CONFLICT (org_id, product_id) DO NOTHING`,
					[tenant.orgId, p.id, p.cat, p.name, p.price, p.reorder],
				);
				products += pRes.rowCount ?? 0;

				const movId = `MOV-DEMO-${tenant.orgId.slice(0, 8)}-${p.id}`;
				const mRes = await client.query(
					`INSERT INTO public.stock_movements (movement_id, org_id, product_id, delta, reason)
					 VALUES ($1, $2, $3, $4, $5)
					 ON CONFLICT (movement_id) DO NOTHING`,
					[
						movId,
						tenant.orgId,
						p.id,
						p.delta,
						p.delta < 0 ? "Opening outbound allocation" : "Opening warehouse restock",
					],
				);
				stockMovements += mRes.rowCount ?? 0;
			}

			const sups = [
				{ id: "SUP-KHI-01", name: "Indus Grain & Staples Pvt Ltd", email: "orders@indusgrain.pk", lead: 2 },
				{ id: "SUP-LHE-02", name: "Punjab Edible Oils & Dairy", email: "dispatch@punjaboils.pk", lead: 4 },
				{ id: "SUP-ISB-03", name: "Northern Tea & Beverages Co.", email: "supply@northerntea.pk", lead: 3 },
			];
			let suppliers = 0;
			for (const s of sups) {
				const sRes = await client.query(
					`INSERT INTO public.suppliers (org_id, supplier_id, name, contact_email, lead_time_days)
					 VALUES ($1, $2, $3, $4, $5)
					 ON CONFLICT (org_id, supplier_id) DO NOTHING`,
					[tenant.orgId, s.id, s.name, s.email, s.lead],
				);
				suppliers += sRes.rowCount ?? 0;
			}

			const poId = `PO-DEMO-${tenant.orgId.slice(0, 8).toUpperCase()}-01`;
			const poRes = await client.query(
				`INSERT INTO public.purchase_orders (po_id, org_id, supplier_id, status, total_pkr, notes, created_by_user_id)
				 VALUES ($1, $2, 'SUP-KHI-01', 'submitted', 137000, 'Urgent basmati rice restock', $3)
				 ON CONFLICT (po_id) DO NOTHING`,
				[poId, tenant.orgId, tenant.userId],
			);
			const purchaseOrders = poRes.rowCount ?? 0;
			await client.query(
				`INSERT INTO public.purchase_order_items (po_id, org_id, line_no, product_id, quantity, unit_cost_pkr, received_quantity)
				 VALUES ($1, $2, 1, 'SKU-RICE-25KG', 20, 6850, 0)
				 ON CONFLICT (org_id, po_id, line_no) DO NOTHING`,
				[poId, tenant.orgId],
			);

			await client.query("COMMIT");
			return { categories, products, suppliers, stockMovements, purchaseOrders };
		} catch (err) {
			await client.query("ROLLBACK");
			throw err;
		}
	});
}
