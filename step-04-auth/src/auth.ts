import { cimd } from "@better-auth/cimd";
import { mcp, requireMcpAuth } from "@better-auth/mcp";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { createCimdFetcher } from "./cimd-fetch.ts";

export interface AuthContextInfo {
	userId: string;
	email: string | null;
	orgId: string;
	orgName: string;
	role: string;
	scopes: string[];
}

export interface AuthEnv {
	AUTH_DB: D1Database;
	BETTER_AUTH_SECRET: string;
	BETTER_AUTH_URL?: string;
}

const DEFAULT_SCOPES = ["openid", "profile", "email", "offline_access"];

function slugifyOrgName(input: string): string {
	const cleaned = input
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 32);
	return cleaned || "workspace";
}

async function ensurePersonalOrganization(
	db: D1Database,
	user: { id: string; name?: string | null; email: string },
): Promise<string> {
	const existing = await db
		.prepare("SELECT organizationId FROM member WHERE userId = ? ORDER BY createdAt ASC LIMIT 1")
		.bind(user.id)
		.first<{ organizationId: string }>();

	if (existing?.organizationId) {
		return existing.organizationId;
	}

	const orgId = crypto.randomUUID();
	const memberId = crypto.randomUUID();
	const now = new Date().toISOString();
	const displayBase = (user.name?.trim() || user.email.split("@")[0] || "Personal").slice(0, 48);
	const orgName = `${displayBase}'s Workspace`;
	const slug = `${slugifyOrgName(displayBase)}-${orgId.slice(0, 8)}`;

	await db.batch([
		db
			.prepare("INSERT INTO organization (id, name, slug, createdAt) VALUES (?, ?, ?, ?)")
			.bind(orgId, orgName, slug, now),
		db
			.prepare(
				"INSERT INTO member (id, organizationId, userId, role, createdAt) VALUES (?, ?, ?, ?, ?)",
			)
			.bind(memberId, orgId, user.id, "admin", now),
	]);

	return orgId;
}

async function getPrimaryOrganizationId(db: D1Database, userId: string): Promise<string | null> {
	const row = await db
		.prepare("SELECT organizationId FROM member WHERE userId = ? ORDER BY createdAt ASC LIMIT 1")
		.bind(userId)
		.first<{ organizationId: string }>();
	return row?.organizationId ?? null;
}

/**
 * Shared Better Auth plugin list, also imported by `auth.cli.ts` so
 * `npx auth generate` emits the exact D1 schema for these plugins.
 */
export function buildAuthPlugins(resourceUrl: string) {
	return [
		// Issue asymmetric JWTs and publish /api/auth/jwks; disable the session-cookie
		// JWT header so session cookies cannot be confused with OAuth bearer tokens.
		jwt({
			disableSettingJwtHeader: true,
		}),
		// Every user belongs to an organization (tenant) with a role (admin or member).
		organization({
			creatorRole: "admin",
		}),
		// Act as the OAuth 2.1 / OIDC authorization server for this MCP server.
		// Clients identify primarily via CIMD, with DCR enabled as a spec fallback.
		mcp({
			loginPage: "/login",
			consentPage: "/consent",
			resource: resourceUrl,
			scopes: DEFAULT_SCOPES,
			allowDynamicClientRegistration: true,
			allowUnauthenticatedClientRegistration: true,
			clientRegistrationDefaultApplicationType: "infer",
			advertisedMetadata: {
				scopes_supported: DEFAULT_SCOPES,
				claims_supported: ["sub", "iss", "aud", "exp", "iat", "sid", "scope", "azp", "org_id"],
			},
		}),
		// Fetch Client ID Metadata Documents (e.g. ChatGPT / Claude) with Workers fetch()
		// enforcing HTTPS, public-routable hosts, and strict redirect refusal.
		cimd({
			fetchClientMetadataResource: createCimdFetcher(),
			metadataProfile: "mcp-2026-07-28",
		}),
	];
}

export function resolveOrigin(request: Request, configuredBaseUrl?: string): string {
	const requestUrl = new URL(request.url);
	if (configuredBaseUrl?.trim()) {
		try {
			const parsed = new URL(configuredBaseUrl.trim());
			// In Vitest/local test calls to synthetic example.com, follow the request origin;
			// otherwise respect BETTER_AUTH_URL if it matches or is configured for this deployment.
			if (requestUrl.hostname !== "example.com" && parsed.host === requestUrl.host) {
				return parsed.origin;
			}
		} catch {
			// Fall back to request origin below if BETTER_AUTH_URL is malformed.
		}
	}
	return requestUrl.origin;
}

