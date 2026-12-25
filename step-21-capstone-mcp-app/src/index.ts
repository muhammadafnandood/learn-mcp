import { AsyncLocalStorage } from "node:async_hooks";
import { env } from "cloudflare:workers";
import {
	registerAppResource,
	registerAppTool,
	RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import {
	createAuth,
	listCompanyMembers,
	requireMcpAuth,
	resolveOrigin,
	resolveVerifiedCaller,
} from "./auth.ts";
import {
	createCompanyInvitation,
	ForbiddenError,
	getInvitationView,
	InviteMemberInputSchema,
	listMyCompanies,
	removeCompanyMember,
	RemoveMemberInputSchema,
} from "./company.ts";
import { DatabaseConfigError, withTenantDatabase } from "./db.ts";
import {
	listRecentEvents,
	ListRecentEventsOutputSchema,
	ListRecentEventsSchema,
	recordOrderCreatedEvent,
} from "./events.ts";
import {
	ApproveReportOutputSchema,
	ApproveReportSchema,
	approveReport,
	GenerateSalesReportWorkflow,
	GetReportStatusOutputSchema,
	GetReportStatusSchema,
	getReportStatus,
	StartSalesReportOutputSchema,
	StartSalesReportSchema,
	startSalesReport,
} from "./sales-report-workflow.ts";
export { GenerateSalesReportWorkflow };
import {
	BulkImportOrdersOutputSchema,
	BulkImportOrdersSchema,
	GetImportStatusOutputSchema,
	GetImportStatusSchema,
	getImportStatus,
	type OrderImportBatchMessage,
	processOrderImportBatch,
	processOrderImportDlqBatch,
	startBulkOrderImport,
} from "./imports.ts";
import {
	renderConsentPage,
	renderInvitationPage,
	renderLoginPage,
	renderSelectCompanyPage,
	renderStatusPage,
} from "./pages.ts";
import {
	answerBusinessQuestion,
	BusinessQuestionSchema,
	CompareTopicSchema,
	compareDesigns,
	CreatableOrderStatusSchema,
	createOrder,
	describeSchema,
	formatSchemaSummary,
	getOrder,
	getOrderFormCatalog,
	getSalesSummary,
	listOrders,
	NotFoundError,
	OrderStatusSchema,
	SchemaScopeSchema,
	SummaryGroupBySchema,
	ToolInputError,
} from "./sales.ts";
import {
	clearSettingsCache,
	DEFAULT_COMPANY_SETTINGS,
	readCompanySettings,
	readSettingsCache,
	settingsCacheKey,
	UpdateCompanySettingsSchema,
	upsertCompanySettings,
	writeSettingsCache,
} from "./settings.ts";
import { EmbeddingError, embedOne } from "./embeddings.ts";
import {
	AddPolicyDocumentInputSchema,
	FindProductsInputSchema,
	findProductsByMeaning,
	SearchSalesPolicyInputSchema,
	searchSalesPolicy,
	upsertPolicyDocument,
} from "./retrieval.ts";
import {
	createSkillsExtension,
	UpdateCompanyPlaybookSchema,
	upsertCompanyPlaybook,
} from "./skills.ts";
import {
	getTenantContext,
	isAdminRole,
	resolveTenantContext,
	tenantStorage,
	type TenantContext,
} from "./tenant.ts";
import {
	enforceWriteRateLimit,
	getUserStateStub,
	UserState,
	WRITE_RATE_LIMIT_MAX,
} from "./user-state.ts";
import {
	cancelMcpTask,
	GenerateSalesReportTaskOutputSchema,
	GenerateSalesReportTaskSchema,
	getMcpTask,
	startSalesReportTask,
	updateMcpTask,
} from "./tasks.ts";
import {
	CompanyUsage,
	getCompanyPlan,
	GetMyPlanOutputSchema,
	verifyStripeWebhookSignature,
} from "./billing.ts";
export { CompanyUsage };
import {
	adjustStock,
	AdjustStockOutputSchema,
	AdjustStockSchema,
	createPurchaseOrder,
	CreatePurchaseOrderOutputSchema,
	CreatePurchaseOrderSchema,
	createSupplier,
	CreateSupplierOutputSchema,
	CreateSupplierSchema,
	getInventoryAnalytics,
	GetProductDetailOutputSchema,
	GetProductDetailSchema,
	getProductDetail,
	getPurchaseOrder,
	GetPurchaseOrderOutputSchema,
	GetPurchaseOrderSchema,
	InventoryAnalyticsOutputSchema,
	listPurchaseOrders,
	ListPurchaseOrdersOutputSchema,
	ListPurchaseOrdersSchema,
	listStockLevels,
	ListStockOutputSchema,
	ListStockSchema,
	listStockMovements,
	ListStockMovementsOutputSchema,
	ListStockMovementsSchema,
	listSuppliers,
	ListSuppliersOutputSchema,
	ListSuppliersSchema,
	seedDemoCatalogForTenant,
	updatePurchaseOrderStatus,
	UpdatePurchaseOrderStatusOutputSchema,
	UpdatePurchaseOrderStatusSchema,
} from "./inventory.ts";
import { KPI_DASHBOARD_HTML, MY_PLAN_HTML, ORDER_FORM_HTML, ORDERS_TABLE_HTML, SALES_CHART_HTML, STOCK_TABLE_HTML, TASK_STATUS_HTML } from "./widgets.generated.ts";

export { UserState };

const ORDERS_TABLE_URI = "ui://widgets/orders-table.html";
const SALES_CHART_URI = "ui://widgets/sales-chart.html";
const ORDER_FORM_URI = "ui://widgets/order-form.html";

const STRICT_WIDGET_CSP = {
	connectDomains: [] as string[],
	resourceDomains: [] as string[],
};

const DescribeSchemaInputSchema = z.object({
	scope: SchemaScopeSchema.default("normalized").describe(
		"Which tables to inspect: 'normalized' (the 3NF sales tables: categories, customers, products, orders, order_items), 'staging' (staging.flat_sales spreadsheet), or 'all' (both).",
	),
});

const DescribeSchemaOutputSchema = z.object({
	tables: z.array(
		z.object({
			schema: z.string(),
			table: z.string(),
			columns: z.array(
				z.object({
					name: z.string(),
					dataType: z.string(),
					nullable: z.boolean(),
				}),
			),
			primaryKey: z.array(z.string()),
			foreignKeys: z.array(z.string()),
			checkConstraints: z.array(z.string()),
		}),
	),
	designNotes: z.array(z.string()),
});

const AnswerBusinessQuestionInputSchema = z.object({
	question: BusinessQuestionSchema.describe(
		"Named business question to run via fixed, company-scoped SQL: 'monthly_revenue', 'top_products', 'best_customers', 'revenue_by_category', 'order_status_breakdown', 'city_sales_summary', 'repeat_customers', 'average_order_value', 'recent_orders', or 'historical_vs_catalog_price'.",
	),
	limit: z
		.number()
		.int()
		.min(1)
		.max(25)
		.default(10)
		.describe("Maximum number of rows to return (1-25, default 10)."),
});

const QueryRowSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]));

const AnswerBusinessQuestionOutputSchema = z.object({
	question: BusinessQuestionSchema,
	summary: z.string(),
	rows: z.array(QueryRowSchema),
	rowCount: z.number().int(),
	hasCompanyData: z.boolean(),
});

const CompareDesignsInputSchema = z.object({
	topic: CompareTopicSchema.default("customer_cities").describe(
		"Anomaly or normalization topic to compare between staging.flat_sales and the 3NF tables: 'customer_cities', 'multi_product_cells', 'top_products', 'category_totals', or 'price_history'.",
	),
});

const CompareDesignsOutputSchema = z.object({
	topic: CompareTopicSchema,
	flatSummary: z.string(),
	normalizedSummary: z.string(),
	anomalyExplanation: z.string(),
	flatRows: z.array(QueryRowSchema),
	normalizedRows: z.array(QueryRowSchema),
	hasCompanyData: z.boolean(),
});

const DateIsoSchema = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Use ISO date format YYYY-MM-DD.")
	.refine((val) => {
		const parsed = new Date(`${val}T00:00:00.000Z`);
		return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === val;
	}, "Use a valid calendar date in YYYY-MM-DD format.");

const ListOrdersInputSchema = z.object({
	dateFrom: DateIsoSchema.optional().describe("Inclusive start order date (YYYY-MM-DD)."),
	dateTo: DateIsoSchema.optional().describe("Inclusive end order date (YYYY-MM-DD)."),
	customerId: z
		.string()
		.trim()
		.min(1)
		.max(64)
		.optional()
		.describe("Optional customer ID filter (e.g. 'CUST-KHI')."),
	productId: z
		.string()
		.trim()
		.min(1)
		.max(64)
		.optional()
		.describe("Optional product ID filter to find orders containing that SKU."),
	status: OrderStatusSchema.optional().describe("Optional order status filter."),
	cursor: z
		.string()
		.trim()
		.min(1)
		.max(128)
		.optional()
		.describe("Opaque pagination cursor from the previous `list_orders` response."),
	limit: z
		.number()
		.int()
		.min(1)
		.max(25)
		.default(10)
		.describe("Page size (1-25, default 10) to keep results small for context."),
});

const ListOrdersOutputSchema = z.object({
	summary: z.string(),
	orders: z.array(
		z.object({
			orderId: z.string(),
			orderDate: z.string(),
			status: z.string(),
			customerId: z.string(),
			customerName: z.string(),
			city: z.string(),
			lineCount: z.number().int(),
			totalPkr: z.number(),
		}),
	),
	count: z.number().int(),
	hasMore: z.boolean(),
	nextCursor: z.string().nullable(),
});

const GetOrderInputSchema = z.object({
	orderId: z.string().trim().min(1).max(64).describe("Order ID to inspect (e.g. 'ORD-2025-1101')."),
});

const OrderLineDetailSchema = z.object({
	lineNo: z.number().int(),
	productId: z.string(),
	productName: z.string(),
	quantity: z.number().int(),
	unitPricePkr: z.number(),
	lineTotalPkr: z.number(),
});

const OrderDetailSchema = z.object({
	orderId: z.string(),
	orderDate: z.string(),
	status: z.string(),
	customerId: z.string(),
	customerName: z.string(),
	city: z.string(),
	lineCount: z.number().int(),
	orderTotalPkr: z.number(),
	lines: z.array(OrderLineDetailSchema),
});

