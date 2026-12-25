import { describe, expect, it } from "vitest";
import {
	applyStripeCheckoutWebhook,
	type InMemoryBillingState,
	verifyStripeWebhookSignature,
} from "../src/billing.ts";

describe("Step 20 billing invariants", () => {
	it("ignores duplicate and out-of-order Stripe webhook events and binds session to recorded org", () => {
		const state: InMemoryBillingState = {
			sessions: new Map([["cs_test_123", { orgId: "org-a", planId: "pro" }]]),
			processedEvents: new Set(),
			companyPlans: new Map(),
		};

		// First valid event applies upgrade to org-a (never org-b)
		const first = applyStripeCheckoutWebhook(state, "evt_2", 200, "cs_test_123");
		expect(first.applied).toBe(true);
		expect(state.companyPlans.get("org-a")?.planId).toBe("pro");
		expect(state.companyPlans.get("org-b")).toBeUndefined();

		// Duplicate event id is ignored
		const dup = applyStripeCheckoutWebhook(state, "evt_2", 200, "cs_test_123");
		expect(dup.applied).toBe(false);

		// Older event arriving later does not overwrite newer state
		const older = applyStripeCheckoutWebhook(state, "evt_1", 100, "cs_test_123");
		expect(older.applied).toBe(false);

		// Unknown session is rejected
		const unknown = applyStripeCheckoutWebhook(state, "evt_3", 300, "cs_unknown");
		expect(unknown.applied).toBe(false);
	});

	it("verifies Stripe HMAC-SHA256 webhook signatures", async () => {
		const secret = "whsec_test_secret";
		const payload = JSON.stringify({ id: "evt_test", type: "checkout.session.completed" });
		const t = "1700000000";
		const key = await crypto.subtle.importKey(
			"raw",
			new TextEncoder().encode(secret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
		const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`));
		const hex = Array.from(new Uint8Array(sig))
			.map((b) => b.toString(16).padStart(2, "0"))
			.join("");

		expect(await verifyStripeWebhookSignature(payload, `t=${t},v1=${hex}`, secret)).toBe(true);
		expect(await verifyStripeWebhookSignature(payload, `t=${t},v1=0000`, secret)).toBe(false);
		expect(await verifyStripeWebhookSignature(payload, null, secret)).toBe(false);
	});
});
