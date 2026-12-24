import { redactSecrets } from "./security.ts";

export const SERVICE_NAME = "learn-mcp-step-17";

export type LogOutcome = "ok" | "error" | "denied" | "confirmation_required";

export interface TraceContext {
	traceId: string;
	spanId: string;
	parentSpanId?: string;
	requestId: string;
}

export interface StructuredLogEvent {
	ts: string;
	service: string;
	level: "info" | "warn" | "error";
	event: string;
	traceId?: string;
	spanId?: string;
	parentSpanId?: string;
	requestId?: string;
	orgId?: string;
	userId?: string;
	tool?: string;
	component?: string;
	operation?: string;
	outcome?: LogOutcome;
	durationMs?: number;
	errorType?: string;
	errorMessage?: string;
	meta?: Record<string, string | number | boolean | null>;
}

const KNOWN_SECRET_PATTERNS = [
	/Bearer\s+[A-Za-z0-9._-]+/gi,
	/postgres(?:ql)?:\/\/[^\s"']+/gi,
	/sk-ant-[A-Za-z0-9_-]+/gi,
	/sk-[A-Za-z0-9_-]{16,}/gi,
];

function randomHex(byteLength: number): string {
	const bytes = new Uint8Array(byteLength);
	crypto.getRandomValues(bytes);
	return Array.from(bytes)
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

export function createTraceContext(requestId?: string): TraceContext {
	return {
		traceId: randomHex(16),
		spanId: randomHex(8),
		requestId: requestId ?? crypto.randomUUID(),
	};
}

export function childSpanContext(parent: TraceContext): TraceContext {
	return {
		traceId: parent.traceId,
		spanId: randomHex(8),
		parentSpanId: parent.spanId,
		requestId: parent.requestId,
	};
}

export function sanitizeLogString(
	input: string,
	extraSecrets: Array<string | undefined> = [],
): string {
	let out = redactSecrets(input, extraSecrets);
	for (const pattern of KNOWN_SECRET_PATTERNS) {
		out = out.replace(pattern, "[REDACTED]");
	}
	return out.slice(0, 300);
}

export function classifyErrorType(err: unknown): string {
	if (err instanceof Error && err.name && err.name !== "Error") {
		return err.name;
	}
	if (err instanceof Error) {
		const msg = err.message.toLowerCase();
		if (msg.includes("forbidden") || msg.includes("permission") || msg.includes("admin")) {
			return "ForbiddenError";
		}
		if (msg.includes("not found")) return "NotFoundError";
		if (msg.includes("rate limit")) return "RateLimitError";
		if (msg.includes("confirmation")) return "ConfirmationRequiredError";
		if (msg.includes("timeout")) return "TimeoutError";
		if (msg.includes("hyperdrive") || msg.includes("connection") || msg.includes("postgres")) {
			return "DatabaseError";
		}
	}
	return "UnexpectedError";
}

export function buildStructuredLog(
	input: Omit<StructuredLogEvent, "ts" | "service">,
	extraSecrets: Array<string | undefined> = [],
): StructuredLogEvent {
	const event: StructuredLogEvent = {
		ts: new Date().toISOString(),
		service: SERVICE_NAME,
		...input,
	};
	if (event.errorMessage) {
		event.errorMessage = sanitizeLogString(event.errorMessage, extraSecrets);
	}
	return event;
}

export function emitStructuredLog(
	input: Omit<StructuredLogEvent, "ts" | "service">,
	extraSecrets: Array<string | undefined> = [],
): StructuredLogEvent {
	const event = buildStructuredLog(input, extraSecrets);
	const line = JSON.stringify(event);
	if (event.level === "error") {
		console.error(line);
	} else if (event.level === "warn") {
		console.warn(line);
	} else {
		console.log(line);
	}
	return event;
}

export async function withSpan<T>(
	options: {
		component: "db" | "queue" | "workflow" | "mcp_tool" | "durable_object" | "ai";
		operation: string;
		trace?: TraceContext;
		orgId?: string;
		userId?: string;
		tool?: string;
		meta?: Record<string, string | number | boolean | null>;
	},
	fn: (span: TraceContext) => Promise<T>,
): Promise<T> {
	const span = options.trace ? childSpanContext(options.trace) : createTraceContext();
	const startedAt = Date.now();
	try {
		const result = await fn(span);
		emitStructuredLog({
			level: "info",
			event: `span.${options.component}`,
			component: options.component,
			operation: options.operation,
			traceId: span.traceId,
			spanId: span.spanId,
			parentSpanId: span.parentSpanId,
			requestId: span.requestId,
			orgId: options.orgId,
			userId: options.userId,
			tool: options.tool,
			outcome: "ok",
			durationMs: Math.max(0, Date.now() - startedAt),
			meta: options.meta,
		});
		return result;
	} catch (err) {
		emitStructuredLog({
			level: "error",
			event: `span.${options.component}.error`,
			component: options.component,
			operation: options.operation,
			traceId: span.traceId,
			spanId: span.spanId,
			parentSpanId: span.parentSpanId,
			requestId: span.requestId,
			orgId: options.orgId,
			userId: options.userId,
			tool: options.tool,
			outcome: "error",
			durationMs: Math.max(0, Date.now() - startedAt),
			errorType: classifyErrorType(err),
			errorMessage: err instanceof Error ? err.message : String(err),
			meta: options.meta,
		});
		throw err;
	}
}

export function buildToolCallLog(params: {
	tool: string;
	orgId: string;
	userId: string;
	requestId: string;
	traceId?: string;
	outcome: LogOutcome;
	startedAtMs: number;
	error?: unknown;
}): StructuredLogEvent {
	const durationMs = Math.max(0, Date.now() - params.startedAtMs);
	const isErr = params.outcome === "error";
	return buildStructuredLog({
		level: isErr ? "error" : params.outcome === "denied" ? "warn" : "info",
		event: "mcp.tool_call",
		component: "mcp_tool",
		operation: params.tool,
		tool: params.tool,
		orgId: params.orgId,
		userId: params.userId,
		requestId: params.requestId,
		traceId: params.traceId,
		outcome: params.outcome,
		durationMs,
		...(params.error ? { errorType: classifyErrorType(params.error) } : {}),
	});
}
