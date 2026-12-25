-- Step 21 Capstone Extension: Purchase Order Line Items, Product Reorder Points & Supplier/Movement Indexes
-- Preserves 013_inventory_capstone.sql and adds 3NF purchase_order_items with FORCE ROW LEVEL SECURITY.

ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS reorder_point INTEGER NOT NULL DEFAULT 20;

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
    po_id TEXT NOT NULL,
    org_id TEXT NOT NULL,
    line_no INTEGER NOT NULL CHECK (line_no > 0),
    product_id TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_cost_pkr NUMERIC(12, 2) NOT NULL CHECK (unit_cost_pkr >= 0),
    received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
    PRIMARY KEY (org_id, po_id, line_no),
    FOREIGN KEY (po_id) REFERENCES public.purchase_orders(po_id) ON DELETE CASCADE,
    FOREIGN KEY (org_id, product_id) REFERENCES public.products(org_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_po_items_org_product
    ON public.purchase_order_items (org_id, product_id);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_org_created
    ON public.purchase_orders (org_id, created_at DESC);

ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_items FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS purchase_order_items_org_isolation ON public.purchase_order_items;
CREATE POLICY purchase_order_items_org_isolation ON public.purchase_order_items
    USING (org_id = current_setting('app.tenant_id', true))
    WITH CHECK (org_id = current_setting('app.tenant_id', true));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.purchase_order_items TO app_connector;
        GRANT UPDATE (reorder_point) ON public.products TO app_connector;
    END IF;
END $$;
