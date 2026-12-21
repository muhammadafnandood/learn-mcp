import { AsyncLocalStorage } from "node:async_hooks";
import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import {
	type AuthContextInfo,
	createAuth,
	listCompanyMembers,
	requireMcpAuth,
	resolveOrigin,
	resolveVerifiedCaller,
} from "./auth.ts";
import { DatabaseConfigError, forTenant } from "./db.ts";
import { renderConsentPage, renderLoginPage } from "./pages.ts";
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
	getSalesSummary,
	listOrders,
	NotFoundError,
	OrderStatusSchema,
	SchemaScopeSchema,
	SummaryGroupBySchema,
	ToolInputError,
} from "./sales.ts";

// Per-request verified caller context (userId, orgId, live role from D1),
// bound for the duration of an authenticated /mcp handler invocation.
const callerStorage = new AsyncLocalStorage<AuthContextInfo>();

function getVerifiedCaller(): AuthContextInfo {
	const caller = callerStorage.getStore();
	if (!caller) {
		throw new Error("Authenticated caller context is missing.");
	}
	return caller;
}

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

const ListCompanyMembersInputSchema = z.object({});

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

function sanitizeToolError(err: unknown): {
	isError: true;
	content: Array<{ type: "text"; text: string }>;
} {
	if (
		err instanceof DatabaseConfigError ||
		err instanceof ToolInputError ||
		err instanceof NotFoundError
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
		name: "learn-mcp-step-06",
		version: "1.0.0",
	});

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
			const caller = getVerifiedCaller();
			try {
				const result = await forTenant(caller, env, (client) => describeSchema(client, scope));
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
			const caller = getVerifiedCaller();
			try {
				const result = await forTenant(caller, env, (client) =>
					answerBusinessQuestion(client, caller.orgId, question, limit),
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
			const caller = getVerifiedCaller();
			try {
				const result = await forTenant(caller, env, (client) =>
					compareDesigns(client, caller.orgId, topic),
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

	server.registerTool(
		"list_orders",
		{
			description:
				"List sales orders for the signed-in company with optional date range, customerId, productId, or status filters and keyset cursor pagination. Keeps page size small (1-25) and returns nextCursor when more pages exist.",
			inputSchema: ListOrdersInputSchema,
			outputSchema: ListOrdersOutputSchema,
			annotations: {
				title: "List Orders (Paginated)",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (args) => {
			const caller = getVerifiedCaller();
			try {
				const result = await forTenant(caller, env, (client) =>
					listOrders(client, caller.orgId, args),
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
			const caller = getVerifiedCaller();
			try {
				const order = await forTenant(caller, env, (client) =>
					getOrder(client, caller.orgId, orderId),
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

	server.registerTool(
		"get_sales_summary",
		{
			description:
				"Get compact aggregated sales totals and breakdown grouped by 'month', 'product', or 'customer' for the signed-in company, with optional dateFrom/dateTo filters.",
			inputSchema: GetSalesSummaryInputSchema,
			outputSchema: GetSalesSummaryOutputSchema,
			annotations: {
				title: "Get Sales Summary",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (args) => {
			const caller = getVerifiedCaller();
			try {
				const result = await forTenant(caller, env, (client) =>
					getSalesSummary(client, caller.orgId, args),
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

	server.registerTool(
		"create_order",
		{
			description:
				"Create a new order with one or more product line items inside a single database transaction for the signed-in company. Copies each product's current catalog_price into order_items.unit_price automatically.",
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
			const caller = getVerifiedCaller();
			try {
				const result = await forTenant(caller, env, (client) =>
					createOrder(client, caller.orgId, args),
				);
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
			const caller = getVerifiedCaller();
			if (caller.role !== "admin" && caller.role !== "owner") {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `403 Forbidden: role "${caller.role}" cannot list company members. Only company admins can call list_company_members.`,
						},
					],
				};
			}

			const rawMembers = await listCompanyMembers(env.AUTH_DB, caller.orgId);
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
						text: `Company "${caller.orgName}" (${caller.orgId}) has ${members.length} member(s):\n${lines}`,
					},
				],
				structuredContent: {
					workspaceId: caller.orgId,
					workspaceName: caller.orgName,
					members,
					count: members.length,
				},
			};
		},
	);

	return server;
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
			return Response.json({ ok: true, service: "learn-mcp-step-06" });
		}

		if (url.pathname === "/login") {
			return renderLoginPage();
		}

		if (url.pathname === "/consent") {
			return renderConsentPage();
		}

		const auth = createAuth(runtimeEnv, origin);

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

					return callerStorage.run(caller, () => mcpHandler(authedRequest, runtimeEnv, ctx));
				},
				{
					resource: `${origin}/mcp`,
				},
			);

			return withPublicCors(await protectedHandler(request));
		}

		return new Response("Not found. Connect an MCP client to /mcp.", { status: 404 });
	},
} satisfies ExportedHandler<Env>;
