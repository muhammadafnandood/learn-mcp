import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import migrationSql from "../migrations/0001_better_auth.sql?raw";
import { createCimdFetcher } from "../src/cimd-fetch.ts";

const BASE_URL = "https://example.com";

interface JsonRpcResponse {
	jsonrpc: string;
	id: number | string | null;
	result?: {
		tools?: Array<{ name: string }>;
		resources?: Array<{ uri: string; name: string }>;
		contents?: Array<{ uri: string; text?: string }>;
		prompts?: Array<{ name: string }>;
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

async function applyMigrationsToTestD1(db: D1Database): Promise<void> {
	const statements = splitSqlStatements(migrationSql);
	await db.batch(statements.map((stmt) => db.prepare(stmt)));
}

function extractCookies(headers: Headers): string {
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

async function signUpAndGetMcpToken(params: {
	name: string;
	email: string;
	password: string;
	clientId: string;
	redirectUri: string;
}): Promise<{ accessToken: string; cookie: string; userId: string }> {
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
	const signUpBody = (await signUpRes.json()) as { user: { id: string } };
	const cookie = extractCookies(signUpRes.headers);
	expect(cookie).toContain("better-auth");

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
		headers: { cookie },
		redirect: "manual",
	});
	expect(authRes.status).toBe(302);
	const location = authRes.headers.get("location") ?? "";
	expect(location).toContain("/consent?");

	const consentQuery = new URL(location, BASE_URL).search.slice(1);
	const consentRes = await exports.default.fetch(`${BASE_URL}/api/auth/oauth2/consent`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: BASE_URL,
			cookie,
		},
		body: JSON.stringify({
			accept: true,
			oauth_query: consentQuery,
		}),
	});
	expect(consentRes.status).toBe(200);
	const consentJson = (await consentRes.json()) as { redirect: boolean; url: string };
	expect(consentJson.redirect).toBe(true);

	const callbackUrl = new URL(consentJson.url);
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

	return {
		accessToken: tokenJson.access_token,
		cookie,
		userId: signUpBody.user.id,
	};
}

async function callMcp(
	token: string,
	body: Record<string, unknown>,
): Promise<{ status: number; payload: JsonRpcResponse; rawResponse: Response }> {
	const response = await exports.default.fetch(`${BASE_URL}/mcp`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			authorization: `Bearer ${token}`,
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
			rawResponse: response,
		};
	}

	return {
		status: response.status,
		payload: JSON.parse(raw) as JsonRpcResponse,
		rawResponse: response,
	};
}

