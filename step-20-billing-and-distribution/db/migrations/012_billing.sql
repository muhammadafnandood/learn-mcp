-- Step 20: Company billing plans, Stripe checkout sessions, and idempotent webhook events

CREATE TABLE IF NOT EXISTS company_plans (
    org_id TEXT PRIMARY KEY,
    plan_id TEXT NOT NULL DEFAULT 'free' CHECK (plan_id IN ('free', 'pro', 'team')),
    monthly_limit INTEGER NOT NULL DEFAULT 100,
    stripe_customer_id TEXT,
    stripe_subscription_id TEXT,
    last_event_ts BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE company_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE company_plans FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_plans_org_isolation ON company_plans;
CREATE POLICY company_plans_org_isolation ON company_plans
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE TABLE IF NOT EXISTS stripe_checkout_sessions (
    session_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    plan_id TEXT NOT NULL CHECK (plan_id IN ('pro', 'team')),
    created_by_user_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stripe_webhook_events (
    event_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    event_ts BIGINT NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
        GRANT SELECT, INSERT, UPDATE ON company_plans TO app_connector;
        GRANT SELECT, INSERT ON stripe_checkout_sessions TO app_connector;
        GRANT SELECT, INSERT ON stripe_webhook_events TO app_connector;
    END IF;
END $$;
