-- Step 05 — Migration 004: Third Normal Form (3NF) in public schema.
-- Rule: No non-key column may depend on another non-key column (transitive dependency).
-- Fixes remaining transitive dependencies from 2NF:
--   - customer_name, customer_email, customer_city, customer_phone depended on customer_id
--     inside orders_2nf -> extracted to public.customers.
--   - category_name was stored as repeated text inside products_2nf -> extracted to public.categories.
-- Deliberate copy kept on purpose:
--   - order_items.unit_price stays on each line item so historical invoices never change
--     when products.catalog_price changes.
-- Multi-tenant keys (book lesson 19.7):
--   - Every table carries org_id, every primary key starts with org_id, and every foreign key
--     includes org_id so no row can point at another company's row.

CREATE TABLE IF NOT EXISTS public.categories (
	org_id TEXT NOT NULL,
	category_id TEXT NOT NULL,
	name TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	PRIMARY KEY (org_id, category_id),
	UNIQUE (org_id, name),
	CHECK (length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.customers (
	org_id TEXT NOT NULL,
	customer_id TEXT NOT NULL,
	name TEXT NOT NULL,
	email TEXT NOT NULL,
	city TEXT NOT NULL,
	phone TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	PRIMARY KEY (org_id, customer_id),
	UNIQUE (org_id, email),
	CHECK (length(btrim(name)) > 0 AND length(btrim(city)) > 0 AND length(btrim(email)) > 0)
);

CREATE TABLE IF NOT EXISTS public.products (
	org_id TEXT NOT NULL,
	product_id TEXT NOT NULL,
	category_id TEXT NOT NULL,
	name TEXT NOT NULL,
	catalog_price NUMERIC(12, 2) NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	PRIMARY KEY (org_id, product_id),
	UNIQUE (org_id, name),
	FOREIGN KEY (org_id, category_id) REFERENCES public.categories (org_id, category_id) ON DELETE RESTRICT,
	CHECK (catalog_price > 0 AND length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS public.orders (
	org_id TEXT NOT NULL,
	order_id TEXT NOT NULL,
	customer_id TEXT NOT NULL,
	order_date DATE NOT NULL,
	status TEXT NOT NULL,
	created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	PRIMARY KEY (org_id, order_id),
	FOREIGN KEY (org_id, customer_id) REFERENCES public.customers (org_id, customer_id) ON DELETE RESTRICT,
	CHECK (status IN ('pending', 'confirmed', 'shipped', 'delivered', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS public.order_items (
	org_id TEXT NOT NULL,
	order_id TEXT NOT NULL,
	line_no INTEGER NOT NULL,
	product_id TEXT NOT NULL,
	quantity INTEGER NOT NULL,
	unit_price NUMERIC(12, 2) NOT NULL,
	PRIMARY KEY (org_id, order_id, line_no),
	FOREIGN KEY (org_id, order_id) REFERENCES public.orders (org_id, order_id) ON DELETE CASCADE,
	FOREIGN KEY (org_id, product_id) REFERENCES public.products (org_id, product_id) ON DELETE RESTRICT,
	CHECK (line_no > 0 AND quantity > 0 AND unit_price > 0)
);

CREATE INDEX IF NOT EXISTS idx_orders_org_date
	ON public.orders (org_id, order_date);

CREATE INDEX IF NOT EXISTS idx_orders_org_customer
	ON public.orders (org_id, customer_id);

CREATE INDEX IF NOT EXISTS idx_order_items_org_product
	ON public.order_items (org_id, product_id);

INSERT INTO public.categories (org_id, category_id, name)
SELECT DISTINCT
	org_id,
	'CAT-' || UPPER(REGEXP_REPLACE(category_name, '[^A-Za-z0-9]+', '', 'g')) AS category_id,
	category_name AS name
FROM staging.products_2nf
ON CONFLICT (org_id, category_id) DO NOTHING;

-- Pick the canonical customer details (earliest order row gives the true primary city
-- before later typo rows like 'Hyderabad' or 'Lahore Cantt' crept into the flat sheet).
INSERT INTO public.customers (org_id, customer_id, name, email, city, phone)
SELECT DISTINCT ON (org_id, customer_id)
	org_id,
	customer_id,
	customer_name AS name,
	customer_email AS email,
	customer_city AS city,
	customer_phone AS phone
FROM staging.orders_2nf
ORDER BY org_id, customer_id, order_date ASC
ON CONFLICT (org_id, customer_id) DO NOTHING;

INSERT INTO public.products (org_id, product_id, category_id, name, catalog_price)
SELECT
	p.org_id,
	p.product_id,
	c.category_id,
	p.product_name AS name,
	p.catalog_price
FROM staging.products_2nf AS p
INNER JOIN public.categories AS c
	ON c.org_id = p.org_id AND c.name = p.category_name
ON CONFLICT (org_id, product_id) DO NOTHING;

INSERT INTO public.orders (org_id, order_id, customer_id, order_date, status)
SELECT
	org_id,
	order_id,
	customer_id,
	order_date,
	order_status AS status
FROM staging.orders_2nf
ON CONFLICT (org_id, order_id) DO NOTHING;

INSERT INTO public.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
SELECT
	org_id,
	order_id,
	line_no,
	product_id,
	quantity,
	unit_price
FROM staging.order_items_2nf
ON CONFLICT (org_id, order_id, line_no) DO NOTHING;
