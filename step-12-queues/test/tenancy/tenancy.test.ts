import { env, exports } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { DatabaseConfigError, tenantConnectionString } from "../../src/db.ts";
import { resolveVerifiedCaller } from "../../src/auth.ts";
import { InviteMemberInputSchema, RemoveMemberInputSchema } from "../../src/company.ts";
import {
	DEFAULT_COMPANY_SETTINGS,
	settingsCacheKey,
	writeSettingsCache,
} from "../../src/settings.ts";
import {
	resolveTenantContext,
	resolveTenantRegistry,
	tenantEnvelope,
	tenantKey,
	tenantObjectName,
	type TenantContext,
} from "../../src/tenant.ts";
import {
	applyMigrationsToTestD1,
	authorizeMcpToken,
	BASE_URL,
	callMcp,
	callTool,
	firstOrganizationId,
	registerTestClient,
	setActiveOrganization,
	signUpUser,
} from "../helpers.ts";

const FORBIDDEN_INPUT_KEYS = new Set([
	"orgId",
	"org_id",
	"organizationId",
	"organization_id",
	"companyId",
	"company_id",
	"tenantId",
	"tenant_id",
	"userId",
	"user_id",
]);

function uniqueEmail(prefix: string): string {
	return `${prefix}-${crypto.randomUUID().slice(0, 8)}@stockroom.test`;
}

describe("tenant helpers, route selection and control plane", () => {
	it("scopes KV keys, Durable Object names and envelopes to the verified company", () => {
		const alice = { orgId: "org-alpha-1", userId: "user-1", requestId: "req-1" };
		const bob = { orgId: "org-beta-2", userId: "user-2", requestId: "req-2" };

		expect(tenantKey(alice, "settings")).toBe("org:org-alpha-1:settings");
		expect(tenantKey(alice, "settings")).not.toBe(tenantKey(bob, "settings"));
		expect(tenantKey(alice, "user", alice.userId)).toBe("org:org-alpha-1:user:user-1");
		expect(tenantObjectName(alice)).toBe("org:org-alpha-1");
		expect(tenantObjectName(alice, "draft", "cart")).toBe("org:org-alpha-1:draft:cart");
		expect(tenantObjectName(alice)).not.toBe(tenantObjectName(bob));
		expect(tenantEnvelope(alice)).toEqual({
			orgId: "org-alpha-1",
			userId: "user-1",
			requestId: "req-1",
		});
		expect(() => tenantKey({ orgId: "   " }, "settings")).toThrow(/at least one letter/i);
	});

	it("chooses the Hyperdrive binding from the tenant database binding and fails closed", () => {
		const runtimeEnv = {
			HYPERDRIVE: { connectionString: "postgresql://shared.example/db" } as Hyperdrive,
			HYPERDRIVE_ENTERPRISE: {
				connectionString: "postgresql://enterprise.example/db",
			} as Hyperdrive,
		};

		expect(tenantConnectionString({ databaseBinding: "HYPERDRIVE" }, runtimeEnv)).toBe(
			"postgresql://shared.example/db",
		);
		expect(tenantConnectionString({ databaseBinding: "HYPERDRIVE_ENTERPRISE" }, runtimeEnv)).toBe(
			"postgresql://enterprise.example/db",
		);

		expect(() =>
			tenantConnectionString(
				{ databaseBinding: "HYPERDRIVE_ENTERPRISE" },
				{ HYPERDRIVE: runtimeEnv.HYPERDRIVE },
			),
		).toThrow(DatabaseConfigError);
		expect(() =>
			tenantConnectionString(
				{ databaseBinding: "HYPERDRIVE" },
				{
					HYPERDRIVE: {
						connectionString: "REPLACE_WITH_HYPERDRIVE_ID",
					} as Hyperdrive,
				},
			),
		).toThrow(/not configured/i);
	});

	it("keeps invite/remove schemas free of company or user ID inputs", () => {
		const inviteKeys = Object.keys(InviteMemberInputSchema.shape);
		const removeKeys = Object.keys(RemoveMemberInputSchema.shape);
		expect(inviteKeys.sort()).toEqual(["email", "role"]);
		expect(removeKeys).toEqual(["email"]);
		for (const key of [...inviteKeys, ...removeKeys]) {
			expect(FORBIDDEN_INPUT_KEYS.has(key)).toBe(false);
		}
	});
});

