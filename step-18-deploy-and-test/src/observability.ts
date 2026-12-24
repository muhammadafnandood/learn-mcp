import type { TenantContext } from "./tenant.ts";

export interface StructuredToolLog {
	ts: string;
	requestId: string;
	orgId: string;
	userId: string;
	tool: string;
	outcome: "allowed" | "denied" | "error";
	durationMs: number;
	errorType?: string;
}

export function logStructuredToolCall(
	tenant: Pick<TenantContext, "requestId" | "orgId" | "userId">,
	tool: string,
	outcome: StructuredToolLog["outcome"],
	startedAtMs: number,
	errorType?: string,
): StructuredToolLog {
	const entry: StructuredToolLog = {
		ts: new Date().toISOString(),
		requestId: tenant.requestId,
		orgId: tenant.orgId,
		userId: tenant.userId,
		tool,
		outcome,
		durationMs: Math.max(0, Date.now() - startedAtMs),
		...(errorType ? { errorType } : {}),
	};
	console.log(JSON.stringify(entry));
	return entry;
}

export async function withSpan<T>(
	spanName: string,
	attributes: Record<string, string | number | boolean>,
	fn: () => Promise<T>,
): Promise<T> {
	const startedAt = Date.now();
	try {
		const result = await fn();
		console.log(
			JSON.stringify({
				type: "span",
				span: spanName,
				status: "ok",
				durationMs: Math.max(0, Date.now() - startedAt),
				...attributes,
			}),
		);
		return result;
	} catch (err) {
		console.log(
			JSON.stringify({
				type: "span",
				span: spanName,
				status: "error",
				durationMs: Math.max(0, Date.now() - startedAt),
				errorType: err instanceof Error ? err.name : "Error",
				...attributes,
			}),
		);
		throw err;
	}
}
