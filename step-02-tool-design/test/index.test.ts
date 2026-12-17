import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

interface ListedTool {
	name: string;
	description?: string;
	annotations?: {
		title?: string;
		readOnlyHint?: boolean;
		destructiveHint?: boolean;
		idempotentHint?: boolean;
		openWorldHint?: boolean;
	};
}

interface JsonRpcResponse {
	jsonrpc: string;
	id: number | string | null;
	result?: {
		tools?: ListedTool[];
		content?: Array<{ type: string; text?: string }>;
		structuredContent?: Record<string, unknown>;
		isError?: boolean;
	};
	error?: {
		code: number;
		message: string;
	};
}

async function postMcp(
	body: Record<string, unknown>,
): Promise<{ status: number; payload: JsonRpcResponse }> {
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
		},
		body: JSON.stringify(body),
	});

	const contentType = response.headers.get("content-type") ?? "";
	const raw = await response.text();

	if (contentType.includes("text/event-stream")) {
		const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
		if (!dataLine) {
			throw new Error(`Expected SSE data line in response, got: ${raw}`);
		}
		return {
			status: response.status,
			payload: JSON.parse(dataLine.slice("data: ".length)) as JsonRpcResponse,
		};
	}

	return {
		status: response.status,
		payload: JSON.parse(raw) as JsonRpcResponse,
	};
}

describe("learn-mcp-step-02 notes MCP server", () => {
	it("returns health status and 404 for unknown routes", async () => {
		const healthRes = await exports.default.fetch("https://example.com/health");
		expect(healthRes.status).toBe(200);
		expect(await healthRes.json()).toEqual({ ok: true, service: "learn-mcp-step-02" });

		const notFoundRes = await exports.default.fetch("https://example.com/");
		expect(notFoundRes.status).toBe(404);
	});

	it("lists the four notes tools with accurate readOnlyHint and destructiveHint annotations", async () => {
		const { status, payload } = await postMcp({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/list",
			params: {},
		});

		expect(status).toBe(200);
		const tools = payload.result?.tools ?? [];
		const byName = new Map(tools.map((tool) => [tool.name, tool]));

		expect([...byName.keys()]).toEqual(["list_notes", "get_note", "create_note", "delete_note"]);
		expect(byName.get("list_notes")?.annotations?.readOnlyHint).toBe(true);
		expect(byName.get("list_notes")?.annotations?.destructiveHint).toBe(false);
		expect(byName.get("get_note")?.annotations?.readOnlyHint).toBe(true);
		expect(byName.get("get_note")?.annotations?.destructiveHint).toBe(false);
		expect(byName.get("create_note")?.annotations?.readOnlyHint).toBe(false);
		expect(byName.get("create_note")?.annotations?.destructiveHint).toBe(false);
		expect(byName.get("delete_note")?.annotations?.readOnlyHint).toBe(false);
		expect(byName.get("delete_note")?.annotations?.destructiveHint).toBe(true);
	});

	it("creates, lists, gets, and deletes notes in KV, and returns recoverable errors for missing IDs", async () => {
		const createRes = await postMcp({
			jsonrpc: "2.0",
			id: 10,
			method: "tools/call",
			params: {
				name: "create_note",
				arguments: {
					title: "Karachi Foods — Friday price list",
					body: "Called Ali at Karachi Foods; wants updated wholesale price list on Friday.",
					category: "pricing",
					customer: "Karachi Foods",
				},
			},
		});

		expect(createRes.status).toBe(200);
		expect(createRes.payload.result?.isError).not.toBe(true);
		const createdNote = createRes.payload.result?.structuredContent?.note as {
			id: string;
			title: string;
			category: string;
			customer: string | null;
		};
		expect(createdNote.id).toMatch(/^note_[a-f0-9]{12}$/);
		expect(createdNote.category).toBe("pricing");
		expect(createdNote.customer).toBe("Karachi Foods");

		const listRes = await postMcp({
			jsonrpc: "2.0",
			id: 11,
			method: "tools/call",
			params: {
				name: "list_notes",
				arguments: { category: "pricing", limit: 10 },
			},
		});
		expect(listRes.status).toBe(200);
		const listedNotes = listRes.payload.result?.structuredContent?.notes as Array<{ id: string }>;
		expect(listedNotes.some((n) => n.id === createdNote.id)).toBe(true);

		const getRes = await postMcp({
			jsonrpc: "2.0",
			id: 12,
			method: "tools/call",
			params: {
				name: "get_note",
				arguments: { id: createdNote.id },
			},
		});
		expect(getRes.status).toBe(200);
		expect(getRes.payload.result?.content?.[0]?.text).toContain("Karachi Foods");
		const fetchedNote = getRes.payload.result?.structuredContent?.note as
			| { body: string }
			| undefined;
		expect(fetchedNote?.body).toContain("wholesale price list");

		const deleteRes = await postMcp({
			jsonrpc: "2.0",
			id: 13,
			method: "tools/call",
			params: {
				name: "delete_note",
				arguments: { id: createdNote.id },
			},
		});
		expect(deleteRes.status).toBe(200);
		expect(deleteRes.payload.result?.structuredContent).toEqual({
			deleted: true,
			id: createdNote.id,
			title: "Karachi Foods — Friday price list",
		});

		const missingGet = await postMcp({
			jsonrpc: "2.0",
			id: 14,
			method: "tools/call",
			params: {
				name: "get_note",
				arguments: { id: createdNote.id },
			},
		});
		expect(missingGet.status).toBe(200);
		expect(missingGet.payload.result?.isError).toBe(true);
		expect(missingGet.payload.result?.content?.[0]?.text).toContain("list_notes");

		const missingDelete = await postMcp({
			jsonrpc: "2.0",
			id: 15,
			method: "tools/call",
			params: {
				name: "delete_note",
				arguments: { id: "note_does_not_exist" },
			},
		});
		expect(missingDelete.status).toBe(200);
		expect(missingDelete.payload.result?.isError).toBe(true);
		expect(missingDelete.payload.result?.content?.[0]?.text).toContain("list_notes");
	});

	it("handles 10 concurrent create_note calls without mixing request payloads", async () => {
		const titles = Array.from({ length: 10 }, (_, i) => `Concurrent Note ${i + 1}`);

		const responses = await Promise.all(
			titles.map((title, index) =>
				postMcp({
					jsonrpc: "2.0",
					id: 100 + index,
					method: "tools/call",
					params: {
						name: "create_note",
						arguments: {
							title,
							body: `Body for ${title}`,
							category: "follow_up",
						},
					},
				}),
			),
		);

		responses.forEach(({ status, payload }, index) => {
			expect(status).toBe(200);
			expect(payload.id).toBe(100 + index);
			expect(payload.result?.isError).not.toBe(true);
			const note = payload.result?.structuredContent?.note as { title: string; body: string };
			expect(note.title).toBe(titles[index]);
			expect(note.body).toBe(`Body for ${titles[index]}`);
		});
	});
});
