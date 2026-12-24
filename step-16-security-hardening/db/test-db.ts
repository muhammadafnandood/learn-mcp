import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import type { Client } from "pg";
import { checkBusinessQueries, verifyPlantedMissingOrgIdBugIsCaught } from "./check-queries.ts";
import { createManagedClient, loadDevVars } from "./env.ts";
import { runMigrations } from "./migrate.ts";
import { DEMO_ORG_ID, seedOrganizationSales } from "./seed.ts";
import {
	answerBusinessQuestion,
	BusinessQuestionSchema,
	CompareTopicSchema,
	compareDesigns,
	createOrder,
	describeSchema,
	formatSchemaSummary,
	getOrder,
	getSalesSummary,
	listOrders,
	NotFoundError,
	ToolInputError,
} from "../src/sales.ts";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);

const RLS_PROTECTED_TABLES = [
	["public", "categories"],
	["public", "customers"],
	["public", "products"],
	["public", "orders"],
	["public", "order_items"],
	["staging", "flat_sales"],
	["staging", "sales_1nf"],
	["staging", "orders_2nf"],
	["staging", "products_2nf"],
	["staging", "order_items_2nf"],
] as const;

async function withTenantTx<T>(client: Client, orgId: string, fn: () => Promise<T>): Promise<T> {
	await client.query("BEGIN");
	try {
		await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
		const result = await fn();
		await client.query("COMMIT");
		return result;
	} catch (error) {
		await client.query("ROLLBACK").catch(() => {});
		throw error;
	}
}

async function cleanupOrgRows(client: Client, orgId: string): Promise<void> {
	await withTenantTx(client, orgId, async () => {
		await client.query("DELETE FROM public.order_items WHERE org_id = $1", [orgId]);
		await client.query("DELETE FROM public.orders WHERE org_id = $1", [orgId]);
		await client.query("DELETE FROM public.products WHERE org_id = $1", [orgId]);
		await client.query("DELETE FROM public.customers WHERE org_id = $1", [orgId]);
		await client.query("DELETE FROM public.categories WHERE org_id = $1", [orgId]);
		await client.query("DELETE FROM staging.flat_sales WHERE org_id = $1", [orgId]);
	}).catch(() => {});
}

function getRealConnectorDsn(): string | null {
	const raw = process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE?.trim();
	if (!raw) return null;
	try {
		const parsed = new URL(raw);
		if (
			parsed.username === "app_connector" &&
			parsed.password &&
			!/placeholder|connector_password|example/i.test(parsed.password)
		) {
			return raw;
		}
	} catch {
		return null;
	}
	return null;
}

