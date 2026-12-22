import type { Client } from "pg";
import { z } from "zod";
import { tenantKey, type TenantContext } from "./tenant.ts";

export const CompanySettingsSchema = z.object({
	currency: z
		.string()
		.trim()
		.toUpperCase()
		.regex(/^[A-Z]{3}$/, "Use a 3-letter ISO currency code such as PKR or USD."),
	fiscalYearStartMonth: z
		.number()
		.int()
		.min(1)
		.max(12)
		.describe("Month number the fiscal year starts in (1 = January, 12 = December)."),
	salesThresholdPkr: z
		.number()
		.min(0)
		.max(1_000_000_000_000)
		.describe("Sales threshold in PKR used for approval or alert rules."),
});

export type CompanySettings = z.infer<typeof CompanySettingsSchema>;

export const UpdateCompanySettingsSchema = CompanySettingsSchema.partial().refine(
	(value) => Object.keys(value).length > 0,
	"Provide at least one setting to update: currency, fiscalYearStartMonth, or salesThresholdPkr.",
);

export const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
	currency: "PKR",
	fiscalYearStartMonth: 7,
	salesThresholdPkr: 0,
};

export interface StoredCompanySettings {
	settings: CompanySettings;
	updatedAt: string | null;
	updatedBy: string | null;
}

export const SETTINGS_CACHE_TTL_SECONDS = 300;

export function settingsCacheKey(ctx: Pick<TenantContext, "orgId">): string {
	return tenantKey(ctx, "settings");
}

/**
 * Read one company's settings row. RLS also protects the table; the explicit
 * `org_id = $1` guard keeps the query safe if a policy ever changes.
 */
export async function readCompanySettings(
	client: Client,
	orgId: string,
): Promise<StoredCompanySettings | null> {
	const result = await client.query<{
		currency: string;
		fiscal_year_start_month: number;
		sales_threshold_pkr: string | number;
		updated_at: Date | string;
		updated_by: string;
	}>(
		`SELECT currency, fiscal_year_start_month, sales_threshold_pkr::float8 AS sales_threshold_pkr,
		        updated_at, updated_by
		 FROM public.company_settings
		 WHERE org_id = $1
		 LIMIT 1`,
		[orgId],
	);
	const row = result.rows[0];
	if (!row) {
		return null;
	}

	const updatedAt =
		row.updated_at instanceof Date
			? row.updated_at.toISOString()
			: new Date(row.updated_at).toISOString();

	return {
		settings: CompanySettingsSchema.parse({
			currency: row.currency,
			fiscalYearStartMonth: Number(row.fiscal_year_start_month),
			salesThresholdPkr: Number(row.sales_threshold_pkr),
		}),
		updatedAt,
		updatedBy: row.updated_by,
	};
}

/**
 * Merge a partial update onto the current row (or defaults) and upsert it inside
 * the caller's tenant transaction. The row keeps `org_id` from the verified token.
 */
export async function upsertCompanySettings(
	client: Client,
	orgId: string,
	patch: Partial<CompanySettings>,
	updatedBy: string,
): Promise<StoredCompanySettings> {
	const existing = await readCompanySettings(client, orgId);
	const merged = CompanySettingsSchema.parse({
		...(existing?.settings ?? DEFAULT_COMPANY_SETTINGS),
		...patch,
	});

	const result = await client.query<{
		currency: string;
		fiscal_year_start_month: number;
		sales_threshold_pkr: string | number;
		updated_at: Date | string;
		updated_by: string;
	}>(
		`INSERT INTO public.company_settings
			(org_id, currency, fiscal_year_start_month, sales_threshold_pkr, updated_by, updated_at)
		 VALUES ($1, $2, $3, $4, $5, now())
		 ON CONFLICT (org_id) DO UPDATE SET
			currency = EXCLUDED.currency,
			fiscal_year_start_month = EXCLUDED.fiscal_year_start_month,
			sales_threshold_pkr = EXCLUDED.sales_threshold_pkr,
			updated_by = EXCLUDED.updated_by,
			updated_at = now()
		 RETURNING currency, fiscal_year_start_month, sales_threshold_pkr::float8 AS sales_threshold_pkr,
		           updated_at, updated_by`,
		[orgId, merged.currency, merged.fiscalYearStartMonth, merged.salesThresholdPkr, updatedBy],
	);

	const row = result.rows[0];
	const updatedAt =
		row?.updated_at instanceof Date
			? row.updated_at.toISOString()
			: new Date(row?.updated_at ?? Date.now()).toISOString();

	return {
		settings: merged,
		updatedAt,
		updatedBy: row?.updated_by ?? updatedBy,
	};
}

export async function readSettingsCache(
	kv: KVNamespace | undefined,
	key: string,
): Promise<StoredCompanySettings | null> {
	if (!kv) return null;
	const raw = await kv.get(key);
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as {
			settings?: unknown;
			updatedAt?: unknown;
			updatedBy?: unknown;
		};
		const settings = CompanySettingsSchema.safeParse(parsed.settings);
		if (!settings.success) return null;
		return {
			settings: settings.data,
			updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
			updatedBy: typeof parsed.updatedBy === "string" ? parsed.updatedBy : null,
		};
	} catch {
		return null;
	}
}

export async function writeSettingsCache(
	kv: KVNamespace | undefined,
	key: string,
	value: StoredCompanySettings,
): Promise<void> {
	if (!kv) return;
	await kv.put(key, JSON.stringify(value), { expirationTtl: SETTINGS_CACHE_TTL_SECONDS });
}

export async function clearSettingsCache(kv: KVNamespace | undefined, key: string): Promise<void> {
	if (!kv) return;
	await kv.delete(key);
}
