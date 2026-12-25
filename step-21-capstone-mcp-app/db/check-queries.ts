import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const STEP_ROOT = resolve(
	dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
	"..",
);

const TENANT_TABLES = [
	"public.categories",
	"public.customers",
	"public.products",
	"public.orders",
	"public.order_items",
	"public.company_settings",
	"public.company_playbooks",
	"public.policy_documents",
	"public.policy_passages",
	"public.suppliers",
	"public.purchase_orders",
	"public.purchase_order_items",
	"public.stock_movements",
	"staging.flat_sales",
	"staging.sales_1nf",
	"staging.orders_2nf",
	"staging.products_2nf",
	"staging.order_items_2nf",
] as const;

export interface SqlQueryHit {
	line: number;
	tables: string[];
	hasOrgIdFilter: boolean;
	preview: string;
}

export interface QueryAuditResult {
	ok: boolean;
	checkedQueries: number;
	violations: SqlQueryHit[];
	usesForTenantOnly: boolean;
	directClientImportsInSrc: string[];
}

function lineNumberAt(text: string, index: number): number {
	return text.slice(0, index).split(/\r?\n/).length;
}

function findReferencedTenantTables(sql: string): string[] {
	const found: string[] = [];
	for (const table of TENANT_TABLES) {
		const escaped = table.replace(".", "\\.");
		if (new RegExp(`\\b${escaped}\\b`, "i").test(sql)) {
			found.push(table);
		}
	}
	return found;
}

function stripSqlComments(sql: string): string {
	return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--[^\r\n]*/g, " ");
}

function hasExplicitOrgIdGuard(sql: string): boolean {
	const cleaned = stripSqlComments(sql);
	// Read/update/delete queries must filter org_id against a bound parameter ($1, $2, ...),
	// not merely join two tables with `cu.org_id = o.org_id`.
	if (/\b(?:\w+\.)?org_id\s*=\s*\$\d+/i.test(cleaned)) {
		return true;
	}
	// INSERT statements must include org_id in the inserted column list.
	if (/^\s*INSERT\s+INTO\b[\s\S]*?\([^)]*\borg_id\b[^)]*\)/i.test(cleaned)) {
		return true;
	}
	return false;
}

/**
 * Audit every SQL template literal in `src/sales.ts` and `src/settings.ts`, and verify
 * `src/index.ts` routes all Postgres access through `withTenantDatabase` instead of
 * creating `pg.Client` directly.
 *
 * This catches Bug 3 (a business query that omits `org_id` in its `WHERE` clause):
 * a live Data Matrix test running under `app_connector` + RLS cannot detect a missing
 * `WHERE org_id` clause because RLS still hides other tenants' rows, whereas this audit
 * inspects the query text itself and fails immediately.
 */
