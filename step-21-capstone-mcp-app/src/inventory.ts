import { z } from "zod";
import { withTenantDatabase } from "./db.ts";
import { getTenantContext } from "./tenant.ts";

export const ListStockSchema = z.object({
	lowStockThreshold: z.number().int().min(0).max(10000).optional().default(20),
});

export const ListStockOutputSchema = z.object({
	items: z.array(
		z.object({
			productId: z.string(),
			name: z.string(),
			stockOnHand: z.number().int(),
			unitPricePkr: z.number(),
			needsReorder: z.boolean(),
		}),
	),
	lowStockCount: z.number().int(),
});

export const CreatePurchaseOrderSchema = z.object({
	supplierId: z.string().min(1),
	productId: z.string().min(1),
	quantity: z.number().int().min(1).max(10000),
	notes: z.string().max(400).optional(),
});

export const CreatePurchaseOrderOutputSchema = z.object({
	poId: z.string(),
	supplierId: z.string(),
	status: z.string(),
	totalPkr: z.number(),
});

export async function listStockLevels(
	env: Env,
	lowStockThreshold = 20,
): Promise<z.infer<typeof ListStockOutputSchema>> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT p.product_id,
			        p.name,
			        p.catalog_price AS unit_price_pkr,
			        COALESCE(SUM(sm.delta), 25)::int AS stock_on_hand
			 FROM products p
			 LEFT JOIN stock_movements sm
			   ON sm.org_id = p.org_id AND sm.product_id = p.product_id
			 WHERE p.org_id = $1
			 GROUP BY p.product_id, p.name, p.catalog_price
			 ORDER BY stock_on_hand ASC, p.product_id ASC`,
			[tenant.orgId],
		);
		const items = res.rows.map((r) => {
			const stockOnHand = Number(r.stock_on_hand);
			return {
				productId: String(r.product_id),
				name: String(r.name),
				stockOnHand,
				unitPricePkr: Number(r.unit_price_pkr),
				needsReorder: stockOnHand <= lowStockThreshold,
			};
		});
		return {
			items,
			lowStockCount: items.filter((i) => i.needsReorder).length,
		};
	});
}

export async function createPurchaseOrder(
	env: Env,
	input: z.infer<typeof CreatePurchaseOrderSchema>,
): Promise<z.infer<typeof CreatePurchaseOrderOutputSchema>> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const supRes = await client.query(
			`SELECT supplier_id FROM suppliers WHERE org_id = $1 AND supplier_id = $2 LIMIT 1`,
			[tenant.orgId, input.supplierId],
		);
		if (supRes.rows.length === 0) {
			throw new Error(`Supplier "${input.supplierId}" was not found for your company.`);
		}
		const prodRes = await client.query(
			`SELECT product_id, catalog_price AS unit_price_pkr FROM products WHERE org_id = $1 AND product_id = $2 LIMIT 1`,
			[tenant.orgId, input.productId],
		);
		if (prodRes.rows.length === 0) {
			throw new Error(`Product "${input.productId}" was not found for your company.`);
		}
		const unitPrice = Number(prodRes.rows[0]!.unit_price_pkr);
		const totalPkr = unitPrice * input.quantity;
		const poId = `PO-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

		await client.query(
			`INSERT INTO purchase_orders (po_id, org_id, supplier_id, status, total_pkr, notes, created_by_user_id)
			 VALUES ($1, $2, $3, 'submitted', $4, $5, $6)`,
			[poId, tenant.orgId, input.supplierId, totalPkr, input.notes ?? null, tenant.userId],
		);

		return {
			poId,
			supplierId: input.supplierId,
			status: "submitted",
			totalPkr,
		};
	});
}
