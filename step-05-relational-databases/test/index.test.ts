import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import mig001 from "../db/migrations/001_staging_flat_sales.sql?raw";
import mig002 from "../db/migrations/002_first_normal_form.sql?raw";
import mig003 from "../db/migrations/003_second_normal_form.sql?raw";
import mig004 from "../db/migrations/004_third_normal_form.sql?raw";
import authMigrationSql from "../migrations/0001_better_auth.sql?raw";
import { createCimdFetcher } from "../src/cimd-fetch.ts";
import { formatSchemaSummary } from "../src/sales.ts";

const BASE_URL = "https://example.com";

interface JsonRpcResponse {
	jsonrpc: string;
	id: number | string | null;
	result?: {
		tools?: Array<{ name: string }>;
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
	const statements = splitSqlStatements(authMigrationSql);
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
): Promise<{ status: number; payload: JsonRpcResponse }> {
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
		};
	}

	return {
		status: response.status,
		payload: JSON.parse(raw) as JsonRpcResponse,
	};
}

describe("learn-mcp-step-05 OAuth, D1 auth, sales tools, and migration invariants", () => {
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
		expect(await healthRes.json()).toEqual({ ok: true, service: "learn-mcp-step-05" });

		const notFoundRes = await exports.default.fetch(`${BASE_URL}/unknown`);
		expect(notFoundRes.status).toBe(404);

		const loginRes = await exports.default.fetch(`${BASE_URL}/login`);
		expect(loginRes.status).toBe(200);
		expect(await loginRes.text()).toContain("Stockroom MCP Sales");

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
	});

	it("returns 401 with WWW-Authenticate when /mcp has no token and refuses fake tokens", async () => {
		const preflightRes = await exports.default.fetch(`${BASE_URL}/mcp`, { method: "OPTIONS" });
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
		const wwwAuth = res.headers.get("www-authenticate") ?? "";
		expect(wwwAuth).toContain("Bearer");
		expect(wwwAuth).toContain("resource_metadata=");

		const badTokenRes = await callMcp("not-a-real-token", {
			jsonrpc: "2.0",
			id: 2,
			method: "tools/list",
			params: {},
		});
		expect(badTokenRes.status).toBe(401);
	});

	it("lists the three sales tools plus list_company_members, enforces roles, and validates inputs", async () => {
		const alice = await signUpAndGetMcpToken({
			name: "Alice Admin",
			email: `alice-${crypto.randomUUID().slice(0, 8)}@stockroom.test`,
			password: "Password123!",
			clientId: registeredClientId,
			redirectUri,
		});

		const toolsRes = await callMcp(alice.accessToken, {
			jsonrpc: "2.0",
			id: 1,
			method: "tools/list",
			params: {},
		});
		expect(toolsRes.status).toBe(200);
		const toolNames = (toolsRes.payload.result?.tools ?? []).map((t) => t.name).sort();
		expect(toolNames).toEqual([
			"answer_business_question",
			"compare_designs",
			"describe_schema",
			"list_company_members",
		]);

		// Reject arbitrary SQL or unknown question via strict Zod enum
		const badQuestionRes = await callMcp(alice.accessToken, {
			jsonrpc: "2.0",
			id: 2,
			method: "tools/call",
			params: {
				name: "answer_business_question",
				arguments: { question: "SELECT * FROM pg_shadow" },
			},
		});
		expect(badQuestionRes.payload.error || badQuestionRes.payload.result?.isError).toBeTruthy();

		// Admin can list company members
		const membersRes = await callMcp(alice.accessToken, {
			jsonrpc: "2.0",
			id: 3,
			method: "tools/call",
			params: { name: "list_company_members", arguments: {} },
		});
		expect(membersRes.status).toBe(200);
		expect(membersRes.payload.result?.isError).not.toBe(true);

		// Demote Alice to member -> 403-style tool error
		await env.AUTH_DB.prepare("UPDATE member SET role = ? WHERE userId = ?")
			.bind("member", alice.userId)
			.run();
		const demotedRes = await callMcp(alice.accessToken, {
			jsonrpc: "2.0",
			id: 4,
			method: "tools/call",
			params: { name: "list_company_members", arguments: {} },
		});
		expect(demotedRes.payload.result?.isError).toBe(true);
		expect(demotedRes.payload.result?.content?.[0]?.text).toContain("403");

		// Remove membership -> 403 on /mcp
		await env.AUTH_DB.prepare("DELETE FROM member WHERE userId = ?").bind(alice.userId).run();
		const removedRes = await callMcp(alice.accessToken, {
			jsonrpc: "2.0",
			id: 5,
			method: "tools/list",
			params: {},
		});
		expect(removedRes.status).toBe(403);
	});

	it("CIMD fetcher refuses redirects and allows 304 Not Modified", async () => {
		for (const redirectCode of [301, 302, 303, 307, 308]) {
			const fetcher = createCimdFetcher(
				async () =>
					new Response(null, {
						status: redirectCode,
						headers: { location: "https://evil.example.com/client.json" },
					}),
			);
			await expect(fetcher("https://chatgpt.com/oauth/client.json")).rejects.toThrow(/redirect/i);
		}

		const ok304 = createCimdFetcher(async () => new Response(null, { status: 304 }));
		expect((await ok304("https://chatgpt.com/oauth/client.json")).status).toBe(304);
	});

	it("SQL migrations 001-004 define staging anomalies, 1NF/2NF/3NF progression, org_id keys, and unit_price copy", () => {
		expect(mig001).toContain("CREATE TABLE IF NOT EXISTS staging.flat_sales");
		expect(mig001).toContain("SKU-OIL-5L, SKU-SUGAR-50KG");
		expect(mig001).toContain("'Hyderabad'");

		expect(mig002).toContain("CREATE TABLE IF NOT EXISTS staging.sales_1nf");
		expect(mig002).toContain("PRIMARY KEY (org_id, order_id, line_no)");

		expect(mig003).toContain("CREATE TABLE IF NOT EXISTS staging.orders_2nf");
		expect(mig003).toContain("CREATE TABLE IF NOT EXISTS staging.products_2nf");
		expect(mig003).toContain("CREATE TABLE IF NOT EXISTS staging.order_items_2nf");

		for (const table of ["categories", "customers", "products", "orders", "order_items"]) {
			expect(mig004).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
		}
		expect(mig004).toContain("PRIMARY KEY (org_id, customer_id)");
		expect(mig004).toContain(
			"FOREIGN KEY (org_id, customer_id) REFERENCES public.customers (org_id, customer_id)",
		);
		expect(mig004).toContain(
			"FOREIGN KEY (org_id, product_id) REFERENCES public.products (org_id, product_id)",
		);
		expect(mig004).toContain("unit_price NUMERIC(12, 2) NOT NULL");
		expect(mig004).toContain("CHECK (line_no > 0 AND quantity > 0 AND unit_price > 0)");
	});

	it("formatSchemaSummary includes columns, keys, foreign keys, and check constraints in text output", () => {
		const text = formatSchemaSummary("normalized", {
			tables: [
				{
					schema: "public",
					table: "orders",
					columns: [
						{ name: "org_id", dataType: "text", nullable: false },
						{ name: "order_id", dataType: "text", nullable: false },
						{ name: "customer_id", dataType: "text", nullable: false },
						{ name: "status", dataType: "text", nullable: false },
					],
					primaryKey: ["org_id", "order_id"],
					foreignKeys: [
						"orders_org_id_customer_id_fkey: FOREIGN KEY (org_id, customer_id) REFERENCES customers(org_id, customer_id) ON DELETE RESTRICT",
					],
					checkConstraints: ["orders_status_check: CHECK (status = 'pending')"],
				},
			],
			designNotes: ["unit_price is a deliberate copy on purpose."],
		});

		expect(text).toContain("public.orders (4 cols, PK: [org_id, order_id])");
		expect(text).toContain("Columns: org_id text NOT NULL, order_id text NOT NULL");
		expect(text).toContain("Foreign keys: orders_org_id_customer_id_fkey: FOREIGN KEY");
		expect(text).toContain("Check constraints: orders_status_check: CHECK");
		expect(text).toContain("Notes:\n- unit_price is a deliberate copy on purpose.");
	});
});
