import type { Client } from "pg";
import { z } from "zod";

export const SchemaScopeSchema = z.enum(["normalized", "staging", "all"]);
export type SchemaScope = z.infer<typeof SchemaScopeSchema>;

export const BusinessQuestionSchema = z.enum([
	"monthly_revenue",
	"top_products",
	"best_customers",
	"revenue_by_category",
	"order_status_breakdown",
	"city_sales_summary",
	"repeat_customers",
	"average_order_value",
	"recent_orders",
	"historical_vs_catalog_price",
]);
export type BusinessQuestion = z.infer<typeof BusinessQuestionSchema>;

export const CompareTopicSchema = z.enum([
	"customer_cities",
	"multi_product_cells",
	"top_products",
	"category_totals",
	"price_history",
]);
export type CompareTopic = z.infer<typeof CompareTopicSchema>;

export const OrderStatusSchema = z.enum([
	"pending",
	"confirmed",
	"shipped",
	"delivered",
	"cancelled",
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const CreatableOrderStatusSchema = z.enum(["pending", "confirmed"]);

export const SummaryGroupBySchema = z.enum(["month", "product", "customer"]);
export type SummaryGroupBy = z.infer<typeof SummaryGroupBySchema>;

export class ToolInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ToolInputError";
	}
}

export class NotFoundError extends Error {
	constructor(entity: string, id: string) {
		super(`${entity} "${id}" was not found.`);
		this.name = "NotFoundError";
	}
}

export interface SchemaColumnInfo {
	name: string;
	dataType: string;
	nullable: boolean;
}

export interface SchemaTableInfo {
	schema: string;
	table: string;
	columns: SchemaColumnInfo[];
	primaryKey: string[];
	foreignKeys: string[];
	checkConstraints: string[];
}

export interface BusinessQuestionResult {
	question: BusinessQuestion;
	summary: string;
	rows: Array<Record<string, string | number | null>>;
	rowCount: number;
	hasCompanyData: boolean;
}

export interface DesignComparisonResult {
	topic: CompareTopic;
	flatSummary: string;
	normalizedSummary: string;
	anomalyExplanation: string;
	flatRows: Array<Record<string, string | number | null>>;
	normalizedRows: Array<Record<string, string | number | null>>;
	hasCompanyData: boolean;
}

export interface OrderSummaryRow {
	orderId: string;
	orderDate: string;
	status: string;
	customerId: string;
	customerName: string;
	city: string;
	lineCount: number;
	totalPkr: number;
}

export interface ListOrdersResult {
	summary: string;
	orders: OrderSummaryRow[];
	count: number;
	hasMore: boolean;
	nextCursor: string | null;
}

export interface OrderLineDetail {
	lineNo: number;
	productId: string;
	productName: string;
	quantity: number;
	unitPricePkr: number;
	lineTotalPkr: number;
}

export interface OrderDetailResult {
	orderId: string;
	orderDate: string;
	status: string;
	customerId: string;
	customerName: string;
	city: string;
	lineCount: number;
	orderTotalPkr: number;
	lines: OrderLineDetail[];
}

export interface SalesSummaryResult {
	groupBy: SummaryGroupBy;
	summary: string;
	totals: {
		orderCount: number;
		unitsSold: number;
		revenuePkr: number;
	};
	rows: Array<Record<string, string | number | null>>;
	rowCount: number;
}

export interface CreateOrderResult {
	summary: string;
	order: OrderDetailResult;
}

const NORMALIZED_TABLES = ["categories", "customers", "products", "orders", "order_items"];

export async function describeSchema(
	client: Client,
	scope: SchemaScope,
): Promise<{ tables: SchemaTableInfo[]; designNotes: string[] }> {
	const targets: Array<{ schema: string; names: string[] }> = [];
	if (scope === "normalized" || scope === "all") {
		targets.push({ schema: "public", names: NORMALIZED_TABLES });
	}
	if (scope === "staging" || scope === "all") {
		targets.push({ schema: "staging", names: ["flat_sales"] });
	}

	const tables: SchemaTableInfo[] = [];

	for (const target of targets) {
		const colsRes = await client.query<{
			table_name: string;
			column_name: string;
			data_type: string;
			is_nullable: string;
		}>(
			`SELECT table_name, column_name, data_type, is_nullable
			 FROM information_schema.columns
			 WHERE table_schema = $1 AND table_name = ANY($2::text[])
			 ORDER BY table_name, ordinal_position`,
			[target.schema, target.names],
		);

		const pkRes = await client.query<{ table_name: string; column_name: string }>(
			`SELECT tc.table_name, kcu.column_name
			 FROM information_schema.table_constraints AS tc
			 INNER JOIN information_schema.key_column_usage AS kcu
			   ON tc.constraint_name = kcu.constraint_name
			  AND tc.table_schema = kcu.table_schema
			 WHERE tc.table_schema = $1
			   AND tc.table_name = ANY($2::text[])
			   AND tc.constraint_type = 'PRIMARY KEY'
			 ORDER BY tc.table_name, kcu.ordinal_position`,
			[target.schema, target.names],
		);

		const fkRes = await client.query<{
			table_name: string;
			constraint_name: string;
			definition: string;
		}>(
			`SELECT cls.relname AS table_name, con.conname AS constraint_name, pg_get_constraintdef(con.oid) AS definition
			 FROM pg_constraint AS con
			 INNER JOIN pg_class AS cls ON cls.oid = con.conrelid
			 INNER JOIN pg_namespace AS ns ON ns.oid = cls.relnamespace
			 WHERE ns.nspname = $1
			   AND cls.relname = ANY($2::text[])
			   AND con.contype IN ('f', 'c')
			 ORDER BY cls.relname, con.contype, con.conname`,
			[target.schema, target.names],
		);

		for (const tableName of target.names) {
			const columns = colsRes.rows
				.filter((r) => r.table_name === tableName)
				.map((r) => ({
					name: r.column_name,
					dataType: r.data_type,
					nullable: r.is_nullable === "YES",
				}));

			if (columns.length === 0) continue;

			const primaryKey = pkRes.rows
				.filter((r) => r.table_name === tableName)
				.map((r) => r.column_name);

			const tableCons = fkRes.rows.filter((r) => r.table_name === tableName);
			const foreignKeys = tableCons
				.filter((c) => c.definition.startsWith("FOREIGN KEY"))
				.map((c) => `${c.constraint_name}: ${c.definition}`);
			const checkConstraints = tableCons
				.filter((c) => c.definition.startsWith("CHECK"))
				.map((c) => `${c.constraint_name}: ${c.definition}`);

			tables.push({
				schema: target.schema,
				table: tableName,
				columns,
				primaryKey,
				foreignKeys,
				checkConstraints,
			});
		}
	}

	const designNotes = [
		"3NF design separates categories, customers, products, orders, and order_items so each fact lives in one place.",
		"Every business table carries org_id, composite keys including org_id, and FORCED row-level security scoped by app.tenant_id.",
		"order_items.unit_price is a deliberate copy on purpose: historical line prices stay fixed even when products.catalog_price changes.",
		"staging.flat_sales holds the unnormalized spreadsheet (including multi-product cells and city typos) for anomaly comparison.",
	];

	return { tables, designNotes };
}

