import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { createManagedClient, loadDevVars } from "./env.ts";
import { runMigrations } from "./migrate.ts";
import { seedOrganizationSales } from "./seed.ts";
import {
	answerBusinessQuestion,
	BusinessQuestionSchema,
	CompareTopicSchema,
	compareDesigns,
	describeSchema,
	formatSchemaSummary,
} from "../src/sales.ts";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);

async function main(): Promise<void> {
	loadDevVars(STEP_ROOT);
	const dsn = (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL)?.trim();
	if (!dsn) {
		console.error(
			"Missing TEST_DATABASE_URL (or DATABASE_URL). Point TEST_DATABASE_URL at a throwaway Neon branch to run live SQL tests.",
		);
		process.exit(1);
	}

	const client = createManagedClient(dsn);
	await client.connect();

	const orgA = `test_org_a_${Date.now()}`;
	const orgB = `test_org_b_${Date.now()}`;

	try {
		const mig = await runMigrations(client);
		console.log("Migrations:", mig);

		// 1. Verify normalization progression row counts for demo_org_stockroom
		const flatCount = await client.query<{ cnt: number }>(
			"SELECT COUNT(*)::int AS cnt FROM staging.flat_sales WHERE org_id = 'demo_org_stockroom'",
		);
		const nf1Count = await client.query<{ cnt: number }>(
			"SELECT COUNT(*)::int AS cnt FROM staging.sales_1nf WHERE org_id = 'demo_org_stockroom'",
		);
		assert.equal(flatCount.rows[0]?.cnt, 21, "flat_sales should have 21 demo rows");
		assert.equal(
			nf1Count.rows[0]?.cnt,
			23,
			"sales_1nf should expand 2 multi-item cells into 23 atomic rows",
		);

		// 2. Verify schema description
		const schema = await describeSchema(client, "all");
		assert.equal(
			schema.tables.length,
			6,
			"describe_schema('all') should describe 5 public + 1 staging table",
		);
		const schemaText = formatSchemaSummary("all", schema);
		assert.ok(schemaText.includes("Columns:"));
		assert.ok(schemaText.includes("Foreign keys:"));
		assert.ok(schemaText.includes("Check constraints:"));

		// 3. Seed orgA and verify business questions + design comparisons
		const seeded = await seedOrganizationSales(client, orgA);
		assert.equal(seeded.orders, 16);
		assert.equal(seeded.orderItems, 23);

		for (const q of BusinessQuestionSchema.options) {
			const res = await answerBusinessQuestion(client, orgA, q, 10);
			assert.equal(res.hasCompanyData, true, `Question ${q} should see seeded rows`);
			assert.ok(res.rowCount > 0, `Question ${q} should return rows`);
		}

		for (const topic of CompareTopicSchema.options) {
			const cmp = await compareDesigns(client, orgA, topic);
			assert.equal(cmp.hasCompanyData, true);
			assert.ok(cmp.normalizedRows.length > 0, `Comparison ${topic} should have normalized rows`);
		}

		// 4. Verify orgB cannot see orgA's data
		const orgBRes = await answerBusinessQuestion(client, orgB, "top_products", 10);
		assert.equal(orgBRes.hasCompanyData, false);
		assert.equal(orgBRes.rowCount, 0);

		// 5. Verify CHECK and composite FOREIGN KEY constraints reject invalid / cross-org rows
		await assert.rejects(
			() =>
				client.query(
					`INSERT INTO public.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
					 VALUES ($1, 'ORD-2025-1101', 99, 'SKU-RICE-25KG', -2, 6500)`,
					[orgA],
				),
			/check/i,
		);

		await assert.rejects(
			() =>
				client.query(
					`INSERT INTO public.orders (org_id, order_id, customer_id, order_date, status)
					 VALUES ($1, 'ORD-CROSS-TEST', 'CUST-KHI', '2026-11-01', 'pending')`,
					[orgB],
				),
			/foreign key/i,
		);

		console.log("All Neon Postgres integration tests passed.");
	} finally {
		// Clean up temporary test org rows
		await client.query("DELETE FROM public.order_items WHERE org_id = $1", [orgA]).catch(() => {});
		await client.query("DELETE FROM public.orders WHERE org_id = $1", [orgA]).catch(() => {});
		await client.query("DELETE FROM public.products WHERE org_id = $1", [orgA]).catch(() => {});
		await client.query("DELETE FROM public.customers WHERE org_id = $1", [orgA]).catch(() => {});
		await client.query("DELETE FROM public.categories WHERE org_id = $1", [orgA]).catch(() => {});
		await client.query("DELETE FROM staging.flat_sales WHERE org_id = $1", [orgA]).catch(() => {});
		await client.end();
	}
}

main().catch((err: unknown) => {
	console.error(err);
	process.exit(1);
});
