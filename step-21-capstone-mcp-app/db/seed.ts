import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Client } from "pg";
import { createManagedClient, loadDevVars } from "./env.ts";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);
export const DEMO_ORG_ID = "demo_org_stockroom";

/**
 * Copy Stockroom's sample data into `targetOrgId` while honoring FORCE ROW LEVEL SECURITY:
 * read the demo rows in one transaction scoped to `sourceOrgId`, then insert them in a
 * second transaction scoped to `targetOrgId`.
 */
export async function seedOrganizationSales(
	client: Client,
	targetOrgId: string,
	sourceOrgId = DEMO_ORG_ID,
): Promise<{
	categories: number;
	customers: number;
	products: number;
	orders: number;
	orderItems: number;
	flatSales: number;
	suppliers: number;
	stockMovements: number;
	purchaseOrders: number;
}> {
	const cleanTarget = targetOrgId.trim();
	if (!cleanTarget) {
		throw new Error("Target organization ID must not be empty.");
	}

	// Transaction 1: read demo rows under `sourceOrgId` tenant setting
	await client.query("BEGIN");
	let flatRows: Array<Record<string, unknown>> = [];
	let catRows: Array<{ category_id: string; name: string }> = [];
	let custRows: Array<{
		customer_id: string;
		name: string;
		email: string;
		city: string;
		phone: string;
	}> = [];
	let prodRows: Array<{
		product_id: string;
		category_id: string;
		name: string;
		catalog_price: string;
	}> = [];
	let ordRows: Array<{
		order_id: string;
		customer_id: string;
		order_date: string;
		status: string;
	}> = [];
	let itemRows: Array<{
		order_id: string;
		line_no: number;
		product_id: string;
		quantity: number;
		unit_price: string;
	}> = [];

	try {
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [sourceOrgId]);

		flatRows = (
			await client.query(
				`SELECT order_ref, order_date::text AS order_date, order_status,
					customer_ref, customer_name, customer_email, customer_city, customer_phone,
					product_ref, product_name, category_name, unit_price_raw, quantity_raw
				 FROM staging.flat_sales
				 WHERE org_id = $1`,
				[sourceOrgId],
			)
		).rows;

		catRows = (
			await client.query<{ category_id: string; name: string }>(
				"SELECT category_id, name FROM public.categories WHERE org_id = $1",
				[sourceOrgId],
			)
		).rows;

		custRows = (
			await client.query<{
				customer_id: string;
				name: string;
				email: string;
				city: string;
				phone: string;
			}>("SELECT customer_id, name, email, city, phone FROM public.customers WHERE org_id = $1", [
				sourceOrgId,
			])
		).rows;

		prodRows = (
			await client.query<{
				product_id: string;
				category_id: string;
				name: string;
				catalog_price: string;
			}>(
				"SELECT product_id, category_id, name, catalog_price::text AS catalog_price FROM public.products WHERE org_id = $1",
				[sourceOrgId],
			)
		).rows;

		ordRows = (
			await client.query<{
				order_id: string;
				customer_id: string;
				order_date: string;
				status: string;
			}>(
				"SELECT order_id, customer_id, order_date::text AS order_date, status FROM public.orders WHERE org_id = $1",
				[sourceOrgId],
			)
		).rows;

		itemRows = (
			await client.query<{
				order_id: string;
				line_no: number;
				product_id: string;
				quantity: number;
				unit_price: string;
			}>(
				"SELECT order_id, line_no, product_id, quantity, unit_price::text AS unit_price FROM public.order_items WHERE org_id = $1",
				[sourceOrgId],
			)
		).rows;

		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	}

	// Transaction 2: write rows under `cleanTarget` tenant setting
	await client.query("BEGIN");
	try {
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [cleanTarget]);

		let flatInserted = 0;
		for (const row of flatRows) {
			const res = await client.query(
				`INSERT INTO staging.flat_sales (
					org_id, order_ref, order_date, order_status,
					customer_ref, customer_name, customer_email, customer_city, customer_phone,
					product_ref, product_name, category_name, unit_price_raw, quantity_raw
				)
				SELECT $1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14
				WHERE NOT EXISTS (
					SELECT 1 FROM staging.flat_sales AS dst
					WHERE dst.org_id = $1 AND dst.order_ref = $2 AND dst.product_ref = $10
				)`,
				[
					cleanTarget,
					row.order_ref,
					row.order_date,
					row.order_status,
					row.customer_ref,
					row.customer_name,
					row.customer_email,
					row.customer_city,
					row.customer_phone,
					row.product_ref,
					row.product_name,
					row.category_name,
					row.unit_price_raw,
					row.quantity_raw,
				],
			);
			flatInserted += res.rowCount ?? 0;
		}

		let catsInserted = 0;
		for (const row of catRows) {
			const res = await client.query(
				`INSERT INTO public.categories (org_id, category_id, name)
				 VALUES ($1, $2, $3)
				 ON CONFLICT (org_id, category_id) DO NOTHING`,
				[cleanTarget, row.category_id, row.name],
			);
			catsInserted += res.rowCount ?? 0;
		}

		let custsInserted = 0;
		for (const row of custRows) {
			const res = await client.query(
				`INSERT INTO public.customers (org_id, customer_id, name, email, city, phone)
				 VALUES ($1, $2, $3, $4, $5, $6)
				 ON CONFLICT (org_id, customer_id) DO NOTHING`,
				[cleanTarget, row.customer_id, row.name, row.email, row.city, row.phone],
			);
			custsInserted += res.rowCount ?? 0;
		}

		let prodsInserted = 0;
		for (const row of prodRows) {
			const res = await client.query(
				`INSERT INTO public.products (org_id, product_id, category_id, name, catalog_price)
				 VALUES ($1, $2, $3, $4, $5::numeric)
				 ON CONFLICT (org_id, product_id) DO NOTHING`,
				[cleanTarget, row.product_id, row.category_id, row.name, row.catalog_price],
			);
			prodsInserted += res.rowCount ?? 0;
		}

		let ordsInserted = 0;
		for (const row of ordRows) {
			const res = await client.query(
				`INSERT INTO public.orders (org_id, order_id, customer_id, order_date, status)
				 VALUES ($1, $2, $3, $4::date, $5)
				 ON CONFLICT (org_id, order_id) DO NOTHING`,
				[cleanTarget, row.order_id, row.customer_id, row.order_date, row.status],
			);
			ordsInserted += res.rowCount ?? 0;
		}

		let itemsInserted = 0;
		for (const row of itemRows) {
			const res = await client.query(
				`INSERT INTO public.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
				 VALUES ($1, $2, $3, $4, $5, $6::numeric)
				 ON CONFLICT (org_id, order_id, line_no) DO NOTHING`,
				[cleanTarget, row.order_id, row.line_no, row.product_id, row.quantity, row.unit_price],
			);
			itemsInserted += res.rowCount ?? 0;
		}

		const defaultSuppliers = [
			{ id: "SUP-KHI-01", name: "Indus Grain & Staples Pvt Ltd", email: "orders@indusgrain.pk", lead: 2 },
			{ id: "SUP-LHE-02", name: "Punjab Edible Oils & Dairy", email: "dispatch@punjaboils.pk", lead: 4 },
			{ id: "SUP-ISB-03", name: "Northern Tea & Beverages Co.", email: "supply@northerntea.pk", lead: 3 },
		];
		let suppliersInserted = 0;
		for (const sup of defaultSuppliers) {
			const res = await client.query(
				`INSERT INTO public.suppliers (org_id, supplier_id, name, contact_email, lead_time_days)
				 VALUES ($1, $2, $3, $4, $5)
				 ON CONFLICT (org_id, supplier_id) DO NOTHING`,
				[cleanTarget, sup.id, sup.name, sup.email, sup.lead],
			);
			suppliersInserted += res.rowCount ?? 0;
		}

		let movementsInserted = 0;
		for (let i = 0; i < prodRows.length; i += 1) {
			const prod = prodRows[i]!;
			const delta = i % 3 === 0 ? -16 : i % 3 === 1 ? 15 : -8;
			const movId = `MOV-SEED-${cleanTarget.slice(0, 8)}-${prod.product_id}`;
			const res = await client.query(
				`INSERT INTO public.stock_movements (movement_id, org_id, product_id, delta, reason)
				 VALUES ($1, $2, $3, $4, $5)
				 ON CONFLICT (movement_id) DO NOTHING`,
				[
					movId,
					cleanTarget,
					prod.product_id,
					delta,
					delta < 0 ? "Initial outbound stock allocation (seed)" : "Initial warehouse restock (seed)",
				],
			);
			movementsInserted += res.rowCount ?? 0;
		}

		let posInserted = 0;
		const firstProd = prodRows[0];
		if (firstProd) {
			const seedPoId = `PO-SEED-${cleanTarget.slice(0, 8).toUpperCase()}-01`;
			const unitCost = Math.round(Number(firstProd.catalog_price) * 0.8);
			const qty = 25;
			const poRes = await client.query(
				`INSERT INTO public.purchase_orders (po_id, org_id, supplier_id, status, total_pkr, notes, created_by_user_id)
				 VALUES ($1, $2, $3, 'submitted', $4, $5, 'seed-system')
				 ON CONFLICT (po_id) DO NOTHING`,
				[seedPoId, cleanTarget, "SUP-KHI-01", unitCost * qty, "Initial seeded restock order"],
			);
			posInserted += poRes.rowCount ?? 0;
			await client.query(
				`INSERT INTO public.purchase_order_items (po_id, org_id, line_no, product_id, quantity, unit_cost_pkr, received_quantity)
				 VALUES ($1, $2, 1, $3, $4, $5::numeric, 0)
				 ON CONFLICT (org_id, po_id, line_no) DO NOTHING`,
				[seedPoId, cleanTarget, firstProd.product_id, qty, unitCost],
			);
		}

		await client.query("COMMIT");
		return {
			categories: catsInserted,
			customers: custsInserted,
			products: prodsInserted,
			orders: ordsInserted,
			orderItems: itemsInserted,
			flatSales: flatInserted,
			suppliers: suppliersInserted,
			stockMovements: movementsInserted,
			purchaseOrders: posInserted,
		};
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	}
}

