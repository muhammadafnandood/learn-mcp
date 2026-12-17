import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

const GreetInputSchema = z.object({
	name: z
		.string()
		.trim()
		.min(1, "Name must not be empty.")
		.max(100, "Name must be 100 characters or fewer.")
		.describe("The person's name to greet."),
});

const GreetOutputSchema = z.object({
	greeting: z.string(),
	name: z.string(),
});

const GetTimeInputSchema = z.object({
	timezone: z
		.string()
		.trim()
		.min(1, "Timezone must not be empty when provided.")
		.max(100, "Timezone must be 100 characters or fewer.")
		.optional()
		.describe(
			"Optional IANA timezone name such as 'UTC', 'Asia/Karachi', or 'America/New_York'. Defaults to 'UTC'.",
		),
});

const GetTimeOutputSchema = z.object({
	timezone: z.string(),
	iso: z.string(),
	formatted: z.string(),
});

/**
 * Build a fresh McpServer instance for each incoming request so no per-request
 * state can leak across concurrent calls in the same Worker isolate.
 */
function createServer(): McpServer {
	const server = new McpServer({
		name: "stockroom-hello",
		version: "1.0.0",
	});

	server.registerTool(
		"greet",
		{
			description:
				"Return a friendly greeting from Stockroom's assistant for the given name. Use when the user asks to greet someone or test the connection; do not use for looking up the current time (use get_time for that).",
			inputSchema: GreetInputSchema,
			outputSchema: GreetOutputSchema,
			annotations: {
				title: "Greet User",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ name }) => {
			const greeting = `Hello, ${name}! Welcome to Stockroom's remote MCP server.`;
			return {
				content: [{ type: "text", text: greeting }],
				structuredContent: { greeting, name },
			};
		},
	);

	server.registerTool(
		"get_time",
		{
			description:
				"Return the current date and time in the requested IANA timezone (defaults to UTC). Use when the user asks for the current time or date in a city or timezone; do not use for greetings (use greet for that).",
			inputSchema: GetTimeInputSchema,
			outputSchema: GetTimeOutputSchema,
			annotations: {
				title: "Get Current Time",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ timezone }) => {
			const tz = timezone ?? "UTC";
			const now = new Date();

			try {
				const formatted = new Intl.DateTimeFormat("en-US", {
					timeZone: tz,
					dateStyle: "full",
					timeStyle: "long",
				}).format(now);

				const result = {
					timezone: tz,
					iso: now.toISOString(),
					formatted,
				};

				return {
					content: [{ type: "text", text: `Current time in ${tz}: ${formatted}` }],
					structuredContent: result,
				};
			} catch {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Invalid IANA timezone "${tz}". Try a standard identifier such as "UTC", "Asia/Karachi", or "America/New_York".`,
						},
					],
				};
			}
		},
	);

	return server;
}

// Create the stateless handler once at module level; each request invokes createServer().
const mcpHandler = createMcpHandler(createServer, {
	route: "/mcp",
});

export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/mcp") {
			return mcpHandler(request, env, ctx);
		}
		if (url.pathname === "/health") {
			return Promise.resolve(Response.json({ ok: true, service: "learn-mcp-step-01" }));
		}
		return Promise.resolve(
			new Response("Not found. Connect an MCP client to /mcp.", { status: 404 }),
		);
	},
} satisfies ExportedHandler<Env>;
