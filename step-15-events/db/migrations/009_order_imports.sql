-- Step 12: Background order imports via Cloudflare Queues
-- Tracks import jobs, per-row failures, and idempotency keys on orders.

CREATE TABLE IF NOT EXISTS imports (
    import_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    started_by_user_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'completed', 'completed_with_errors', 'refused', 'failed')),
    total_rows INTEGER NOT NULL CHECK (total_rows >= 0),
    rows_done INTEGER NOT NULL DEFAULT 0 CHECK (rows_done >= 0),
    rows_failed INTEGER NOT NULL DEFAULT 0 CHECK (rows_failed >= 0),
    refused_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_imports_org_user_created
    ON imports (org_id, started_by_user_id, created_at DESC);

ALTER TABLE imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE imports FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS imports_org_isolation ON imports;
CREATE POLICY imports_org_isolation ON imports
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE TABLE IF NOT EXISTS import_row_errors (
    import_id TEXT NOT NULL REFERENCES imports(import_id) ON DELETE CASCADE,
    org_id TEXT NOT NULL,
    row_number INTEGER NOT NULL CHECK (row_number >= 1),
    reason TEXT NOT NULL,
    raw_row TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (import_id, row_number)
);

CREATE INDEX IF NOT EXISTS idx_import_row_errors_org
    ON import_row_errors (org_id, import_id, row_number);

ALTER TABLE import_row_errors ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_row_errors FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS import_row_errors_org_isolation ON import_row_errors;
CREATE POLICY import_row_errors_org_isolation ON import_row_errors
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS import_id TEXT,
    ADD COLUMN IF NOT EXISTS import_row_number INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_org_import_row
    ON orders (org_id, import_id, import_row_number)
    WHERE import_id IS NOT NULL AND import_row_number IS NOT NULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
        GRANT SELECT, INSERT, UPDATE ON imports TO app_connector;
        GRANT SELECT, INSERT, UPDATE ON import_row_errors TO app_connector;
    END IF;
END $$;
