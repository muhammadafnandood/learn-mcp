import { describe, expect, it, vi } from "vite-plus/test";
import promptsDataset from "../evals/prompts.json" with { type: "json" };
import {
	buildStructuredLog,
	buildToolCallLog,
	childSpanContext,
	classifyErrorType,
	createTraceContext,
	sanitizeLogString,
	SERVICE_NAME,
	withSpan,
} from "../src/observability.ts";

describe("Step 17 observability, tracing, and eval dataset invariants", () => {
	it("creates linked trace and child span contexts with matching traceId and requestId", () => {
		const root = createTraceContext("req-123");
		expect(root.traceId).toMatch(/^[0-9a-f]{32}$/);
		expect(root.spanId).toMatch(/^[0-9a-f]{16}$/);
		expect(root.requestId).toBe("req-123");

		const child = childSpanContext(root);
		expect(child.traceId).toBe(root.traceId);
		expect(child.requestId).toBe(root.requestId);
		expect(child.parentSpanId).toBe(root.spanId);
		expect(child.spanId).not.toBe(root.spanId);
	});

	it("redacts bearer tokens, Postgres DSNs, API keys, and explicit secrets from logs", () => {
		const raw =
			"Failed auth Bearer abc.def.ghi connecting to postgresql://user:pass@host/db with sk-ant-secret12345678 and my-secret-token";
		const cleaned = sanitizeLogString(raw, ["my-secret-token"]);
		expect(cleaned).not.toContain("abc.def.ghi");
		expect(cleaned).not.toContain("user:pass");
		expect(cleaned).not.toContain("sk-ant-secret12345678");
		expect(cleaned).not.toContain("my-secret-token");
		expect(cleaned).toContain("[REDACTED]");
	});

	it("classifies common MCP errors cleanly without exposing raw rows", () => {
		expect(classifyErrorType(new Error("Forbidden: admin only"))).toBe("ForbiddenError");
		expect(classifyErrorType(new Error("Order not found"))).toBe("NotFoundError");
		expect(classifyErrorType(new Error("Rate limit exceeded"))).toBe("RateLimitError");
		expect(classifyErrorType(new Error("Hyperdrive connection refused"))).toBe("DatabaseError");
		expect(classifyErrorType(new Error("something else"))).toBe("UnexpectedError");
	});

	it("emits structured tool call logs with tenant metadata and no secrets", () => {
		const entry = buildToolCallLog({
			tool: "list_orders",
			orgId: "org-alpha",
			userId: "user-1",
			requestId: "req-1",
			traceId: "a".repeat(32),
			outcome: "ok",
			startedAtMs: Date.now() - 25,
		});
		expect(entry.service).toBe(SERVICE_NAME);
		expect(entry.event).toBe("mcp.tool_call");
		expect(entry.orgId).toBe("org-alpha");
		expect(entry.userId).toBe("user-1");
		expect(entry.tool).toBe("list_orders");
		expect(entry.outcome).toBe("ok");
		expect(entry.durationMs).toBeGreaterThanOrEqual(0);

		const sanitized = buildStructuredLog({
			level: "error",
			event: "span.db.error",
			errorMessage: "postgres://owner:topsecret@ep.neon.tech/neondb failed",
		});
		expect(sanitized.errorMessage).not.toContain("topsecret");
	});

	it("wraps async work in withSpan for both success and error paths", async () => {
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
		const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const trace = createTraceContext("req-span");

		try {
			const val = await withSpan(
				{
					component: "db",
					operation: "tenant_transaction",
					trace,
					orgId: "org-a",
				},
				async (span) => {
					expect(span.traceId).toBe(trace.traceId);
					expect(span.parentSpanId).toBe(trace.spanId);
					return 42;
				},
			);
			expect(val).toBe(42);
			expect(logSpy).toHaveBeenCalledTimes(1);
			const okPayload = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
			expect(okPayload.event).toBe("span.db");
			expect(okPayload.traceId).toBe(trace.traceId);

			await expect(
				withSpan(
					{
						component: "queue",
						operation: "consume_order_import_batch",
						trace,
						orgId: "org-a",
					},
					async () => {
						throw new Error("Hyperdrive timeout");
					},
				),
			).rejects.toThrow("Hyperdrive timeout");
			expect(errSpy).toHaveBeenCalledTimes(1);
			const errPayload = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
			expect(errPayload.event).toBe("span.queue.error");
			expect(errPayload.outcome).toBe("error");
		} finally {
			logSpy.mockRestore();
			errSpy.mockRestore();
		}
	});

	it("ships a valid 30-prompt eval dataset covering tools and MCP App widgets", () => {
		expect(promptsDataset.prompts).toHaveLength(30);
		const ids = new Set(promptsDataset.prompts.map((p) => p.id));
		expect(ids.size).toBe(30);
		const withWidgets = promptsDataset.prompts.filter((p) => Boolean(p.expectedWidget));
		expect(withWidgets.length).toBeGreaterThanOrEqual(5);
		const readOnly = promptsDataset.prompts.filter((p) => p.readOnly);
		expect(readOnly.length).toBeGreaterThanOrEqual(15);
	});
});
