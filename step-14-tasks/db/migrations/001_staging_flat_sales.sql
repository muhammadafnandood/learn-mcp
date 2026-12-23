-- Step 05 — Migration 001: Load the messy flat sales spreadsheet into staging.flat_sales.
-- Deliberate spreadsheet problems present here:
--   1. Multi-value cells in product_ref/product_name/category_name/unit_price_raw/quantity_raw (breaks 1NF).
--   2. Repeated order/product/customer facts on every line (breaks 2NF & 3NF).
--   3. Update anomaly: Karachi Foods has 'Karachi' on 5 rows and 'Hyderabad' on 1 row;
--      Lahore Mart has 'Lahore' on 4 rows and 'Lahore Cantt' on 1 row.
--   4. Delete anomaly: Quetta Mart and SKU-SALT-10KG appear in only one row (ORD-2026-012).
--   5. Insert anomaly: order_ref and customer_ref are NOT NULL, so a new product or customer
--      cannot be recorded until an order exists.

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE IF NOT EXISTS staging.flat_sales (
	row_id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	org_id TEXT NOT NULL,
	order_ref TEXT NOT NULL,
	order_date DATE NOT NULL,
	order_status TEXT NOT NULL,
	customer_ref TEXT NOT NULL,
	customer_name TEXT NOT NULL,
	customer_email TEXT NOT NULL,
	customer_city TEXT NOT NULL,
	customer_phone TEXT NOT NULL,
	product_ref TEXT NOT NULL,
	product_name TEXT NOT NULL,
	category_name TEXT NOT NULL,
	unit_price_raw TEXT NOT NULL,
	quantity_raw TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_staging_flat_sales_org
	ON staging.flat_sales (org_id, order_date);

INSERT INTO staging.flat_sales (
	org_id,
	order_ref,
	order_date,
	order_status,
	customer_ref,
	customer_name,
	customer_email,
	customer_city,
	customer_phone,
	product_ref,
	product_name,
	category_name,
	unit_price_raw,
	quantity_raw
) VALUES
	('demo_org_stockroom', 'ORD-2025-1101', '2025-11-12', 'delivered', 'CUST-KHI', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi', '0300-1112233', 'SKU-RICE-25KG', 'Super Basmati Rice 25kg', 'Staples', '6500.00', '12'),
	('demo_org_stockroom', 'ORD-2025-1101', '2025-11-12', 'delivered', 'CUST-KHI', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi', '0300-1112233', 'SKU-OIL-5L', 'Cooking Oil 5L Carton', 'Pantry', '2750.00', '20'),
	('demo_org_stockroom', 'ORD-2025-1202', '2025-12-08', 'delivered', 'CUST-LHR', 'Lahore Mart', 'buying@lahoremart.pk', 'Lahore', '0321-4445566', 'SKU-FLOUR-20KG', 'Fine Chakki Flour 20kg', 'Staples', '2400.00', '30'),
	('demo_org_stockroom', 'ORD-2025-1202', '2025-12-08', 'delivered', 'CUST-LHR', 'Lahore Mart', 'buying@lahoremart.pk', 'Lahore', '0321-4445566', 'SKU-TEA-1KG', 'Black Tea Leaf 1kg', 'Beverages', '1650.00', '25'),
	('demo_org_stockroom', 'ORD-2026-0103', '2026-01-15', 'delivered', 'CUST-ISB', 'Islamabad Traders', 'procure@isbtraders.pk', 'Islamabad', '0333-7778899', 'SKU-SUGAR-50KG', 'Refined Sugar 50kg', 'Staples', '7200.00', '10'),
	-- 1NF violation: two products stuffed into single comma-separated cells
	('demo_org_stockroom', 'ORD-2026-0204', '2026-02-19', 'delivered', 'CUST-KHI', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi', '0300-1112233', 'SKU-OIL-5L, SKU-SUGAR-50KG', 'Cooking Oil 5L Carton, Refined Sugar 50kg', 'Pantry, Staples', '2750.00, 7200.00', '15, 6'),
	('demo_org_stockroom', 'ORD-2026-0305', '2026-03-11', 'delivered', 'CUST-FSD', 'Faisalabad Cash & Carry', 'supply@fsdcarry.pk', 'Faisalabad', '0301-2223344', 'SKU-RICE-25KG', 'Super Basmati Rice 25kg', 'Staples', '6500.00', '18'),
	('demo_org_stockroom', 'ORD-2026-0305', '2026-03-11', 'delivered', 'CUST-FSD', 'Faisalabad Cash & Carry', 'supply@fsdcarry.pk', 'Faisalabad', '0301-2223344', 'SKU-MILK-12L', 'UHT Full Cream Milk 12x1L', 'Dairy', '3600.00', '22'),
	('demo_org_stockroom', 'ORD-2026-0406', '2026-04-06', 'delivered', 'CUST-MLT', 'Multan Wholesale', 'accounts@multanwholesale.pk', 'Multan', '0302-9990011', 'SKU-FLOUR-20KG', 'Fine Chakki Flour 20kg', 'Staples', '2400.00', '40'),
	('demo_org_stockroom', 'ORD-2026-0507', '2026-05-20', 'delivered', 'CUST-LHR', 'Lahore Mart', 'buying@lahoremart.pk', 'Lahore', '0321-4445566', 'SKU-TEA-1KG', 'Black Tea Leaf 1kg', 'Beverages', '1650.00', '40'),
	('demo_org_stockroom', 'ORD-2026-0507', '2026-05-20', 'delivered', 'CUST-LHR', 'Lahore Mart', 'buying@lahoremart.pk', 'Lahore', '0321-4445566', 'SKU-GHEE-5KG', 'Pure Banaspati Ghee 5kg', 'Pantry', '2950.00', '25'),
	-- 1NF violation: three items in one spreadsheet cell
	('demo_org_stockroom', 'ORD-2026-0608', '2026-06-14', 'delivered', 'CUST-ISB', 'Islamabad Traders', 'procure@isbtraders.pk', 'Islamabad', '0333-7778899', 'SKU-MILK-12L, SKU-TEA-1KG', 'UHT Full Cream Milk 12x1L, Black Tea Leaf 1kg', 'Dairy, Beverages', '3600.00, 1650.00', '16, 30'),
	('demo_org_stockroom', 'ORD-2026-0709', '2026-07-09', 'delivered', 'CUST-PEW', 'Peshawar Supply Co', 'orders@peshawarsupply.pk', 'Peshawar', '0345-5556677', 'SKU-SUGAR-50KG', 'Refined Sugar 50kg', 'Staples', '7400.00', '14'),
	('demo_org_stockroom', 'ORD-2026-0709', '2026-07-09', 'delivered', 'CUST-PEW', 'Peshawar Supply Co', 'orders@peshawarsupply.pk', 'Peshawar', '0345-5556677', 'SKU-OIL-5L', 'Cooking Oil 5L Carton', 'Pantry', '2800.00', '24'),
	-- Update anomaly: Karachi Foods entered as 'Hyderabad' here instead of 'Karachi'
	('demo_org_stockroom', 'ORD-2026-0810', '2026-08-18', 'delivered', 'CUST-KHI', 'Karachi Foods', 'orders@karachifoods.pk', 'Hyderabad', '0300-1112233', 'SKU-RICE-25KG', 'Super Basmati Rice 25kg', 'Staples', '6800.00', '20'),
	('demo_org_stockroom', 'ORD-2026-0811', '2026-08-25', 'delivered', 'CUST-FSD', 'Faisalabad Cash & Carry', 'supply@fsdcarry.pk', 'Faisalabad', '0301-2223344', 'SKU-GHEE-5KG', 'Pure Banaspati Ghee 5kg', 'Pantry', '2950.00', '30'),
	-- Delete anomaly: Quetta Mart and Himalayan Pink Salt appear only in this row
	('demo_org_stockroom', 'ORD-2026-0912', '2026-09-07', 'shipped', 'CUST-QTA', 'Quetta Mart', 'desk@quettamart.pk', 'Quetta', '0312-8889900', 'SKU-SALT-10KG', 'Himalayan Pink Salt 10kg', 'Pantry', '950.00', '35'),
	-- Update anomaly: Lahore Mart entered as 'Lahore Cantt' here instead of 'Lahore'
	('demo_org_stockroom', 'ORD-2026-0913', '2026-09-22', 'shipped', 'CUST-LHR', 'Lahore Mart', 'buying@lahoremart.pk', 'Lahore Cantt', '0321-4445566', 'SKU-RICE-25KG', 'Super Basmati Rice 25kg', 'Staples', '6800.00', '15'),
	('demo_org_stockroom', 'ORD-2026-1014', '2026-10-05', 'confirmed', 'CUST-KHI', 'Karachi Foods', 'orders@karachifoods.pk', 'Karachi', '0300-1112233', 'SKU-MILK-12L', 'UHT Full Cream Milk 12x1L', 'Dairy', '3600.00', '28'),
	('demo_org_stockroom', 'ORD-2026-1015', '2026-10-16', 'pending', 'CUST-MLT', 'Multan Wholesale', 'accounts@multanwholesale.pk', 'Multan', '0302-9990011', 'SKU-SUGAR-50KG', 'Refined Sugar 50kg', 'Staples', '7400.00', '12'),
	('demo_org_stockroom', 'ORD-2026-1016', '2026-10-28', 'cancelled', 'CUST-PEW', 'Peshawar Supply Co', 'orders@peshawarsupply.pk', 'Peshawar', '0345-5556677', 'SKU-TEA-1KG', 'Black Tea Leaf 1kg', 'Beverages', '1650.00', '10');
