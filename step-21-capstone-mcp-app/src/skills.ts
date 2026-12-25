import {
	SkillsExtension,
	skillEntry,
	type SkillSource,
} from "@modelcontextprotocol/server/ext/skills";
import reviewChecklistMd from "../skills/monthly-sales-review/references/review-checklist.md?raw";
import monthlySalesReviewMd from "../skills/monthly-sales-review/SKILL.md?raw";
import { type TenantDatabaseEnv, withTenantDatabase } from "./db.ts";
import {
	PLAYBOOK_SKILL_PATH,
	readCompanyPlaybook,
	renderCompanyPlaybookSkillMarkdown,
} from "./playbook.ts";
import { getTenantContext } from "./tenant.ts";

export {
	CompanyPlaybookSchema,
	DEFAULT_COMPANY_PLAYBOOK,
	PLAYBOOK_SKILL_PATH,
	readCompanyPlaybook,
	renderCompanyPlaybookSkillMarkdown,
	UpdateCompanyPlaybookSchema,
	upsertCompanyPlaybook,
	type CompanyPlaybook,
	type StoredCompanyPlaybook,
} from "./playbook.ts";

export const SKILLS_BASE_URI = "skill://";
export const SHARED_SKILL_PATH = "monthly-sales-review";
export const SHARED_SKILL_URI = `${SKILLS_BASE_URI}${SHARED_SKILL_PATH}/SKILL.md`;
export const SHARED_CHECKLIST_URI = `${SKILLS_BASE_URI}${SHARED_SKILL_PATH}/references/review-checklist.md`;
export const PLAYBOOK_SKILL_URI = `${SKILLS_BASE_URI}${PLAYBOOK_SKILL_PATH}/SKILL.md`;

/**
 * Every server tool named inside `skills/monthly-sales-review/SKILL.md`.
 * Tests check that each name still exists on the live server so a rename
 * cannot silently break the skill.
 */
export const SHARED_SKILL_TOOL_NAMES = [
	"get_sales_summary",
	"list_orders",
	"get_order",
	"search_sales_policy",
	"get_company_settings",
	"open_order_form",
] as const;

function makeSharedSkillFiles(): Record<string, string> {
	return {
		"SKILL.md": monthlySalesReviewMd,
		"references/review-checklist.md": reviewChecklistMd,
	};
}

/**
 * Create the MCP Skills extension (`io.modelcontextprotocol/skills`, SEP-2640)
 * using the SDK's built-in `SkillsExtension` and `skillEntry()` helpers.
 *
 * - Always uses `cacheScope: "private"` and `ttlMs: 0` so no shared cache ever
 *   returns one company's skill list or playbook to another.
 * - Resolves the company ONLY from the verified `TenantContext` (`getTenantContext()`).
 * - Computes fresh SHA-256 digests via `skillEntry()` so edits trigger client re-approval.
 */
export function createSkillsExtension(runtimeEnv: TenantDatabaseEnv): SkillsExtension {
	const loadPlaybookFiles = async (): Promise<{
		orgName: string;
		files: Record<string, string>;
		markdown: string;
	}> => {
		const tenant = getTenantContext();
		const stored = await withTenantDatabase(tenant, runtimeEnv, (client) =>
			readCompanyPlaybook(client, tenant.orgId),
		);
		const markdown = renderCompanyPlaybookSkillMarkdown(tenant.orgName, stored);
		return {
			orgName: tenant.orgName,
			files: { "SKILL.md": markdown },
			markdown,
		};
	};

	const source: SkillSource = {
		async list() {
			const shared = await skillEntry(SHARED_SKILL_PATH, makeSharedSkillFiles(), {
				baseUri: SKILLS_BASE_URI,
			});
			const { files } = await loadPlaybookFiles();
			const playbook = await skillEntry(PLAYBOOK_SKILL_PATH, files, {
				baseUri: SKILLS_BASE_URI,
			});
			return { skills: [shared, playbook] };
		},

		async get(uri) {
			if (uri === SHARED_SKILL_URI) {
				return skillEntry(SHARED_SKILL_PATH, makeSharedSkillFiles(), {
					baseUri: SKILLS_BASE_URI,
				});
			}
			if (uri === PLAYBOOK_SKILL_URI) {
				const { files } = await loadPlaybookFiles();
				return skillEntry(PLAYBOOK_SKILL_PATH, files, {
					baseUri: SKILLS_BASE_URI,
				});
			}
			// Any other URI (including another company's guessed path) fails closed.
			return undefined;
		},

		async read(uri) {
			if (uri === SHARED_SKILL_URI) {
				return { text: monthlySalesReviewMd, mimeType: "text/markdown" };
			}
			if (uri === SHARED_CHECKLIST_URI) {
				return { text: reviewChecklistMd, mimeType: "text/markdown" };
			}
			if (uri === PLAYBOOK_SKILL_URI) {
				const { markdown } = await loadPlaybookFiles();
				return { text: markdown, mimeType: "text/markdown" };
			}
			return undefined;
		},

		async listResources() {
			// Validate tenant context is present before exposing per-company resource URIs.
			getTenantContext();
			return [
				{
					uri: SHARED_SKILL_URI,
					name: "monthly-sales-review",
					title: "Monthly Sales Review Playbook (Shared)",
					mimeType: "text/markdown",
				},
				{
					uri: SHARED_CHECKLIST_URI,
					name: "review-checklist.md",
					title: "Monthly Sales Review Quality Checklist",
					mimeType: "text/markdown",
				},
				{
					uri: PLAYBOOK_SKILL_URI,
					name: "company-playbook",
					title: "Company Sales Playbook (Private)",
					mimeType: "text/markdown",
				},
			];
		},
	};

	return new SkillsExtension({
		source,
		baseUri: SKILLS_BASE_URI,
		cacheHint: { ttlMs: 0, cacheScope: "private" },
		strict: true,
	});
}
