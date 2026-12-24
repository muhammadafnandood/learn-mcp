import { getOrgAdapter } from "better-auth/plugins/organization";
import { z } from "zod";
import type { createAuth } from "./auth.ts";
import { isAdminRole } from "./tenant.ts";

type StockroomAuth = ReturnType<typeof createAuth>;

export class ForbiddenError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ForbiddenError";
	}
}

const EmailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const InviteMemberInputSchema = z.object({
	email: EmailSchema.describe("Email address of the colleague to invite."),
	role: z
		.enum(["member", "admin"])
		.default("member")
		.describe("Role the invitee gets once they accept: 'member' (default) or 'admin'."),
});

export const RemoveMemberInputSchema = z.object({
	email: EmailSchema.describe("Email address of the member to remove from this company."),
});

export type InviteMemberInput = z.infer<typeof InviteMemberInputSchema>;
export type RemoveMemberInput = z.infer<typeof RemoveMemberInputSchema>;

export interface MyCompany {
	id: string;
	name: string;
	role: string;
	tier: string;
	active: boolean;
}

/** Companies the signed-in user belongs to, with their live role and tier. */
export async function listMyCompanies(
	db: D1Database,
	userId: string,
	activeOrgId: string,
): Promise<MyCompany[]> {
	const result = await db
		.prepare(
			`SELECT o.id AS id, o.name AS name, m.role AS role,
			        COALESCE(t.tier, 'shared') AS tier
			 FROM member m
			 INNER JOIN organization o ON o.id = m.organizationId
			 LEFT JOIN tenants t ON t.org_id = o.id
			 WHERE m.userId = ?
			 ORDER BY m.createdAt ASC`,
		)
		.bind(userId)
		.all<{ id: string; name: string; role: string; tier: string }>();

	return (result.results ?? []).map((row) => ({
		id: row.id,
		name: row.name,
		role: row.role,
		tier: row.tier,
		active: row.id === activeOrgId,
	}));
}

function assertAdmin(role: string, action: string): void {
	if (!isAdminRole(role)) {
		throw new ForbiddenError(
			`403 Forbidden: role "${role}" cannot ${action}. Only company admins can do this.`,
		);
	}
}

export interface CreatedInvitation {
	id: string;
	organizationId: string;
	organizationName: string;
	email: string;
	role: string;
	status: string;
	expiresAt: string;
	acceptUrl: string;
}

/**
 * Write an invitation through Better Auth's organization adapter. The plugin's HTTP
 * endpoint wants a browser session, while MCP tools carry an OAuth token, so we check
 * the caller's admin role ourselves before calling the adapter directly.
 * The invitee accepts on the signed-in `/accept-invitation` page, which calls the
 * plugin's own `acceptInvitation` (it checks the signed-in email matches).
 */
export async function createCompanyInvitation(
	db: D1Database,
	auth: StockroomAuth,
	input: {
		orgId: string;
		inviterId: string;
		actorRole: string;
		email: string;
		role: "member" | "admin";
		origin: string;
	},
): Promise<CreatedInvitation> {
	assertAdmin(input.actorRole, "invite members");

	const email = input.email.trim().toLowerCase();

	const org = await db
		.prepare("SELECT name FROM organization WHERE id = ? LIMIT 1")
		.bind(input.orgId)
		.first<{ name: string }>();
	if (!org) {
		throw new ForbiddenError("403 Forbidden: your company workspace was not found.");
	}

	const inviter = await db
		.prepare(
			`SELECT id, name, email, emailVerified, image, createdAt, updatedAt
			 FROM user WHERE id = ? LIMIT 1`,
		)
		.bind(input.inviterId)
		.first<{
			id: string;
			name: string;
			email: string;
			emailVerified: boolean;
			image: string | null;
			createdAt: string;
			updatedAt: string;
		}>();
	if (!inviter) {
		throw new ForbiddenError("403 Forbidden: your user account was not found.");
	}

	const existingMember = await db
		.prepare(
			`SELECT m.userId AS userId
			 FROM member m
			 INNER JOIN user u ON u.id = m.userId
			 WHERE m.organizationId = ? AND lower(u.email) = lower(?)
			 LIMIT 1`,
		)
		.bind(input.orgId, email)
		.first<{ userId: string }>();
	if (existingMember) {
		throw new ForbiddenError(
			"409 Conflict: that email address is already a member of this company.",
		);
	}

	// Only one live invitation per email and company; older pending ones are canceled.
	await db
		.prepare(
			`UPDATE invitation SET status = 'canceled'
			 WHERE organizationId = ? AND lower(email) = lower(?) AND status = 'pending'`,
		)
		.bind(input.orgId, email)
		.run();

	const authContext = await auth.$context;
	// `satisfies BetterAuthOptions` narrows `options` while `DBAdapter<O>` is invariant on `O`.
	const orgAdapter = getOrgAdapter(authContext as unknown as Parameters<typeof getOrgAdapter>[0]);
	const created = await orgAdapter.createInvitation({
		invitation: {
			email,
			role: input.role,
			organizationId: input.orgId,
			teamIds: [],
		},
		user: {
			...inviter,
			emailVerified: Boolean(inviter.emailVerified),
			image: inviter.image ?? undefined,
			createdAt: new Date(inviter.createdAt),
			updatedAt: new Date(inviter.updatedAt),
		},
	});

	const id = String(created.id);
	const expiresAt = new Date(created.expiresAt).toISOString();
	const origin = input.origin.replace(/\/+$/, "");
	return {
		id,
		organizationId: input.orgId,
		organizationName: org.name,
		email,
		role: input.role,
		status: "pending",
		expiresAt,
		acceptUrl: `${origin}/accept-invitation?id=${encodeURIComponent(id)}`,
	};
}

