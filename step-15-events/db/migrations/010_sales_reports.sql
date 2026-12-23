-- Step 13: Durable sales reports via Cloudflare Workflows
-- Stores generated and published year-end sales reports with RLS.

CREATE TABLE IF NOT EXISTS sales_reports (
    run_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    started_by_user_id TEXT NOT NULL,
    year INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running', 'awaiting_approval', 'published', 'refused', 'failed')),
    current_step TEXT NOT NULL,
    total_orders INTEGER NOT NULL DEFAULT 0,
    total_units INTEGER NOT NULL DEFAULT 0,
    total_revenue_pkr BIGINT NOT NULL DEFAULT 0,
    summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    approved_by_user_id TEXT,
    refused_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sales_reports_org_created
    ON sales_reports (org_id, created_at DESC);

ALTER TABLE sales_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_reports FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sales_reports_org_isolation ON sales_reports;
CREATE POLICY sales_reports_org_isolation ON sales_reports
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
        GRANT SELECT, INSERT, UPDATE ON sales_reports TO app_connector;
    END IF;
END $$;
