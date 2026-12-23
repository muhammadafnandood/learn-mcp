import { exports } from "cloudflare:workers";
import { expect } from "vite-plus/test";
import authMigration0001 from "../migrations/0001_better_auth.sql?raw";
import authMigration0002 from "../migrations/0002_tenants.sql?raw";

export const BASE_URL = "https://example.com";

export interface JsonRpcResponse {
	jsonrpc: string;
	id: number | string | null;
	result?: {
		tools?: Array<{
			name: string;
			inputSchema?: {
				properties?: Record<string, unknown>;
			};
		}>;
		content?: Array<{ type: string; text?: string }>;
		structuredContent?: Record<string, unknown>;
		isError?: boolean;
	};
	error?: {
		code: number;
		message: string;
	};
}

function splitSqlStatements(sql: string): string[] {
	return sql
		.split(/;\s*(?:\r?\n|$)/)
		.map((s) => s.trim())
		.filter(Boolean);
}

/** Apply the Better Auth D1 migrations (0001) and the Step 07 tenants registry (0002). */
export function applyMigrationsToTestD1(db: D1Database): Promise<void> {
	const statements = [
		...splitSqlStatements(authMigration0001),
		...splitSqlStatements(authMigration0002),
	];
	return (async () => {
		const existing = await db
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tenants' LIMIT 1")
			.first<{ name: string }>();
		if (existing?.name) return;
		await db.batch(statements.map((stmt) => db.prepare(stmt)));
	})();
}

export function extractCookies(headers: Headers): string {
	const raw = headers.getSetCookie ? headers.getSetCookie() : [];
	if (raw.length > 0) {
		return raw.map((c) => c.split(";")[0]).join("; ");
	}
	const single = headers.get("set-cookie");
	return single ? (single.split(";")[0] ?? "") : "";
}

async function pkceChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	const bytes = new Uint8Array(digest);
	let binary = "";
	for (const b of bytes) {
		binary += String.fromCharCode(b);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function registerTestClient(redirectUri: string): Promise<string> {
	const registerRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/register`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			client_name: "Test MCP Client",
			redirect_uris: [redirectUri],
			token_endpoint_auth_method: "none",
		}),
	});
	expect(registerRes.status).toBe(201);
	const reg = (await registerRes.json()) as { client_id: string };
	expect(reg.client_id).toBeTruthy();
	return reg.client_id;
}

export interface SignedUpUser {
	accessToken: string;
	cookie: string;
	userId: string;
}

export async function signUpUser(params: {
	name: string;
	email: string;
	password: string;
}): Promise<{ cookie: string; userId: string; email: string }> {
	const signUpRes = await exports.default.fetch(`${BASE_URL}/api/auth/sign-up/email`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: BASE_URL,
		},
		body: JSON.stringify({
			name: params.name,
			email: params.email,
			password: params.password,
		}),
	});
	expect(signUpRes.status).toBe(200);
	const signUpBody = (await signUpRes.json()) as { user: { id: string; email: string } };
	const cookie = extractCookies(signUpRes.headers);
	expect(cookie).toContain("better-auth");
	return { cookie, userId: signUpBody.user.id, email: signUpBody.user.email };
}

/** Run the OAuth authorization-code + PKCE flow with an existing session cookie. */
export async function authorizeMcpToken(params: {
	cookie: string;
	clientId: string;
	redirectUri: string;
	organizationId?: string;
}): Promise<string> {
	const verifier = `verifier-${crypto.randomUUID()}-${crypto.randomUUID()}`;
	const challenge = await pkceChallenge(verifier);
	const state = crypto.randomUUID();

	const authUrl = new URL(`${BASE_URL}/api/auth/oauth2/authorize`);
	authUrl.searchParams.set("response_type", "code");
	authUrl.searchParams.set("client_id", params.clientId);
	authUrl.searchParams.set("redirect_uri", params.redirectUri);
	authUrl.searchParams.set("scope", "openid profile email");
	authUrl.searchParams.set("state", state);
	authUrl.searchParams.set("code_challenge", challenge);
	authUrl.searchParams.set("code_challenge_method", "S256");
	authUrl.searchParams.set("resource", `${BASE_URL}/mcp`);

	const authRes = await exports.default.fetch(authUrl.toString(), {
		method: "GET",
		headers: { cookie: params.cookie },
		redirect: "manual",
	});
	expect(authRes.status).toBe(302);
	let nextLocation = authRes.headers.get("location") ?? "";

	if (nextLocation.includes("/select-company?")) {
		if (params.organizationId) {
			await setActiveOrganization(params.cookie, params.organizationId);
		}
		const selectQuery = new URL(nextLocation, BASE_URL).search.slice(1);
		const continueRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/continue`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: BASE_URL,
				cookie: params.cookie,
			},
			body: JSON.stringify({
				selected: true,
				oauth_query: selectQuery,
			}),
		});
		expect(continueRes.status).toBe(200);
		const continueJson = (await continueRes.json()) as { redirect: boolean; url: string };
		expect(continueJson.redirect).toBe(true);
		expect(continueJson.url).not.toContain("/select-company?");
		nextLocation = continueJson.url;
	}

	let finalRedirectUrl = nextLocation;
	if (nextLocation.includes("/consent?")) {
		if (params.organizationId) {
			await setActiveOrganization(params.cookie, params.organizationId);
		}
		const consentQuery = new URL(nextLocation, BASE_URL).search.slice(1);
		const consentRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/consent`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: BASE_URL,
				cookie: params.cookie,
			},
			body: JSON.stringify({
				accept: true,
				oauth_query: consentQuery,
			}),
		});
		expect(consentRes.status).toBe(200);
		const consentJson = (await consentRes.json()) as { redirect: boolean; url: string };
		expect(consentJson.redirect).toBe(true);
		finalRedirectUrl = consentJson.url;
	}

	const callbackUrl = new URL(finalRedirectUrl, BASE_URL);
	expect(callbackUrl.searchParams.get("state")).toBe(state);
	const code = callbackUrl.searchParams.get("code");
	expect(code).toBeTruthy();

	const tokenBody = new URLSearchParams({
		grant_type: "authorization_code",
		code: code!,
		redirect_uri: params.redirectUri,
		client_id: params.clientId,
		code_verifier: verifier,
		resource: `${BASE_URL}/mcp`,
	});

	const tokenRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/token`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: tokenBody.toString(),
	});
	expect(tokenRes.status).toBe(200);
	const tokenJson = (await tokenRes.json()) as { access_token: string; token_type: string };
	expect(tokenJson.access_token).toBeTruthy();
	return tokenJson.access_token;
}

