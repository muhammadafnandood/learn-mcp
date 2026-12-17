import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/**
 * Deliberately poorly designed tool kept in a separate file for comparison
 * (not registered on the deployed server).
 *
 * Anti-patterns shown:
 * 1. Vague name (`manage_data`) that does not match user phrasing ("notes")
 *    and combines read + write actions in one tool.
 * 2. Missing tool description and missing parameter `.describe()` hints.
 * 3. Loose `z.string()` / `z.unknown()` schema instead of enums and bounds.
 * 4. No `outputSchema`, no `structuredContent`, and no annotations.
 * 5. Raw error text with no recovery hint when something is missing.
 */
export function registerBadToolExample(server: McpServer, kv: KVNamespace): void {
	server.registerTool(
		"manage_data",
		{
			inputSchema: z.object({
				action: z.string(),
				id: z.string().optional(),
				payload: z.string().optional(),
			}),
		},
		async ({ action, id, payload }) => {
			if (action === "get" && id) {
				const value = await kv.get(`note:${id}`);
				if (!value) {
					return { content: [{ type: "text", text: "ERR_404" }] };
				}
				return { content: [{ type: "text", text: value }] };
			}
			if (action === "save" && payload) {
				const newId = crypto.randomUUID();
				await kv.put(`note:${newId}`, payload);
				return { content: [{ type: "text", text: "ok" }] };
			}
			return { content: [{ type: "text", text: "bad request" }] };
		},
	);
}