export interface InvitationView {
	id: string;
	organizationId: string;
	organizationName: string;
	email: string;
	role: string;
	status: string;
	expiresAt: string;
	createdAt: string;
	inviterName: string | null;
	expired: boolean;
}

export async function getInvitationView(
	db: D1Database,
	invitationId: string,
): Promise<InvitationView | null> {
	const row = await db
		.prepare(
			`SELECT i.id AS id, i.organizationId AS organizationId, o.name AS organizationName,
			        i.email AS email, i.role AS role, i.status AS status,
			        i.expiresAt AS expiresAt, i.createdAt AS createdAt,
			        u.name AS inviterName
			 FROM invitation i
			 INNER JOIN organization o ON o.id = i.organizationId
			 LEFT JOIN user u ON u.id = i.inviterId
			 WHERE i.id = ?
			 LIMIT 1`,
		)
		.bind(invitationId)
		.first<{
			id: string;
			organizationId: string;
			organizationName: string;
			email: string;
			role: string | null;
			status: string;
			expiresAt: string;
			createdAt: string;
			inviterName: string | null;
		}>();

	if (!row) return null;
	const expiresAt = new Date(row.expiresAt);
	return {
		id: row.id,
		organizationId: row.organizationId,
		organizationName: row.organizationName,
		email: row.email,
		role: row.role ?? "member",
		status: row.status,
		expiresAt: row.expiresAt,
		createdAt: row.createdAt,
		inviterName: row.inviterName,
		expired: Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now(),
	};
}

export interface RemovedMember {
	userId: string;
	email: string;
	removedSessions: number;
}

/**
 * Remove a member from the caller's company. The membership row is the source of
 * truth: the next MCP request re-checks it and gets a 403 even if the OAuth token
 * has not expired yet. Sessions are deleted too so browser pages stop working.
 */
export async function removeCompanyMember(
	db: D1Database,
	input: {
		orgId: string;
		actorUserId: string;
		actorRole: string;
		email: string;
	},
): Promise<RemovedMember> {
	assertAdmin(input.actorRole, "remove members");

	const email = input.email.trim().toLowerCase();
	const target = await db
		.prepare(
			`SELECT m.id AS memberId, m.userId AS userId, m.role AS role, u.email AS email
			 FROM member m
			 INNER JOIN user u ON u.id = m.userId
			 WHERE m.organizationId = ? AND lower(u.email) = lower(?)
			 LIMIT 1`,
		)
		.bind(input.orgId, email)
		.first<{ memberId: string; userId: string; role: string; email: string }>();

	if (!target) {
		throw new ForbiddenError("404 Not Found: no member with that email belongs to this company.");
	}
	if (target.userId === input.actorUserId) {
		throw new ForbiddenError(
			"400 Bad Request: admins cannot remove themselves. Ask another admin to remove you.",
		);
	}

	if (isAdminRole(target.role)) {
		const otherAdmins = await db
			.prepare(
				`SELECT COUNT(*) AS cnt FROM member
				 WHERE organizationId = ? AND role IN ('admin', 'owner') AND userId <> ?`,
			)
			.bind(input.orgId, target.userId)
			.first<{ cnt: number }>();
		if (Number(otherAdmins?.cnt ?? 0) === 0) {
			throw new ForbiddenError("400 Bad Request: a company must keep at least one admin.");
		}
	}

	const sessions = await db
		.prepare("SELECT id FROM session WHERE userId = ?")
		.bind(target.userId)
		.all<{ id: string }>();
	const sessionIds = (sessions.results ?? []).map((s) => s.id);

	const statements = [
		db.prepare("DELETE FROM member WHERE id = ?").bind(target.memberId),
		db.prepare("DELETE FROM session WHERE userId = ?").bind(target.userId),
	];
	await db.batch(statements);

	return {
		userId: target.userId,
		email: target.email,
		removedSessions: sessionIds.length,
	};
}