async function runDataMatrixSuite(
	queryClient: Client,
	orgA: string,
	orgB: string,
	orgAOrderId: string,
	orgACustomerOnly: string,
	orgAProductOnly: string,
	orgBOnlyOrderId: string,
	label: string,
): Promise<void> {
	console.log(`Running Data Matrix as ${label}...`);

	// 1. Cross-tenant SELECT & UPDATE/tool checks: acting as orgB, every table must hide orgA's rows.
	await withTenantTx(queryClient, orgB, async () => {
		const selectTables = [
			"public.categories",
			"public.customers",
			"public.products",
			"public.orders",
			"public.order_items",
			"staging.flat_sales",
		] as const;

		for (const tbl of selectTables) {
			const res = await queryClient.query<{ cnt: number }>(
				`SELECT COUNT(*)::int AS cnt FROM ${tbl} WHERE org_id = $1`,
				[orgA],
			);
			assert.equal(
				res.rows[0]?.cnt,
				0,
				`[${label}] SELECT on ${tbl} for orgA while scoped to orgB must return 0 rows`,
			);
		}

		// Cross-tenant UPDATE must touch 0 rows
		const updRes = await queryClient.query(
			`UPDATE public.orders SET status = 'cancelled' WHERE org_id = $1 AND order_id = $2`,
			[orgA, orgAOrderId],
		);
		assert.equal(updRes.rowCount, 0, `[${label}] Cross-tenant UPDATE must affect 0 rows`);

		// Tools scoped to orgB must never return orgA-only data and must return identical NotFoundError
		const orgBList = await listOrders(queryClient, orgB, { limit: 25 });
		assert.equal(
			orgBList.orders.some((o) => o.orderId === orgAOrderId),
			false,
			`[${label}] list_orders for orgB must never expose orgA-only order`,
		);
		assert.equal(
			orgBList.orders.some((o) => o.orderId === orgBOnlyOrderId),
			true,
			`[${label}] list_orders for orgB should return orgB's own order`,
		);

		let errMissing: unknown;
		let errOtherOrg: unknown;
		try {
			await getOrder(queryClient, orgB, "ORD-DEFINITELY-MISSING-999");
		} catch (e) {
			errMissing = e;
		}
		try {
			await getOrder(queryClient, orgB, orgAOrderId);
		} catch (e) {
			errOtherOrg = e;
		}
		assert.ok(errMissing instanceof NotFoundError);
		assert.ok(errOtherOrg instanceof NotFoundError);
		assert.equal(
			(errOtherOrg as Error).message.replace(orgAOrderId, "<ID>"),
			(errMissing as Error).message.replace("ORD-DEFINITELY-MISSING-999", "<ID>"),
			`[${label}] get_order must return identical NotFoundError shape for missing vs cross-tenant order`,
		);

		await assert.rejects(
			() =>
				createOrder(queryClient, orgB, {
					customerId: orgACustomerOnly,
					status: "pending",
					items: [{ productId: "SKU-RICE-25KG", quantity: 1 }],
				}),
			(err: unknown) => err instanceof NotFoundError,
			`[${label}] create_order must reject orgA-only customer with NotFoundError`,
		);

		await assert.rejects(
			() =>
				createOrder(queryClient, orgB, {
					customerId: "CUST-KHI",
					status: "pending",
					items: [{ productId: orgAProductOnly, quantity: 1 }],
				}),
			(err: unknown) => err instanceof NotFoundError,
			`[${label}] create_order must reject orgA-only product with NotFoundError`,
		);
	});

	// 2. Cross-tenant INSERT attempts must fail WITH CHECK (SQLSTATE 42501); run each in its
	// own transaction because any SQL error puts a Postgres transaction into aborted state (25P02).
	const crossTenantInserts: Array<{ table: string; sql: string; params: unknown[] }> = [
		{
			table: "public.categories",
			sql: `INSERT INTO public.categories (org_id, category_id, name) VALUES ($1, 'CAT-LEAK', 'Leak')`,
			params: [orgA],
		},
		{
			table: "public.customers",
			sql: `INSERT INTO public.customers (org_id, customer_id, name, email, city, phone)
				  VALUES ($1, 'CUST-LEAK', 'Leak', 'leak@example.com', 'Karachi', '0300-0000000')`,
			params: [orgA],
		},
		{
			table: "public.products",
			sql: `INSERT INTO public.products (org_id, product_id, category_id, name, catalog_price)
				  VALUES ($1, 'SKU-LEAK', 'CAT-STAPLES', 'Leak Item', 100)`,
			params: [orgA],
		},
		{
			table: "public.orders",
			sql: `INSERT INTO public.orders (org_id, order_id, customer_id, order_date, status)
				  VALUES ($1, 'ORD-LEAK', 'CUST-KHI', '2026-12-20', 'pending')`,
			params: [orgA],
		},
		{
			table: "public.order_items",
			sql: `INSERT INTO public.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
				  VALUES ($1, $2, 99, 'SKU-RICE-25KG', 1, 6500)`,
			params: [orgA, orgAOrderId],
		},
	];

	for (const attempt of crossTenantInserts) {
		await assert.rejects(
			() => withTenantTx(queryClient, orgB, () => queryClient.query(attempt.sql, attempt.params)),
			(err: unknown) => (err as { code?: string })?.code === "42501",
			`[${label}] Cross-tenant INSERT into ${attempt.table} must be blocked by WITH CHECK`,
		);
	}
}