export function checkBusinessQueries(
	salesSource = readFileSync(resolve(STEP_ROOT, "src", "sales.ts"), "utf8"),
	indexSource = readFileSync(resolve(STEP_ROOT, "src", "index.ts"), "utf8"),
	settingsSource = readFileSync(resolve(STEP_ROOT, "src", "settings.ts"), "utf8"),
	retrievalSource = readFileSync(resolve(STEP_ROOT, "src", "retrieval.ts"), "utf8"),
	skillsSource = readFileSync(resolve(STEP_ROOT, "src", "skills.ts"), "utf8"),
	playbookSource = readFileSync(resolve(STEP_ROOT, "src", "playbook.ts"), "utf8"),
	inventorySource = readFileSync(resolve(STEP_ROOT, "src", "inventory.ts"), "utf8"),
): QueryAuditResult {
	const violations: SqlQueryHit[] = [];
	let checkedQueries = 0;
	const sources = [
		{ label: "src/sales.ts", source: salesSource },
		{ label: "src/settings.ts", source: settingsSource },
		{ label: "src/retrieval.ts", source: retrievalSource },
		{ label: "src/skills.ts", source: skillsSource },
		{ label: "src/playbook.ts", source: playbookSource },
		{ label: "src/inventory.ts", source: inventorySource },
	];

	for (const { source } of sources) {
		const queryCallRegex = /\.query(?:<[^>]*>)?\s*\(\s*`([\s\S]*?)`/g;
		for (const match of source.matchAll(queryCallRegex)) {
			const sql = match[1] ?? "";
			const tables = findReferencedTenantTables(sql);
			if (tables.length === 0) {
				continue;
			}
			checkedQueries += 1;
			const hasOrgIdFilter = hasExplicitOrgIdGuard(sql);
			if (!hasOrgIdFilter) {
				violations.push({
					line: lineNumberAt(source, match.index ?? 0),
					tables,
					hasOrgIdFilter,
					preview: sql.replace(/\s+/g, " ").trim().slice(0, 140),
				});
			}
		}

		// Single-line string queries passed to client.query("...")
		const singleLineRegex = /\.query(?:<[^>]*>)?\s*\(\s*"([^"]+)"/g;
		for (const match of source.matchAll(singleLineRegex)) {
			const sql = match[1] ?? "";
			const tables = findReferencedTenantTables(sql);
			if (tables.length === 0) {
				continue;
			}
			checkedQueries += 1;
			const hasOrgIdFilter = hasExplicitOrgIdGuard(sql);
			if (!hasOrgIdFilter) {
				violations.push({
					line: lineNumberAt(source, match.index ?? 0),
					tables,
					hasOrgIdFilter,
					preview: sql.replace(/\s+/g, " ").trim().slice(0, 140),
				});
			}
		}
	}

	const directPgImport = /\bfrom\s+["']pg["']/.test(indexSource);
	const usesForTenantOnly =
		!directPgImport &&
		indexSource.includes("withTenantDatabase(") &&
		!/\bnew\s+Client\b/.test(indexSource);

	const directClientImportsInSrc: string[] = [];
	if (directPgImport) {
		directClientImportsInSrc.push("src/index.ts");
	}

	return {
		ok: checkedQueries > 0 && violations.length === 0 && usesForTenantOnly,
		checkedQueries,
		violations,
		usesForTenantOnly,
		directClientImportsInSrc,
	};
}

/**
 * Prove that planting Bug 3 (removing `org_id = $1` from a business query) makes
 * `checkBusinessQueries` fail even though PostgreSQL RLS would still hide cross-tenant rows.
 */
export function verifyPlantedMissingOrgIdBugIsCaught(
	salesSource = readFileSync(resolve(STEP_ROOT, "src", "sales.ts"), "utf8"),
	indexSource = readFileSync(resolve(STEP_ROOT, "src", "index.ts"), "utf8"),
): QueryAuditResult {
	const planted = salesSource.replace(
		"WHERE o.org_id = $1 AND o.order_id = $2",
		"WHERE o.order_id = $2 -- PLANTED BUG: missing org_id filter",
	);
	assert.notEqual(
		planted,
		salesSource,
		"Expected target WHERE o.org_id = $1 AND o.order_id = $2 in src/sales.ts",
	);
	const result = checkBusinessQueries(planted, indexSource);
	assert.equal(result.ok, false, "Planted missing-org_id bug MUST fail checkBusinessQueries");
	assert.ok(result.violations.length >= 1, "Expected at least one flagged query violation");
	return result;
}

function main(): void {
	const plantBug = process.argv.includes("--plant-bug");
	if (plantBug) {
		const bugResult = verifyPlantedMissingOrgIdBugIsCaught();
		console.error(
			`Planted Bug 3 caught! Violations (${bugResult.violations.length}):`,
			bugResult.violations,
		);
		process.exit(1);
	}

	const audit = checkBusinessQueries();
	if (!audit.ok) {
		console.error("Business query tenant-filter audit FAILED:", audit);
		process.exit(1);
	}

	const plantedCheck = verifyPlantedMissingOrgIdBugIsCaught();
	console.log(
		`Query audit passed: ${audit.checkedQueries} tenant SQL queries verified for explicit org_id guards; ` +
			`tenant-router-only routing verified; planted missing-org_id check caught ${plantedCheck.violations.length} violation(s).`,
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main();
}