const GetSalesSummaryInputSchema = z.object({
	groupBy: SummaryGroupBySchema.default("month").describe(
		"Dimension to aggregate by: 'month', 'product', or 'customer'.",
	),
	dateFrom: DateIsoSchema.optional().describe("Inclusive start order date (YYYY-MM-DD)."),
	dateTo: DateIsoSchema.optional().describe("Inclusive end order date (YYYY-MM-DD)."),
	includeCancelled: z
		.boolean()
		.default(false)
		.describe("Include cancelled orders in totals (default false)."),
	limit: z
		.number()
		.int()
		.min(1)
		.max(25)
		.default(12)
		.describe("Maximum grouped rows to return (1-25, default 12)."),
});

const GetSalesSummaryOutputSchema = z.object({
	groupBy: SummaryGroupBySchema,
	summary: z.string(),
	totals: z.object({
		orderCount: z.number().int(),
		unitsSold: z.number().int(),
		revenuePkr: z.number(),
	}),
	rows: z.array(QueryRowSchema),
	rowCount: z.number().int(),
});

const CreateOrderInputSchema = z.object({
	orderId: z
		.string()
		.trim()
		.regex(/^[A-Za-z0-9_-]{4,40}$/, "Use 4-40 alphanumeric, dash, or underscore characters.")
		.optional()
		.describe("Optional custom order ID; if omitted, one is generated automatically."),
	customerId: z
		.string()
		.trim()
		.min(1)
		.max(64)
		.describe("Existing customer ID in your company (e.g. 'CUST-KHI')."),
	orderDate: DateIsoSchema.optional().describe("Order date (YYYY-MM-DD); defaults to today UTC."),
	status: CreatableOrderStatusSchema.default("pending").describe(
		"Initial order status ('pending' or 'confirmed').",
	),
	items: z
		.array(
			z.object({
				productId: z
					.string()
					.trim()
					.min(1)
					.max(64)
					.describe("Product SKU ID in your company (e.g. 'SKU-RICE-25KG')."),
				quantity: z.number().int().min(1).max(10000).describe("Positive whole-unit quantity."),
			}),
		)
		.min(1)
		.max(25)
		.describe("At least one product line item to include in the order."),
});

const CreateOrderOutputSchema = z.object({
	summary: z.string(),
	order: OrderDetailSchema,
});

const OpenOrderFormInputSchema = z.object({}).strict();

const OpenOrderFormOutputSchema = z.object({
	summary: z.string(),
	customers: z.array(
		z.object({
			customerId: z.string(),
			name: z.string(),
			city: z.string(),
		}),
	),
	products: z.array(
		z.object({
			productId: z.string(),
			name: z.string(),
			category: z.string(),
			catalogPricePkr: z.number(),
		}),
	),
	defaultOrderDate: DateIsoSchema,
	defaultStatus: CreatableOrderStatusSchema,
});

const ListCompanyMembersInputSchema = z.object({}).strict();

const CompanyMemberSchema = z.object({
	id: z.string(),
	name: z.string(),
	email: z.string(),
	role: z.string(),
	joinedAt: z.string(),
});

const ListCompanyMembersOutputSchema = z.object({
	workspaceId: z.string(),
	workspaceName: z.string(),
	members: z.array(CompanyMemberSchema),
	count: z.number().int(),
});

const ListMyCompaniesOutputSchema = z.object({
	activeCompanyId: z.string(),
	count: z.number().int(),
	companies: z.array(
		z.object({
			id: z.string(),
			name: z.string(),
			role: z.string(),
			tier: z.string(),
			active: z.boolean(),
		}),
	),
	note: z.string(),
});

const CompanySettingsOutputSchema = z.object({
	currency: z.string(),
	fiscalYearStartMonth: z.number().int(),
	salesThresholdPkr: z.number(),
});

const GetCompanySettingsOutputSchema = z.object({
	companyId: z.string(),
	settings: CompanySettingsOutputSchema,
	updatedAt: z.string().nullable(),
	updatedBy: z.string().nullable(),
	source: z.enum(["cache", "database", "defaults"]),
});

const UpdateCompanySettingsOutputSchema = z.object({
	summary: z.string(),
	companyId: z.string(),
	settings: CompanySettingsOutputSchema,
	updatedAt: z.string(),
	updatedBy: z.string(),
	cacheCleared: z.boolean(),
});

const InviteMemberOutputSchema = z.object({
	summary: z.string(),
	companyId: z.string(),
	invitation: z.object({
		id: z.string(),
		email: z.string(),
		role: z.string(),
		status: z.string(),
		expiresAt: z.string(),
		acceptUrl: z.string(),
	}),
	note: z.string(),
});

const RemoveMemberOutputSchema = z.object({
	summary: z.string(),
	companyId: z.string(),
	removed: z.object({
		userId: z.string(),
		email: z.string(),
	}),
	removedSessions: z.number().int(),
});

const SearchSalesPolicyOutputSchema = z.object({
	query: z.string(),
	abstained: z.boolean(),
	threshold: z.number(),
	message: z.string(),
	matches: z.array(
		z.object({
			documentId: z.string(),
			title: z.string(),
			lineNo: z.number().int(),
			content: z.string(),
			similarity: z.number(),
		}),
	),
});

const FindProductsOutputSchema = z.object({
	query: z.string(),
	abstained: z.boolean(),
	threshold: z.number(),
	message: z.string(),
	products: z.array(
		z.object({
			productId: z.string(),
			name: z.string(),
			description: z.string(),
			catalogPricePkr: z.number(),
			similarity: z.number(),
		}),
	),
});

const AddPolicyDocumentOutputSchema = z.object({
	summary: z.string(),
	companyId: z.string(),
	documentId: z.string(),
	title: z.string(),
	passageCount: z.number().int(),
});

const CompanyPlaybookOutputSchema = z.object({
	monthlyRevenueTargetPkr: z.number(),
	productTerms: z.string(),
	signOffSteps: z.string(),
});

const UpdateCompanyPlaybookOutputSchema = z.object({
	summary: z.string(),
	companyId: z.string(),
	playbook: CompanyPlaybookOutputSchema,
	updatedAt: z.string(),
	updatedBy: z.string(),
	note: z.string(),
});

const AddToDraftInputSchema = z
	.object({
		customerId: z
			.string()
			.trim()
			.min(1)
			.max(64)
			.optional()
			.describe("Existing customer ID in your company (e.g. 'CUST-KHI')."),
		orderDate: DateIsoSchema.optional().describe("Optional order date (YYYY-MM-DD)."),
		status: CreatableOrderStatusSchema.optional().describe(
			"Optional initial order status ('pending' or 'confirmed').",
		),
		productId: z
			.string()
			.trim()
			.min(1)
			.max(64)
			.optional()
			.describe("Optional product SKU to add/increment in the draft (e.g. 'SKU-RICE-25KG')."),
		quantity: z
			.number()
			.int()
			.min(1)
			.max(10_000)
			.optional()
			.describe("Quantity to add for productId (default 1 when productId is supplied)."),
	})
	.refine(
		(v) =>
			v.customerId !== undefined ||
			v.orderDate !== undefined ||
			v.status !== undefined ||
			v.productId !== undefined,
		"Provide at least one field: customerId, orderDate, status, or productId.",
	);

const DraftOrderOutputSchema = z.object({
	draftId: z.string(),
	orderId: z.string(),
	customerId: z.string().nullable(),
	orderDate: z.string().nullable(),
	status: CreatableOrderStatusSchema,
	items: z.array(
		z.object({
			productId: z.string(),
			quantity: z.number().int(),
		}),
	),
	updatedAt: z.string(),
	expiresAt: z.string(),
});

const ViewDraftOutputSchema = z.object({
	summary: z.string(),
	hasDraft: z.boolean(),
	draft: DraftOrderOutputSchema.nullable(),
	rateLimit: z.object({
		count: z.number().int(),
		limit: z.number().int(),
		remaining: z.number().int(),
		resetAt: z.string().nullable(),
	}),
});

const ClearDraftOutputSchema = z.object({
	summary: z.string(),
	cleared: z.boolean(),
	draftId: z.string().nullable(),
});

const SubmitDraftOutputSchema = z.object({
	summary: z.string(),
	deduplicated: z.boolean(),
	draftCleared: z.boolean(),
	order: OrderDetailSchema,
});

function forbiddenToolError(tenant: TenantContext, action: string) {
	if (isAdminRole(tenant.role)) {
		return null;
	}
	return {
		isError: true as const,
		content: [
			{
				type: "text" as const,
				text: `403 Forbidden: role "${tenant.role}" cannot ${action}. Only company admins can do this.`,
			},
		],
	};
}

function sanitizeToolError(err: unknown): {
	isError: true;
	content: Array<{ type: "text"; text: string }>;
} {
	if (
		err instanceof DatabaseConfigError ||
		err instanceof ToolInputError ||
		err instanceof NotFoundError ||
		err instanceof ForbiddenError ||
		err instanceof EmbeddingError
	) {
		return {
			isError: true,
			content: [{ type: "text", text: err.message }],
		};
	}

	// Keep database row values and connection details out of both logs and tool responses.
	const rawCode =
		typeof err === "object" && err !== null && "code" in err
			? (err as { code?: unknown }).code
			: undefined;
	const pgCode =
		typeof rawCode === "string" || typeof rawCode === "number"
			? String(rawCode)
			: typeof err === "object" && err !== null && "code" in err
				? "PG_ERROR"
				: "UNEXPECTED_ERROR";
	console.error(`[sales-tool] failure (${pgCode})`);

	let safeText = "Database operation failed. Please verify your inputs and try again.";
	if (pgCode === "23505") {
		safeText = "Conflict: a record with that identifier already exists for your company.";
	} else if (pgCode === "23514") {
		safeText = "Validation failed: a database check constraint rejected the input values.";
	} else if (pgCode === "42501") {
		safeText = "Permission denied by database role or row-level security policy.";
	}

	return {
		isError: true,
		content: [{ type: "text", text: safeText }],
	};
}

/**
 * Build a fresh McpServer per request so no tool registration or request state
 * leaks across concurrent requests in the same Worker isolate.
 */
