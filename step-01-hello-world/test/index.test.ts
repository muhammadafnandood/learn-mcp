import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

interface JsonRpcResponse {
	jsonrpc: string;
	id: number | string | null;
	result?: {
		tools?: Array<{ name: string; description?: string }>;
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

describe("learn-mcp-step-01 MCP server", () => {
	it("returns health status and 404 for unknown routes", async () => {
		const healthRes = await exports.default.fetch("https://example.com/health");
		expect(healthRes.status).toBe(200);
		expect(await healthRes.json()).toEqual({ ok: true, service: "learn-mcp-step-01" });

		const notFoundRes = await exports.default.fetch("https://example.com/");
		expect(notFoundRes.status).toBe(404);
	});

	it("lists both greet and get_time tools", async () => {
		const { status, payload } = await postMcp({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/list",
			params: {},
		});

		expect(status).toBe(200);
		const names = payload.result?.tools?.map((t) => t.name) ?? [];
		expect(names).toContain("greet");
		expect(names).toContain("get_time");
	});

	it("handles 20 concurrent greet calls without mixing names across requests", async () => {
		const names = Array.from({ length: 20 }, (_, i) => `User_${i + 1}_Stockroom`);

		const responses = await Promise.all(
			names.map((name, index) =>
				postMcp({
					jsonrpc: "2.0",
					id: index + 100,
					method: "tools/call",
					params: {
						name: "greet",
						arguments: { name },
					},
				}),
			),
		);

		responses.forEach(({ status, payload }, index) => {
			const expectedName = names[index];
			expect(status).toBe(200);
			expect(payload.id).toBe(index + 100);
			expect(payload.error).toBeUndefined();
			expect(payload.result?.isError).not.toBe(true);
			expect(payload.result?.content?.[0]?.text).toContain(expectedName);
			expect(payload.result?.structuredContent).toEqual({
				greeting: `Hello, ${expectedName}! Welcome to Stockroom's remote MCP server.`,
				name: expectedName,
			});
		});
	});

	it("returns current time in UTC and requested IANA timezone, and errors cleanly on invalid timezone", async () => {
		const utcRes = await postMcp({
			jsonrpc: "2.0",
			id: 200,
			method: "tools/call",
			params: {
				name: "get_time",
				arguments: {},
			},
		});
		expect(utcRes.status).toBe(200);
		expect(utcRes.payload.result?.structuredContent?.timezone).toBe("UTC");

		const karachiRes = await postMcp({
			jsonrpc: "2.0",
			id: 201,
			method: "tools/call",
			params: {
				name: "get_time",
				arguments: { timezone: "Asia/Karachi" },
			},
		});
		expect(karachiRes.status).toBe(200);
		expect(karachiRes.payload.result?.structuredContent?.timezone).toBe("Asia/Karachi");

		const invalidRes = await postMcp({
			jsonrpc: "2.0",
			id: 202,
			method: "tools/call",
			params: {
				name: "get_time",
				arguments: { timezone: "Mars/Olympus_Mons" },
			},
		});
		expect(invalidRes.status).toBe(200);
		expect(invalidRes.payload.result?.isError).toBe(true);
		expect(invalidRes.payload.result?.content?.[0]?.text).toContain("Invalid IANA timezone");
	});
});
