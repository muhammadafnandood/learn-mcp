import type { TenantContext } from "./tenant.ts";

export interface SealedConfirmationPayload {
	orgId: string;
	userId: string;
	tool: string;
	argsHash: string;
	exp: number;
}

export interface AuditLogEntry {
	ts: string;
	requestId: string;
	orgId: string;
	userId: string;
	tool: string;
	outcome: "allowed" | "denied" | "error" | "confirmation_required";
	durationMs: number;
}

const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

function toBase64Url(bytes: Uint8Array): string {
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array | null {
	try {
		const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
		const bin = atob(padded);
		const out = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
		return out;
	} catch {
		return null;
	}
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i += 1) {
		diff |= a[i]! ^ b[i]!;
	}
	return diff === 0;
}

async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

async function hmacSign(secret: string, data: string): Promise<Uint8Array> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
	return new Uint8Array(sig);
}

export async function hashToolArgs(args: Record<string, unknown>): Promise<string> {
	const canonical = JSON.stringify(
		Object.keys(args)
			.sort()
			.reduce<Record<string, unknown>>((acc, k) => {
				acc[k] = args[k];
				return acc;
			}, {}),
	);
	return sha256Hex(canonical);
}

export async function sealConfirmationState(
	secret: string,
	tenant: Pick<TenantContext, "orgId" | "userId">,
	tool: string,
	args: Record<string, unknown>,
	nowMs = Date.now(),
): Promise<string> {
	const payload: SealedConfirmationPayload = {
		orgId: tenant.orgId,
		userId: tenant.userId,
		tool,
		argsHash: await hashToolArgs(args),
		exp: nowMs + CONFIRMATION_TTL_MS,
	};
	const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
	const sig = toBase64Url(await hmacSign(secret, body));
	return `${body}.${sig}`;
}

export async function verifyConfirmationState(
	secret: string,
	token: string,
	tenant: Pick<TenantContext, "orgId" | "userId">,
	tool: string,
	args: Record<string, unknown>,
	nowMs = Date.now(),
): Promise<{ valid: boolean; reason?: string }> {
	const parts = token.split(".");
	if (parts.length !== 2 || !parts[0] || !parts[1]) {
		return { valid: false, reason: "Malformed confirmation token." };
	}
	const [body, sigB64] = parts;
	const providedSig = fromBase64Url(sigB64);
	if (!providedSig) {
		return { valid: false, reason: "Invalid confirmation signature encoding." };
	}
	const expectedSig = await hmacSign(secret, body);
	if (!timingSafeEqualBytes(providedSig, expectedSig)) {
		return { valid: false, reason: "Confirmation token signature mismatch." };
	}
	const bodyBytes = fromBase64Url(body);
	if (!bodyBytes) {
		return { valid: false, reason: "Invalid confirmation payload encoding." };
	}
	let parsed: SealedConfirmationPayload;
	try {
		parsed = JSON.parse(new TextDecoder().decode(bodyBytes)) as SealedConfirmationPayload;
	} catch {
		return { valid: false, reason: "Unparseable confirmation payload." };
	}
	if (parsed.exp < nowMs) {
		return { valid: false, reason: "Confirmation token has expired." };
	}
	if (parsed.orgId !== tenant.orgId || parsed.userId !== tenant.userId) {
		return { valid: false, reason: "Confirmation token does not belong to this user or company." };
	}
	if (parsed.tool !== tool) {
		return { valid: false, reason: "Confirmation token was issued for a different tool." };
	}
	const expectedArgsHash = await hashToolArgs(args);
	if (parsed.argsHash !== expectedArgsHash) {
		return { valid: false, reason: "Confirmation token arguments do not match this request." };
	}
	return { valid: true };
}

export function wrapUntrustedData(label: string, value: string): string {
	const sanitized = value.replace(/<\/?untrusted_data[^>]*>/gi, "");
	return `<untrusted_data label="${escapeHtml(label)}">${sanitized}</untrusted_data>`;
}

export function escapeHtml(input: string): string {
	return input
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

export function redactSecrets(text: string, secrets: Array<string | undefined>): string {
	let out = text;
	for (const s of secrets) {
		if (s && s.length >= 6) {
			out = out.split(s).join("[REDACTED]");
		}
	}
	return out;
}

export function buildAuditLogEntry(
	tenant: Pick<TenantContext, "requestId" | "orgId" | "userId">,
	tool: string,
	outcome: AuditLogEntry["outcome"],
	startedAtMs: number,
): AuditLogEntry {
	return {
		ts: new Date().toISOString(),
		requestId: tenant.requestId,
		orgId: tenant.orgId,
		userId: tenant.userId,
		tool,
		outcome,
		durationMs: Math.max(0, Date.now() - startedAtMs),
	};
}
