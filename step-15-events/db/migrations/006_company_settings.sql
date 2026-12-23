-- Step 07 — Migration 006: per-company settings with forced Row-Level Security.
-- Every tenant database (shared and dedicated) gets this same migration.
-- Settings are business rows, so they carry org_id and are guarded by RLS exactly
-- like the sales tables: fail closed when app.tenant_id is unset.

CREATE TABLE IF NOT EXISTS public.company_settings (
	org_id TEXT PRIMARY KEY,
	currency TEXT NOT NULL DEFAULT 'PKR' CHECK (currency ~ '^[A-Z]{3}$'),
	fiscal_year_start_month INTEGER NOT NULL DEFAULT 7 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
	sales_threshold_pkr NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (sales_threshold_pkr >= 0),
	updated_by TEXT NOT NULL,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.company_settings;
CREATE POLICY tenant_isolation ON public.company_settings AS PERMISSIVE FOR ALL
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

REVOKE ALL ON public.company_settings FROM PUBLIC, app_connector;
GRANT SELECT, INSERT, UPDATE ON public.company_settings TO app_connector;

-- TRUNCATE bypasses RLS, so block it for both roles and add a trigger guard.
REVOKE TRUNCATE ON public.company_settings FROM PUBLIC, app_connector;
DROP TRIGGER IF EXISTS trg_block_truncate_public_company_settings ON public.company_settings;
CREATE TRIGGER trg_block_truncate_public_company_settings
	BEFORE TRUNCATE ON public.company_settings
	FOR EACH STATEMENT EXECUTE FUNCTION public.block_truncate();
