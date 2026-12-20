import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Client } from "pg";
import { createManagedClient, loadDevVars } from "./env.ts";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);
export const DEMO_ORG_ID = "demo_org_stockroom";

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
}> {
	const cleanTarget = targetOrgId.trim();
	if (!cleanTarget) {
		throw new Error("Target organization ID must not be empty.");
	}

	await client.query("BEGIN");
	try {
		const flat = await client.query(
			`INSERT INTO staging.flat_sales (
				org_id, order_ref, order_date, order_status,
				customer_ref, customer_name, customer_email, customer_city, customer_phone,
				product_ref, product_name, category_name, unit_price_raw, quantity_raw
			)
			SELECT
				$1, order_ref, order_date, order_status,
				customer_ref, customer_name, customer_email, customer_city, customer_phone,
				product_ref, product_name, category_name, unit_price_raw, quantity_raw
			FROM staging.flat_sales AS src
			WHERE src.org_id = $2
				AND NOT EXISTS (
					SELECT 1 FROM staging.flat_sales AS dst
					WHERE dst.org_id = $1 AND dst.order_ref = src.order_ref AND dst.product_ref = src.product_ref
				)`,
			[cleanTarget, sourceOrgId],
		);

		const cats = await client.query(
			`INSERT INTO public.categories (org_id, category_id, name)
			 SELECT $1, category_id, name FROM public.categories WHERE org_id = $2
			 ON CONFLICT (org_id, category_id) DO NOTHING`,
			[cleanTarget, sourceOrgId],
		);

		const custs = await client.query(
			`INSERT INTO public.customers (org_id, customer_id, name, email, city, phone)
			 SELECT $1, customer_id, name, email, city, phone FROM public.customers WHERE org_id = $2
			 ON CONFLICT (org_id, customer_id) DO NOTHING`,
			[cleanTarget, sourceOrgId],
		);

		const prods = await client.query(
			`INSERT INTO public.products (org_id, product_id, category_id, name, catalog_price)
			 SELECT $1, product_id, category_id, name, catalog_price FROM public.products WHERE org_id = $2
			 ON CONFLICT (org_id, product_id) DO NOTHING`,
			[cleanTarget, sourceOrgId],
		);

		const ords = await client.query(
			`INSERT INTO public.orders (org_id, order_id, customer_id, order_date, status)
			 SELECT $1, order_id, customer_id, order_date, status FROM public.orders WHERE org_id = $2
			 ON CONFLICT (org_id, order_id) DO NOTHING`,
			[cleanTarget, sourceOrgId],
		);

		const items = await client.query(
			`INSERT INTO public.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
			 SELECT $1, order_id, line_no, product_id, quantity, unit_price FROM public.order_items WHERE org_id = $2
			 ON CONFLICT (org_id, order_id, line_no) DO NOTHING`,
			[cleanTarget, sourceOrgId],
		);

		await client.query("COMMIT");
		return {
			categories: cats.rowCount ?? 0,
			customers: custs.rowCount ?? 0,
			products: prods.rowCount ?? 0,
			orders: ords.rowCount ?? 0,
			orderItems: items.rowCount ?? 0,
			flatSales: flat.rowCount ?? 0,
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
	const dsn = process.env.DATABASE_URL?.trim();
	const orgId = parseOrgArg(process.argv.slice(2))?.trim();

	if (!dsn) {
		console.error("Missing DATABASE_URL. Set it in .dev.vars or your environment.");
		process.exit(1);
	}
	if (!orgId) {
		console.error(
			"Missing target organization ID. Usage: npm run db:seed -- --org <your-org-id>\n" +
				"Tip: sign in from Claude/ChatGPT and call list_company_members, or query D1 `organization` table.",
		);
		process.exit(1);
	}

	const client = createManagedClient(dsn);
	await client.connect();
	try {
		const counts = await seedOrganizationSales(client, orgId);
		console.log(`Seeded sales data for org ${orgId}:`, counts);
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