describe("two companies: shared and dedicated isolation, switching, invitations and removal", () => {
	let registeredClientId = "";
	const redirectUri = "https://client.example.test/callback";

	beforeAll(async () => {
		await applyMigrationsToTestD1(env.AUTH_DB);
		registeredClientId = await registerTestClient(redirectUri);
	});

	it("defaults the registry to shared, rejects unknown tiers, and stores per-company tiers", async () => {
		const orgId = crypto.randomUUID();
		const now = new Date().toISOString();
		await env.AUTH_DB.prepare(
			"INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)",
		)
			.bind(orgId, "Registry Test Company", `registry-${orgId.slice(0, 8)}`, now)
			.run();

		const initial = await resolveTenantRegistry(env.AUTH_DB, orgId);
		expect(initial).toEqual({ tier: "shared", databaseBinding: "HYPERDRIVE" });

		await env.AUTH_DB.prepare(
			"UPDATE tenants SET tier = 'dedicated', database_binding = 'HYPERDRIVE_ENTERPRISE' WHERE org_id = ?",
		)
			.bind(orgId)
			.run();
		expect(await resolveTenantRegistry(env.AUTH_DB, orgId)).toEqual({
			tier: "dedicated",
			databaseBinding: "HYPERDRIVE_ENTERPRISE",
		});

		const caller = {
			userId: "user-registry",
			email: "registry@stockroom.test",
			orgId,
			orgName: "Registry Test Company",
			role: "admin",
			scopes: ["openid"],
		};
		const ctx = await resolveTenantContext(
			env.AUTH_DB,
			caller,
			"https://example.com",
			"req-registry",
		);
		expect(ctx).toMatchObject({
			orgId,
			userId: "user-registry",
			role: "admin",
			tier: "dedicated",
			databaseBinding: "HYPERDRIVE_ENTERPRISE",
			requestId: "req-registry",
			origin: "https://example.com",
		});

		await env.AUTH_DB.prepare(
			"UPDATE tenants SET database_binding = 'NOT_A_BINDING' WHERE org_id = ?",
		)
			.bind(orgId)
			.run();
		await expect(resolveTenantRegistry(env.AUTH_DB, orgId)).rejects.toBeInstanceOf(
			DatabaseConfigError,
		);
	});

	it("enforces cross-company membership, role and removal across every tool and company selection", async () => {
		// Company A (shared) and Company B (dedicated tier in the control-plane registry).
		const aliceEmail = uniqueEmail("alice");
		const bobEmail = uniqueEmail("bob");
		const alice = await signUpUser({
			name: "Alice Admin",
			email: aliceEmail,
			password: "Password123!",
		});
		const bob = await signUpUser({
			name: "Bob Admin",
			email: bobEmail,
			password: "Password123!",
		});
		const aliceOrgId = await firstOrganizationId(env.AUTH_DB, alice.userId);
		const bobOrgId = await firstOrganizationId(env.AUTH_DB, bob.userId);
		expect(aliceOrgId).not.toBe(bobOrgId);

		const now = new Date().toISOString();
		await env.AUTH_DB.prepare(
			`INSERT INTO tenants (org_id, tier, database_binding, createdAt, updatedAt)
			 VALUES (?, 'dedicated', 'HYPERDRIVE_ENTERPRISE', ?, ?)
			 ON CONFLICT(org_id) DO UPDATE SET
			   tier = 'dedicated', database_binding = 'HYPERDRIVE_ENTERPRISE', updatedAt = excluded.updatedAt`,
		)
			.bind(bobOrgId, now, now)
			.run();

		const aliceToken = await authorizeMcpToken({
			cookie: alice.cookie,
			clientId: registeredClientId,
			redirectUri,
		});
		const bobToken = await authorizeMcpToken({
			cookie: bob.cookie,
			clientId: registeredClientId,
			redirectUri,
		});

		// Every tool schema is closed: no tool accepts a company or user ID argument.
		for (const token of [aliceToken, bobToken]) {
			const toolsRes = await callMcp(token, {
				jsonrpc: "2.0",
				id: 1,
				method: "tools/list",
				params: {},
			});
			expect(toolsRes.status).toBe(200);
			const tools = toolsRes.payload.result?.tools ?? [];
			expect(tools.length).toBe(24);
			for (const tool of tools) {
				for (const key of Object.keys(tool.inputSchema?.properties ?? {})) {
					expect(
						FORBIDDEN_INPUT_KEYS.has(key),
						`Tool ${tool.name} must not accept tenant/user id input "${key}"`,
					).toBe(false);
				}
			}
		}

		// list_my_companies shows only the caller's own companies and the correct tier.
		const aliceCompanies = await callTool(aliceToken, "list_my_companies", {});
		expect(aliceCompanies.payload.result?.isError).not.toBe(true);
		expect(aliceCompanies.payload.result?.structuredContent).toMatchObject({
			activeCompanyId: aliceOrgId,
			count: 1,
		});
		const aliceList = aliceCompanies.payload.result?.structuredContent?.companies as Array<{
			id: string;
			tier: string;
			active: boolean;
		}>;
		expect(aliceList.map((c) => c.id)).toEqual([aliceOrgId]);
		expect(aliceList[0]).toMatchObject({ tier: "shared", active: true });

		const bobCompanies = await callTool(bobToken, "list_my_companies", {});
		expect(bobCompanies.payload.result?.structuredContent).toMatchObject({
			activeCompanyId: bobOrgId,
			count: 1,
		});
		const bobList = bobCompanies.payload.result?.structuredContent?.companies as Array<{
			id: string;
			tier: string;
			active: boolean;
		}>;
		expect(bobList.map((c) => c.id)).toEqual([bobOrgId]);
		expect(bobList[0]).toMatchObject({ tier: "dedicated", active: true });

		// Switching to a company the caller does not belong to is refused by the auth server.
		const switchRes = await exports.default.fetch(`${BASE_URL}/api/auth/organization/set-active`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: BASE_URL,
				cookie: alice.cookie,
			},
			body: JSON.stringify({ organizationId: bobOrgId }),
		});
		expect(switchRes.status).toBeGreaterThanOrEqual(400);
		expect(switchRes.status).not.toBe(500);

		// A token with a forged org_id claim for another company resolves to no caller.
		expect(
			await resolveVerifiedCaller(env.AUTH_DB, {
				sub: alice.userId,
				org_id: bobOrgId,
				scope: "openid",
			}),
		).toBeNull();
		expect(
			await resolveVerifiedCaller(env.AUTH_DB, {
				sub: bob.userId,
				org_id: aliceOrgId,
				scope: "openid",
			}),
		).toBeNull();

		// Settings KV entries are keyed by company; a cached value for A is never visible to B.
		const aliceKey = settingsCacheKey({ orgId: aliceOrgId });
		const bobKey = settingsCacheKey({ orgId: bobOrgId });
		expect(aliceKey).toBe(`org:${aliceOrgId}:settings`);
		expect(bobKey).toBe(`org:${bobOrgId}:settings`);
		expect(aliceKey).not.toBe(bobKey);
		await writeSettingsCache(env.SETTINGS_KV, aliceKey, {
			settings: { currency: "PKR", fiscalYearStartMonth: 7, salesThresholdPkr: 50000 },
			updatedAt: "2026-12-21T00:00:00.000Z",
			updatedBy: alice.userId,
		});
		await writeSettingsCache(env.SETTINGS_KV, bobKey, {
			settings: { currency: "USD", fiscalYearStartMonth: 1, salesThresholdPkr: 9999 },
			updatedAt: "2026-12-21T00:00:00.000Z",
			updatedBy: bob.userId,
		});
		const aliceSettings = await callTool(aliceToken, "get_company_settings", {});
		expect(aliceSettings.payload.result?.structuredContent).toMatchObject({
			companyId: aliceOrgId,
			source: "cache",
			settings: { currency: "PKR", fiscalYearStartMonth: 7, salesThresholdPkr: 50000 },
		});
		const bobSettings = await callTool(bobToken, "get_company_settings", {});
		expect(bobSettings.payload.result?.structuredContent).toMatchObject({
			companyId: bobOrgId,
			source: "cache",
			settings: { currency: "USD", fiscalYearStartMonth: 1, salesThresholdPkr: 9999 },
		});
		expect(DEFAULT_COMPANY_SETTINGS.currency).toBe("PKR");

		// Admin invites a new member; the invite link requires sign-in and the matching email.
		const charlieEmail = uniqueEmail("charlie");
		const inviteRes = await callTool(aliceToken, "invite_member", {
			email: charlieEmail,
			role: "member",
		});
		expect(inviteRes.payload.result?.isError).not.toBe(true);
		const invitation = inviteRes.payload.result?.structuredContent?.invitation as {
			id: string;
			acceptUrl: string;
			status: string;
			role: string;
		};
		expect(invitation.status).toBe("pending");
		expect(invitation.role).toBe("member");
		expect(invitation.acceptUrl).toContain("/accept-invitation?id=");

		const anonymousAccept = await exports.default.fetch(invitation.acceptUrl, {
			redirect: "manual",
		});
		expect(anonymousAccept.status).toBe(302);
		expect(anonymousAccept.headers.get("location")).toContain("/login?next=");

		const charlie = await signUpUser({
			name: "Charlie Member",
			email: charlieEmail,
			password: "Password123!",
		});
		const beforeAccept = await exports.default.fetch(invitation.acceptUrl, {
			headers: { cookie: charlie.cookie },
		});
		expect(beforeAccept.status).toBe(200);
		expect(await beforeAccept.text()).toContain("Accept invitation");

		const acceptPost = await exports.default.fetch(`${BASE_URL}/accept-invitation`, {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				origin: BASE_URL,
				cookie: charlie.cookie,
			},
			body: new URLSearchParams({ id: invitation.id }).toString(),
		});
		expect(acceptPost.status).toBe(200);
		expect(await acceptPost.text()).toContain("Invitation accepted");

		const memberRow = await env.AUTH_DB.prepare(
			"SELECT role FROM member WHERE organizationId = ? AND userId = ? LIMIT 1",
		)
			.bind(aliceOrgId, charlie.userId)
			.first<{ role: string }>();
		expect(memberRow?.role).toBe("member");

		// Charlie's new token speaks for Company A, and every admin-only tool refuses member role.
		await setActiveOrganization(charlie.cookie, aliceOrgId);
		const charlieToken = await authorizeMcpToken({
			cookie: charlie.cookie,
			clientId: registeredClientId,
			redirectUri,
		});
		const charlieCompanies = await callTool(charlieToken, "list_my_companies", {});
		expect(charlieCompanies.payload.result?.structuredContent).toMatchObject({
			activeCompanyId: aliceOrgId,
		});
		const charlieCompanyIds = (
			(charlieCompanies.payload.result?.structuredContent?.companies ?? []) as Array<{
				id: string;
			}>
		).map((c) => c.id);
		expect(charlieCompanyIds).toContain(aliceOrgId);
		expect(charlieCompanyIds).not.toContain(bobOrgId);

		for (const [tool, args] of [
			["list_company_members", {}],
			["update_company_settings", { currency: "USD" }],
			["invite_member", { email: uniqueEmail("nobody"), role: "member" }],
			["remove_member", { email: aliceEmail }],
			[
				"add_policy_document",
				{ documentId: "discounts.md", title: "Discounts", content: "1. Max 10% off." },
			],
		] as const) {
			const memberRes = await callTool(charlieToken, tool, args, 9);
			expect(memberRes.payload.result?.isError, `${tool} must refuse a member`).toBe(true);
			expect(memberRes.payload.result?.content?.[0]?.text).toContain("403");
		}

		// A signed-in user with a different email cannot accept someone else's invitation.
		const wrongEmail = uniqueEmail("eve");
		const targetEmail = uniqueEmail("target");
		const wrongInviteRes = await callTool(aliceToken, "invite_member", {
			email: targetEmail,
			role: "member",
		});
		const wrongInvitation = wrongInviteRes.payload.result?.structuredContent?.invitation as {
			id: string;
			acceptUrl: string;
		};
		const eve = await signUpUser({
			name: "Eve Other",
			email: wrongEmail,
			password: "Password123!",
		});
		const wrongGet = await exports.default.fetch(wrongInvitation.acceptUrl, {
			headers: { cookie: eve.cookie },
		});
		expect(wrongGet.status).toBe(403);
		expect(await wrongGet.text()).toContain("issued for");
		const wrongPost = await exports.default.fetch(`${BASE_URL}/accept-invitation`, {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				origin: BASE_URL,
				cookie: eve.cookie,
			},
			body: new URLSearchParams({ id: wrongInvitation.id }).toString(),
		});
		expect(wrongPost.status).toBe(403);
		const wrongMembership = await env.AUTH_DB.prepare(
			"SELECT id FROM member WHERE organizationId = ? AND userId = ? LIMIT 1",
		)
			.bind(aliceOrgId, eve.userId)
			.first<{ id: string }>();
		expect(wrongMembership).toBeNull();

		// Admin cannot remove themselves.
		const selfRemove = await callTool(aliceToken, "remove_member", { email: aliceEmail });
		expect(selfRemove.payload.result?.isError).toBe(true);
		expect(selfRemove.payload.result?.content?.[0]?.text).toContain("cannot remove themselves");

		// Admin removes Charlie; Charlie's existing token is refused on the very next request.
		const removeRes = await callTool(aliceToken, "remove_member", { email: charlieEmail });
		expect(removeRes.payload.result?.isError).not.toBe(true);
		expect(removeRes.payload.result?.structuredContent).toMatchObject({
			companyId: aliceOrgId,
			removed: { userId: charlie.userId, email: charlieEmail },
		});
		const afterRemoval = await callMcp(charlieToken, {
			jsonrpc: "2.0",
			id: 12,
			method: "tools/call",
			params: { name: "list_my_companies", arguments: {} },
		});
		expect(afterRemoval.status).toBe(403);
		const removedRow = await env.AUTH_DB.prepare(
			"SELECT id FROM member WHERE organizationId = ? AND userId = ? LIMIT 1",
		)
			.bind(aliceOrgId, charlie.userId)
			.first<{ id: string }>();
		expect(removedRow).toBeNull();

		// Demoting Alice takes away every admin-only tool on her next call.
		await env.AUTH_DB.prepare("UPDATE member SET role = 'member' WHERE userId = ?")
			.bind(alice.userId)
			.run();
		for (const [tool, args] of [
			["list_company_members", {}],
			["update_company_settings", { currency: "USD" }],
			["invite_member", { email: uniqueEmail("nobody"), role: "member" }],
			["remove_member", { email: bobEmail }],
			[
				"add_policy_document",
				{ documentId: "discounts.md", title: "Discounts", content: "1. Max 10% off." },
			],
		] as const) {
			const demotedRes = await callTool(aliceToken, tool, args, 14);
			expect(demotedRes.payload.result?.isError, `${tool} must refuse demoted admin`).toBe(true);
			expect(demotedRes.payload.result?.content?.[0]?.text).toContain("403");
		}
		await env.AUTH_DB.prepare("UPDATE member SET role = 'admin' WHERE userId = ?")
			.bind(alice.userId)
			.run();
		await env.AUTH_DB.prepare(
			"UPDATE tenants SET tier = 'shared', database_binding = 'HYPERDRIVE' WHERE org_id = ?",
		)
			.bind(bobOrgId)
			.run();
	});

	it("lets a user in two companies reconnect and switch between both without looping", async () => {
		const multiEmail = uniqueEmail("multi");
		const multiUser = await signUpUser({
			name: "Multi User",
			email: multiEmail,
			password: "Password123!",
		});
		const orgA = await firstOrganizationId(env.AUTH_DB, multiUser.userId);
		const orgB = crypto.randomUUID();
		const now = new Date().toISOString();
		await env.AUTH_DB.batch([
			env.AUTH_DB.prepare(
				"INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)",
			).bind(orgB, "Second Branch Trading", `second-${orgB.slice(0, 8)}`, now),
			env.AUTH_DB.prepare(
				"INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
			).bind(crypto.randomUUID(), orgB, multiUser.userId, "member", now),
		]);

		// Connect picking Company A -> consent saved for orgA
		const tokenA1 = await authorizeMcpToken({
			cookie: multiUser.cookie,
			clientId: registeredClientId,
			redirectUri,
			organizationId: orgA,
		});
		const resA1 = await callTool(tokenA1, "list_my_companies", {});
		expect(resA1.payload.result?.structuredContent).toMatchObject({
			activeCompanyId: orgA,
			count: 2,
		});

		// Reconnect with the same client and session, picking Company B -> /select-company opens, no loop
		const tokenB = await authorizeMcpToken({
			cookie: multiUser.cookie,
			clientId: registeredClientId,
			redirectUri,
			organizationId: orgB,
		});
		const resB = await callTool(tokenB, "list_my_companies", {});
		expect(resB.payload.result?.structuredContent).toMatchObject({
			activeCompanyId: orgB,
			count: 2,
		});

		// Reconnect a third time back to Company A -> switches cleanly without skipping /select-company
		const tokenA2 = await authorizeMcpToken({
			cookie: multiUser.cookie,
			clientId: registeredClientId,
			redirectUri,
			organizationId: orgA,
		});
		const resA2 = await callTool(tokenA2, "list_my_companies", {});
		expect(resA2.payload.result?.structuredContent).toMatchObject({
			activeCompanyId: orgA,
			count: 2,
		});
	});
});

// A compile-time guard that TenantContext keeps the fields every tool relies on.
const _typeCheck: Pick<TenantContext, "orgId" | "userId" | "role" | "tier" | "requestId"> = {
	orgId: "o",
	userId: "u",
	role: "admin",
	tier: "shared",
	requestId: "r",
};
void _typeCheck;
