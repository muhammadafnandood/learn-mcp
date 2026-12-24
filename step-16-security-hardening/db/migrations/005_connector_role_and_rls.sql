-- Step 06 — Migration 005: Least-privilege connector role + forced Row-Level Security (RLS).
-- Security goals (book lessons 19.8, 19.9, 19.10):
--   1. Create `app_connector` with NOBYPASSRLS (never via Neon console/API, which grants neon_superuser).
--   2. Enable AND FORCE Row-Level Security on every business table so even the table owner is bound.
--   3. Apply permissive policies for all roles using `current_setting('app.tenant_id', true)` on both
--      USING (reads/updates/deletes) and WITH CHECK (inserts/updates), failing closed when unset.
--   4. Close 19.10 gaps: block TRUNCATE for both roles, revoke schema CREATE / DDL, and keep any
--      SECURITY DEFINER functions or non-security_invoker views unreachable by the connector role.

DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_connector') THEN
		CREATE ROLE app_connector NOLOGIN NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
	ELSE
		ALTER ROLE app_connector NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
	END IF;
END $$;

-- Schema & default privilege lockdown
REVOKE CREATE ON SCHEMA public, staging FROM PUBLIC, app_connector;
GRANT USAGE ON SCHEMA public, staging TO app_connector;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, app_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, app_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, app_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA staging REVOKE ALL ON TABLES FROM PUBLIC, app_connector;
ALTER DEFAULT PRIVILEGES IN SCHEMA staging REVOKE ALL ON FUNCTIONS FROM PUBLIC, app_connector;

-- Least-privilege table grants for the Worker connector role
REVOKE ALL ON public.schema_migrations FROM PUBLIC, app_connector;
REVOKE ALL ON staging.sales_1nf, staging.orders_2nf, staging.products_2nf, staging.order_items_2nf FROM PUBLIC, app_connector;

REVOKE ALL ON public.categories, public.customers, public.products, public.orders, public.order_items, staging.flat_sales FROM PUBLIC, app_connector;

GRANT SELECT, INSERT, UPDATE ON public.categories, public.customers, public.products, public.orders, public.order_items TO app_connector;
GRANT SELECT ON staging.flat_sales TO app_connector;

-- Neither role may TRUNCATE tenant-isolated tables (RLS does not govern TRUNCATE).
REVOKE TRUNCATE ON public.categories, public.customers, public.products, public.orders, public.order_items, staging.flat_sales, staging.sales_1nf, staging.orders_2nf, staging.products_2nf, staging.order_items_2nf FROM PUBLIC, app_connector;

DO $$
DECLARE
	tbl TEXT;
BEGIN
	FOREACH tbl IN ARRAY ARRAY[
		'public.categories',
		'public.customers',
		'public.products',
		'public.orders',
		'public.order_items',
		'staging.flat_sales',
		'staging.sales_1nf',
		'staging.orders_2nf',
		'staging.products_2nf',
		'staging.order_items_2nf'
	] LOOP
		EXECUTE format('REVOKE TRUNCATE ON TABLE %s FROM %I', tbl, current_user);
	END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.block_truncate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
	RAISE EXCEPTION 'TRUNCATE is disabled on tenant-isolated table %.%', TG_TABLE_SCHEMA, TG_TABLE_NAME
		USING ERRCODE = 'insufficient_privilege';
END;
$$;

REVOKE ALL ON FUNCTION public.block_truncate() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.block_truncate() TO app_connector;

-- Enable and FORCE Row-Level Security on every business and staging table
DO $$
DECLARE
	tbl TEXT;
	trg_name TEXT;
BEGIN
	FOREACH tbl IN ARRAY ARRAY[
		'public.categories',
		'public.customers',
		'public.products',
		'public.orders',
		'public.order_items',
		'staging.flat_sales',
		'staging.sales_1nf',
		'staging.orders_2nf',
		'staging.products_2nf',
		'staging.order_items_2nf'
	] LOOP
		EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
		EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
		EXECUTE format(
			'CREATE POLICY tenant_isolation ON %s AS PERMISSIVE FOR ALL USING (org_id = current_setting(''app.tenant_id'', true)) WITH CHECK (org_id = current_setting(''app.tenant_id'', true))',
			tbl
		);

		trg_name := 'trg_block_truncate_' || replace(tbl, '.', '_');
		EXECUTE format('DROP TRIGGER IF EXISTS %I ON %s', trg_name, tbl);
		EXECUTE format(
			'CREATE TRIGGER %I BEFORE TRUNCATE ON %s FOR EACH STATEMENT EXECUTE FUNCTION public.block_truncate()',
			trg_name,
			tbl
		);
	END LOOP;
END $$;
