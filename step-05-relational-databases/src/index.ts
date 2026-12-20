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
import { DatabaseConfigError, withPgClient } from "./db.ts";
import { renderConsentPage, renderLoginPage } from "./pages.ts";
import {
	answerBusinessQuestion,
	BusinessQuestionSchema,
	CompareTopicSchema,
	compareDesigns,
	describeSchema,
	formatSchemaSummary,
	SchemaScopeSchema,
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

function toolDatabaseError(err: unknown) {
	const message =
		err instanceof DatabaseConfigError
			? err.message
			: `Database query failed: ${err instanceof Error ? err.message : String(err)}`;
	return {
		isError: true as const,
		content: [{ type: "text" as const, text: message }],
	};
}

/**
 * Build a fresh McpServer per request so no tool registration or request state
 * leaks across concurrent requests in the same Worker isolate.
 */
function createServer(): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-05",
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
			getVerifiedCaller();
			try {
				const result = await withPgClient(env.DATABASE_URL, (client) =>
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
				return toolDatabaseError(err);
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
				const result = await withPgClient(env.DATABASE_URL, (client) =>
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
				return toolDatabaseError(err);
			}
		},
	);

	server.registerTool(
		"compare_designs",
		{
			description:
				"Compare the messy staging.flat_sales spreadsheet against the normalized 3NF tables for the signed-in user's company to show real update anomalies (e.g. a customer appearing in two cities), 1NF multi-product cell failures, category pollution, or deliberate unit_price preservation. Do NOT use for general revenue reporting (use answer_business_question).",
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
				const result = await withPgClient(env.DATABASE_URL, (client) =>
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
				return toolDatabaseError(err);
			}
		},
	);

	server.registerTool(
		"list_company_members",
		{
			description:
				"List all members and roles in the signed-in user's active company workspace (and show the workspace ID needed for seeding). Admin-only: returns a 403-style error for non-admin members.",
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
			return Response.json({ ok: true, service: "learn-mcp-step-05" });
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
