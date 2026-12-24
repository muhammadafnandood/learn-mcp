-- Step 05 — Migration 002: First Normal Form (1NF).
-- Rule: Every cell holds one atomic value, no repeating/comma-separated groups,
--       and every row has an explicit primary key (org_id, order_id, line_no).

CREATE TABLE IF NOT EXISTS staging.sales_1nf (
	org_id TEXT NOT NULL,
	order_id TEXT NOT NULL,
	line_no INTEGER NOT NULL,
	order_date DATE NOT NULL,
	order_status TEXT NOT NULL,
	customer_id TEXT NOT NULL,
	customer_name TEXT NOT NULL,
	customer_email TEXT NOT NULL,
	customer_city TEXT NOT NULL,
	customer_phone TEXT NOT NULL,
	product_id TEXT NOT NULL,
	product_name TEXT NOT NULL,
	category_name TEXT NOT NULL,
	unit_price NUMERIC(12, 2) NOT NULL,
	quantity INTEGER NOT NULL,
	PRIMARY KEY (org_id, order_id, line_no),
	CHECK (line_no > 0 AND unit_price > 0 AND quantity > 0)
);

INSERT INTO staging.sales_1nf (
	org_id,
	order_id,
	line_no,
	order_date,
	order_status,
	customer_id,
	customer_name,
	customer_email,
	customer_city,
	customer_phone,
	product_id,
	product_name,
	category_name,
	unit_price,
	quantity
)
SELECT
	expanded.org_id,
	expanded.order_id,
	ROW_NUMBER() OVER (
		PARTITION BY expanded.org_id, expanded.order_id
		ORDER BY expanded.row_id, expanded.pos
	) AS line_no,
	expanded.order_date,
	expanded.order_status,
	expanded.customer_id,
	expanded.customer_name,
	expanded.customer_email,
	expanded.customer_city,
	expanded.customer_phone,
	expanded.product_id,
	expanded.product_name,
	expanded.category_name,
	expanded.unit_price,
	expanded.quantity
FROM (
	SELECT
		f.row_id,
		pos,
		f.org_id,
		f.order_ref AS order_id,
		f.order_date,
		f.order_status,
		f.customer_ref AS customer_id,
		f.customer_name,
		f.customer_email,
		f.customer_city,
		f.customer_phone,
		btrim((string_to_array(f.product_ref, ','))[pos]) AS product_id,
		btrim((string_to_array(f.product_name, ','))[pos]) AS product_name,
		btrim((string_to_array(f.category_name, ','))[pos]) AS category_name,
		btrim((string_to_array(f.unit_price_raw, ','))[pos])::NUMERIC(12, 2) AS unit_price,
		btrim((string_to_array(f.quantity_raw, ','))[pos])::INTEGER AS quantity
	FROM staging.flat_sales AS f
	CROSS JOIN LATERAL generate_series(1, array_length(string_to_array(f.product_ref, ','), 1)) AS pos
) AS expanded
ON CONFLICT (org_id, order_id, line_no) DO NOTHING;
