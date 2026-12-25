-- Step 05 — Migration 003: Second Normal Form (2NF).
-- Rule: With composite primary key (org_id, order_id, line_no), every non-key
--       column must depend on the WHOLE key, not part of it.
-- Fixes partial dependencies in staging.sales_1nf:
--   - order_date, order_status, customer_* depend only on (org_id, order_id) -> orders_2nf
--   - product_name, category_name, catalog_price depend only on (org_id, product_id) -> products_2nf
--   - quantity and unit_price (price at time of sale) belong on order_items_2nf.

CREATE TABLE IF NOT EXISTS staging.orders_2nf (
	org_id TEXT NOT NULL,
	order_id TEXT NOT NULL,
	order_date DATE NOT NULL,
	order_status TEXT NOT NULL,
	customer_id TEXT NOT NULL,
	customer_name TEXT NOT NULL,
	customer_email TEXT NOT NULL,
	customer_city TEXT NOT NULL,
	customer_phone TEXT NOT NULL,
	PRIMARY KEY (org_id, order_id)
);

CREATE TABLE IF NOT EXISTS staging.products_2nf (
	org_id TEXT NOT NULL,
	product_id TEXT NOT NULL,
	product_name TEXT NOT NULL,
	category_name TEXT NOT NULL,
	catalog_price NUMERIC(12, 2) NOT NULL,
	PRIMARY KEY (org_id, product_id)
);

CREATE TABLE IF NOT EXISTS staging.order_items_2nf (
	org_id TEXT NOT NULL,
	order_id TEXT NOT NULL,
	line_no INTEGER NOT NULL,
	product_id TEXT NOT NULL,
	quantity INTEGER NOT NULL,
	unit_price NUMERIC(12, 2) NOT NULL,
	PRIMARY KEY (org_id, order_id, line_no),
	FOREIGN KEY (org_id, order_id) REFERENCES staging.orders_2nf (org_id, order_id) ON DELETE CASCADE,
	FOREIGN KEY (org_id, product_id) REFERENCES staging.products_2nf (org_id, product_id) ON DELETE RESTRICT
);

INSERT INTO staging.orders_2nf (
	org_id,
	order_id,
	order_date,
	order_status,
	customer_id,
	customer_name,
	customer_email,
	customer_city,
	customer_phone
)
SELECT DISTINCT ON (org_id, order_id)
	org_id,
	order_id,
	order_date,
	order_status,
	customer_id,
	customer_name,
	customer_email,
	customer_city,
	customer_phone
FROM staging.sales_1nf
ORDER BY org_id, order_id, line_no ASC
ON CONFLICT (org_id, order_id) DO NOTHING;

INSERT INTO staging.products_2nf (
	org_id,
	product_id,
	product_name,
	category_name,
	catalog_price
)
SELECT DISTINCT ON (org_id, product_id)
	org_id,
	product_id,
	product_name,
	category_name,
	unit_price AS catalog_price
FROM staging.sales_1nf
ORDER BY org_id, product_id, order_date DESC, line_no DESC
ON CONFLICT (org_id, product_id) DO NOTHING;

INSERT INTO staging.order_items_2nf (
	org_id,
	order_id,
	line_no,
	product_id,
	quantity,
	unit_price
)
SELECT
	org_id,
	order_id,
	line_no,
	product_id,
	quantity,
	unit_price
FROM staging.sales_1nf
ON CONFLICT (org_id, order_id, line_no) DO NOTHING;