describe("learn-mcp-step-04 OAuth, Better Auth, D1, and tenant/user isolation", () => {
	let registeredClientId = "";
	const redirectUri = "https://client.example.test/callback";

	beforeAll(async () => {
		await applyMigrationsToTestD1(env.AUTH_DB);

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
		registeredClientId = reg.client_id;
		expect(registeredClientId).toBeTruthy();
	});

	it("returns health, 404, login/consent HTML, and OAuth discovery metadata", async () => {
		const healthRes = await exports.default.fetch(`${BASE_URL}/health`);
		expect(healthRes.status).toBe(200);
		expect(await healthRes.json()).toEqual({ ok: true, service: "learn-mcp-step-04" });

		const notFoundRes = await exports.default.fetch(`${BASE_URL}/unknown`);
		expect(notFoundRes.status).toBe(404);

		const loginRes = await exports.default.fetch(`${BASE_URL}/login`);
		expect(loginRes.status).toBe(200);
		expect(await loginRes.text()).toContain("Stockroom MCP Notes");

		const consentRes = await exports.default.fetch(`${BASE_URL}/consent`);
		expect(consentRes.status).toBe(200);
		expect(await consentRes.text()).toContain("Authorize MCP Client");

		const prmRes = await exports.default.fetch(
			`${BASE_URL}/.well-known/oauth-protected-resource/mcp`,
		);
		expect(prmRes.status).toBe(200);
		const prm = (await prmRes.json()) as { resource: string; authorization_servers: string[] };
		expect(prm.resource).toBe(`${BASE_URL}/mcp`);
		expect(prm.authorization_servers).toEqual([`${BASE_URL}/api/auth`]);

		const asMetaRes = await exports.default.fetch(
			`${BASE_URL}/.well-known/oauth-authorization-server/api/auth`,
		);
		expect(asMetaRes.status).toBe(200);
		const asMeta = (await asMetaRes.json()) as {
			issuer: string;
			client_id_metadata_document_supported?: boolean;
			registration_endpoint?: string;
		};
		expect(asMeta.issuer).toBe(`${BASE_URL}/api/auth`);
		expect(asMeta.client_id_metadata_document_supported).toBe(true);
		expect(asMeta.registration_endpoint).toBe(`${BASE_URL}/api/auth/oauth2/register`);

		const rootAsMetaRes = await exports.default.fetch(
			`${BASE_URL}/.well-known/oauth-authorization-server`,
		);
		expect(rootAsMetaRes.status).toBe(200);
	});

	it("returns 401 with WWW-Authenticate resource_metadata when /mcp has no bearer token and supports OPTIONS preflight", async () => {
		const preflightRes = await exports.default.fetch(`${BASE_URL}/mcp`, {
			method: "OPTIONS",
		});
		expect(preflightRes.status).toBe(204);
		expect(preflightRes.headers.get("access-control-allow-origin")).toBe("*");

		const res = await exports.default.fetch(`${BASE_URL}/mcp`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
		});

		expect(res.status).toBe(401);
		expect(res.headers.get("access-control-allow-origin")).toBe("*");
		const wwwAuth = res.headers.get("www-authenticate") ?? "";
		expect(wwwAuth).toContain("Bearer");
		expect(wwwAuth).toContain("resource_metadata=");
		expect(wwwAuth).toContain("/.well-known/oauth-protected-resource/mcp");
	});

	it("isolates notes per company and user, and enforces admin role on list_company_members", async () => {
		const alice = await signUpAndGetMcpToken({
			name: "Alice Admin",
			email: `alice-${crypto.randomUUID().slice(0, 8)}@stockroom.test`,
			password: "Password123!",
			clientId: registeredClientId,
			redirectUri,
		});

		const bob = await signUpAndGetMcpToken({
			name: "Bob Other",
			email: `bob-${crypto.randomUUID().slice(0, 8)}@stockroom.test`,
			password: "Password123!",
			clientId: registeredClientId,
			redirectUri,
		});

		// Alice creates a note
		const createRes = await callMcp(alice.accessToken, {
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: {
				name: "create_note",
				arguments: {
					title: "Alice Private Pricing Note",
					body: "Confidential wholesale discount for Karachi Foods.",
					category: "pricing",
					customer: "Karachi Foods",
				},
			},
		});
		expect(createRes.status).toBe(200);
		expect(createRes.payload.result?.isError).not.toBe(true);
		const aliceNote = createRes.payload.result?.structuredContent?.note as { id: string };
		expect(aliceNote.id).toBeTruthy();

		// Bob cannot list, get, read as resource, or delete Alice's note
		const bobListRes = await callMcp(bob.accessToken, {
			jsonrpc: "2.0",
			id: 2,
			method: "tools/call",
			params: { name: "list_notes", arguments: {} },
		});
		expect(bobListRes.status).toBe(200);
		expect(bobListRes.payload.result?.structuredContent?.count).toBe(0);

		const bobResourcesRes = await callMcp(bob.accessToken, {
			jsonrpc: "2.0",
			id: 3,
			method: "resources/list",
			params: {},
		});
		expect(bobResourcesRes.payload.result?.resources ?? []).toHaveLength(0);

		const bobGetRes = await callMcp(bob.accessToken, {
			jsonrpc: "2.0",
			id: 4,
			method: "tools/call",
			params: { name: "get_note", arguments: { id: aliceNote.id } },
		});
		expect(bobGetRes.payload.result?.isError).toBe(true);

		const bobReadResourceRes = await callMcp(bob.accessToken, {
			jsonrpc: "2.0",
			id: 5,
			method: "resources/read",
			params: { uri: `note://${aliceNote.id}` },
		});
		expect(bobReadResourceRes.payload.error).toBeDefined();

		const bobDeleteRes = await callMcp(bob.accessToken, {
			jsonrpc: "2.0",
			id: 6,
			method: "tools/call",
			params: { name: "delete_note", arguments: { id: aliceNote.id } },
		});
		expect(bobDeleteRes.payload.result?.isError).toBe(true);

		// Alice (admin) can list members of her own company
		const aliceMembersRes = await callMcp(alice.accessToken, {
			jsonrpc: "2.0",
			id: 7,
			method: "tools/call",
			params: { name: "list_company_members", arguments: {} },
		});
		expect(aliceMembersRes.status).toBe(200);
		expect(aliceMembersRes.payload.result?.isError).not.toBe(true);
		const memberList = aliceMembersRes.payload.result?.structuredContent?.members as Array<{
			userId: string;
			role: string;
		}>;
		expect(memberList.some((m) => m.userId === alice.userId && m.role === "admin")).toBe(true);

		// Demote Bob to "member" in D1 and verify live role re-check blocks list_company_members
		await env.AUTH_DB.prepare("UPDATE member SET role = ? WHERE userId = ?")
			.bind("member", bob.userId)
			.run();

		const bobAdminRes = await callMcp(bob.accessToken, {
			jsonrpc: "2.0",
			id: 8,
			method: "tools/call",
			params: { name: "list_company_members", arguments: {} },
		});
		expect(bobAdminRes.status).toBe(200);
		expect(bobAdminRes.payload.result?.isError).toBe(true);
		expect(bobAdminRes.payload.result?.content?.[0]?.text).toContain("403");

		// Remove Bob from membership in D1 and verify immediate 403 on next /mcp request
		await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?").bind(bob.userId).run();
		const bobRemovedRes = await callMcp(bob.accessToken, {
			jsonrpc: "2.0",
			id: 9,
			method: "tools/list",
			params: {},
		});
		expect(bobRemovedRes.status).toBe(403);
	});

	it("CIMD fetcher refuses 301/302/303/307/308 redirects, blocks non-HTTPS/private hosts, and allows 304 Not Modified", async () => {
		for (const redirectCode of [301, 302, 303, 307, 308]) {
			const fetcher = createCimdFetcher(async () => {
				return new Response(null, {
					status: redirectCode,
					headers: { location: "https://evil.example.com/client.json" },
				});
			});
			await expect(fetcher("https://chatgpt.com/oauth/client.json")).rejects.toThrow(/redirect/i);
		}

		const notModifiedFetcher = createCimdFetcher(async (input) => {
			const req = new Request(input);
			expect(req.headers.get("if-none-match")).toBe('"v1"');
			return new Response(null, { status: 304, headers: { etag: '"v1"' } });
		});
		const res304 = await notModifiedFetcher("https://chatgpt.com/oauth/client.json", {
			headers: { "If-None-Match": '"v1"' },
		});
		expect(res304.status).toBe(304);

		const plainFetcher = createCimdFetcher(async () => new Response("{}", { status: 200 }));
		await expect(plainFetcher("http://chatgpt.com/oauth/client.json")).rejects.toThrow(/HTTPS/i);
		await expect(plainFetcher("https://127.0.0.1/client.json")).rejects.toThrow(/public-routable/i);
		await expect(plainFetcher("https://169.254.169.254/latest")).rejects.toThrow(
			/public-routable/i,
		);
	});
});
