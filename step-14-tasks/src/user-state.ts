import { DurableObject } from "cloudflare:workers";
import { z } from "zod";
import { tenantObjectName, type TenantContext } from "./tenant.ts";

export const WRITE_RATE_LIMIT_MAX = 20;
export const WRITE_RATE_LIMIT_WINDOW_MS = 60_000;
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const DRAFT_STORAGE_KEY = "draft_order";
export const RATE_LIMIT_STORAGE_KEY = "write_rate_limit";

export const DraftItemSchema = z.object({
	productId: z.string().trim().min(1).max(64),
	quantity: z.number().int().min(1).max(10_000),
});

export interface DraftOrderState {
	draftId: string;
	orderId: string;
	customerId: string | null;
	orderDate: string | null;
	status: "pending" | "confirmed";
	items: Array<{ productId: string; quantity: number }>;
	updatedAt: string;
	expiresAt: string;
}

export interface RateLimitWindowState {
	windowStartMs: number;
	count: number;
}

export interface RateLimitCheckResult {
	allowed: boolean;
	count: number;
	limit: number;
	remaining: number;
	retryAfterSeconds: number;
	resetAt: string;
	message: string;
}

export interface DraftMutationInput {
	customerId?: string;
	orderDate?: string;
	status?: "pending" | "confirmed";
	productId?: string;
	quantity?: number;
}

function buildDraftOrderId(draftId: string): string {
	// Deterministic order ID per draft so retrying `submit_draft` after a partial failure
	// cannot create duplicate orders in Neon.
	const compact = draftId
		.replace(/[^A-Za-z0-9]/g, "")
		.slice(-16)
		.toUpperCase();
	return `ORD-DRF-${compact}`;
}

function makeDraftId(nowMs: number): string {
	const datePart = new Date(nowMs).toISOString().slice(0, 10).replace(/-/g, "");
	const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
	return `DRF-${datePart}-${rand}`;
}

/**
 * Derive the Durable Object name strictly from the verified company and user IDs
 * (`org:<orgId>:user:<userId>`), never from tool input.
 */
export function userStateObjectName(ctx: Pick<TenantContext, "orgId" | "userId">): string {
	return tenantObjectName(ctx, "user", ctx.userId);
}

/**
 * Per-user strongly consistent Durable Object holding short-lived state that
 * does not belong in Neon or eventually consistent KV:
 * - a multi-turn draft order with a 24-hour cleanup alarm
 * - an exact per-user write-tool rate limiter (20 calls / minute)
 *
 * The `/mcp` handler itself stays completely stateless (`createMcpHandler`).
 */
export class UserState extends DurableObject<Env> {
	/**
	 * Consume one write-tool slot in the user's current 60-second window.
	 * Durable Objects process requests sequentially per instance, so simultaneous
	 * parallel calls can never both read a stale count and slip past the limit.
	 */
	async checkAndRecordWrite(): Promise<RateLimitCheckResult> {
		const now = Date.now();
		const stored = await this.ctx.storage.get<RateLimitWindowState>(RATE_LIMIT_STORAGE_KEY);

		let state: RateLimitWindowState;
		if (!stored || now - stored.windowStartMs >= WRITE_RATE_LIMIT_WINDOW_MS) {
			state = { windowStartMs: now, count: 0 };
		} else {
			state = { windowStartMs: stored.windowStartMs, count: stored.count };
		}

		const resetMs = state.windowStartMs + WRITE_RATE_LIMIT_WINDOW_MS;
		const resetAt = new Date(resetMs).toISOString();
		const retryAfterSeconds = Math.max(1, Math.ceil((resetMs - now) / 1000));

		if (state.count >= WRITE_RATE_LIMIT_MAX) {
			return {
				allowed: false,
				count: state.count,
				limit: WRITE_RATE_LIMIT_MAX,
				remaining: 0,
				retryAfterSeconds,
				resetAt,
				message: `Rate limit reached: you used ${state.count}/${WRITE_RATE_LIMIT_MAX} write-tool calls in this minute. Do not retry immediately — wait ${retryAfterSeconds} second(s) and try again after ${resetAt}.`,
			};
		}

		state.count += 1;
		await this.ctx.storage.put(RATE_LIMIT_STORAGE_KEY, state);

		return {
			allowed: true,
			count: state.count,
			limit: WRITE_RATE_LIMIT_MAX,
			remaining: Math.max(0, WRITE_RATE_LIMIT_MAX - state.count),
			retryAfterSeconds: 0,
			resetAt,
			message: `Write call allowed (${state.count}/${WRITE_RATE_LIMIT_MAX} used this minute).`,
		};
	}