async function main(): Promise<void> {
	loadDevVars(STEP_ROOT);
	const dsn = (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL)?.trim();
	if (!dsn) {
		console.error(
			"Missing TEST_DATABASE_URL (or DATABASE_URL). Point TEST_DATABASE_URL at a throwaway Neon dev branch to run live SQL/RLS tests.",
		);
		process.exit(1);
	}

	const ownerClient = createManagedClient(dsn);
	await ownerClient.connect();

	const connectorDsn = getRealConnectorDsn();
	const connectorClient = connectorDsn ? createManagedClient(connectorDsn) : null;
	if (connectorClient) {
		await connectorClient.connect();
	}

	const suffix = Date.now();
	const orgA = `test_org_a_${suffix}`;
	const orgB = `test_org_b_${suffix}`;
	const orgAOnlyOrderId = `ORD-ORGA-ONLY-${suffix}`;
	const orgACustomerOnly = `CUST-ORGA-ONLY-${suffix}`;
	const orgAProductOnly = `SKU-ORGA-ONLY-${suffix}`;
	const orgBOnlyOrderId = `ORD-ORGB-ONLY-${suffix}`;

	try {
		const mig = await runMigrations(ownerClient);
		console.log("Migrations:", mig);

		// 1. Verify current owner role & app_connector privileges
		// Note: on Neon, `neondb_owner` belongs to `neon_superuser` (rolbypassrls = true),
		// which is why the Worker MUST connect as `app_connector` (rolbypassrls = false).
		const roleRes = await ownerClient.query<{
			rolname: string;
			rolcanlogin: boolean;
			rolbypassrls: boolean;
			rolsuper: boolean;
			rolcreatedb: boolean;
			rolcreaterole: boolean;
			is_current: boolean;
		}>(
			`SELECT rolname, rolcanlogin, rolbypassrls, rolsuper, rolcreatedb, rolcreaterole,
				(rolname = current_user) AS is_current
			 FROM pg_roles
			 WHERE rolname IN ('app_connector', current_user)`,
		);
		const connectorRole = roleRes.rows.find((r) => r.rolname === "app_connector");
		const ownerRole = roleRes.rows.find((r) => r.is_current);
		assert.ok(connectorRole, "Role app_connector must exist after migration 005");
		assert.equal(connectorRole.rolbypassrls, false, "app_connector MUST have rolbypassrls = false");
		assert.equal(connectorRole.rolsuper, false, "app_connector MUST NOT be superuser");
		assert.equal(connectorRole.rolcreatedb, false, "app_connector MUST NOT have CREATEDB");
		assert.equal(connectorRole.rolcreaterole, false, "app_connector MUST NOT have CREATEROLE");

		const ownerHasBypassRls = Boolean(ownerRole?.rolbypassrls || ownerRole?.rolsuper);
		if (ownerHasBypassRls && !connectorClient) {
			throw new Error(
				`Owner role "${ownerRole?.rolname}" has BYPASSRLS/SUPERUSER on this Postgres cluster, ` +
					"so CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE (using app_connector) must be set in .dev.vars to test RLS enforcement.",
			);
		}

		// 2. Verify ENABLE + FORCE ROW LEVEL SECURITY on all 10 business/staging tables
		for (const [schema, table] of RLS_PROTECTED_TABLES) {
			const rlsRes = await ownerClient.query<{
				relrowsecurity: boolean;
				relforcerowsecurity: boolean;
			}>(
				`SELECT c.relrowsecurity, c.relforcerowsecurity
				 FROM pg_class AS c
				 INNER JOIN pg_namespace AS n ON n.oid = c.relnamespace
				 WHERE n.nspname = $1 AND c.relname = $2`,
				[schema, table],
			);
			const row = rlsRes.rows[0];
			assert.ok(row, `Table ${schema}.${table} must exist`);
			assert.equal(row.relrowsecurity, true, `${schema}.${table} must have RLS enabled`);
			assert.equal(row.relforcerowsecurity, true, `${schema}.${table} must have FORCE RLS`);
		}

		// 3. Verify lesson 19.10 gaps: no SECURITY DEFINER functions, non-invoker views, or matviews exposed
		const unsafeFuncs = await ownerClient.query<{ proname: string }>(
			`SELECT p.proname
			 FROM pg_proc AS p
			 INNER JOIN pg_namespace AS n ON n.oid = p.pronamespace
			 WHERE n.nspname IN ('public', 'staging')
			   AND p.prosecdef = true
			   AND has_function_privilege('app_connector', p.oid, 'EXECUTE')`,
		);
		assert.equal(
			unsafeFuncs.rows.length,
			0,
			`app_connector must not execute SECURITY DEFINER functions: ${unsafeFuncs.rows.map((r) => r.proname).join(", ")}`,
		);

		const unsafeViews = await ownerClient.query<{ relname: string }>(
			`SELECT c.relname
			 FROM pg_class AS c
			 INNER JOIN pg_namespace AS n ON n.oid = c.relnamespace
			 WHERE n.nspname IN ('public', 'staging')
			   AND (
				 (c.relkind = 'm' AND has_table_privilege('app_connector', c.oid, 'SELECT'))
				 OR (
				   c.relkind = 'v'
				   AND has_table_privilege('app_connector', c.oid, 'SELECT')
				   AND NOT EXISTS (
					 SELECT 1 FROM unnest(COALESCE(c.reloptions, ARRAY[]::text[])) AS opt
					 WHERE opt = 'security_invoker=true'
				   )
				 )
			   )`,
		);
		assert.equal(
			unsafeViews.rows.length,
			0,
			`app_connector must not read materialized views or owner-rights views: ${unsafeViews.rows.map((r) => r.relname).join(", ")}`,
		);

		// Neither role may TRUNCATE tenant tables
		await assert.rejects(
			() => ownerClient.query("TRUNCATE public.orders"),
			/permission denied|insufficient_privilege|TRUNCATE is disabled/i,
			"TRUNCATE must be blocked even for owner",
		);

		// 4. Verify failing closed when app.tenant_id is unset (outside forTenant)
		const rlsTestClient = connectorClient ?? ownerClient;
		const unsetSelect = await rlsTestClient.query<{ cnt: number }>(
			"SELECT COUNT(*)::int AS cnt FROM public.orders",
		);
		assert.equal(
			unsetSelect.rows[0]?.cnt,
			0,
			"Query outside forTenant (no app.tenant_id) must fail closed and see 0 rows",
		);
		await assert.rejects(
			() =>
				rlsTestClient.query(
					`INSERT INTO public.categories (org_id, category_id, name) VALUES ($1, 'CAT-UNSET', 'Unset')`,
					[orgA],
				),
			(err: unknown) => (err as { code?: string })?.code === "42501",
			"INSERT outside forTenant must be rejected by RLS WITH CHECK",
		);

		// 5. Verify normalization progression row counts under demo_org_stockroom tenant scope
		await withTenantTx(ownerClient, DEMO_ORG_ID, async () => {
			const flatCount = await ownerClient.query<{ cnt: number }>(
				"SELECT COUNT(*)::int AS cnt FROM staging.flat_sales WHERE org_id = $1",
				[DEMO_ORG_ID],
			);
			const nf1Count = await ownerClient.query<{ cnt: number }>(
				"SELECT COUNT(*)::int AS cnt FROM staging.sales_1nf WHERE org_id = $1",
				[DEMO_ORG_ID],
			);
			assert.equal(flatCount.rows[0]?.cnt, 21, "flat_sales should have 21 demo rows");
			assert.equal(
				nf1Count.rows[0]?.cnt,
				23,
				"sales_1nf should expand 2 multi-item cells into 23 atomic rows",
			);
		});

		// 6. Seed orgA and orgB, plus orgA-only and orgB-only records for isolation testing
		const seededA = await seedOrganizationSales(ownerClient, orgA);
		assert.equal(seededA.orders, 16);
		assert.equal(seededA.orderItems, 23);

		await seedOrganizationSales(ownerClient, orgB);

		await withTenantTx(ownerClient, orgA, async () => {
			await ownerClient.query(
				`INSERT INTO public.customers (org_id, customer_id, name, email, city, phone)
				 VALUES ($1, $2, 'OrgA Exclusive Customer', $3, 'Multan', '0300-1111111')`,
				[orgA, orgACustomerOnly, `exclusive-${suffix}@orga.test`],
			);
			await ownerClient.query(
				`INSERT INTO public.products (org_id, product_id, category_id, name, catalog_price)
				 VALUES ($1, $2, 'CAT-STAPLES', 'OrgA Exclusive Product', 4200)`,
				[orgA, orgAProductOnly],
			);
			await createOrder(ownerClient, orgA, {
				orderId: orgAOnlyOrderId,
				customerId: orgACustomerOnly,
				orderDate: "2026-12-19",
				status: "confirmed",
				items: [{ productId: orgAProductOnly, quantity: 3 }],
			});
		});

		await withTenantTx(ownerClient, orgB, async () => {
			await createOrder(ownerClient, orgB, {
				orderId: orgBOnlyOrderId,
				customerId: "CUST-KHI",
				orderDate: "2026-12-19",
				status: "pending",
				items: [{ productId: "SKU-RICE-25KG", quantity: 2 }],
			});
		});

		// 7. Verify Step 05 + Step 06 tools inside forTenant-style transactions for orgA
		await withTenantTx(ownerClient, orgA, async () => {
			const schema = await describeSchema(ownerClient, "all");
			assert.equal(schema.tables.length, 6);
			const schemaText = formatSchemaSummary("all", schema);
			assert.ok(schemaText.includes("Foreign keys:"));

			for (const q of BusinessQuestionSchema.options) {
				const res = await answerBusinessQuestion(ownerClient, orgA, q, 10);
				assert.equal(res.hasCompanyData, true);
				assert.ok(res.rowCount > 0, `Question ${q} should return rows`);
			}

			for (const topic of CompareTopicSchema.options) {
				const cmp = await compareDesigns(ownerClient, orgA, topic);
				assert.equal(cmp.hasCompanyData, true);
				assert.ok(cmp.normalizedRows.length > 0);
			}

			// Keyset cursor pagination across pages with no duplicates
			const page1 = await listOrders(ownerClient, orgA, { limit: 5 });
			assert.equal(page1.count, 5);
			assert.equal(page1.hasMore, true);
			assert.ok(page1.nextCursor);

			const page2 = await listOrders(ownerClient, orgA, {
				limit: 5,
				cursor: page1.nextCursor!,
			});
			assert.equal(page2.count, 5);
			const p1Ids = new Set(page1.orders.map((o) => o.orderId));
			for (const ord of page2.orders) {
				assert.equal(p1Ids.has(ord.orderId), false, "Cursor pagination must not repeat orders");
			}

			await assert.rejects(
				() =>
					listOrders(ownerClient, orgA, { limit: 5, dateFrom: "2026-12-10", dateTo: "2026-12-01" }),
				(err: unknown) => err instanceof ToolInputError,
			);

			const summaryByMonth = await getSalesSummary(ownerClient, orgA, {
				groupBy: "month",
				includeCancelled: false,
				limit: 12,
			});
			assert.ok(summaryByMonth.totals.orderCount >= 16);
			assert.ok(summaryByMonth.rows.length > 0);

			const detail = await getOrder(ownerClient, orgA, orgAOnlyOrderId);
			assert.equal(detail.orderTotalPkr, 12600);
			assert.equal(detail.lines[0]?.unitPricePkr, 4200);
		});

		// 8. Verify create_order rolls back atomically on validation failure (no orphan header)
		const rollbackOrderId = `ORD-ROLLBACK-${suffix}`;
		await assert.rejects(
			() =>
				withTenantTx(ownerClient, orgA, () =>
					createOrder(ownerClient, orgA, {
						orderId: rollbackOrderId,
						customerId: "CUST-KHI",
						status: "pending",
						items: [{ productId: "SKU-NONEXISTENT", quantity: 1 }],
					}),
				),
			(err: unknown) => err instanceof NotFoundError,
		);
		await withTenantTx(ownerClient, orgA, async () => {
			await assert.rejects(
				() => getOrder(ownerClient, orgA, rollbackOrderId),
				(err: unknown) => err instanceof NotFoundError,
			);
		});

		// 9. Run the full Data Matrix as app_connector (NOBYPASSRLS) and, when owner lacks BYPASSRLS, as owner
		if (!ownerHasBypassRls) {
			await runDataMatrixSuite(
				ownerClient,
				orgA,
				orgB,
				orgAOnlyOrderId,
				orgACustomerOnly,
				orgAProductOnly,
				orgBOnlyOrderId,
				"owner (FORCE RLS)",
			);
		} else {
			console.log(
				`Skipping owner Data Matrix because "${ownerRole?.rolname}" has BYPASSRLS on Neon (proving why app_connector with NOBYPASSRLS is required).`,
			);
		}

		if (connectorClient) {
			await assert.rejects(
				() => connectorClient.query("SELECT * FROM public.schema_migrations"),
				(err: unknown) => (err as { code?: string })?.code === "42501",
				"app_connector must not read public.schema_migrations",
			);
			await assert.rejects(
				() => connectorClient.query("CREATE TABLE public.should_fail (id int)"),
				(err: unknown) => (err as { code?: string })?.code === "42501",
				"app_connector must not create tables",
			);
			await runDataMatrixSuite(
				connectorClient,
				orgA,
				orgB,
				orgAOnlyOrderId,
				orgACustomerOnly,
				orgAProductOnly,
				orgBOnlyOrderId,
				"app_connector (NOBYPASSRLS)",
			);
		}

		// 10. Verify planted bugs against the dev branch and restore strict policies cleanly
		// Bug 1: Policy with WITH CHECK (true) -> Data Matrix catches cross-tenant INSERT leak
		const bug1OrderId = `ORD-PLANTED-BUG1-${suffix}`;
		try {
			await ownerClient.query("DROP POLICY IF EXISTS tenant_isolation ON public.orders");
			await ownerClient.query(
				`CREATE POLICY tenant_isolation ON public.orders AS PERMISSIVE FOR ALL
				 USING (org_id = current_setting('app.tenant_id', true))
				 WITH CHECK (true)`,
			);
			await withTenantTx(rlsTestClient, orgB, async () => {
				const leakedInsert = await rlsTestClient.query(
					`INSERT INTO public.orders (org_id, order_id, customer_id, order_date, status)
					 VALUES ($1, $2, 'CUST-KHI', '2026-12-20', 'pending')`,
					[orgA, bug1OrderId],
				);
				assert.equal(
					leakedInsert.rowCount,
					1,
					"Planted Bug 1 (WITH CHECK (true)) must leak cross-tenant INSERT so Data Matrix catches it",
				);
			});
		} finally {
			await ownerClient.query("DROP POLICY IF EXISTS tenant_isolation ON public.orders");
			await ownerClient.query(
				`CREATE POLICY tenant_isolation ON public.orders AS PERMISSIVE FOR ALL
				 USING (org_id = current_setting('app.tenant_id', true))
				 WITH CHECK (org_id = current_setting('app.tenant_id', true))`,
			);
			await withTenantTx(ownerClient, orgA, () =>
				ownerClient.query("DELETE FROM public.orders WHERE org_id = $1 AND order_id = $2", [
					orgA,
					bug1OrderId,
				]),
			).catch(() => {});
		}

		// Confirm strict WITH CHECK is restored right after removing Bug 1
		await withTenantTx(rlsTestClient, orgB, async () => {
			await assert.rejects(
				() =>
					rlsTestClient.query(
						`INSERT INTO public.orders (org_id, order_id, customer_id, order_date, status)
						 VALUES ($1, $2, 'CUST-KHI', '2026-12-20', 'pending')`,
						[orgA, `${bug1OrderId}-after`],
					),
				(err: unknown) => (err as { code?: string })?.code === "42501",
				"Restored WITH CHECK policy must block cross-tenant INSERT again",
			);
		});

		// Bug 2: Query outside forTenant / session-level SET bleed across pooled calls
		try {
			await rlsTestClient.query("SELECT set_config('app.tenant_id', $1, false)", [orgA]);
			const leakedSessionRead = await rlsTestClient.query<{ cnt: number }>(
				"SELECT COUNT(*)::int AS cnt FROM public.orders WHERE order_id = $1",
				[orgAOnlyOrderId],
			);
			assert.equal(
				leakedSessionRead.rows[0]?.cnt,
				1,
				"Planted Bug 2 (session-level tenant bleed when a query skips transaction-local forTenant) is caught",
			);
		} finally {
			await rlsTestClient.query("RESET app.tenant_id").catch(() => {});
		}
		const cleanAfterReset = await rlsTestClient.query<{ cnt: number }>(
			"SELECT COUNT(*)::int AS cnt FROM public.orders WHERE order_id = $1",
			[orgAOnlyOrderId],
		);
		assert.equal(
			cleanAfterReset.rows[0]?.cnt,
			0,
			"Removing session-level SET restores fail-closed isolation",
		);

		// Bug 3: Query missing `WHERE org_id = $1` inside forTenant -> RLS hides orgA so Data Matrix misses it,
		// while `db/check-queries.ts` catches it.
		await withTenantTx(rlsTestClient, orgB, async () => {
			const unfilteredUnderRls = await rlsTestClient.query<{ order_id: string }>(
				"SELECT order_id FROM public.orders",
			);
			assert.equal(
				unfilteredUnderRls.rows.some((r) => r.order_id === orgAOnlyOrderId),
				false,
				"Under RLS, a query missing WHERE org_id still hides orgA so Data Matrix alone cannot catch Bug 3",
			);
		});
		const audit = checkBusinessQueries();
		assert.equal(audit.ok, true, "All queries in src/sales.ts must pass checkBusinessQueries");
		verifyPlantedMissingOrgIdBugIsCaught();

		console.log("All Step 06 Neon Postgres RLS, Data Matrix, and planted-bug tests passed.");
	} finally {
		await cleanupOrgRows(ownerClient, orgA);
		await cleanupOrgRows(ownerClient, orgB);
		if (connectorClient) {
			await connectorClient.end().catch(() => {});
		}
		await ownerClient.end();
	}
}

main().catch((err: unknown) => {
	console.error(err);
	process.exit(1);
});
