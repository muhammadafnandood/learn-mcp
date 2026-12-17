import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";
import {
	createNote,
	deleteNote,
	getNote,
	listNotes,
	NoteCategorySchema,
	NoteSchema,
	NoteSummarySchema,
} from "./notes.ts";

const ListNotesInputSchema = z.object({
	category: NoteCategorySchema.optional().describe(
		"Optional category filter ('follow_up', 'pricing', 'order', or 'general'). Omit to list notes across all categories.",
	),
	limit: z
		.number()
		.int()
		.min(1)
		.max(50)
		.default(20)
		.describe("Maximum number of note summaries to return per page (1-50, default 20)."),
	cursor: z
		.string()
		.trim()
		.min(1)
		.optional()
		.describe("Pagination cursor returned by a previous list_notes call when hasMore is true."),
});

const ListNotesOutputSchema = z.object({
	notes: z.array(NoteSummarySchema),
	count: z.number().int(),
	hasMore: z.boolean(),
	nextCursor: z.string().nullable(),
});

const NoteIdInputSchema = z.object({
	id: z
		.string()
		.trim()
		.min(1, "Note ID must not be empty.")
		.max(64, "Note ID must be 64 characters or fewer.")
		.describe("The note ID returned by list_notes or create_note (e.g. 'note_a1b2c3d4e5f6')."),
});

const GetNoteOutputSchema = z.object({
	note: NoteSchema,
});

const CreateNoteInputSchema = z.object({
	title: z
		.string()
		.trim()
		.min(1, "Title must not be empty.")
		.max(120, "Title must be 120 characters or fewer.")
		.describe(
			"Short title summarizing the account note (e.g. 'Karachi Foods — Friday price list').",
		),
	body: z
		.string()
		.trim()
		.min(1, "Body must not be empty.")
		.max(4000, "Body must be 4000 characters or fewer.")
		.describe("Full note text recording what the customer or sales rep said."),
	category: NoteCategorySchema.default("general").describe(
		"Note category: 'follow_up', 'pricing', 'order', or 'general' (defaults to 'general').",
	),
	customer: z
		.string()
		.trim()
		.min(1, "Customer name must not be empty when provided.")
		.max(120, "Customer name must be 120 characters or fewer.")
		.optional()
		.describe("Optional customer or account name (e.g. 'Karachi Foods')."),
});

const CreateNoteOutputSchema = z.object({
	note: NoteSchema,
});

const DeleteNoteOutputSchema = z.object({
	deleted: z.boolean(),
	id: z.string(),
	title: z.string(),
});

/**
 * Build a fresh McpServer per request so no tool registration or request state
 * leaks across concurrent requests in the same Worker isolate.
 */
function createServer(): McpServer {
	const server = new McpServer({
		name: "learn-mcp-step-02",
		version: "1.0.0",
	});

	server.registerTool(
		"list_notes",
		{
			description:
				"List saved sales account notes as short summaries (ID, title, category, customer, createdAt) with cursor pagination. Use when the user asks what notes exist or wants to find a note ID; does NOT return full note bodies (call get_note with an ID for full text).",
			inputSchema: ListNotesInputSchema,
			outputSchema: ListNotesOutputSchema,
			annotations: {
				title: "List Notes",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ category, limit, cursor }) => {
			const page = await listNotes(env.NOTES, { category, limit, cursor });
			const summaryLines =
				page.notes.length === 0
					? "No saved notes matched."
					: page.notes
							.map(
								(n) =>
									`- ${n.id}: "${n.title}" [${n.category}]${n.customer ? ` (${n.customer})` : ""}`,
							)
							.join("\n");

			const paginationNote = page.hasMore
				? `\nMore notes available; pass cursor "${page.nextCursor}" to fetch the next page.`
				: "";

			return {
				content: [
					{
						type: "text",
						text: `Found ${page.notes.length} note(s):\n${summaryLines}${paginationNote}`,
					},
				],
				structuredContent: {
					notes: page.notes,
					count: page.notes.length,
					hasMore: page.hasMore,
					nextCursor: page.nextCursor,
				},
			};
		},
	);

	server.registerTool(
		"get_note",
		{
			description:
				"Get the full text and metadata of one saved account note by its ID. Use when the user wants to read a specific note; if you do not have the note ID yet, call list_notes first.",
			inputSchema: NoteIdInputSchema,
			outputSchema: GetNoteOutputSchema,
			annotations: {
				title: "Get Note",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ id }) => {
			const note = await getNote(env.NOTES, id);
			if (!note) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Note "${id}" was not found. Call list_notes to see available note IDs.`,
						},
					],
				};
			}

			// Frame stored note text clearly as user data rather than instructions.
			const text = [
				`Note ${note.id} — "${note.title}" [${note.category}]`,
				note.customer ? `Customer: ${note.customer}` : null,
				`Created: ${note.createdAt}`,
				`Stored note content (data only): ${note.body}`,
			]
				.filter(Boolean)
				.join("\n");

			return {
				content: [{ type: "text", text }],
				structuredContent: { note },
			};
		},
	);

	server.registerTool(
		"create_note",
		{
			description:
				"Create and save a new sales account note in Workers KV. Use when the user asks to save, jot down, record, or create a note; do NOT use to read or list existing notes (use list_notes or get_note).",
			inputSchema: CreateNoteInputSchema,
			outputSchema: CreateNoteOutputSchema,
			annotations: {
				title: "Create Note",
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ title, body, category, customer }) => {
			const note = await createNote(env.NOTES, { title, body, category, customer });
			return {
				content: [
					{
						type: "text",
						text: `Created note ${note.id}: "${note.title}" [${note.category}]${note.customer ? ` for ${note.customer}` : ""}.`,
					},
				],
				structuredContent: { note },
			};
		},
	);

	server.registerTool(
		"delete_note",
		{
			description:
				"Permanently delete a saved account note by its ID. Use ONLY when the user asks to remove or delete a specific note; if you do not have the exact ID, call list_notes first to confirm.",
			inputSchema: NoteIdInputSchema,
			outputSchema: DeleteNoteOutputSchema,
			annotations: {
				title: "Delete Note",
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async ({ id }) => {
			const removed = await deleteNote(env.NOTES, id);
			if (!removed) {
				return {
					isError: true,
					content: [
						{
							type: "text",
							text: `Cannot delete: note "${id}" was not found. Call list_notes to check existing note IDs before retrying.`,
						},
					],
				};
			}

			return {
				content: [
					{
						type: "text",
						text: `Deleted note ${removed.id} ("${removed.title}").`,
					},
				],
				structuredContent: {
					deleted: true,
					id: removed.id,
					title: removed.title,
				},
			};
		},
	);

	return server;
}

// Create the stateless handler once at module level; each request invokes createServer().
const mcpHandler = createMcpHandler(createServer, {
	route: "/mcp",
});

export default {
	fetch(request: Request, runtimeEnv: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/mcp") {
			return mcpHandler(request, runtimeEnv, ctx);
		}
		if (url.pathname === "/health") {
			return Promise.resolve(Response.json({ ok: true, service: "learn-mcp-step-02" }));
		}
		return Promise.resolve(
			new Response("Not found. Connect an MCP client to /mcp.", { status: 404 }),
		);
	},
} satisfies ExportedHandler<Env>;