function parseOrgArg(argv: string[]): string | undefined {
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if ((arg === "--org" || arg === "--org-id") && argv[i + 1]) {
			return argv[i + 1];
		}
		if (arg?.startsWith("--org=")) {
			return arg.slice("--org=".length);
		}
	}
	return process.env.SEED_ORG_ID;
}

async function main(): Promise<void> {
	loadDevVars(STEP_ROOT);
	const useDedicated = process.argv.includes("--dedicated");
	const dsn = (
		useDedicated ? process.env.DEDICATED_DATABASE_URL : process.env.DATABASE_URL
	)?.trim();
	const orgId = parseOrgArg(process.argv.slice(2))?.trim();

	if (!dsn) {
		console.error(
			useDedicated
				? "Missing DEDICATED_DATABASE_URL. Set it in .dev.vars or your environment."
				: "Missing DATABASE_URL. Set it in .dev.vars or your environment.",
		);
		process.exit(1);
	}
	if (!orgId) {
		console.error(
			"Missing target organization ID. Usage: npm run db:seed -- --org <your-org-id> [--dedicated]\n" +
				"Tip: sign in from Claude/ChatGPT and call list_company_members, or query D1 `organization` table.",
		);
		process.exit(1);
	}

	const client = createManagedClient(dsn);
	await client.connect();
	try {
		const counts = await seedOrganizationSales(client, orgId);
		const label = useDedicated ? "dedicated database" : "shared database";
		console.log(`Seeded sales data for org ${orgId} in the ${label}:`, counts);
	} finally {
		await client.end();
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main().catch((err: unknown) => {
		console.error(err instanceof Error ? err.message : err);
		process.exit(1);
	});
}
