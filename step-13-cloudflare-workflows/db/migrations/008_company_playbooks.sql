-- Step 10 — Migration 008: per-company playbook data for the `company-playbook` MCP Skill.
-- Every tenant database (shared and dedicated) gets this same migration.
-- Admin-written fields are stored strictly as bounded plain data and rendered into the
-- skill inside a fixed quoted-data block, never as instructions to the model.

CREATE TABLE IF NOT EXISTS public.company_playbooks (
	org_id TEXT PRIMARY KEY,
	monthly_revenue_target_pkr NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (monthly_revenue_target_pkr >= 0),
	product_terms TEXT NOT NULL DEFAULT '' CHECK (length(product_terms) <= 600),
	sign_off_steps TEXT NOT NULL DEFAULT '' CHECK (length(sign_off_steps) <= 600),
	updated_by TEXT NOT NULL,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.company_playbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_playbooks FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.company_playbooks;
CREATE POLICY tenant_isolation ON public.company_playbooks AS PERMISSIVE FOR ALL
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

REVOKE ALL ON public.company_playbooks FROM PUBLIC, app_connector;
GRANT SELECT, INSERT, UPDATE ON public.company_playbooks TO app_connector;

REVOKE TRUNCATE ON public.company_playbooks FROM PUBLIC, app_connector;
DROP TRIGGER IF EXISTS trg_block_truncate_public_company_playbooks ON public.company_playbooks;
CREATE TRIGGER trg_block_truncate_public_company_playbooks
	BEFORE TRUNCATE ON public.company_playbooks
	FOR EACH STATEMENT EXECUTE FUNCTION public.block_truncate();