export function createAuth(env: AuthEnv, origin: string) {
	const resourceUrl = `${origin}/mcp`;

	const options = {
		appName: "Stockroom MCP Notes",
		baseURL: origin,
		basePath: "/api/auth",
		secret: env.BETTER_AUTH_SECRET,
		database: env.AUTH_DB,
		disabledPaths: ["/token"],
		emailAndPassword: {
			enabled: true,
		},
		trustedOrigins: [origin],
		advanced: {
			database: {
				generateId: "uuid",
			},
		},
		databaseHooks: {
			user: {
				create: {
					after: async (user) => {
						await ensurePersonalOrganization(env.AUTH_DB, {
							id: user.id,
							name: user.name,
							email: user.email,
						});
					},
				},
			},
			session: {
				create: {
					before: async (session) => {
						if (session.activeOrganizationId) {
							return;
						}
						let orgId = await getPrimaryOrganizationId(env.AUTH_DB, session.userId);
						if (!orgId) {
							// During sign-up, Better Auth may create the session before queued
							// user.create.after hooks flush, so ensure the personal workspace now.
							const userRow = await env.AUTH_DB.prepare(
								"SELECT id, name, email FROM user WHERE id = ? LIMIT 1",
							)
								.bind(session.userId)
								.first<{ id: string; name: string | null; email: string }>();
							if (userRow) {
								orgId = await ensurePersonalOrganization(env.AUTH_DB, userRow);
							}
						}
						if (!orgId) {
							return;
						}
						return {
							data: {
								...session,
								activeOrganizationId: orgId,
							},
						};
					},
				},
			},
		},
		plugins: [
			jwt({
				disableSettingJwtHeader: true,
			}),
			organization({
				creatorRole: "admin",
			}),
			mcp({
				loginPage: "/login",
				consentPage: "/consent",
				resource: resourceUrl,
				scopes: DEFAULT_SCOPES,
				allowDynamicClientRegistration: true,
				allowUnauthenticatedClientRegistration: true,
				clientRegistrationDefaultApplicationType: "infer",
				advertisedMetadata: {
					scopes_supported: DEFAULT_SCOPES,
					claims_supported: ["sub", "iss", "aud", "exp", "iat", "sid", "scope", "azp", "org_id"],
				},
				postLogin: {
					// Keep consentReferenceId active while letting /consent handle org selection
					// directly (using postLogin.shouldRedirect -> /consent would omit ba_pl).
					page: "/consent",
					shouldRedirect: async () => false,
					consentReferenceId: async ({ session, user }) => {
						if (typeof session.activeOrganizationId === "string" && session.activeOrganizationId) {
							return session.activeOrganizationId;
						}
						return (await getPrimaryOrganizationId(env.AUTH_DB, user.id)) ?? undefined;
					},
				},
				customAccessTokenClaims: async ({ user, referenceId }) => {
					if (!user?.id) {
						return {};
					}
					const orgId = referenceId || (await getPrimaryOrganizationId(env.AUTH_DB, user.id));
					return orgId ? { org_id: orgId } : {};
				},
			}),
			cimd({
				fetchClientMetadataResource: createCimdFetcher(),
				metadataProfile: "mcp-2026-07-28",
			}),
		],
	} satisfies BetterAuthOptions;

	return betterAuth(options);
}

/**
 * Look up the caller's live membership and role in D1 on every request,
 * using only the user ID and company ID verified from the OAuth access token.
 */
export async function resolveVerifiedCaller(
	db: D1Database,
	claims: Record<string, unknown>,
): Promise<AuthContextInfo | null> {
	const userId = typeof claims.sub === "string" ? claims.sub : "";
	if (!userId) {
		return null;
	}

	const tokenOrgId = typeof claims.org_id === "string" ? claims.org_id : "";

	const membership = tokenOrgId
		? await db
				.prepare(
					`SELECT m.organizationId AS orgId, m.role AS role, o.name AS orgName, u.email AS email
					 FROM member m
					 INNER JOIN organization o ON o.id = m.organizationId
					 INNER JOIN user u ON u.id = m.userId
					 WHERE m.userId = ? AND m.organizationId = ?
					 LIMIT 1`,
				)
				.bind(userId, tokenOrgId)
				.first<{ orgId: string; role: string; orgName: string; email: string | null }>()
		: await db
				.prepare(
					`SELECT m.organizationId AS orgId, m.role AS role, o.name AS orgName, u.email AS email
					 FROM member m
					 INNER JOIN organization o ON o.id = m.organizationId
					 INNER JOIN user u ON u.id = m.userId
					 WHERE m.userId = ?
					 ORDER BY m.createdAt ASC
					 LIMIT 1`,
				)
				.bind(userId)
				.first<{ orgId: string; role: string; orgName: string; email: string | null }>();

	if (!membership) {
		return null;
	}

	const rawScope = typeof claims.scope === "string" ? claims.scope : "";
	const scopes = rawScope
		.split(/\s+/)
		.map((s) => s.trim())
		.filter(Boolean);

	return {
		userId,
		email: membership.email,
		orgId: membership.orgId,
		orgName: membership.orgName,
		role: membership.role,
		scopes,
	};
}

export async function listCompanyMembers(
	db: D1Database,
	orgId: string,
): Promise<Array<{ userId: string; name: string; email: string; role: string; joinedAt: string }>> {
	const result = await db
		.prepare(
			`SELECT u.id AS userId, u.name AS name, u.email AS email, m.role AS role, m.createdAt AS joinedAt
			 FROM member m
			 INNER JOIN user u ON u.id = m.userId
			 WHERE m.organizationId = ?
			 ORDER BY m.createdAt ASC`,
		)
		.bind(orgId)
		.all<{ userId: string; name: string; email: string; role: string; joinedAt: string }>();

	return result.results ?? [];
}

export { requireMcpAuth };
