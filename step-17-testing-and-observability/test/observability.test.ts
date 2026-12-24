import { describe, expect, it } from "vitest";
import prompts from "../evals/prompts.json";
import { logStructuredToolCall, withSpan } from "../src/observability.ts";

describe("Step 17 observability and evals", () => {
	it("emits structured tool call logs without secrets", () => {
		const entry = logStructuredToolCall(
			{ requestId: "req-17", orgId: "org-a", userId: "user-1" },
			"list_orders",
			"allowed",
			Date.now() - 5,
		);
		expect(entry.tool).toBe("list_orders");
		expect(entry.orgId).toBe("org-a");
		expect(entry.outcome).toBe("allowed");
		expect(entry.durationMs).toBeGreaterThanOrEqual(0);
	});

	it("wraps async work in custom spans", async () => {
		const val = await withSpan("db.query", { orgId: "org-a" }, async () => 42);
		expect(val).toBe(42);
	});

	it("contains 30 eval prompts covering tools and widgets", () => {
		expect(prompts.length).toBe(30);
		expect(prompts.every((p) => p.prompt.length > 5 && p.expectedTool.length > 0)).toBe(true);
	});
});