/**
 * Render schema tables, columns, keys, and constraints as compact text so
 * MCP clients reading `content[0].text` see the full design without sample rows.
 */
export function formatSchemaSummary(
	scope: SchemaScope,
	result: { tables: SchemaTableInfo[]; designNotes: string[] },
): string {
	const tableBlocks = result.tables.map((t) => {
		const cols = t.columns
			.map((c) => `${c.name} ${c.dataType}${c.nullable ? " NULL" : " NOT NULL"}`)
			.join(", ");
		const lines = [
			`- ${t.schema}.${t.table} (${t.columns.length} cols, PK: [${t.primaryKey.join(", ")}])`,
			`  Columns: ${cols}`,
		];
		if (t.foreignKeys.length > 0) {
			lines.push(`  Foreign keys: ${t.foreignKeys.join("; ")}`);
		}
		if (t.checkConstraints.length > 0) {
			lines.push(`  Check constraints: ${t.checkConstraints.join("; ")}`);
		}
		return lines.join("\n");
	});

	return `Schema (${scope}) has ${result.tables.length} table(s):\n${tableBlocks.join("\n")}\n\nNotes:\n- ${result.designNotes.join("\n- ")}`;
}

async function companyHasOrders(client: Client, orgId: string): Promise<boolean> {
	const check = await client.query<{ cnt: string }>(
		"SELECT COUNT(*)::text AS cnt FROM public.orders WHERE org_id = $1",
		[orgId],
	);
	return Number(check.rows[0]?.cnt ?? "0") > 0;
}

