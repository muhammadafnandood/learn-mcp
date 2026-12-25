-- Step 21 Capstone: Stockroom Inventory & Purchasing (3NF + FORCE ROW LEVEL SECURITY)

CREATE TABLE IF NOT EXISTS suppliers (
    supplier_id TEXT NOT NULL,
    org_id TEXT NOT NULL,
    name TEXT NOT NULL,
    contact_email TEXT,
    lead_time_days INTEGER NOT NULL DEFAULT 3,
    PRIMARY KEY (org_id, supplier_id)
);

ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE suppliers FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS suppliers_org_isolation ON suppliers;
CREATE POLICY suppliers_org_isolation ON suppliers
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE TABLE IF NOT EXISTS purchase_orders (
    po_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    supplier_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'received', 'cancelled')),
    total_pkr BIGINT NOT NULL DEFAULT 0,
    notes TEXT,
    created_by_user_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    received_at TIMESTAMPTZ,
    FOREIGN KEY (org_id, supplier_id) REFERENCES suppliers(org_id, supplier_id)
);

ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS purchase_orders_org_isolation ON purchase_orders;
CREATE POLICY purchase_orders_org_isolation ON purchase_orders
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));

CREATE TABLE IF NOT EXISTS stock_movements (
    movement_id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    delta INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_org_prod
    ON stock_movements (org_id, product_id, created_at DESC);

ALTER TABLE stock_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_movements FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stock_movements_org_isolation ON stock_movements;
CREATE POLICY stock_movements_org_isolation ON stock_movements
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
        GRANT SELECT, INSERT, UPDATE ON suppliers TO app_connector;
        GRANT SELECT, INSERT, UPDATE ON purchase_orders TO app_connector;
        GRANT SELECT, INSERT ON stock_movements TO app_connector;
    END IF;
END $$;
