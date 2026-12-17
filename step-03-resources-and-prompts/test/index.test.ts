import { exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vite-plus/test";
import { mcpHandler } from "../src/index.ts";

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

interface ListedResource {
	uri: string;
	name: string;
	title?: string;
	description?: string;
	mimeType?: string;
}

interface ListedResourceTemplate {
	name: string;
	uriTemplate: string;
	title?: string;
	description?: string;
	mimeType?: string;
}

interface ListedPrompt {
	name: string;
	title?: string;
	description?: string;
	arguments?: Array<{
		name: string;
		description?: string;
		required?: boolean;
	}>;
}

interface PromptMessage {
	role: string;
	content: {
		type: string;
		text?: string;
	};
}

interface JsonRpcResponse {
	jsonrpc: string;
	id: number | string | null;
	result?: {
		capabilities?: {
			resources?: { listChanged?: boolean };
			prompts?: { listChanged?: boolean };
			tools?: { listChanged?: boolean };
		};
		tools?: ListedTool[];
		resources?: ListedResource[];
		resourceTemplates?: ListedResourceTemplate[];
		contents?: Array<{ uri: string; mimeType?: string; text?: string }>;
		prompts?: ListedPrompt[];
		messages?: PromptMessage[];
		content?: Array<{ type: string; text?: string }>;
		structuredContent?: Record<string, unknown>;
		isError?: boolean;
	};
	error?: {
		code: number;
		message: string;
	};
}

const MODERN_META = {
	"io.modelcontextprotocol/protocolVersion": "2026-07-28",
	"io.modelcontextprotocol/clientCapabilities": {},
};

async function postMcp(
	body: Record<string, unknown>,
	extraHeaders?: Record<string, string>,
): Promise<{ status: number; payload: JsonRpcResponse }> {
	const response = await exports.default.fetch("https://example.com/mcp", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			...extraHeaders,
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

async function readSseEventsUntil(
	reader: ReadableStreamDefaultReader<Uint8Array>,
	predicate: (events: Array<{ method?: string; params?: unknown }>) => boolean,
	timeoutMs = 5000,
): Promise<Array<{ method?: string; params?: unknown }>> {
	const decoder = new TextDecoder();
	const events: Array<{ method?: string; params?: unknown }> = [];
	let buffer = "";

	const deadline = Date.now() + timeoutMs;
	while (!predicate(events)) {
		const remaining = deadline - Date.now();
		if (remaining <= 0) {
			throw new Error(`Timed out waiting for SSE event. Seen: ${JSON.stringify(events)}`);
		}

		const chunk = await Promise.race([
			reader.read(),
			new Promise<never>((_, reject) =>
				setTimeout(() => reject(new Error("SSE read timeout")), remaining),
			),
		]);

		if (chunk.done) {
			break;
		}

		buffer += decoder.decode(chunk.value, { stream: true });
		const frames = buffer.split("\n\n");
		buffer = frames.pop() ?? "";

		for (const frame of frames) {
			for (const line of frame.split("\n")) {
				if (line.startsWith("data: ")) {
					events.push(
						JSON.parse(line.slice("data: ".length)) as { method?: string; params?: unknown },
					);
				}
			}
		}
	}

	return events;
}

describe("learn-mcp-step-03 resources and prompts MCP server", () => {
	it("returns health status and 404 for unknown routes", async () => {
		const healthRes = await exports.default.fetch("https://example.com/health");
		expect(healthRes.status).toBe(200);
		expect(await healthRes.json()).toEqual({ ok: true, service: "learn-mcp-step-03" });

		const notFoundRes = await exports.default.fetch("https://example.com/");
		expect(notFoundRes.status).toBe(404);
	});

	it("advertises resources.listChanged and lists tools, resource templates, and prompts", async () => {
		const discoverRes = await postMcp(
			{
				jsonrpc: "2.0",
				id: 1,
				method: "server/discover",
				params: {
					_meta: MODERN_META,
				},
			},
			{
				"mcp-protocol-version": "2026-07-28",
				"mcp-method": "server/discover",
			},
		);
		expect(discoverRes.status).toBe(200);
		expect(discoverRes.payload.result?.capabilities?.resources?.listChanged).toBe(true);

		const toolsRes = await postMcp({
			jsonrpc: "2.0",
			id: 2,
			method: "tools/list",
			params: {},
		});
		expect(toolsRes.status).toBe(200);
		const tools = toolsRes.payload.result?.tools ?? [];
		expect(tools.map((tool) => tool.name)).toEqual([
			"list_notes",
			"get_note",
			"create_note",
			"delete_note",
		]);

		const templatesRes = await postMcp({
			jsonrpc: "2.0",
			id: 3,
			method: "resources/templates/list",
			params: {},
		});
		expect(templatesRes.status).toBe(200);
		const templates = templatesRes.payload.result?.resourceTemplates ?? [];
		expect(templates.some((template) => template.uriTemplate === "note://{id}")).toBe(true);

		const promptsRes = await postMcp({
			jsonrpc: "2.0",
			id: 4,
			method: "prompts/list",
			params: {},
		});
		expect(promptsRes.status).toBe(200);
		const prompts = promptsRes.payload.result?.prompts ?? [];
		const summarizePrompt = prompts.find((prompt) => prompt.name === "summarize_notes");
		expect(summarizePrompt).toBeDefined();
		expect(summarizePrompt?.arguments?.some((arg) => arg.name === "tag" && !arg.required)).toBe(
			true,
		);
	});

	it("publishes created notes as note://{id} resources, reads them over MCP, and removes them on delete", async () => {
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

		const createdNote = createRes.payload.result?.structuredContent?.note as { id: string };
		const expectedUri = `note://${createdNote.id}`;

		const listResourcesRes = await postMcp({
			jsonrpc: "2.0",
			id: 11,
			method: "resources/list",
			params: {},
		});
		expect(listResourcesRes.status).toBe(200);
		const resources = listResourcesRes.payload.result?.resources ?? [];
		const listedNote = resources.find((resource) => resource.uri === expectedUri);
		expect(listedNote).toBeDefined();
		expect(listedNote?.mimeType).toBe("text/plain");

		const readRes = await postMcp({
			jsonrpc: "2.0",
			id: 12,
			method: "resources/read",
			params: {
				uri: expectedUri,
			},
		});
		expect(readRes.status).toBe(200);
		const contents = readRes.payload.result?.contents ?? [];
		expect(contents).toHaveLength(1);
		expect(contents[0]?.uri).toBe(expectedUri);
		expect(contents[0]?.text).toContain("wholesale price list");
		expect(contents[0]?.text).toContain("data only");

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

		const afterDeleteList = await postMcp({
			jsonrpc: "2.0",
			id: 14,
			method: "resources/list",
			params: {},
		});
		const remaining = afterDeleteList.payload.result?.resources ?? [];
		expect(remaining.some((resource) => resource.uri === expectedUri)).toBe(false);

		const missingReadRes = await postMcp({
			jsonrpc: "2.0",
			id: 15,
			method: "resources/read",
			params: {
				uri: expectedUri,
			},
		});
		expect(missingReadRes.status).toBe(200);
		expect(missingReadRes.payload.error).toBeDefined();
	});

	it("returns summarize_notes prompt messages with and without an optional tag", async () => {
		const withTagRes = await postMcp({
			jsonrpc: "2.0",
			id: 20,
			method: "prompts/get",
			params: {
				name: "summarize_notes",
				arguments: { tag: "pricing" },
			},
		});
		expect(withTagRes.status).toBe(200);
		const taggedText = withTagRes.payload.result?.messages?.[0]?.content?.text ?? "";
		expect(taggedText).toContain("pricing");
		expect(taggedText).toContain("list_notes");
		expect(taggedText).toContain("get_note");
		expect(taggedText).toContain("note://{id}");

		const withoutTagRes = await postMcp({
			jsonrpc: "2.0",
			id: 21,
			method: "prompts/get",
			params: {
				name: "summarize_notes",
			},
		});
		expect(withoutTagRes.status).toBe(200);
		const defaultText = withoutTagRes.payload.result?.messages?.[0]?.content?.text ?? "";
		expect(defaultText).toContain("all categories");
	});

	it("accepts subscriptions/listen for resourcesListChanged and notifies on create_note and delete_note", async () => {
		const abortController = new AbortController();
		const listenResponse = await exports.default.fetch("https://example.com/mcp", {
			method: "POST",
			signal: abortController.signal,
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
				"mcp-protocol-version": "2026-07-28",
				"mcp-method": "subscriptions/listen",
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: "sub-1",
				method: "subscriptions/listen",
				params: {
					_meta: MODERN_META,
					notifications: {
						resourcesListChanged: true,
					},
				},
			}),
		});

		expect(listenResponse.status).toBe(200);
		expect(listenResponse.headers.get("content-type")).toContain("text/event-stream");
		const reader = listenResponse.body?.getReader();
		if (!reader) {
			throw new Error("Expected readable SSE body on subscriptions/listen");
		}

		try {
			const ackEvents = await readSseEventsUntil(reader, (events) =>
				events.some((event) => event.method === "notifications/subscriptions/acknowledged"),
			);
			const ack = ackEvents.find(
				(event) => event.method === "notifications/subscriptions/acknowledged",
			);
			expect(ack?.params).toMatchObject({
				notifications: { resourcesListChanged: true },
			});
		} finally {
			abortController.abort();
			await reader.cancel().catch(() => {});
		}

		// Close the subscription stream before calling create_note/delete_note in workerd tests,
		// because workerd isolates ReadableStream I/O per request context in vitest.
		const notifySpy = vi.spyOn(mcpHandler.notify, "resourcesChanged");
		try {
			const createRes = await postMcp({
				jsonrpc: "2.0",
				id: 30,
				method: "tools/call",
				params: {
					name: "create_note",
					arguments: {
						title: "Lahore Mart — Order check-in",
						body: "Confirmed 20 cartons for Tuesday delivery.",
						category: "order",
						customer: "Lahore Mart",
					},
				},
			});
			expect(createRes.status).toBe(200);
			expect(notifySpy).toHaveBeenCalledTimes(1);

			const created = createRes.payload.result?.structuredContent?.note as { id: string };

			const missingDeleteRes = await postMcp({
				jsonrpc: "2.0",
				id: 31,
				method: "tools/call",
				params: {
					name: "delete_note",
					arguments: { id: "note_missing_0000" },
				},
			});
			expect(missingDeleteRes.payload.result?.isError).toBe(true);
			expect(notifySpy).toHaveBeenCalledTimes(1);

			const deleteRes = await postMcp({
				jsonrpc: "2.0",
				id: 32,
				method: "tools/call",
				params: {
					name: "delete_note",
					arguments: { id: created.id },
				},
			});
			expect(deleteRes.status).toBe(200);
			expect(notifySpy).toHaveBeenCalledTimes(2);
		} finally {
			notifySpy.mockRestore();
		}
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
