import { z } from "zod";
import { withTenantDatabase } from "./db.ts";
import { getTenantContext } from "./tenant.ts";

export type DomainEventType = "order.created" | "sales.threshold_reached";

export interface DomainEventRecord {
	eventId: string;
	eventType: DomainEventType;
	payload: Record<string, unknown>;
	createdAt: string;
}

export const DEFAULT_MONTHLY_THRESHOLD_PKR = 500_000;

export const ListRecentEventsSchema = z.object({
	limit: z.number().int().min(1).max(50).optional().default(10),
});

export const ListRecentEventsOutputSchema = z.object({
	events: z.array(
		z.object({
			eventId: z.string(),
			eventType: z.string(),
			payload: z.record(z.string(), z.unknown()),
			createdAt: z.string(),
		}),
	),
	count: z.number().int(),
});

export function isSafeWebhookUrl(rawUrl: string): boolean {
	try {
		const url = new URL(rawUrl);
		if (url.protocol !== "https:") return false;
		const host = url.hostname.toLowerCase();
		if (
			host === "localhost" ||
			host === "127.0.0.1" ||
			host === "::1" ||
			host.endsWith(".local") ||
			host.startsWith("10.") ||
			host.startsWith("192.168.") ||
			/^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
			host.startsWith("169.254.")
		) {
			return false;
		}
		return true;
	} catch {
		return false;
	}
}

export async function recordOrderCreatedEvent(
	client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> },
	orgId: string,
	orderId: string,
	customerName: string,
	totalPkr: number,
	orderDate: string,
): Promise<string> {
	const eventId = `EVT-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
	const payload = {
		orderId,
		customerName,
		totalPkr,
		orderDate,
	};

	await client.query(
		`INSERT INTO event_outbox (event_id, org_id, event_type, payload_json, dedup_key)
		 VALUES ($1, $2, 'order.created', $3::jsonb, $4)
		 ON CONFLICT (org_id, dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING`,
		[eventId, orgId, JSON.stringify(payload), `order.created:${orderId}`],
	);

	const month = orderDate.slice(0, 7);
	const monthRes = await client.query(
		`SELECT COALESCE(SUM(oi.quantity * oi.unit_price), 0)::bigint AS month_total
		 FROM orders o
		 JOIN order_items oi ON oi.order_id = o.order_id AND oi.org_id = o.org_id
		 WHERE o.org_id = $1 AND TO_CHAR(o.order_date, 'YYYY-MM') = $2`,
		[orgId, month],
	);
	const monthTotal = Number(monthRes.rows[0]?.month_total ?? 0);
	if (monthTotal >= DEFAULT_MONTHLY_THRESHOLD_PKR) {
		const thresholdEventId = `EVT-${crypto.randomUUID().slice(0, 12).toUpperCase()}`;
		await client.query(
			`INSERT INTO event_outbox (event_id, org_id, event_type, payload_json, dedup_key)
			 VALUES ($1, $2, 'sales.threshold_reached', $3::jsonb, $4)
			 ON CONFLICT (org_id, dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING`,
			[
				thresholdEventId,
				orgId,
				JSON.stringify({
					month,
					totalPkr: monthTotal,
					thresholdPkr: DEFAULT_MONTHLY_THRESHOLD_PKR,
				}),
				`sales.threshold_reached:${month}:${DEFAULT_MONTHLY_THRESHOLD_PKR}`,
			],
		);
	}

	return eventId;
}

export async function listRecentEvents(
	env: Env,
	limit = 10,
): Promise<z.infer<typeof ListRecentEventsOutputSchema>> {
	const tenant = getTenantContext();
	return withTenantDatabase(tenant, env, async (client) => {
		const res = await client.query(
			`SELECT event_id, event_type, payload_json, created_at
			 FROM event_outbox
			 WHERE org_id = $1
			 ORDER BY created_at DESC
			 LIMIT $2`,
			[tenant.orgId, limit],
		);
		const events = res.rows.map((r) => ({
			eventId: String(r.event_id),
			eventType: String(r.event_type),
			payload: (r.payload_json as Record<string, unknown>) ?? {},
			createdAt: new Date(String(r.created_at)).toISOString(),
		}));
		return { events, count: events.length };
	});
}
