import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import { withTenantDatabase } from "./db.ts";
import { getTenantContext } from "./tenant.ts";

export type PlanId = "free" | "pro" | "team";

export interface PlanDefinition {
	id: PlanId;
	name: string;
	monthlyLimit: number;
	priceUsdMonth: number;
}

export const PLANS: Record<PlanId, PlanDefinition> = {
	free: { id: "free", name: "Free", monthlyLimit: 100, priceUsdMonth: 0 },
	pro: { id: "pro", name: "Pro", monthlyLimit: 2000, priceUsdMonth: 29 },
	team: { id: "team", name: "Team", monthlyLimit: 10000, priceUsdMonth: 99 },
};

export const GetMyPlanOutputSchema = z.object({
	orgId: z.string(),
	planId: z.enum(["free", "pro", "team"]),
	planName: z.string(),
	monthlyLimit: z.number().int(),
	usedThisMonth: z.number().int(),
	remaining: z.number().int(),
	upgradeUrl: z.string().nullable(),
});

export class CompanyUsage extends DurableObject<Env> {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		ctx.blockConcurrencyWhile(async () => {
			ctx.storage.sql.exec(`
				CREATE TABLE IF NOT EXISTS monthly_usage (
					month_key TEXT PRIMARY KEY,
					count INTEGER NOT NULL DEFAULT 0
				);
			`);
		});
	}

	private currentMonthKey(now = new Date()): string {
		return now.toISOString().slice(0, 7);
	}

	async getUsage(): Promise<number> {
		const month = this.currentMonthKey();
		const rows = this.ctx.storage.sql
			.exec<{ count: number }>("SELECT count FROM monthly_usage WHERE month_key = ?", month)
			.toArray();
		return rows[0]?.count ?? 0;
	}

	async checkAndConsume(limit: number): Promise<{ allowed: boolean; used: number; limit: number }> {
		const month = this.currentMonthKey();
		const current = await this.getUsage();
		if (current >= limit) {
			return { allowed: false, used: current, limit };
		}
		const next = current + 1;
		this.ctx.storage.sql.exec(
			`INSERT INTO monthly_usage (month_key, count) VALUES (?, ?)
			 ON CONFLICT(month_key) DO UPDATE SET count = excluded.count`,
			month,
			next,
		);
		return { allowed: true, used: next, limit };
	}
}

export async function verifyStripeWebhookSignature(
	payload: string,
	sigHeader: string | null,
	secret: string,
): Promise<boolean> {
	if (!sigHeader || !secret) return false;
	const parts = Object.fromEntries(
		sigHeader.split(",").map((kv) => {
			const [k, v] = kv.split("=");
			return [k?.trim(), v?.trim()];
		}),
	);
	const t = parts.t;
	const v1 = parts.v1;
	if (!t || !v1) return false;
	const signedPayload = `${t}.${payload}`;
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedPayload));
	const expectedHex = Array.from(new Uint8Array(sig))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
	if (expectedHex.length !== v1.length) return false;
	let diff = 0;
	for (let i = 0; i < expectedHex.length; i += 1) {
		diff |= expectedHex.charCodeAt(i) ^ v1.charCodeAt(i);
	}
	return diff === 0;
}

export async function getCompanyPlan(
	env: Env,
	hideUpgradeUrl = false,
): Promise<z.infer<typeof GetMyPlanOutputSchema>> {
	const tenant = getTenantContext();
	const planRow = await withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT plan_id, monthly_limit FROM company_plans WHERE org_id = $1 LIMIT 1`,
			[tenant.orgId],
		);
		const row = res.rows[0];
		const planId = (row?.plan_id as PlanId | undefined) ?? "free";
		const def = PLANS[planId] ?? PLANS.free;
		return {
			planId: def.id,
			planName: def.name,
			monthlyLimit: Number(row?.monthly_limit ?? def.monthlyLimit),
		};
	});

	let usedThisMonth = 0;
	const usageNs = (env as unknown as { CompanyUsage?: DurableObjectNamespace<CompanyUsage> }).CompanyUsage;
	if (usageNs) {
		const id = usageNs.idFromName(`org:${tenant.orgId}`);
		const stub = usageNs.get(id);
		usedThisMonth = await stub.getUsage();
	}

	const remaining = Math.max(0, planRow.monthlyLimit - usedThisMonth);
	const nextTier = planRow.planId === "free" ? "pro" : "team";
	const envRecord = env as unknown as Record<string, string | undefined>;
	const configuredBaseUrl =
		nextTier === "pro"
			? envRecord.STRIPE_PRO_CHECKOUT_URL?.trim()
			: envRecord.STRIPE_TEAM_CHECKOUT_URL?.trim();
	const upgradeUrl =
		hideUpgradeUrl || planRow.planId === "team"
			? null
			: configuredBaseUrl
				? `${configuredBaseUrl}${configuredBaseUrl.includes("?") ? "&" : "?"}client_reference_id=${encodeURIComponent(tenant.orgId)}`
				: `https://checkout.stripe.com/pay/stockroom-${nextTier}?client_reference_id=${encodeURIComponent(tenant.orgId)}`;

	return {
		orgId: tenant.orgId,
		planId: planRow.planId,
		planName: planRow.planName,
		monthlyLimit: planRow.monthlyLimit,
		usedThisMonth,
		remaining,
		upgradeUrl,
	};
}

export interface InMemoryBillingState {
	sessions: Map<string, { orgId: string; planId: "pro" | "team" }>;
	processedEvents: Set<string>;
	companyPlans: Map<string, { planId: PlanId; lastEventTs: number }>;
}

export function applyStripeCheckoutWebhook(
	state: InMemoryBillingState,
	eventId: string,
	eventCreatedTs: number,
	sessionId: string,
): { applied: boolean; reason?: string } {
	if (state.processedEvents.has(eventId)) {
		return { applied: false, reason: "Duplicate event ignored." };
	}
	const session = state.sessions.get(sessionId);
	if (!session) {
		return { applied: false, reason: "Unknown checkout session; metadata ignored." };
	}
	const current = state.companyPlans.get(session.orgId) ?? { planId: "free" as PlanId, lastEventTs: 0 };
	if (eventCreatedTs < current.lastEventTs) {
		state.processedEvents.add(eventId);
		return { applied: false, reason: "Older event ignored." };
	}
	state.companyPlans.set(session.orgId, {
		planId: session.planId,
		lastEventTs: eventCreatedTs,
	});
	state.processedEvents.add(eventId);
	return { applied: true };
}