	async getRateLimitStatus(): Promise<{
		count: number;
		limit: number;
		remaining: number;
		resetAt: string | null;
	}> {
		const now = Date.now();
		const stored = await this.ctx.storage.get<RateLimitWindowState>(RATE_LIMIT_STORAGE_KEY);
		if (!stored || now - stored.windowStartMs >= WRITE_RATE_LIMIT_WINDOW_MS) {
			return {
				count: 0,
				limit: WRITE_RATE_LIMIT_MAX,
				remaining: WRITE_RATE_LIMIT_MAX,
				resetAt: null,
			};
		}
		return {
			count: stored.count,
			limit: WRITE_RATE_LIMIT_MAX,
			remaining: Math.max(0, WRITE_RATE_LIMIT_MAX - stored.count),
			resetAt: new Date(stored.windowStartMs + WRITE_RATE_LIMIT_WINDOW_MS).toISOString(),
		};
	}

	async addToDraft(input: DraftMutationInput): Promise<DraftOrderState> {
		const now = Date.now();
		const existing = await this.ctx.storage.get<DraftOrderState>(DRAFT_STORAGE_KEY);
		const draftId = existing?.draftId ?? makeDraftId(now);
		const items = existing ? existing.items.map((i) => ({ ...i })) : [];

		if (input.productId) {
			const qty = input.quantity ?? 1;
			const found = items.find((i) => i.productId === input.productId);
			if (found) {
				found.quantity = Math.min(10_000, found.quantity + qty);
			} else {
				if (items.length >= 25) {
					throw new Error("Draft order already has the maximum of 25 line items.");
				}
				items.push({ productId: input.productId, quantity: qty });
			}
		}

		const next: DraftOrderState = {
			draftId,
			orderId: existing?.orderId ?? buildDraftOrderId(draftId),
			customerId: input.customerId ?? existing?.customerId ?? null,
			orderDate: input.orderDate ?? existing?.orderDate ?? null,
			status: input.status ?? existing?.status ?? "pending",
			items,
			updatedAt: new Date(now).toISOString(),
			expiresAt: new Date(now + DRAFT_TTL_MS).toISOString(),
		};

		await this.ctx.storage.put(DRAFT_STORAGE_KEY, next);
		// Schedule (or extend) the 24-hour expiration alarm whenever the draft is touched.
		await this.ctx.storage.setAlarm(now + DRAFT_TTL_MS);
		return next;
	}

	async viewDraft(): Promise<DraftOrderState | null> {
		const draft = await this.ctx.storage.get<DraftOrderState>(DRAFT_STORAGE_KEY);
		if (!draft) return null;
		const expiresMs = Date.parse(draft.expiresAt);
		if (Number.isFinite(expiresMs) && Date.now() >= expiresMs) {
			await this.ctx.storage.delete(DRAFT_STORAGE_KEY);
			return null;
		}
		return draft;
	}

	async clearDraft(): Promise<{ cleared: boolean; draftId: string | null }> {
		const existing = await this.ctx.storage.get<DraftOrderState>(DRAFT_STORAGE_KEY);
		await this.ctx.storage.delete(DRAFT_STORAGE_KEY);
		await this.ctx.storage.deleteAlarm();
		return {
			cleared: Boolean(existing),
			draftId: existing?.draftId ?? null,
		};
	}

	/**
	 * Alarm handler: clears a draft order left untouched for 24 hours.
	 * If the draft was touched again before the alarm fired, reschedule instead.
	 */
	async alarm(): Promise<void> {
		const draft = await this.ctx.storage.get<DraftOrderState>(DRAFT_STORAGE_KEY);
		if (!draft) return;
		const expiresMs = Date.parse(draft.expiresAt);
		const now = Date.now();
		if (Number.isFinite(expiresMs) && now < expiresMs) {
			await this.ctx.storage.setAlarm(expiresMs);
			return;
		}
		await this.ctx.storage.delete(DRAFT_STORAGE_KEY);
	}
}

export function getUserStateStub(
	namespace: DurableObjectNamespace<UserState>,
	ctx: Pick<TenantContext, "orgId" | "userId">,
): DurableObjectStub<UserState> {
	const name = userStateObjectName(ctx);
	const id = namespace.idFromName(name);
	return namespace.get(id);
}

export async function enforceWriteRateLimit(
	namespace: DurableObjectNamespace<UserState>,
	ctx: Pick<TenantContext, "orgId" | "userId">,
): Promise<{
	isError: true;
	content: Array<{ type: "text"; text: string }>;
} | null> {
	const stub = getUserStateStub(namespace, ctx);
	const check = await stub.checkAndRecordWrite();
	if (check.allowed) {
		return null;
	}
	return {
		isError: true,
		content: [{ type: "text", text: check.message }],
	};
}