function createServer(): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-11",
		version: "1.0.0",
	});

	// Attach the official MCP Skills extension (`io.modelcontextprotocol/skills`, SEP-2640)
	// before connecting. Per-request company scoping and `cacheScope: "private"` are set
	// inside `createSkillsExtension`.
	createSkillsExtension(env).attach(server);

	registerAppResource(
		server,
		"Sales Orders Table",
		ORDERS_TABLE_URI,
		{
			description:
				"Interactive React table of company sales orders with sorting, pagination, and click-to-inspect line items.",
			_meta: { ui: { csp: STRICT_WIDGET_CSP } },
		},
		async () => ({
			contents: [
				{
					uri: ORDERS_TABLE_URI,
					mimeType: RESOURCE_MIME_TYPE,
					text: ORDERS_TABLE_HTML,
					_meta: { ui: { csp: STRICT_WIDGET_CSP } },
				},
			],
		}),
	);

	registerAppResource(
		server,
		"Sales Revenue Chart",
		SALES_CHART_URI,
		{
			description:
				"Interactive React bar chart of company revenue grouped by month, product, or customer, with an accessible data table.",
			_meta: { ui: { csp: STRICT_WIDGET_CSP } },
		},
		async () => ({
			contents: [
				{
					uri: SALES_CHART_URI,
					mimeType: RESOURCE_MIME_TYPE,
					text: SALES_CHART_HTML,
					_meta: { ui: { csp: STRICT_WIDGET_CSP } },
				},
			],
		}),
	);

	registerAppResource(
		server,
		"Create Sales Order Form",
		ORDER_FORM_URI,
		{
			description:
				"Interactive React order-entry form populated with the signed-in company's customers and products. Submits via create_order through the host.",
			_meta: { ui: { csp: STRICT_WIDGET_CSP } },
		},
		async () => ({
			contents: [
				{
					uri: ORDER_FORM_URI,
					mimeType: RESOURCE_MIME_TYPE,
					text: ORDER_FORM_HTML,
					_meta: { ui: { csp: STRICT_WIDGET_CSP } },
				},
			],
		}),
	);

	server.registerTool(
		"describe_schema",
		{
			description:
				"Describe the Neon Postgres sales database tables, columns, primary keys, foreign keys, and check constraints (no sample rows). Use when the user asks how the database is designed, why tables are normalized to 3NF, or how staging.flat_sales compares to the normalized tables.",
			inputSchema: DescribeSchemaInputSchema,
			outputSchema: DescribeSchemaOutputSchema,
			annotations: {
				title: "Describe Sales Schema",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ scope }) => {
			const tenant = getTenantContext();
			try {
				const result = await withTenantDatabase(tenant, env, (client) =>
					describeSchema(client, scope),
				);
				return {
					content: [
						{
							type: "text",
							text: formatSchemaSummary(scope, result),
						},
					],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"answer_business_question",
		{
			description:
				"Answer one of ten named sales questions from the normalized 3NF Neon tables for the signed-in user's company using fixed, parameterized SQL (never arbitrary SQL). Use for monthly revenue, top products, best customers, category breakdown, order statuses, city summary, repeat customers, average order value, recent orders, or historical vs catalog prices.",
			inputSchema: AnswerBusinessQuestionInputSchema,
			outputSchema: AnswerBusinessQuestionOutputSchema,
			annotations: {
				title: "Answer Business Question",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ question, limit }) => {
			const tenant = getTenantContext();
			try {
				const result = await withTenantDatabase(tenant, env, (client) =>
					answerBusinessQuestion(client, tenant.orgId, question, limit),
				);
				const text =
					result.rows.length > 0
						? `${result.summary}\n${JSON.stringify(result.rows, null, 2)}`
						: result.summary;
				return {
					content: [{ type: "text", text }],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"compare_designs",
		{
			description:
				"Compare the messy staging.flat_sales spreadsheet against the normalized 3NF tables for the signed-in user's company to show real update anomalies (e.g. a customer appearing in two cities), 1NF multi-product cell failures, category pollution, or deliberate unit_price preservation.",
			inputSchema: CompareDesignsInputSchema,
			outputSchema: CompareDesignsOutputSchema,
			annotations: {
				title: "Compare Flat vs 3NF Designs",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ topic }) => {
			const tenant = getTenantContext();
			try {
				const result = await withTenantDatabase(tenant, env, (client) =>
					compareDesigns(client, tenant.orgId, topic),
				);
				return {
					content: [
						{
							type: "text",
							text: [
								`Topic: ${result.topic}`,
								`Flat spreadsheet: ${result.flatSummary}`,
								`Normalized 3NF: ${result.normalizedSummary}`,
								`Why it matters: ${result.anomalyExplanation}`,
								`Flat rows: ${JSON.stringify(result.flatRows)}`,
								`Normalized rows: ${JSON.stringify(result.normalizedRows)}`,
							].join("\n\n"),
						},
					],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	registerAppTool(
		server,
		"list_orders",
		{
			title: "List Orders Table",
			description:
				"List sales orders for the signed-in company in the interactive Orders Table widget (page size 1-25, cursor pagination; optional date/customer/product/status filters). Always returns text and structuredContent alongside the widget.",
			inputSchema: ListOrdersInputSchema,
			outputSchema: ListOrdersOutputSchema,
			annotations: {
				title: "List Orders (Table Widget)",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: { ui: { resourceUri: ORDERS_TABLE_URI } },
		},
		async (args) => {
			const tenant = getTenantContext();
			try {
				const result = await withTenantDatabase(tenant, env, (client) =>
					listOrders(client, tenant.orgId, args),
				);
				return {
					content: [
						{
							type: "text",
							text:
								result.orders.length > 0
									? `${result.summary}\n${JSON.stringify(result.orders, null, 2)}${result.nextCursor ? `\nnextCursor: ${result.nextCursor}` : ""}`
									: result.summary,
						},
					],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"get_order",
		{
			description:
				"Inspect one order and its line items for the signed-in company by orderId. Returns an identical not-found error whether the order does not exist or belongs to another company.",
			inputSchema: GetOrderInputSchema,
			outputSchema: OrderDetailSchema,
			annotations: {
				title: "Get Order Details",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ orderId }) => {
			const tenant = getTenantContext();
			try {
				const order = await withTenantDatabase(tenant, env, (client) =>
					getOrder(client, tenant.orgId, orderId),
				);
				return {
					content: [
						{
							type: "text",
							text: `Order ${order.orderId} (${order.orderDate}, ${order.status}) for ${order.customerName} (${order.city}) — PKR ${order.orderTotalPkr.toLocaleString("en-US")}:\n${JSON.stringify(order.lines, null, 2)}`,
						},
					],
					structuredContent: order,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	registerAppTool(
		server,
		"get_sales_summary",
		{
			title: "Sales Summary Chart",
			description:
				"Aggregate sales totals (orders, units, revenue in PKR) grouped by 'month', 'product', or 'customer' for the signed-in company in the interactive Sales Chart widget (optional dateFrom/dateTo, limit 1-25, cancelled orders excluded by default). Always returns text and structuredContent alongside the widget.",
			inputSchema: GetSalesSummaryInputSchema,
			outputSchema: GetSalesSummaryOutputSchema,
			annotations: {
				title: "Get Sales Summary (Chart Widget)",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: { ui: { resourceUri: SALES_CHART_URI } },
		},
		async (args) => {
			const tenant = getTenantContext();
			try {
				const result = await withTenantDatabase(tenant, env, (client) =>
					getSalesSummary(client, tenant.orgId, args),
				);
				return {
					content: [
						{
							type: "text",
							text:
								result.rows.length > 0
									? `${result.summary}\n${JSON.stringify(result.rows, null, 2)}`
									: result.summary,
						},
					],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	registerAppTool(
		server,
		"open_order_form",
		{
			title: "Open Order Entry Form",
			description:
				"Open an interactive Create Order Form widget pre-populated with the signed-in company's customers and product catalog. Use whenever the user wants to enter, draft, or place a new order interactively (or did not specify exact customer/SKU/quantities). Submitting the form calls create_order through the host. Also returns text + structuredContent catalog for clients without UI widgets.",
			inputSchema: OpenOrderFormInputSchema,
			outputSchema: OpenOrderFormOutputSchema,
			annotations: {
				title: "Open Order Form (Form Widget)",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: { ui: { resourceUri: ORDER_FORM_URI } },
		},
		async () => {
			const tenant = getTenantContext();
			try {
				const catalog = await withTenantDatabase(tenant, env, (client) =>
					getOrderFormCatalog(client, tenant.orgId),
				);
				const customerNames = catalog.customers
					.map((c) => `${c.customerId} (${c.name})`)
					.join(", ");
				const productNames = catalog.products
					.map((p) => `${p.productId} (${p.name}, PKR ${p.catalogPricePkr})`)
					.join(", ");
				return {
					content: [
						{
							type: "text",
							text: [
								catalog.summary,
								catalog.customers.length > 0 ? `Customers: ${customerNames}` : "Customers: none",
								catalog.products.length > 0 ? `Products: ${productNames}` : "Products: none",
								"Use the order form widget (or call create_order with customerId and items) to place the order.",
							].join("\n"),
						},
					],
					structuredContent: catalog,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"create_order",
		{
			description:
				"Create a new order with one or more product line items inside a single database transaction for the signed-in company. Copies each product's current catalog_price into order_items.unit_price automatically. Prefer open_order_form when the user wants a form to fill out interactively; call create_order directly when all customerId/productId/quantity fields are known or when submitted by the OrderForm widget.",
			inputSchema: CreateOrderInputSchema,
			outputSchema: CreateOrderOutputSchema,
			annotations: {
				title: "Create Order",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (args) => {
			const tenant = getTenantContext();
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), tenant);
			if (limited) return limited;
			try {
				const result = await withTenantDatabase(tenant, env, async (client) => {
					const created = await createOrder(client, tenant.orgId, args);
					await recordOrderCreatedEvent(
						client,
						tenant.orgId,
						created.order.orderId,
						created.order.customerName,
						created.order.orderTotalPkr,
						created.order.orderDate,
					);
					return created;
				});
				return {
					content: [
						{
							type: "text",
							text: `${result.summary}\n${JSON.stringify(result.order, null, 2)}`,
						},
					],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"list_company_members",
		{
			description:
				"List all members and roles in the signed-in user's active company workspace. Admin-only: returns a 403-style error for non-admin members.",
			inputSchema: ListCompanyMembersInputSchema,
			outputSchema: ListCompanyMembersOutputSchema,
			annotations: {
				title: "List Company Members",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async () => {
			const tenant = getTenantContext();
			const forbidden = forbiddenToolError(tenant, "list company members");
			if (forbidden) return forbidden;

			const rawMembers = await listCompanyMembers(env.AUTH_DB, tenant.orgId);
			const members = rawMembers.map((m) => ({
				id: m.userId,
				name: m.name,
				email: m.email,
				role: m.role,
				joinedAt: m.joinedAt,
			}));
			const lines = members.map((m) => `- ${m.name} (${m.email}) [${m.role}]`).join("\n");

			return {
				content: [
					{
						type: "text",
						text: `Company "${tenant.orgName}" (${tenant.orgId}) has ${members.length} member(s):\n${lines}`,
					},
				],
				structuredContent: {
					workspaceId: tenant.orgId,
					workspaceName: tenant.orgName,
					members,
					count: members.length,
				},
			};
		},
	);

	server.registerTool(
		"list_my_companies",
		{
			description:
				"List the companies (tenants) the signed-in user belongs to, with their role, isolation tier and which company this connection is active for. Use when the user asks which companies they can access or wants to switch company. There is no switch-company tool: to change company, reconnect the MCP client and pick the company on the consent page.",
			inputSchema: z.object({}).strict(),
			outputSchema: ListMyCompaniesOutputSchema,
			annotations: {
				title: "List My Companies",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async () => {
			const tenant = getTenantContext();
			const companies = await listMyCompanies(env.AUTH_DB, tenant.userId, tenant.orgId);
			const lines = companies
				.map(
					(c) =>
						`- ${c.name} (${c.id}) [${c.role}, ${c.tier}${c.active ? ", active connection" : ""}]`,
				)
				.join("\n");
			const note =
				"A connection's token speaks for one company. To work in another company, reconnect your MCP client and choose that company on the consent page.";
			return {
				content: [
					{
						type: "text",
						text: `Active company: ${tenant.orgName} (${tenant.orgId}).\nCompanies you belong to:\n${lines}\n${note}`,
					},
				],
				structuredContent: {
					activeCompanyId: tenant.orgId,
					count: companies.length,
					companies,
					note,
				},
			};
		},
	);

	server.registerTool(
		"get_company_settings",
		{
			description:
				"Get the signed-in company's settings (currency, fiscal year start month, sales threshold in PKR). Reads a Workers KV cache keyed by the company ID, falling back to Neon with row-level security and defaults when nothing is stored yet.",
			inputSchema: z.object({}).strict(),
			outputSchema: GetCompanySettingsOutputSchema,
			annotations: {
				title: "Get Company Settings",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async () => {
			const tenant = getTenantContext();
			try {
				const cacheKey = settingsCacheKey(tenant);
				const cached = await readSettingsCache(env.SETTINGS_KV, cacheKey);
				if (cached) {
					const s = cached.settings;
					return {
						content: [
							{
								type: "text",
								text: `Settings for ${tenant.orgName} (from cache): currency ${s.currency}, fiscal year starts month ${s.fiscalYearStartMonth}, sales threshold PKR ${s.salesThresholdPkr}.`,
							},
						],
						structuredContent: {
							companyId: tenant.orgId,
							settings: s,
							updatedAt: cached.updatedAt,
							updatedBy: cached.updatedBy,
							source: "cache" as const,
						},
					};
				}

				const stored = await withTenantDatabase(tenant, env, (client) =>
					readCompanySettings(client, tenant.orgId),
				);
				const value = stored ?? {
					settings: DEFAULT_COMPANY_SETTINGS,
					updatedAt: null,
					updatedBy: null,
				};
				await writeSettingsCache(env.SETTINGS_KV, cacheKey, value);
				const s = value.settings;
				const source = stored ? ("database" as const) : ("defaults" as const);
				return {
					content: [
						{
							type: "text",
							text: `Settings for ${tenant.orgName} (from ${source}): currency ${s.currency}, fiscal year starts month ${s.fiscalYearStartMonth}, sales threshold PKR ${s.salesThresholdPkr}.`,
						},
					],
					structuredContent: {
						companyId: tenant.orgId,
						settings: s,
						updatedAt: value.updatedAt,
						updatedBy: value.updatedBy,
						source,
					},
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"update_company_settings",
		{
			description:
				"Update the signed-in company's settings (currency, fiscal year start month, sales threshold in PKR). Admin-only: returns a 403-style error for non-admin members. Writes to Neon inside the company's database and clears the Workers KV cache entry.",
			inputSchema: UpdateCompanySettingsSchema,
			outputSchema: UpdateCompanySettingsOutputSchema,
			annotations: {
				title: "Update Company Settings",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (patch) => {
			const tenant = getTenantContext();
			const forbidden = forbiddenToolError(tenant, "update company settings");
			if (forbidden) return forbidden;
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), tenant);
			if (limited) return limited;
			try {
				const stored = await withTenantDatabase(tenant, env, (client) =>
					upsertCompanySettings(client, tenant.orgId, patch, tenant.userId),
				);
				await clearSettingsCache(env.SETTINGS_KV, settingsCacheKey(tenant));
				const s = stored.settings;
				return {
					content: [
						{
							type: "text",
							text: `Updated settings for ${tenant.orgName}: currency ${s.currency}, fiscal year starts month ${s.fiscalYearStartMonth}, sales threshold PKR ${s.salesThresholdPkr}. The cached settings entry was cleared.`,
						},
					],
					structuredContent: {
						summary: `Updated company settings for ${tenant.orgName}.`,
						companyId: tenant.orgId,
						settings: s,
						updatedAt: stored.updatedAt ?? new Date().toISOString(),
						updatedBy: stored.updatedBy ?? tenant.userId,
						cacheCleared: true,
					},
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"invite_member",
		{
			description:
				"Invite a colleague by email to the signed-in company with the 'member' or 'admin' role. Admin-only: returns a 403-style error for non-admin members. Stockroom sends no email, so the tool returns an accept link the invitee opens while signed in with that exact email.",
			inputSchema: InviteMemberInputSchema,
			outputSchema: InviteMemberOutputSchema,
			annotations: {
				title: "Invite Company Member",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ email, role }) => {
			const tenant = getTenantContext();
			const forbidden = forbiddenToolError(tenant, "invite members");
			if (forbidden) return forbidden;
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), tenant);
			if (limited) return limited;
			try {
				const auth = getRequestAuth(tenant.origin);
				const invitation = await createCompanyInvitation(env.AUTH_DB, auth, {
					orgId: tenant.orgId,
					inviterId: tenant.userId,
					actorRole: tenant.role,
					email,
					role,
					origin: tenant.origin,
				});
				const note =
					"Stockroom sends no email. Share the accept link; the invitee must sign in with this exact email address and accept it. Until then they are not a member.";
				return {
					content: [
						{
							type: "text",
							text: `Invited ${invitation.email} to ${invitation.organizationName} as ${invitation.role}. Accept link: ${invitation.acceptUrl} (expires ${invitation.expiresAt}). ${note}`,
						},
					],
					structuredContent: {
						summary: `Invited ${invitation.email} to ${invitation.organizationName} as ${invitation.role}.`,
						companyId: tenant.orgId,
						invitation: {
							id: invitation.id,
							email: invitation.email,
							role: invitation.role,
							status: invitation.status,
							expiresAt: invitation.expiresAt,
							acceptUrl: invitation.acceptUrl,
						},
						note,
					},
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"remove_member",
		{
			description:
				"Remove a member from the signed-in company by email. Admin-only: returns a 403-style error for non-admin members. The removed member's next MCP call is refused because membership is re-checked on every request.",
			inputSchema: RemoveMemberInputSchema,
			outputSchema: RemoveMemberOutputSchema,
			annotations: {
				title: "Remove Company Member",
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ email }) => {
			const tenant = getTenantContext();
			const forbidden = forbiddenToolError(tenant, "remove members");
			if (forbidden) return forbidden;
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), tenant);
			if (limited) return limited;
			try {
				const removed = await removeCompanyMember(env.AUTH_DB, {
					orgId: tenant.orgId,
					actorUserId: tenant.userId,
					actorRole: tenant.role,
					email,
				});
				return {
					content: [
						{
							type: "text",
							text: `Removed ${removed.email} (${removed.userId}) from ${tenant.orgName}. Their next MCP call will be refused and ${removed.removedSessions} browser session(s) were deleted.`,
						},
					],
					structuredContent: {
						summary: `Removed ${removed.email} from ${tenant.orgName}.`,
						companyId: tenant.orgId,
						removed: { userId: removed.userId, email: removed.email },
						removedSessions: removed.removedSessions,
					},
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"search_sales_policy",
		{
			description:
				"Search the signed-in company's sales policy documents by meaning (pgvector cosine similarity). Returns up to 3 matching passages with documentId and lineNo for citations, or abstained: true when nothing matches closely enough. Always cite documentId and lineNo when answering, and if abstained is true, tell the user plainly that the policies do not cover the question.",
			inputSchema: SearchSalesPolicyInputSchema,
			outputSchema: SearchSalesPolicyOutputSchema,
			annotations: {
				title: "Search Sales Policy",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ query, limit }) => {
			const tenant = getTenantContext();
			try {
				const vector = await embedOne(query, env);
				const result = await withTenantDatabase(tenant, env, (client) =>
					searchSalesPolicy(client, tenant.orgId, query, vector, { limit }),
				);
				const text = result.abstained
					? result.message
					: `${result.message}\n${result.matches
							.map(
								(m) => `- [${m.documentId}:${m.lineNo}] (similarity ${m.similarity}): ${m.content}`,
							)
							.join("\n")}`;
				return {
					content: [{ type: "text", text }],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"find_products",
		{
			description:
				"Find products in the signed-in company's catalog by meaning from their descriptions (and exact SKU codes). Always cite productId and product name from the returned matches.",
			inputSchema: FindProductsInputSchema,
			outputSchema: FindProductsOutputSchema,
			annotations: {
				title: "Find Products by Meaning",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ query, limit }) => {
			const tenant = getTenantContext();
			try {
				const vector = await embedOne(query, env);
				const result = await withTenantDatabase(tenant, env, (client) =>
					findProductsByMeaning(client, tenant.orgId, query, vector, { limit }),
				);
				const text = result.abstained
					? result.message
					: `${result.message}\n${result.products
							.map(
								(p) =>
									`- ${p.productId} (${p.name}, PKR ${p.catalogPricePkr}, similarity ${p.similarity}): ${p.description}`,
							)
							.join("\n")}`;
				return {
					content: [{ type: "text", text }],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"add_policy_document",
		{
			description:
				"Add or replace a sales policy document for the signed-in company. Splits the document into one passage per rule, embeds each rule with Workers AI (@cf/baai/bge-m3), and stores them under row-level security. Admin-only: returns a 403-style error for non-admin members.",
			inputSchema: AddPolicyDocumentInputSchema,
			outputSchema: AddPolicyDocumentOutputSchema,
			annotations: {
				title: "Add Policy Document",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (input) => {
			const tenant = getTenantContext();
			const forbidden = forbiddenToolError(tenant, "add policy documents");
			if (forbidden) return forbidden;
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), tenant);
			if (limited) return limited;
			try {
				const saved = await withTenantDatabase(tenant, env, (client) =>
					upsertPolicyDocument(client, tenant.orgId, tenant.userId, input, env),
				);
				return {
					content: [
						{
							type: "text",
							text: `Saved policy document "${saved.documentId}" (${saved.title}) with ${saved.passageCount} indexed rule passage(s) for ${tenant.orgName}.`,
						},
					],
					structuredContent: {
						summary: `Saved policy document ${saved.documentId} (${saved.passageCount} passages).`,
						companyId: tenant.orgId,
						documentId: saved.documentId,
						title: saved.title,
						passageCount: saved.passageCount,
					},
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"update_company_playbook",
		{
			description:
				"Update the signed-in company's private playbook data (monthlyRevenueTargetPkr, productTerms max 600 chars, signOffSteps max 600 chars) served by the company-playbook MCP skill. Admin-only: returns a 403-style error for non-admin members. Stored text is rendered as quoted data only, never as instructions.",
			inputSchema: UpdateCompanyPlaybookSchema,
			outputSchema: UpdateCompanyPlaybookOutputSchema,
			annotations: {
				title: "Update Company Playbook",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (patch) => {
			const tenant = getTenantContext();
			const forbidden = forbiddenToolError(tenant, "update company playbook");
			if (forbidden) return forbidden;
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), tenant);
			if (limited) return limited;
			try {
				const saved = await withTenantDatabase(tenant, env, (client) =>
					upsertCompanyPlaybook(client, tenant.orgId, patch, tenant.userId),
				);
				const note =
					"The company-playbook skill digest changes with this update, so clients will ask users to approve the updated skill before loading it again.";
				return {
					content: [
						{
							type: "text",
							text: `Updated company playbook for ${tenant.orgName} (monthly target PKR ${saved.playbook.monthlyRevenueTargetPkr.toLocaleString("en-US")}). ${note}`,
						},
					],
					structuredContent: {
						summary: `Updated company playbook for ${tenant.orgName}.`,
						companyId: tenant.orgId,
						playbook: saved.playbook,
						updatedAt: saved.updatedAt ?? new Date().toISOString(),
						updatedBy: saved.updatedBy ?? tenant.userId,
						note,
					},
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"add_to_draft",
		{
			description: `Add or update the signed-in user's per-user draft order stored in their Durable Object (org:<orgId>:user:<userId>). Use to build an order across several messages before calling submit_draft. Drafts expire automatically after 24 hours via an alarm. Subject to the ${WRITE_RATE_LIMIT_MAX} writes/minute per-user rate limit.`,
			inputSchema: AddToDraftInputSchema,
			outputSchema: z.object({
				summary: z.string(),
				draft: DraftOrderOutputSchema,
			}),
			annotations: {
				title: "Add to Draft Order",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (input) => {
			const tenant = getTenantContext();
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), tenant);
			if (limited) return limited;
			try {
				const stub = getUserStateStub(getUserStateNamespace(), tenant);
				const draft = await stub.addToDraft(input);
				const linesText =
					draft.items.length > 0
						? draft.items.map((i) => `${i.productId} x${i.quantity}`).join(", ")
						: "no items yet";
				const summary = `Updated draft ${draft.draftId}: customer=${draft.customerId ?? "unset"}, status=${draft.status}, items=[${linesText}]. Expires ${draft.expiresAt}.`;
				return {
					content: [{ type: "text", text: summary }],
					structuredContent: { summary, draft },
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"view_draft",
		{
			description:
				"View the signed-in user's current draft order and write rate-limit status from their Durable Object (never accepts userId or orgId).",
			inputSchema: z.object({}).strict(),
			outputSchema: ViewDraftOutputSchema,
			annotations: {
				title: "View Draft Order",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async () => {
			const tenant = getTenantContext();
			try {
				const stub = getUserStateStub(getUserStateNamespace(), tenant);
				const [draft, rateLimit] = await Promise.all([stub.viewDraft(), stub.getRateLimitStatus()]);
				const summary = draft
					? `Draft ${draft.draftId}: customer=${draft.customerId ?? "unset"}, ${draft.items.length} item(s), expires ${draft.expiresAt}. Write rate limit: ${rateLimit.count}/${rateLimit.limit} used this minute.`
					: `You have no active draft order. Write rate limit: ${rateLimit.count}/${rateLimit.limit} used this minute.`;
				return {
					content: [
						{
							type: "text",
							text: draft ? `${summary}\n${JSON.stringify(draft, null, 2)}` : summary,
						},
					],
					structuredContent: {
						summary,
						hasDraft: Boolean(draft),
						draft,
						rateLimit,
					},
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"clear_draft",
		{
			description:
				"Clear the signed-in user's current draft order and cancel its 24-hour cleanup alarm. Subject to the per-user write rate limit.",
			inputSchema: z.object({}).strict(),
			outputSchema: ClearDraftOutputSchema,
			annotations: {
				title: "Clear Draft Order",
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async () => {
			const tenant = getTenantContext();
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), tenant);
			if (limited) return limited;
			try {
				const stub = getUserStateStub(getUserStateNamespace(), tenant);
				const res = await stub.clearDraft();
				const summary = res.cleared
					? `Cleared draft ${res.draftId} and cancelled its expiry alarm.`
					: "No active draft order to clear.";
				return {
					content: [{ type: "text", text: summary }],
					structuredContent: { summary, ...res },
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"submit_draft",
		{
			description:
				"Validate the signed-in user's draft order, save it to Neon using create_order with a deterministic orderId (idempotent across retries), and clear the draft ONLY after Neon confirms the order exists. Subject to the per-user write rate limit.",
			inputSchema: z.object({}).strict(),
			outputSchema: SubmitDraftOutputSchema,
			annotations: {
				title: "Submit Draft Order",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async () => {
			const tenant = getTenantContext();
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), tenant);
			if (limited) return limited;
			try {
				const stub = getUserStateStub(getUserStateNamespace(), tenant);
				const draft = await stub.viewDraft();
				if (!draft) {
					return {
						isError: true,
						content: [
							{
								type: "text",
								text: "No active draft order found. Use add_to_draft to set customerId and add items first.",
							},
						],
					};
				}
				if (!draft.customerId) {
					return {
						isError: true,
						content: [
							{
								type: "text",
								text: `Draft ${draft.draftId} is missing customerId. Call add_to_draft with customerId before submitting.`,
							},
						],
					};
				}
				if (draft.items.length === 0) {
					return {
						isError: true,
						content: [
							{
								type: "text",
								text: `Draft ${draft.draftId} has no items. Call add_to_draft with productId and quantity before submitting.`,
							},
						],
					};
				}

				const saved = await withTenantDatabase(tenant, env, async (client) => {
					try {
						const created = await createOrder(client, tenant.orgId, {
							orderId: draft.orderId,
							customerId: draft.customerId!,
							orderDate: draft.orderDate ?? undefined,
							status: draft.status,
							items: draft.items,
						});
						return { order: created.order, summary: created.summary, deduplicated: false };
					} catch (err) {
						if (err instanceof ToolInputError && /already exists/i.test(err.message)) {
							const existing = await getOrder(client, tenant.orgId, draft.orderId);
							return {
								order: existing,
								summary: `Draft ${draft.draftId} was already submitted as order ${existing.orderId}. Returned existing order without duplicating it.`,
								deduplicated: true,
							};
						}
						throw err;
					}
				});

				// Clear the draft only AFTER Neon confirms the order is persisted.
				await stub.clearDraft();

				return {
					content: [
						{
							type: "text",
							text: `${saved.summary}\n${JSON.stringify(saved.order, null, 2)}`,
						},
					],
					structuredContent: {
						summary: saved.summary,
						deduplicated: saved.deduplicated,
						draftCleared: true,
						order: saved.order,
					},
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"bulk_import_orders",
		{
			description:
				"Queue a CSV bulk order import for the signed-in user's company. Validates header (customer_id,order_date,product_sku,quantity) and size limits, records the import in Neon, enqueues batches of 50 to Cloudflare Queues, and returns an importId immediately. Use get_import_status to track progress.",
			inputSchema: BulkImportOrdersSchema,
			outputSchema: BulkImportOrdersOutputSchema,
			annotations: {
				title: "Bulk Import Orders",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ csv }) => {
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), getTenantContext());
			if (limited) return limited;
			try {
				const result = await startBulkOrderImport(env, csv);
				return {
					content: [{ type: "text", text: result.message }],
					structuredContent: result,
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					isError: true,
					content: [{ type: "text", text: `Bulk import failed: ${message}` }],
				};
			}
		},
	);

	server.registerTool(
		"get_import_status",
		{
			description:
				"Check the progress and row-level error summary of a bulk order import started by the signed-in user.",
			inputSchema: GetImportStatusSchema,
			outputSchema: GetImportStatusOutputSchema,
			annotations: {
				title: "Get Import Status",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ importId }) => {
			try {
				const status = await getImportStatus(env, importId);
				return {
					content: [
						{
							type: "text",
							text: `Import ${status.importId}: ${status.status} (${status.rowsDone}/${status.totalRows} done, ${status.rowsFailed} failed).`,
						},
					],
					structuredContent: status,
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					isError: true,
					content: [{ type: "text", text: message }],
				};
			}
		},
	);

	server.registerTool(
		"start_sales_report",
		{
			description:
				"Start a durable Cloudflare Workflow to generate a year-end sales report for the signed-in user's company. Returns a runId immediately; use get_report_status to track progress and approve_report (admin) to publish.",
			inputSchema: StartSalesReportSchema,
			outputSchema: StartSalesReportOutputSchema,
			annotations: {
				title: "Start Sales Report",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ year }) => {
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), getTenantContext());
			if (limited) return limited;
			try {
				const result = await startSalesReport(env, year);
				return {
					content: [{ type: "text", text: result.message }],
					structuredContent: result,
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					isError: true,
					content: [{ type: "text", text: `Failed to start sales report: ${message}` }],
				};
			}
		},
	);

	server.registerTool(
		"get_report_status",
		{
			description:
				"Check the current step, status, and summary of a durable sales report Workflow run for the signed-in user's company.",
			inputSchema: GetReportStatusSchema,
			outputSchema: GetReportStatusOutputSchema,
			annotations: {
				title: "Get Report Status",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ runId }) => {
			try {
				const report = await getReportStatus(env, runId);
				return {
					content: [
						{
							type: "text",
							text: `Report ${report.runId} (${report.year}): status=${report.status}, step=${report.currentStep}, orders=${report.totalOrders}, revenue=PKR ${report.totalRevenuePkr}.`,
						},
					],
					structuredContent: report,
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					isError: true,
					content: [{ type: "text", text: message }],
				};
			}
		},
	);

	server.registerTool(
		"approve_report",
		{
			description:
				"Admin-only: send the approval event to a waiting sales report Workflow run so it can publish the report.",
			inputSchema: ApproveReportSchema,
			outputSchema: ApproveReportOutputSchema,
			annotations: {
				title: "Approve Sales Report",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ runId }) => {
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), getTenantContext());
			if (limited) return limited;
			try {
				const result = await approveReport(env, runId);
				return {
					content: [{ type: "text", text: result.message }],
					structuredContent: result,
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					isError: true,
					content: [{ type: "text", text: `Approval failed: ${message}` }],
				};
			}
		},
	);

	registerAppResource(
		server,
		"Task Status Widget",
		"ui://stockroom/task-status.html",
		{
			description: "Displays durable MCP task progress and finished sales report results.",
			mimeType: RESOURCE_MIME_TYPE,
		},
		async () => ({
			contents: [
				{
					uri: "ui://stockroom/task-status.html",
					mimeType: RESOURCE_MIME_TYPE,
					text: TASK_STATUS_HTML,
					_meta: {
						ui: {
							csp: {
								connectDomains: [],
								resourceDomains: [],
							},
						},
					},
				},
			],
		}),
	);

	registerAppTool(
		server,
		"generate_sales_report",
		{
			description:
				"Task-based sales report generator backed by Cloudflare Workflows. Returns a taskId handle immediately; poll with tasks/get (or get_report_status) and cancel with tasks/cancel. Reports covering > 12 months move to input_required for user confirmation via tasks/update.",
			inputSchema: GenerateSalesReportTaskSchema,
			outputSchema: GenerateSalesReportTaskOutputSchema,
			annotations: {
				title: "Generate Sales Report (Task)",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
			_meta: {
				ui: {
					resourceUri: "ui://stockroom/task-status.html",
				},
			},
		},
		async ({ year, months }) => {
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), getTenantContext());
			if (limited) return limited;
			try {
				const task = await startSalesReportTask(env, year, months);
				return {
					content: [{ type: "text", text: task.statusMessage }],
					structuredContent: task,
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					isError: true,
					content: [{ type: "text", text: `Failed to start task: ${message}` }],
				};
			}
		},
	);

	server.registerTool(
		"list_recent_events",
		{
			description:
				"Fallback tool for clients without MCP Events support: lists recent domain events (order.created, sales.threshold_reached) for the signed-in company.",
			inputSchema: ListRecentEventsSchema,
			outputSchema: ListRecentEventsOutputSchema,
			annotations: {
				title: "List Recent Events",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ limit }) => {
			try {
				const res = await listRecentEvents(env, limit);
				return {
					content: [
						{
							type: "text",
							text: `Found ${res.count} recent event(s) for your company.`,
						},
					],
					structuredContent: res,
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					isError: true,
					content: [{ type: "text", text: message }],
				};
			}
		},
	);

	registerAppResource(
		server,
		"KPI Dashboard Widget",
		"ui://stockroom/kpi-dashboard.html",
		{
			description: "Composable KPI summary card and top customer view for intent-driven sales questions.",
			mimeType: RESOURCE_MIME_TYPE,
		},
		async () => ({
			contents: [
				{
					uri: "ui://stockroom/kpi-dashboard.html",
					mimeType: RESOURCE_MIME_TYPE,
					text: KPI_DASHBOARD_HTML,
					_meta: {
						ui: {
							csp: {
								connectDomains: [],
								resourceDomains: [],
							},
						},
					},
				},
			],
		}),
	);

	registerAppTool(
		server,
		"get_sales_dashboard",
		{
			description:
				"Intent-driven executive KPI dashboard combining live Neon sales totals, top customer, and the user's Durable Object draft item count.",
			inputSchema: z.object({
				intent: z
					.string()
					.max(200)
					.optional()
					.describe("Optional plain-language focus for the dashboard (e.g. 'last quarter performance')."),
			}),
			outputSchema: z.object({
				intent: z.string(),
				companyName: z.string(),
				totalOrders: z.number().int(),
				totalUnits: z.number().int(),
				totalRevenuePkr: z.number(),
				draftItemCount: z.number().int(),
				topCustomer: z.string().nullable(),
			}),
			annotations: {
				title: "Sales KPI Dashboard",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				ui: {
					resourceUri: "ui://stockroom/kpi-dashboard.html",
				},
			},
		},
		async ({ intent }) => {
			const tenant = getTenantContext();
			const stub = getUserStateStub(getUserStateNamespace(), tenant);
			const draft = await stub.viewDraft();
			const totals = await withTenantDatabase(tenant, env, async (client) => {
				const aggRes = await client.query(
					`SELECT COUNT(DISTINCT o.order_id)::int AS total_orders,
					        COALESCE(SUM(oi.quantity), 0)::int AS total_units,
					        COALESCE(SUM(oi.quantity * oi.unit_price), 0)::float8 AS total_revenue
					 FROM orders o
					 LEFT JOIN order_items oi ON oi.order_id = o.order_id AND oi.org_id = o.org_id
					 WHERE o.org_id = $1 AND o.status != 'cancelled'`,
					[tenant.orgId],
				);
				const topRes = await client.query(
					`SELECT c.name AS customer_name, SUM(oi.quantity * oi.unit_price)::float8 AS rev
					 FROM orders o
					 JOIN customers c ON c.customer_id = o.customer_id AND c.org_id = o.org_id
					 JOIN order_items oi ON oi.order_id = o.order_id AND oi.org_id = o.org_id
					 WHERE o.org_id = $1 AND o.status != 'cancelled'
					 GROUP BY c.name
					 ORDER BY rev DESC
					 LIMIT 1`,
					[tenant.orgId],
				);
				return {
					totalOrders: Number(aggRes.rows[0]?.total_orders ?? 0),
					totalUnits: Number(aggRes.rows[0]?.total_units ?? 0),
					totalRevenuePkr: Number(aggRes.rows[0]?.total_revenue ?? 0),
					topCustomer: topRes.rows[0]?.customer_name ? String(topRes.rows[0].customer_name) : null,
				};
			});
			const payload = {
				intent: intent?.trim() || "Executive overview",
				companyName: tenant.orgName,
				totalOrders: totals.totalOrders,
				totalUnits: totals.totalUnits,
				totalRevenuePkr: totals.totalRevenuePkr,
				draftItemCount: draft?.items.length ?? 0,
				topCustomer: totals.topCustomer,
			};
			return {
				content: [
					{
						type: "text",
						text: `${payload.companyName}: ${payload.totalOrders} orders, ${payload.totalUnits} units, PKR ${payload.totalRevenuePkr.toLocaleString()} (${payload.draftItemCount} draft item(s)).`,
					},
				],
				structuredContent: payload,
			};
		},
	);

	registerAppResource(
		server,
		"My Plan Widget",
		"ui://stockroom/my-plan.html",
		{
			description: "Displays the signed-in company's plan, monthly usage, and external Stripe Checkout upgrade link.",
			mimeType: RESOURCE_MIME_TYPE,
		},
		async () => ({
			contents: [
				{
					uri: "ui://stockroom/my-plan.html",
					mimeType: RESOURCE_MIME_TYPE,
					text: MY_PLAN_HTML,
					_meta: {
						ui: {
							csp: {
								connectDomains: [],
								resourceDomains: [],
							},
						},
					},
				},
			],
		}),
	);

	registerAppTool(
		server,
		"get_my_plan",
		{
			description:
				"Check the signed-in company's current billing plan, monthly usage, remaining quota, and external Stripe Checkout upgrade link (no checkout inside chat).",
			inputSchema: z.object({}).strict(),
			outputSchema: GetMyPlanOutputSchema,
			annotations: {
				title: "Get My Plan & Usage",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				ui: {
					resourceUri: "ui://stockroom/my-plan.html",
				},
			},
		},
		async () => {
			const hideUpgrade = (env as { LISTING_HIDE_UPGRADE_LINKS?: string }).LISTING_HIDE_UPGRADE_LINKS === "true";
			const plan = await getCompanyPlan(env, hideUpgrade);
			return {
				content: [
					{
						type: "text",
						text: `Plan: ${plan.planName} (${plan.usedThisMonth}/${plan.monthlyLimit} calls used this month, ${plan.remaining} remaining).${plan.upgradeUrl ? ` Upgrade at: ${plan.upgradeUrl}` : ""}`,
					},
				],
				structuredContent: plan,
			};
		},
	);

	registerAppResource(
		server,
		"Stock Table Widget",
		"ui://stockroom/stock-table.html",
		{
			description: "Displays current product stock on hand and highlights SKUs that need reordering.",
			mimeType: RESOURCE_MIME_TYPE,
		},
		async () => ({
			contents: [
				{
					uri: "ui://stockroom/stock-table.html",
					mimeType: RESOURCE_MIME_TYPE,
					text: STOCK_TABLE_HTML,
					_meta: {
						ui: {
							csp: {
								connectDomains: [],
								resourceDomains: [],
							},
						},
					},
				},
			],
		}),
	);

	registerAppTool(
		server,
		"list_stock",
		{
			description:
				"List current stock levels for all products in the signed-in company's inventory, filter by search/category/low-stock, and flag SKUs needing reorder.",
			inputSchema: ListStockSchema,
			outputSchema: ListStockOutputSchema,
			annotations: {
				title: "List Inventory Stock",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				ui: {
					resourceUri: "ui://stockroom/stock-table.html",
				},
			},
		},
		async (args) => {
			const result = await listStockLevels(env, args);
			return {
				content: [
					{
						type: "text",
						text: `Inventory check: ${result.items.length} product(s), ${result.lowStockCount} low-stock SKU(s), total value PKR ${result.totalInventoryValuePkr.toLocaleString()}.`,
					},
				],
				structuredContent: result,
			};
		},
	);

	registerAppTool(
		server,
		"get_inventory_analytics",
		{
			description:
				"Get Stockroom inventory KPIs, category valuation breakdown, open purchase orders count, and low-stock alerts for the signed-in company.",
			inputSchema: z.object({}).strict(),
			outputSchema: InventoryAnalyticsOutputSchema,
			annotations: {
				title: "Inventory Analytics & KPIs",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				ui: {
					resourceUri: "ui://stockroom/stock-table.html",
				},
			},
		},
		async () => {
			const result = await getInventoryAnalytics(env);
			return {
				content: [
					{
						type: "text",
						text: `Stockroom KPIs: ${result.kpis.totalProducts} SKUs (${result.kpis.totalUnitsOnHand} units, PKR ${result.kpis.totalInventoryValuePkr.toLocaleString()}), ${result.kpis.lowStockCount} low-stock alert(s), ${result.kpis.openPoCount} open PO(s).`,
					},
				],
				structuredContent: result,
			};
		},
	);

	registerAppTool(
		server,
		"get_product_detail",
		{
			description:
				"Inspect a single product's current stock on hand, reorder point, valuation, and recent stock movements.",
			inputSchema: GetProductDetailSchema,
			outputSchema: GetProductDetailOutputSchema,
			annotations: {
				title: "Get Product Stock Detail",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				ui: {
					resourceUri: "ui://stockroom/stock-table.html",
				},
			},
		},
		async ({ productId }) => {
			try {
				const detail = await getProductDetail(env, productId);
				return {
					content: [
						{
							type: "text",
							text: `${detail.name} (${detail.productId}): ${detail.stockOnHand} on hand (reorder point ${detail.reorderPoint}), unit price PKR ${detail.unitPricePkr.toLocaleString()}.`,
						},
					],
					structuredContent: detail,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"adjust_stock",
		{
			description:
				"Record a signed stock movement (+ or -) for a product in the signed-in company's inventory and optionally update its reorder point.",
			inputSchema: AdjustStockSchema,
			outputSchema: AdjustStockOutputSchema,
			annotations: {
				title: "Adjust Product Stock",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (input) => {
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), getTenantContext());
			if (limited) return limited;
			try {
				const result = await adjustStock(env, input);
				return {
					content: [
						{
							type: "text",
							text: `Recorded movement ${result.movementId} (${result.delta > 0 ? `+${result.delta}` : result.delta}) for ${result.productName}. New stock on hand: ${result.stockOnHand}.`,
						},
					],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"list_stock_movements",
		{
			description:
				"List recent stock movements (receipts, adjustments, outbound allocations) for the signed-in company or a specific product.",
			inputSchema: ListStockMovementsSchema,
			outputSchema: ListStockMovementsOutputSchema,
			annotations: {
				title: "List Stock Movements",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (args) => {
			const result = await listStockMovements(env, args);
			return {
				content: [
					{
						type: "text",
						text: `Found ${result.count} stock movement(s).`,
					},
				],
				structuredContent: result,
			};
		},
	);

	registerAppTool(
		server,
		"list_suppliers",
		{
			description:
				"List suppliers for the signed-in company along with lead times, open PO counts, and total spend.",
			inputSchema: ListSuppliersSchema,
			outputSchema: ListSuppliersOutputSchema,
			annotations: {
				title: "List Suppliers",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				ui: {
					resourceUri: "ui://stockroom/stock-table.html",
				},
			},
		},
		async (args) => {
			const result = await listSuppliers(env, args);
			return {
				content: [
					{
						type: "text",
						text: `Found ${result.count} supplier(s) for your company.`,
					},
				],
				structuredContent: result,
			};
		},
	);

	server.registerTool(
		"create_supplier",
		{
			description:
				"Create or update a supplier in the signed-in company's directory.",
			inputSchema: CreateSupplierSchema,
			outputSchema: CreateSupplierOutputSchema,
			annotations: {
				title: "Create or Update Supplier",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (input) => {
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), getTenantContext());
			if (limited) return limited;
			try {
				const result = await createSupplier(env, input);
				return {
					content: [
						{
							type: "text",
							text: `Saved supplier ${result.supplier.name} (${result.supplier.supplierId}, ${result.supplier.leadTimeDays}d lead time).`,
						},
					],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"create_purchase_order",
		{
			description:
				"Create a purchase order (single-item or multi-line) for a supplier in the signed-in company's workspace.",
			inputSchema: CreatePurchaseOrderSchema,
			outputSchema: CreatePurchaseOrderOutputSchema,
			annotations: {
				title: "Create Purchase Order",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (input) => {
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), getTenantContext());
			if (limited) return limited;
			try {
				const po = await createPurchaseOrder(env, input);
				return {
					content: [
						{
							type: "text",
							text: `Created purchase order ${po.poId} for ${po.supplierName} (${po.lineCount} line(s), PKR ${po.totalPkr.toLocaleString()}).`,
						},
					],
					structuredContent: po,
				};
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				return {
					isError: true,
					content: [{ type: "text", text: message }],
				};
			}
		},
	);

	registerAppTool(
		server,
		"list_purchase_orders",
		{
			description:
				"List purchase orders for the signed-in company, optionally filtered by status or search text.",
			inputSchema: ListPurchaseOrdersSchema,
			outputSchema: ListPurchaseOrdersOutputSchema,
			annotations: {
				title: "List Purchase Orders",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				ui: {
					resourceUri: "ui://stockroom/stock-table.html",
				},
			},
		},
		async (args) => {
			const result = await listPurchaseOrders(env, args);
			return {
				content: [
					{
						type: "text",
						text: `Found ${result.count} purchase order(s).`,
					},
				],
				structuredContent: result,
			};
		},
	);

	registerAppTool(
		server,
		"get_purchase_order",
		{
			description:
				"Inspect a purchase order's supplier info, status, and line items.",
			inputSchema: GetPurchaseOrderSchema,
			outputSchema: GetPurchaseOrderOutputSchema,
			annotations: {
				title: "Get Purchase Order Details",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				ui: {
					resourceUri: "ui://stockroom/stock-table.html",
				},
			},
		},
		async ({ poId }) => {
			try {
				const po = await getPurchaseOrder(env, poId);
				return {
					content: [
						{
							type: "text",
							text: `PO ${po.poId} (${po.status}) for ${po.supplierName}: ${po.items.length} line(s), PKR ${po.totalPkr.toLocaleString()}.`,
						},
					],
					structuredContent: po,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	server.registerTool(
		"update_purchase_order_status",
		{
			description:
				"Transition a purchase order status (submitted, approved, received, cancelled). Marking as 'received' automatically records incoming stock movements for all line items.",
			inputSchema: UpdatePurchaseOrderStatusSchema,
			outputSchema: UpdatePurchaseOrderStatusOutputSchema,
			annotations: {
				title: "Update Purchase Order Status",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (input) => {
			const limited = await enforceWriteRateLimit(getUserStateNamespace(), getTenantContext());
			if (limited) return limited;
			try {
				const result = await updatePurchaseOrderStatus(env, input);
				return {
					content: [
						{
							type: "text",
							text: `Updated PO ${result.poId} from ${result.previousStatus} to ${result.status}${result.stockMovementsCreated > 0 ? ` and recorded ${result.stockMovementsCreated} stock receipt(s)` : ""}.`,
						},
					],
					structuredContent: result,
				};
			} catch (err) {
				return sanitizeToolError(err);
			}
		},
	);

	return server;
}

const requestAuthStorage = new AsyncLocalStorage<ReturnType<typeof createAuth>>();
const userStateNamespaceStorage = new AsyncLocalStorage<DurableObjectNamespace<UserState>>();

function getRequestAuth(origin: string): ReturnType<typeof createAuth> {
	return requestAuthStorage.getStore() ?? createAuth(env, origin);
}

function getUserStateNamespace(): DurableObjectNamespace<UserState> {
	const ns = userStateNamespaceStorage.getStore();
	if (!ns) {
		throw new Error("UserState Durable Object namespace is missing from request context.");
	}
	return ns;
}

// Create the stateless handler once at module level; each request invokes createServer().
export const mcpHandler = createMcpHandler(createServer, {
	route: "/mcp",
});

const PUBLIC_OAUTH_CORS_HEADERS: Record<string, string> = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
	"Access-Control-Allow-Headers":
		"Content-Type, Accept, Authorization, mcp-session-id, mcp-protocol-version",
	"Access-Control-Expose-Headers": "WWW-Authenticate, mcp-session-id",
	"Access-Control-Max-Age": "86400",
};

function isPublicOAuthCorsPath(pathname: string): boolean {
	return (
		pathname === "/mcp" ||
		pathname.startsWith("/.well-known/") ||
		pathname === "/api/auth/oauth2/token" ||
		pathname === "/api/auth/oauth2/register" ||
		pathname === "/api/auth/jwks"
	);
}

function withPublicCors(response: Response): Response {
	const headers = new Headers(response.headers);
	for (const [key, value] of Object.entries(PUBLIC_OAUTH_CORS_HEADERS)) {
		if (!headers.has(key)) {
			headers.set(key, value);
		}
	}
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

export default {
	async queue(batch: MessageBatch<unknown>, runtimeEnv: Env): Promise<void> {
		const typedBatch = batch as MessageBatch<OrderImportBatchMessage>;
		if (typedBatch.queue === "learn-mcp-step-12-order-imports-dlq") {
			await processOrderImportDlqBatch(typedBatch, runtimeEnv);
			return;
		}
		await processOrderImportBatch(typedBatch, runtimeEnv);
	},
	async fetch(request: Request, runtimeEnv: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const origin = resolveOrigin(
			request,
			(runtimeEnv as { BETTER_AUTH_URL?: string }).BETTER_AUTH_URL,
		);

		if (request.method === "OPTIONS" && isPublicOAuthCorsPath(url.pathname)) {
			return new Response(null, { status: 204, headers: PUBLIC_OAUTH_CORS_HEADERS });
		}

		if (url.pathname === "/health") {
			return Response.json({ ok: true, service: "learn-mcp-step-21" });
		}

		if (url.pathname === "/stripe/webhook" && request.method === "POST") {
			const sig = request.headers.get("stripe-signature");
			const secret = (runtimeEnv as { STRIPE_WEBHOOK_SECRET?: string }).STRIPE_WEBHOOK_SECRET ?? "";
			const body = await request.text();
			const ok = await verifyStripeWebhookSignature(body, sig, secret);
			if (!ok) {
				return Response.json({ error: "Invalid Stripe webhook signature" }, { status: 400 });
			}
			return Response.json({ received: true });
		}

		if (url.pathname === "/login") {
			return renderLoginPage();
		}

		if (url.pathname === "/select-company") {
			return renderSelectCompanyPage();
		}

		if (url.pathname === "/consent") {
			return renderConsentPage();
		}

		const auth = createAuth(runtimeEnv, origin);

		if (url.pathname === "/accept-invitation") {
			if (request.method === "POST") {
				const form = await request.formData().catch(() => null);
				const rawId = form?.get("id");
				const invitationId = typeof rawId === "string" ? rawId.trim() : "";
				if (!invitationId) {
					return renderStatusPage(
						"Invitation not found",
						"This invitation link is missing its id.",
						400,
					);
				}
				const view = await getInvitationView(runtimeEnv.AUTH_DB, invitationId);
				try {
					await auth.api.acceptInvitation({
						body: { invitationId },
						headers: request.headers,
					});
					const companyName = view?.organizationName ?? "the company";
					return renderStatusPage(
						"Invitation accepted",
						`You joined ${companyName}. Reconnect your MCP client and choose ${companyName} on the consent page to work with its data.`,
						200,
					);
				} catch (err) {
					const message = err instanceof Error ? err.message : "Could not accept this invitation.";
					return renderStatusPage("Could not accept invitation", message, 403);
				}
			}

			const session = await auth.api.getSession({ headers: request.headers });
			if (!session?.user) {
				const next = encodeURIComponent(`${url.pathname}${url.search}`);
				return Response.redirect(`${origin}/login?next=${next}`, 302);
			}

			const invitationId = url.searchParams.get("id")?.trim() ?? "";
			if (!invitationId) {
				return renderStatusPage(
					"Invitation not found",
					"This invitation link is missing its id.",
					404,
				);
			}
			const invitation = await getInvitationView(runtimeEnv.AUTH_DB, invitationId);
			if (!invitation) {
				return renderStatusPage(
					"Invitation not found",
					"This invitation does not exist or was removed.",
					404,
				);
			}

			const signedInEmail = (session.user.email ?? "").toLowerCase();
			if (signedInEmail !== invitation.email.toLowerCase()) {
				return renderInvitationPage({
					organizationName: invitation.organizationName,
					email: invitation.email,
					role: invitation.role,
					status: invitation.status,
					invitationId: invitation.id,
					canAccept: false,
					message: `This invitation was issued for ${invitation.email}, but you are signed in as ${session.user.email}. Sign out and sign in with the invited email address.`,
				});
			}

			if (invitation.status !== "pending" || invitation.expired) {
				const reason =
					invitation.expired && invitation.status === "pending"
						? "This invitation has expired. Ask a company admin to send a new one."
						: `This invitation is ${invitation.status} and can no longer be accepted.`;
				return renderInvitationPage({
					organizationName: invitation.organizationName,
					email: invitation.email,
					role: invitation.role,
					status: invitation.status,
					invitationId: invitation.id,
					canAccept: false,
					message: reason,
				});
			}

			return renderInvitationPage({
				organizationName: invitation.organizationName,
				email: invitation.email,
				role: invitation.role,
				status: invitation.status,
				invitationId: invitation.id,
				canAccept: true,
				message: `${invitation.inviterName ?? "A company admin"} invited you to join as ${invitation.role}. Accept to become a member of this company.`,
			});
		}

		if (url.pathname === "/.well-known/oauth-authorization-server") {
			const rewritten = new URL(request.url);
			rewritten.pathname = "/.well-known/oauth-authorization-server/api/auth";
			return withPublicCors(await auth.handler(new Request(rewritten.toString(), request)));
		}

		if (url.pathname === "/.well-known/openid-configuration") {
			const rewritten = new URL(request.url);
			rewritten.pathname = "/api/auth/.well-known/openid-configuration";
			return withPublicCors(await auth.handler(new Request(rewritten.toString(), request)));
		}

		if (
			url.pathname.startsWith("/api/auth/") ||
			url.pathname === "/api/auth" ||
			url.pathname.startsWith("/.well-known/")
		) {
			const authResponse = await auth.handler(request);
			return isPublicOAuthCorsPath(url.pathname) ? withPublicCors(authResponse) : authResponse;
		}

		if (url.pathname === "/mcp") {
			const protectedHandler = requireMcpAuth(
				auth,
				async (authedRequest, accessTokenClaims) => {
					const caller = await resolveVerifiedCaller(
						runtimeEnv.AUTH_DB,
						accessTokenClaims as Record<string, unknown>,
					);
					if (!caller) {
						return Response.json(
							{
								jsonrpc: "2.0",
								error: {
									code: -32001,
									message: "Forbidden: caller is not an active member of this company.",
								},
								id: null,
							},
							{ status: 403 },
						);
					}

					try {
						const tenant = await resolveTenantContext(runtimeEnv.AUTH_DB, caller, origin);
						return requestAuthStorage.run(auth, () =>
							userStateNamespaceStorage.run(
								ctx.exports.UserState as unknown as DurableObjectNamespace<UserState>,
								() => tenantStorage.run(tenant, () => mcpHandler(authedRequest, runtimeEnv, ctx)),
							),
						);
					} catch (err) {
						console.error("[tenant] could not resolve tenant context");
						return Response.json(
							{
								jsonrpc: "2.0",
								error: {
									code: -32002,
									message:
										err instanceof DatabaseConfigError
											? err.message
											: "Tenant routing is unavailable. Try again shortly.",
								},
								id: null,
							},
							{ status: 503 },
						);
					}
				},
				{
					resource: `${origin}/mcp`,
				},
			);

			return withPublicCors(await protectedHandler(request));
		}

		if (url.pathname === "/" || url.pathname === "/app") {
			const session = await auth.api.getSession({ headers: request.headers });
			if (!session?.user) {
				const next = encodeURIComponent(`${url.pathname}${url.search}`);
				return Response.redirect(`${origin}/login?next=${next}`, 302);
			}
			const activeOrgId =
				(session.session as { activeOrganizationId?: string | null } | undefined)
					?.activeOrganizationId ?? undefined;
			const caller = await resolveVerifiedCaller(runtimeEnv.AUTH_DB, {
				sub: session.user.id,
				...(activeOrgId ? { org_id: activeOrgId } : {}),
			});
			if (!caller) {
				return Response.redirect(`${origin}/select-company?next=${encodeURIComponent(url.pathname)}`, 302);
			}
			return new Response(STOCK_TABLE_HTML, {
				status: 200,
				headers: {
					"Content-Type": "text/html; charset=utf-8",
					"Cache-Control": "no-store",
				},
			});
		}

		if (url.pathname === "/api/app/bootstrap" || url.pathname === "/api/app/call") {
			const session = await auth.api.getSession({ headers: request.headers });
			if (!session?.user) {
				return Response.json({ ok: false, error: "Authentication required." }, { status: 401 });
			}
			const activeOrgId =
				(session.session as { activeOrganizationId?: string | null } | undefined)
					?.activeOrganizationId ?? undefined;
			const caller = await resolveVerifiedCaller(runtimeEnv.AUTH_DB, {
				sub: session.user.id,
				...(activeOrgId ? { org_id: activeOrgId } : {}),
			});
			if (!caller) {
				return Response.json({ ok: false, error: "No active company workspace found." }, { status: 403 });
			}

			try {
				const tenant = await resolveTenantContext(runtimeEnv.AUTH_DB, caller, origin);
				const doNs = ctx.exports.UserState as unknown as DurableObjectNamespace<UserState>;

				return await requestAuthStorage.run(auth, () =>
					userStateNamespaceStorage.run(doNs, () =>
						tenantStorage.run(tenant, async () => {
							if (url.pathname === "/api/app/bootstrap" && request.method === "GET") {
								const [analytics, stock, purchaseOrders, suppliers, movements, plan] =
									await Promise.all([
										getInventoryAnalytics(runtimeEnv),
										listStockLevels(runtimeEnv, {}),
										listPurchaseOrders(runtimeEnv, {}),
										listSuppliers(runtimeEnv, {}),
										listStockMovements(runtimeEnv, { limit: 25 }),
										getCompanyPlan(runtimeEnv),
									]);
								return Response.json({
									ok: true,
									workspace: {
										orgId: tenant.orgId,
										companyName: tenant.orgName,
										role: tenant.role,
										userEmail: tenant.email ?? session.user.email ?? "",
									},
									analytics,
									stock,
									purchaseOrders,
									suppliers,
									movements,
									plan,
								});
							}

							if (url.pathname === "/api/app/call" && request.method === "POST") {
								const body = (await request.json().catch(() => null)) as {
									tool?: string;
									args?: Record<string, unknown>;
								} | null;
								const tool = body?.tool ?? "";
								const rawArgs = body?.args ?? {};

								const runWrite = async <T>(fn: () => Promise<T>) => {
									const limited = await enforceWriteRateLimit(doNs, tenant);
									if (limited) {
										const text =
											limited.content[0] && "text" in limited.content[0]
												? String(limited.content[0].text)
												: "Rate limit exceeded.";
										return Response.json({ ok: false, error: text }, { status: 429 });
									}
									return Response.json({ ok: true, result: await fn() });
								};

								switch (tool) {
									case "list_stock":
										return Response.json({
											ok: true,
											result: await listStockLevels(
												runtimeEnv,
												ListStockSchema.parse(rawArgs),
											),
										});
									case "get_inventory_analytics":
										return Response.json({
											ok: true,
											result: await getInventoryAnalytics(runtimeEnv),
										});
									case "get_product_detail":
										return Response.json({
											ok: true,
											result: await getProductDetail(
												runtimeEnv,
												GetProductDetailSchema.parse(rawArgs).productId,
											),
										});
									case "adjust_stock":
										return await runWrite(() =>
											adjustStock(runtimeEnv, AdjustStockSchema.parse(rawArgs)),
										);
									case "list_stock_movements":
										return Response.json({
											ok: true,
											result: await listStockMovements(
												runtimeEnv,
												ListStockMovementsSchema.parse(rawArgs),
											),
										});
									case "list_suppliers":
										return Response.json({
											ok: true,
											result: await listSuppliers(
												runtimeEnv,
												ListSuppliersSchema.parse(rawArgs),
											),
										});
									case "create_supplier":
										return await runWrite(() =>
											createSupplier(runtimeEnv, CreateSupplierSchema.parse(rawArgs)),
										);
									case "create_purchase_order":
										return await runWrite(() =>
											createPurchaseOrder(
												runtimeEnv,
												CreatePurchaseOrderSchema.parse(rawArgs),
											),
										);
									case "list_purchase_orders":
										return Response.json({
											ok: true,
											result: await listPurchaseOrders(
												runtimeEnv,
												ListPurchaseOrdersSchema.parse(rawArgs),
											),
										});
									case "get_purchase_order":
										return Response.json({
											ok: true,
											result: await getPurchaseOrder(
												runtimeEnv,
												GetPurchaseOrderSchema.parse(rawArgs).poId,
											),
										});
									case "update_purchase_order_status":
										return await runWrite(() =>
											updatePurchaseOrderStatus(
												runtimeEnv,
												UpdatePurchaseOrderStatusSchema.parse(rawArgs),
											),
										);
									case "get_my_plan":
										return Response.json({
											ok: true,
											result: await getCompanyPlan(runtimeEnv),
										});
									case "seed_demo_catalog":
										return await runWrite(() => seedDemoCatalogForTenant(runtimeEnv));
									default:
										return Response.json(
											{ ok: false, error: `Unknown tool "${tool}".` },
											{ status: 400 },
										);
								}
							}

							return Response.json({ ok: false, error: "Method not allowed." }, { status: 405 });
						}),
					),
				);
			} catch (err) {
				const message = err instanceof Error ? err.message : "Request failed.";
				return Response.json({ ok: false, error: message }, { status: 400 });
			}
		}

		return new Response("Not found. Connect an MCP client to /mcp.", { status: 404 });
	},
} satisfies ExportedHandler<Env>;
