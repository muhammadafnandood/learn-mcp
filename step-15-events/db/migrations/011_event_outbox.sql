-- Step 15: Transactional outbox for MCP Events (order.created, sales.threshold_reached)
-- Stores tenant-scoped domain events written in the same transaction as business writes.

CREATE TABLE IF NOT EXISTS event_outbox (
    event_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    event_type TEXT NOT NULL CHECK (event_type IN ('order.created', 'sales.threshold_reached')),
    payload_json JSONB NOT NULL,
    dedup_key TEXT,
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_event_outbox_org_created
    ON event_outbox (org_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_event_outbox_org_dedup
    ON event_outbox (org_id, dedup_key)
    WHERE dedup_key IS NOT NULL;

ALTER TABLE event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_outbox FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS event_outbox_org_isolation ON event_outbox;
CREATE POLICY event_outbox_org_isolation ON event_outbox
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
        GRANT SELECT, INSERT, UPDATE ON event_outbox TO app_connector;
    END IF;
END $$;