export async function signUpAndGetMcpToken(params: {
	name: string;
	email: string;
	password: string;
	clientId: string;
	redirectUri: string;
}): Promise<SignedUpUser> {
	const user = await signUpUser({
		name: params.name,
		email: params.email,
		password: params.password,
	});
	const accessToken = await authorizeMcpToken({
		cookie: user.cookie,
		clientId: params.clientId,
		redirectUri: params.redirectUri,
	});
	return { accessToken, cookie: user.cookie, userId: user.userId };
}

export async function callMcp(
	token: string,
	body: Record<string, unknown>,
	extraHeaders?: Record<string, string>,
): Promise<{ status: number; payload: JsonRpcResponse }> {
	const response = await exports.default.fetch(`${BASE_URL}/mcp`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			authorization: `Bearer ${token}`,
			...extraHeaders,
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

export async function callTool(
	token: string,
	name: string,
	args: Record<string, unknown>,
	id = 1,
): Promise<{ status: number; payload: JsonRpcResponse }> {
	return callMcp(token, {
		jsonrpc: "2.0",
		id,
		method: "tools/call",
		params: { name, arguments: args },
	});
}

export async function setActiveOrganization(cookie: string, organizationId: string): Promise<void> {
	const res = await exports.default.fetch(`${BASE_URL}/api/auth/organization/set-active`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: BASE_URL,
			cookie,
		},
		body: JSON.stringify({ organizationId }),
	});
	expect(res.status).toBe(200);
}

/** Read the user's first organization ID from the local D1 auth database. */
export async function firstOrganizationId(db: D1Database, userId: string): Promise<string> {
	const row = await db
		.prepare("SELECT organizationId FROM member WHERE userId = ? ORDER BY createdAt ASC LIMIT 1")
		.bind(userId)
		.first<{ organizationId: string }>();
	expect(row?.organizationId).toBeTruthy();
	return row!.organizationId;
}