export async function answerBusinessQuestion(
	client: Client,
	orgId: string,
	question: BusinessQuestion,
	limit: number,
): Promise<BusinessQuestionResult> {
	const hasCompanyData = await companyHasOrders(client, orgId);
	if (!hasCompanyData) {
		return {
			question,
			summary:
				"No sales rows exist yet for your company workspace. Run `npm run db:seed -- --org <your-org-id>` against Neon to load sample sales.",
			rows: [],
			rowCount: 0,
			hasCompanyData: false,
		};
	}

	switch (question) {
		case "monthly_revenue": {
			const res = await client.query<{
				month: string;
				orders: number;
				units_sold: number;
				revenue_pkr: number;
			}>(
				`SELECT
					to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
					COUNT(DISTINCT o.order_id)::int AS orders,
					SUM(oi.quantity)::int AS units_sold,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS revenue_pkr
				 FROM public.orders AS o
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1 AND o.status <> 'cancelled'
				 GROUP BY date_trunc('month', o.order_date)
				 ORDER BY date_trunc('month', o.order_date) ASC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				summary: `Monthly non-cancelled revenue across ${res.rows.length} month(s).`,
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}

		case "top_products": {
			const res = await client.query<{
				product_id: string;
				product_name: string;
				category: string;
				units_sold: number;
				revenue_pkr: number;
			}>(
				`SELECT
					p.product_id,
					p.name AS product_name,
					c.name AS category,
					SUM(oi.quantity)::int AS units_sold,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS revenue_pkr
				 FROM public.order_items AS oi
				 INNER JOIN public.orders AS o
				   ON o.org_id = oi.org_id AND o.order_id = oi.order_id
				 INNER JOIN public.products AS p
				   ON p.org_id = oi.org_id AND p.product_id = oi.product_id
				 INNER JOIN public.categories AS c
				   ON c.org_id = p.org_id AND c.category_id = p.category_id
				 WHERE oi.org_id = $1 AND o.status <> 'cancelled'
				 GROUP BY p.product_id, p.name, c.name
				 ORDER BY revenue_pkr DESC, units_sold DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				summary: `Top ${res.rows.length} product(s) by non-cancelled revenue.`,
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}

		case "best_customers": {
			const res = await client.query<{
				customer_id: string;
				customer_name: string;
				city: string;
				orders: number;
				total_spend_pkr: number;
			}>(
				`SELECT
					cu.customer_id,
					cu.name AS customer_name,
					cu.city,
					COUNT(DISTINCT o.order_id)::int AS orders,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS total_spend_pkr
				 FROM public.customers AS cu
				 INNER JOIN public.orders AS o
				   ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE cu.org_id = $1 AND o.status <> 'cancelled'
				 GROUP BY cu.customer_id, cu.name, cu.city
				 ORDER BY total_spend_pkr DESC, orders DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				summary: `Top ${res.rows.length} customer(s) by non-cancelled order spend.`,
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}

		case "revenue_by_category": {
			const res = await client.query<{
				category: string;
				distinct_products: number;
				units_sold: number;
				revenue_pkr: number;
			}>(
				`SELECT
					c.name AS category,
					COUNT(DISTINCT p.product_id)::int AS distinct_products,
					SUM(oi.quantity)::int AS units_sold,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS revenue_pkr
				 FROM public.categories AS c
				 INNER JOIN public.products AS p
				   ON p.org_id = c.org_id AND p.category_id = c.category_id
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = p.org_id AND oi.product_id = p.product_id
				 INNER JOIN public.orders AS o
				   ON o.org_id = oi.org_id AND o.order_id = oi.order_id
				 WHERE c.org_id = $1 AND o.status <> 'cancelled'
				 GROUP BY c.category_id, c.name
				 ORDER BY revenue_pkr DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				summary: `Revenue breakdown across ${res.rows.length} product category(ies).`,
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}

		case "order_status_breakdown": {
			const res = await client.query<{
				status: string;
				orders: number;
				total_pkr: number;
			}>(
				`SELECT
					o.status,
					COUNT(DISTINCT o.order_id)::int AS orders,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS total_pkr
				 FROM public.orders AS o
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1
				 GROUP BY o.status
				 ORDER BY orders DESC, o.status ASC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				summary: `Order counts and totals across ${res.rows.length} status value(s).`,
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}

		case "city_sales_summary": {
			const res = await client.query<{
				city: string;
				customers: number;
				orders: number;
				revenue_pkr: number;
			}>(
				`SELECT
					cu.city,
					COUNT(DISTINCT cu.customer_id)::int AS customers,
					COUNT(DISTINCT o.order_id)::int AS orders,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS revenue_pkr
				 FROM public.customers AS cu
				 INNER JOIN public.orders AS o
				   ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE cu.org_id = $1 AND o.status <> 'cancelled'
				 GROUP BY cu.city
				 ORDER BY revenue_pkr DESC, cu.city ASC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				summary: `Sales summary across ${res.rows.length} canonical customer city(ies).`,
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}

		case "repeat_customers": {
			const res = await client.query<{
				customer_id: string;
				customer_name: string;
				city: string;
				orders: number;
				total_spend_pkr: number;
			}>(
				`SELECT
					cu.customer_id,
					cu.name AS customer_name,
					cu.city,
					COUNT(DISTINCT o.order_id)::int AS orders,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS total_spend_pkr
				 FROM public.customers AS cu
				 INNER JOIN public.orders AS o
				   ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE cu.org_id = $1 AND o.status <> 'cancelled'
				 GROUP BY cu.customer_id, cu.name, cu.city
				 HAVING COUNT(DISTINCT o.order_id) > 1
				 ORDER BY orders DESC, total_spend_pkr DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				summary: `Found ${res.rows.length} repeat customer(s) with more than one non-cancelled order.`,
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}

		case "average_order_value": {
			const res = await client.query<{
				order_count: number;
				avg_order_value_pkr: number;
				min_order_pkr: number;
				max_order_pkr: number;
			}>(
				`WITH order_totals AS (
					SELECT o.order_id, SUM(oi.quantity * oi.unit_price) AS order_total
					FROM public.orders AS o
					INNER JOIN public.order_items AS oi
					  ON oi.org_id = o.org_id AND oi.order_id = o.order_id
					WHERE o.org_id = $1 AND o.status <> 'cancelled'
					GROUP BY o.order_id
				 )
				 SELECT
					COUNT(*)::int AS order_count,
					ROUND(AVG(order_total), 2)::float8 AS avg_order_value_pkr,
					ROUND(MIN(order_total), 2)::float8 AS min_order_pkr,
					ROUND(MAX(order_total), 2)::float8 AS max_order_pkr
				 FROM order_totals`,
				[orgId],
			);
			return {
				question,
				summary: "Average, minimum, and maximum non-cancelled order value.",
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}

		case "recent_orders": {
			const res = await client.query<{
				order_id: string;
				order_date: string;
				status: string;
				customer_name: string;
				city: string;
				line_count: number;
				order_total_pkr: number;
			}>(
				`SELECT
					o.order_id,
					o.order_date::text AS order_date,
					o.status,
					cu.name AS customer_name,
					cu.city,
					COUNT(oi.line_no)::int AS line_count,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS order_total_pkr
				 FROM public.orders AS o
				 INNER JOIN public.customers AS cu
				   ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1
				 GROUP BY o.order_id, o.order_date, o.status, cu.name, cu.city
				 ORDER BY o.order_date DESC, o.order_id DESC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				summary: `Most recent ${res.rows.length} order(s) for this company.`,
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}

		case "historical_vs_catalog_price": {
			const res = await client.query<{
				order_id: string;
				order_date: string;
				product_name: string;
				sold_unit_price_pkr: number;
				current_catalog_price_pkr: number;
				price_diff_pkr: number;
			}>(
				`SELECT
					o.order_id,
					o.order_date::text AS order_date,
					p.name AS product_name,
					oi.unit_price::float8 AS sold_unit_price_pkr,
					p.catalog_price::float8 AS current_catalog_price_pkr,
					(p.catalog_price - oi.unit_price)::float8 AS price_diff_pkr
				 FROM public.order_items AS oi
				 INNER JOIN public.orders AS o
				   ON o.org_id = oi.org_id AND o.order_id = oi.order_id
				 INNER JOIN public.products AS p
				   ON p.org_id = oi.org_id AND p.product_id = oi.product_id
				 WHERE oi.org_id = $1 AND oi.unit_price <> p.catalog_price
				 ORDER BY o.order_date ASC, o.order_id ASC
				 LIMIT $2`,
				[orgId, limit],
			);
			return {
				question,
				summary:
					res.rows.length > 0
						? `Found ${res.rows.length} historical order line(s) whose preserved unit_price differs from current catalog_price.`
						: "All order lines match current catalog prices.",
				rows: res.rows,
				rowCount: res.rows.length,
				hasCompanyData: true,
			};
		}
	}
}

export async function compareDesigns(
	client: Client,
	orgId: string,
	topic: CompareTopic,
): Promise<DesignComparisonResult> {
	const hasCompanyData = await companyHasOrders(client, orgId);
	if (!hasCompanyData) {
		const msg =
			"No sales rows exist yet for your company workspace. Run `npm run db:seed -- --org <your-org-id>` first.";
		return {
			topic,
			flatSummary: msg,
			normalizedSummary: msg,
			anomalyExplanation: "Seed data first to compare staging.flat_sales against the 3NF tables.",
			flatRows: [],
			normalizedRows: [],
			hasCompanyData: false,
		};
	}

	switch (topic) {
		case "customer_cities": {
			const flatRes = await client.query<{
				customer_ref: string;
				customer_name: string;
				cities_found: string;
				distinct_city_count: number;
			}>(
				`SELECT
					customer_ref,
					customer_name,
					STRING_AGG(DISTINCT customer_city, ', ' ORDER BY customer_city) AS cities_found,
					COUNT(DISTINCT customer_city)::int AS distinct_city_count
				 FROM staging.flat_sales
				 WHERE org_id = $1
				 GROUP BY customer_ref, customer_name
				 HAVING COUNT(DISTINCT customer_city) > 1
				 ORDER BY customer_ref ASC`,
				[orgId],
			);
			const normRes = await client.query<{
				customer_id: string;
				name: string;
				city: string;
			}>(
				`SELECT customer_id, name, city
				 FROM public.customers
				 WHERE org_id = $1
				 ORDER BY customer_id ASC`,
				[orgId],
			);
			return {
				topic,
				flatSummary: `staging.flat_sales has ${flatRes.rows.length} customer(s) with conflicting cities across repeated rows.`,
				normalizedSummary: `public.customers stores ${normRes.rows.length} customer(s), each with exactly one canonical city.`,
				anomalyExplanation:
					"Update anomaly (fixed by 3NF): repeating customer_city on every order line lets one edited or misspelled row leave a customer in two cities at once.",
				flatRows: flatRes.rows,
				normalizedRows: normRes.rows,
				hasCompanyData: true,
			};
		}

		case "multi_product_cells": {
			const flatRes = await client.query<{
				order_ref: string;
				product_ref: string;
				product_name: string;
				quantity_raw: string;
				unit_price_raw: string;
			}>(
				`SELECT order_ref, product_ref, product_name, quantity_raw, unit_price_raw
				 FROM staging.flat_sales
				 WHERE org_id = $1 AND (product_ref LIKE '%,%' OR product_name LIKE '%,%')
				 ORDER BY order_ref ASC`,
				[orgId],
			);
			const normRes = await client.query<{
				order_id: string;
				line_no: number;
				product_id: string;
				product_name: string;
				quantity: number;
				unit_price: number;
			}>(
				`SELECT
					oi.order_id,
					oi.line_no,
					oi.product_id,
					p.name AS product_name,
					oi.quantity,
					oi.unit_price::float8 AS unit_price
				 FROM public.order_items AS oi
				 INNER JOIN public.products AS p
				   ON p.org_id = oi.org_id AND p.product_id = oi.product_id
				 WHERE oi.org_id = $1
				   AND oi.order_id IN (
					   SELECT order_ref FROM staging.flat_sales
					   WHERE org_id = $1 AND product_ref LIKE '%,%'
				   )
				 ORDER BY oi.order_id ASC, oi.line_no ASC`,
				[orgId],
			);
			return {
				topic,
				flatSummary: `staging.flat_sales has ${flatRes.rows.length} multi-product cell row(s) storing comma-separated strings instead of numeric columns.`,
				normalizedSummary: `public.order_items expands those into ${normRes.rows.length} atomic, typed order-line rows.`,
				anomalyExplanation:
					"1NF violation: stuffing multiple products into one cell forces quantity and unit_price to be untyped text, breaking SQL SUM() and foreign keys.",
				flatRows: flatRes.rows,
				normalizedRows: normRes.rows,
				hasCompanyData: true,
			};
		}

		case "top_products": {
			const flatRes = await client.query<{
				product_name: string;
				units_counted: number;
				revenue_pkr: number;
			}>(
				`SELECT
					product_name,
					SUM(quantity_raw::int)::int AS units_counted,
					ROUND(SUM(quantity_raw::int * unit_price_raw::numeric), 2)::float8 AS revenue_pkr
				 FROM staging.flat_sales
				 WHERE org_id = $1
				   AND quantity_raw ~ '^[0-9]+$'
				   AND unit_price_raw ~ '^[0-9]+(\\.[0-9]+)?$'
				 GROUP BY product_name
				 ORDER BY revenue_pkr DESC`,
				[orgId],
			);
			const normRes = await client.query<{
				product_name: string;
				units_counted: number;
				revenue_pkr: number;
			}>(
				`SELECT
					p.name AS product_name,
					SUM(oi.quantity)::int AS units_counted,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS revenue_pkr
				 FROM public.order_items AS oi
				 INNER JOIN public.products AS p
				   ON p.org_id = oi.org_id AND p.product_id = oi.product_id
				 WHERE oi.org_id = $1
				 GROUP BY p.product_id, p.name
				 ORDER BY revenue_pkr DESC`,
				[orgId],
			);
			return {
				topic,
				flatSummary:
					"Querying staging.flat_sales must filter out comma-packed 1NF-broken cells just to avoid cast errors, silently dropping those sales.",
				normalizedSummary:
					"Querying public.order_items + public.products includes every line item with exact integer quantities and numeric prices.",
				anomalyExplanation:
					"1NF + 2NF benefit: multi-value cells in the flat table make naive totals undercount Cooking Oil, Sugar, Milk, and Tea.",
				flatRows: flatRes.rows,
				normalizedRows: normRes.rows,
				hasCompanyData: true,
			};
		}

		case "category_totals": {
			const flatRes = await client.query<{
				category_name: string;
				row_count: number;
			}>(
				`SELECT category_name, COUNT(*)::int AS row_count
				 FROM staging.flat_sales
				 WHERE org_id = $1
				 GROUP BY category_name
				 ORDER BY row_count DESC`,
				[orgId],
			);
			const normRes = await client.query<{
				category: string;
				line_count: number;
				revenue_pkr: number;
			}>(
				`SELECT
					c.name AS category,
					COUNT(*)::int AS line_count,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS revenue_pkr
				 FROM public.categories AS c
				 INNER JOIN public.products AS p
				   ON p.org_id = c.org_id AND p.category_id = c.category_id
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = p.org_id AND oi.product_id = p.product_id
				 WHERE c.org_id = $1
				 GROUP BY c.category_id, c.name
				 ORDER BY revenue_pkr DESC`,
				[orgId],
			);
			return {
				topic,
				flatSummary: `staging.flat_sales produces ${flatRes.rows.length} category buckets including polluted strings like "Pantry, Staples".`,
				normalizedSummary: `public.categories produces ${normRes.rows.length} clean categories with exact line counts and revenue.`,
				anomalyExplanation:
					"1NF + 3NF benefit: extracting categories into public.categories prevents mixed multi-category labels and category-name drift.",
				flatRows: flatRes.rows,
				normalizedRows: normRes.rows,
				hasCompanyData: true,
			};
		}

		case "price_history": {
			const flatRes = await client.query<{
				product_ref: string;
				product_name: string;
				distinct_prices: string;
			}>(
				`SELECT
					product_ref,
					product_name,
					STRING_AGG(DISTINCT unit_price_raw, ', ' ORDER BY unit_price_raw) AS distinct_prices
				 FROM staging.flat_sales
				 WHERE org_id = $1 AND product_ref NOT LIKE '%,%'
				 GROUP BY product_ref, product_name
				 HAVING COUNT(DISTINCT unit_price_raw) > 1
				 ORDER BY product_ref ASC`,
				[orgId],
			);
			const normRes = await client.query<{
				order_id: string;
				order_date: string;
				product_name: string;
				sold_unit_price_pkr: number;
				catalog_price_pkr: number;
			}>(
				`SELECT
					o.order_id,
					o.order_date::text AS order_date,
					p.name AS product_name,
					oi.unit_price::float8 AS sold_unit_price_pkr,
					p.catalog_price::float8 AS catalog_price_pkr
				 FROM public.order_items AS oi
				 INNER JOIN public.orders AS o
				   ON o.org_id = oi.org_id AND o.order_id = oi.order_id
				 INNER JOIN public.products AS p
				   ON p.org_id = oi.org_id AND p.product_id = oi.product_id
				 WHERE oi.org_id = $1 AND oi.unit_price <> p.catalog_price
				 ORDER BY o.order_date ASC, o.order_id ASC`,
				[orgId],
			);
			return {
				topic,
				flatSummary: `staging.flat_sales repeats raw prices on every row (${flatRes.rows.length} single-item SKU(s) changed price over the year).`,
				normalizedSummary: `public.products holds the current catalog_price while public.order_items.unit_price keeps ${normRes.rows.length} historical invoice line(s) intact.`,
				anomalyExplanation:
					"Deliberate copy on purpose: keeping unit_price on order_items breaks strict 3NF intentionally so past order totals never shift when catalog_price rises.",
				flatRows: flatRes.rows,
				normalizedRows: normRes.rows,
				hasCompanyData: true,
			};
		}
	}
}

interface OrderCursor {
	orderDate: string;
	orderId: string;
}

export function encodeOrderCursor(orderDate: string, orderId: string): string {
	return btoa(JSON.stringify({ d: orderDate, i: orderId }));
}

export function decodeOrderCursor(raw: string): OrderCursor {
	try {
		const decoded = JSON.parse(atob(raw)) as { d?: unknown; i?: unknown };
		if (
			typeof decoded.d !== "string" ||
			!/^\d{4}-\d{2}-\d{2}$/.test(decoded.d) ||
			typeof decoded.i !== "string" ||
			decoded.i.length === 0 ||
			decoded.i.length > 64
		) {
			throw new Error("Invalid cursor shape");
		}
		return { orderDate: decoded.d, orderId: decoded.i };
	} catch {
		throw new ToolInputError(
			"Invalid pagination cursor. Pass the exact `nextCursor` returned by `list_orders`, or omit `cursor` to start from the first page.",
		);
	}
}

function validateDateRange(dateFrom?: string, dateTo?: string): void {
	if (dateFrom && dateTo && dateFrom > dateTo) {
		throw new ToolInputError(`dateFrom (${dateFrom}) cannot be later than dateTo (${dateTo}).`);
	}
}

export interface ListOrdersParams {
	dateFrom?: string;
	dateTo?: string;
	customerId?: string;
	productId?: string;
	status?: OrderStatus;
	cursor?: string;
	limit: number;
}

/**
 * List orders for the signed-in company with optional filters and keyset cursor pagination.
 */
export async function listOrders(
	client: Client,
	orgId: string,
	params: ListOrdersParams,
): Promise<ListOrdersResult> {
	validateDateRange(params.dateFrom, params.dateTo);
	const cursor = params.cursor ? decodeOrderCursor(params.cursor) : null;

	const res = await client.query<{
		order_id: string;
		order_date: string;
		status: string;
		customer_id: string;
		customer_name: string;
		city: string;
		line_count: number;
		total_pkr: number;
	}>(
		`SELECT
			o.order_id,
			o.order_date::text AS order_date,
			o.status,
			cu.customer_id,
			cu.name AS customer_name,
			cu.city,
			COUNT(oi.line_no)::int AS line_count,
			ROUND(COALESCE(SUM(oi.quantity * oi.unit_price), 0), 2)::float8 AS total_pkr
		 FROM public.orders AS o
		 INNER JOIN public.customers AS cu
		   ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
		 LEFT JOIN public.order_items AS oi
		   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
		 WHERE o.org_id = $1
		   AND ($2::date IS NULL OR o.order_date >= $2::date)
		   AND ($3::date IS NULL OR o.order_date <= $3::date)
		   AND ($4::text IS NULL OR o.customer_id = $4::text)
		   AND ($5::text IS NULL OR o.status = $5::text)
		   AND (
			 $6::text IS NULL OR EXISTS (
			   SELECT 1 FROM public.order_items AS f_oi
			   WHERE f_oi.org_id = o.org_id
				 AND f_oi.order_id = o.order_id
				 AND f_oi.product_id = $6::text
			 )
		   )
		   AND (
			 $7::date IS NULL OR (o.order_date, o.order_id) < ($7::date, $8::text)
		   )
		 GROUP BY o.order_id, o.order_date, o.status, cu.customer_id, cu.name, cu.city
		 ORDER BY o.order_date DESC, o.order_id DESC
		 LIMIT $9`,
		[
			orgId,
			params.dateFrom ?? null,
			params.dateTo ?? null,
			params.customerId ?? null,
			params.status ?? null,
			params.productId ?? null,
			cursor?.orderDate ?? null,
			cursor?.orderId ?? null,
			params.limit + 1,
		],
	);

	const hasMore = res.rows.length > params.limit;
	const pageRows = hasMore ? res.rows.slice(0, params.limit) : res.rows;
	const orders: OrderSummaryRow[] = pageRows.map((row) => ({
		orderId: row.order_id,
		orderDate: row.order_date,
		status: row.status,
		customerId: row.customer_id,
		customerName: row.customer_name,
		city: row.city,
		lineCount: row.line_count,
		totalPkr: row.total_pkr,
	}));

	const last = orders[orders.length - 1];
	const nextCursor = hasMore && last ? encodeOrderCursor(last.orderDate, last.orderId) : null;

	return {
		summary:
			orders.length === 0
				? "No matching orders found for this company."
				: `Returned ${orders.length} order(s)${hasMore ? " (more pages available via nextCursor)" : ""}.`,
		orders,
		count: orders.length,
		hasMore,
		nextCursor,
	};
}

/**
 * Fetch a single order and its line items; throws identical NotFoundError whether missing
 * or owned by another company (book lesson 19.10).
 */
export async function getOrder(
	client: Client,
	orgId: string,
	orderId: string,
): Promise<OrderDetailResult> {
	const headerRes = await client.query<{
		order_id: string;
		order_date: string;
		status: string;
		customer_id: string;
		customer_name: string;
		city: string;
	}>(
		`SELECT
			o.order_id,
			o.order_date::text AS order_date,
			o.status,
			cu.customer_id,
			cu.name AS customer_name,
			cu.city
		 FROM public.orders AS o
		 INNER JOIN public.customers AS cu
		   ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
		 WHERE o.org_id = $1 AND o.order_id = $2
		 LIMIT 1`,
		[orgId, orderId],
	);

	const header = headerRes.rows[0];
	if (!header) {
		throw new NotFoundError("Order", orderId);
	}

	const linesRes = await client.query<{
		line_no: number;
		product_id: string;
		product_name: string;
		quantity: number;
		unit_price_pkr: number;
		line_total_pkr: number;
	}>(
		`SELECT
			oi.line_no,
			oi.product_id,
			p.name AS product_name,
			oi.quantity,
			oi.unit_price::float8 AS unit_price_pkr,
			ROUND(oi.quantity * oi.unit_price, 2)::float8 AS line_total_pkr
		 FROM public.order_items AS oi
		 INNER JOIN public.products AS p
		   ON p.org_id = oi.org_id AND p.product_id = oi.product_id
		 WHERE oi.org_id = $1 AND oi.order_id = $2
		 ORDER BY oi.line_no ASC`,
		[orgId, orderId],
	);

	const lines: OrderLineDetail[] = linesRes.rows.map((l) => ({
		lineNo: l.line_no,
		productId: l.product_id,
		productName: l.product_name,
		quantity: l.quantity,
		unitPricePkr: l.unit_price_pkr,
		lineTotalPkr: l.line_total_pkr,
	}));

	const orderTotalPkr = Number(lines.reduce((sum, l) => sum + l.lineTotalPkr, 0).toFixed(2));

	return {
		orderId: header.order_id,
		orderDate: header.order_date,
		status: header.status,
		customerId: header.customer_id,
		customerName: header.customer_name,
		city: header.city,
		lineCount: lines.length,
		orderTotalPkr,
		lines,
	};
}

export interface SalesSummaryParams {
	groupBy: SummaryGroupBy;
	dateFrom?: string;
	dateTo?: string;
	includeCancelled: boolean;
	limit: number;
}

/**
 * Summarize company sales totals by month, product, or customer with optional date range.
 */
export async function getSalesSummary(
	client: Client,
	orgId: string,
	params: SalesSummaryParams,
): Promise<SalesSummaryResult> {
	validateDateRange(params.dateFrom, params.dateTo);

	const totalsRes = await client.query<{
		order_count: number;
		units_sold: number;
		revenue_pkr: number;
	}>(
		`SELECT
			COUNT(DISTINCT o.order_id)::int AS order_count,
			COALESCE(SUM(oi.quantity), 0)::int AS units_sold,
			ROUND(COALESCE(SUM(oi.quantity * oi.unit_price), 0), 2)::float8 AS revenue_pkr
		 FROM public.orders AS o
		 INNER JOIN public.order_items AS oi
		   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
		 WHERE o.org_id = $1
		   AND ($2::date IS NULL OR o.order_date >= $2::date)
		   AND ($3::date IS NULL OR o.order_date <= $3::date)
		   AND ($4::boolean OR o.status <> 'cancelled')`,
		[orgId, params.dateFrom ?? null, params.dateTo ?? null, params.includeCancelled],
	);

	const totalsRow = totalsRes.rows[0] ?? {
		order_count: 0,
		units_sold: 0,
		revenue_pkr: 0,
	};

	const totals = {
		orderCount: totalsRow.order_count,
		unitsSold: totalsRow.units_sold,
		revenuePkr: totalsRow.revenue_pkr,
	};

	let rows: Array<Record<string, string | number | null>> = [];

	switch (params.groupBy) {
		case "month": {
			const res = await client.query<{
				month: string;
				orders: number;
				units_sold: number;
				revenue_pkr: number;
			}>(
				`SELECT
					to_char(date_trunc('month', o.order_date), 'YYYY-MM') AS month,
					COUNT(DISTINCT o.order_id)::int AS orders,
					SUM(oi.quantity)::int AS units_sold,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS revenue_pkr
				 FROM public.orders AS o
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE o.org_id = $1
				   AND ($2::date IS NULL OR o.order_date >= $2::date)
				   AND ($3::date IS NULL OR o.order_date <= $3::date)
				   AND ($4::boolean OR o.status <> 'cancelled')
				 GROUP BY date_trunc('month', o.order_date)
				 ORDER BY date_trunc('month', o.order_date) ASC
				 LIMIT $5`,
				[
					orgId,
					params.dateFrom ?? null,
					params.dateTo ?? null,
					params.includeCancelled,
					params.limit,
				],
			);
			rows = res.rows;
			break;
		}
		case "product": {
			const res = await client.query<{
				product_id: string;
				product_name: string;
				category: string;
				units_sold: number;
				revenue_pkr: number;
			}>(
				`SELECT
					p.product_id,
					p.name AS product_name,
					c.name AS category,
					SUM(oi.quantity)::int AS units_sold,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS revenue_pkr
				 FROM public.order_items AS oi
				 INNER JOIN public.orders AS o
				   ON o.org_id = oi.org_id AND o.order_id = oi.order_id
				 INNER JOIN public.products AS p
				   ON p.org_id = oi.org_id AND p.product_id = oi.product_id
				 INNER JOIN public.categories AS c
				   ON c.org_id = p.org_id AND c.category_id = p.category_id
				 WHERE oi.org_id = $1
				   AND ($2::date IS NULL OR o.order_date >= $2::date)
				   AND ($3::date IS NULL OR o.order_date <= $3::date)
				   AND ($4::boolean OR o.status <> 'cancelled')
				 GROUP BY p.product_id, p.name, c.name
				 ORDER BY revenue_pkr DESC, units_sold DESC
				 LIMIT $5`,
				[
					orgId,
					params.dateFrom ?? null,
					params.dateTo ?? null,
					params.includeCancelled,
					params.limit,
				],
			);
			rows = res.rows;
			break;
		}
		case "customer": {
			const res = await client.query<{
				customer_id: string;
				customer_name: string;
				city: string;
				orders: number;
				revenue_pkr: number;
			}>(
				`SELECT
					cu.customer_id,
					cu.name AS customer_name,
					cu.city,
					COUNT(DISTINCT o.order_id)::int AS orders,
					ROUND(SUM(oi.quantity * oi.unit_price), 2)::float8 AS revenue_pkr
				 FROM public.customers AS cu
				 INNER JOIN public.orders AS o
				   ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
				 INNER JOIN public.order_items AS oi
				   ON oi.org_id = o.org_id AND oi.order_id = o.order_id
				 WHERE cu.org_id = $1
				   AND ($2::date IS NULL OR o.order_date >= $2::date)
				   AND ($3::date IS NULL OR o.order_date <= $3::date)
				   AND ($4::boolean OR o.status <> 'cancelled')
				 GROUP BY cu.customer_id, cu.name, cu.city
				 ORDER BY revenue_pkr DESC, orders DESC
				 LIMIT $5`,
				[
					orgId,
					params.dateFrom ?? null,
					params.dateTo ?? null,
					params.includeCancelled,
					params.limit,
				],
			);
			rows = res.rows;
			break;
		}
	}

	return {
		groupBy: params.groupBy,
		summary: `Sales summary by ${params.groupBy}: ${totals.orderCount} order(s), ${totals.unitsSold} unit(s), PKR ${totals.revenuePkr.toLocaleString("en-US")}.`,
		totals,
		rows,
		rowCount: rows.length,
	};
}

export interface OrderFormCatalogResult {
	summary: string;
	customers: Array<{
		customerId: string;
		name: string;
		city: string;
	}>;
	products: Array<{
		productId: string;
		name: string;
		category: string;
		catalogPricePkr: number;
	}>;
	defaultOrderDate: string;
	defaultStatus: "pending" | "confirmed";
}

/**
 * Load the signed-in company's customers and products so the OrderForm MCP App widget
 * renders live dropdown options under forced Row-Level Security.
 */
export async function getOrderFormCatalog(
	client: Client,
	orgId: string,
): Promise<OrderFormCatalogResult> {
	const [customersRes, productsRes] = await Promise.all([
		client.query<{ customer_id: string; name: string; city: string }>(
			`SELECT customer_id, name, city
			 FROM public.customers
			 WHERE org_id = $1
			 ORDER BY name ASC, customer_id ASC
			 LIMIT 50`,
			[orgId],
		),
		client.query<{
			product_id: string;
			name: string;
			category: string;
			catalog_price: number;
		}>(
			`SELECT p.product_id, p.name, c.name AS category, p.catalog_price::float8 AS catalog_price
			 FROM public.products AS p
			 INNER JOIN public.categories AS c
			   ON c.org_id = p.org_id AND c.category_id = p.category_id
			 WHERE p.org_id = $1
			 ORDER BY p.name ASC, p.product_id ASC
			 LIMIT 50`,
			[orgId],
		),
	]);

	const customers = customersRes.rows.map((r) => ({
		customerId: r.customer_id,
		name: r.name,
		city: r.city,
	}));
	const products = productsRes.rows.map((r) => ({
		productId: r.product_id,
		name: r.name,
		category: r.category,
		catalogPricePkr: r.catalog_price,
	}));

	return {
		summary: `Loaded ${customers.length} customer(s) and ${products.length} product(s) for your company.`,
		customers,
		products,
		defaultOrderDate: new Date().toISOString().slice(0, 10),
		defaultStatus: "pending",
	};
}

export interface CreateOrderParams {
	orderId?: string;
	customerId: string;
	orderDate?: string;
	status: "pending" | "confirmed";
	items: Array<{ productId: string; quantity: number }>;
}

/**
 * Create a new order and its line items inside the caller's `forTenant` transaction,
 * copying each product's current `catalog_price` into `order_items.unit_price`.
 * Missing and cross-tenant customers/products produce identical NotFoundError messages.
 */
export async function createOrder(
	client: Client,
	orgId: string,
	params: CreateOrderParams,
): Promise<CreateOrderResult> {
	const seenProducts = new Set<string>();
	for (const item of params.items) {
		if (seenProducts.has(item.productId)) {
			throw new ToolInputError(
				`Duplicate productId "${item.productId}" in items. Combine quantities for the same product into a single line.`,
			);
		}
		seenProducts.add(item.productId);
	}

	const customerRes = await client.query<{ customer_id: string; name: string; city: string }>(
		`SELECT customer_id, name, city
		 FROM public.customers
		 WHERE org_id = $1 AND customer_id = $2
		 LIMIT 1`,
		[orgId, params.customerId],
	);
	const customer = customerRes.rows[0];
	if (!customer) {
		throw new NotFoundError("Customer", params.customerId);
	}

	const productIds = params.items.map((i) => i.productId);
	const productsRes = await client.query<{
		product_id: string;
		name: string;
		catalog_price: number;
	}>(
		`SELECT product_id, name, catalog_price::float8 AS catalog_price
		 FROM public.products
		 WHERE org_id = $1 AND product_id = ANY($2::text[])`,
		[orgId, productIds],
	);
	const productMap = new Map(productsRes.rows.map((p) => [p.product_id, p]));
	for (const pid of productIds) {
		if (!productMap.has(pid)) {
			throw new NotFoundError("Product", pid);
		}
	}

	const orderDate = params.orderDate ?? new Date().toISOString().slice(0, 10);
	const orderId =
		params.orderId?.trim() ||
		`ORD-${orderDate.replace(/-/g, "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

	const existingRes = await client.query<{ exists: number }>(
		`SELECT 1 AS exists
		 FROM public.orders
		 WHERE org_id = $1 AND order_id = $2
		 LIMIT 1`,
		[orgId, orderId],
	);
	if (existingRes.rows.length > 0) {
		throw new ToolInputError(
			`Order "${orderId}" already exists for your company. Choose a different orderId or omit it to generate one automatically.`,
		);
	}

	await client.query(
		`INSERT INTO public.orders (org_id, order_id, customer_id, order_date, status)
		 VALUES ($1, $2, $3, $4::date, $5)`,
		[orgId, orderId, customer.customer_id, orderDate, params.status],
	);

	const lines: OrderLineDetail[] = [];
	for (let idx = 0; idx < params.items.length; idx += 1) {
		const item = params.items[idx]!;
		const product = productMap.get(item.productId)!;
		const lineNo = idx + 1;
		const unitPrice = product.catalog_price;
		const lineTotal = Number((item.quantity * unitPrice).toFixed(2));

		await client.query(
			`INSERT INTO public.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
			 VALUES ($1, $2, $3, $4, $5, $6)`,
			[orgId, orderId, lineNo, product.product_id, item.quantity, unitPrice],
		);

		lines.push({
			lineNo,
			productId: product.product_id,
			productName: product.name,
			quantity: item.quantity,
			unitPricePkr: unitPrice,
			lineTotalPkr: lineTotal,
		});
	}

	const orderTotalPkr = Number(lines.reduce((sum, l) => sum + l.lineTotalPkr, 0).toFixed(2));

	return {
		summary: `Created order ${orderId} for ${customer.name} (${lines.length} line(s), PKR ${orderTotalPkr.toLocaleString("en-US")}).`,
		order: {
			orderId,
			orderDate,
			status: params.status,
			customerId: customer.customer_id,
			customerName: customer.name,
			city: customer.city,
			lineCount: lines.length,
			orderTotalPkr,
			lines,
		},
	};
}
