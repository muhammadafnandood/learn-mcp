-- Step 08 — Migration 007: pgvector extension, tenant-scoped policy documents & passages,
-- and product description embeddings for semantic search under forced Row-Level Security.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS public.policy_documents (
	org_id TEXT NOT NULL,
	document_id TEXT NOT NULL,
	title TEXT NOT NULL,
	updated_by TEXT NOT NULL,
	updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
	PRIMARY KEY (org_id, document_id)
);

CREATE TABLE IF NOT EXISTS public.policy_passages (
	org_id TEXT NOT NULL,
	document_id TEXT NOT NULL,
	line_no INTEGER NOT NULL CHECK (line_no >= 1),
	content TEXT NOT NULL CHECK (length(trim(content)) > 0),
	embedding vector(1024) NOT NULL,
	PRIMARY KEY (org_id, document_id, line_no),
	FOREIGN KEY (org_id, document_id)
		REFERENCES public.policy_documents (org_id, document_id)
		ON DELETE CASCADE
);

-- HNSW index for fast approximate nearest-neighbour cosine search at scale.
CREATE INDEX IF NOT EXISTS idx_policy_passages_hnsw
	ON public.policy_passages
	USING hnsw (embedding vector_cosine_ops);

ALTER TABLE public.products
	ADD COLUMN IF NOT EXISTS description TEXT,
	ADD COLUMN IF NOT EXISTS description_embedding vector(1024);

CREATE INDEX IF NOT EXISTS idx_products_description_hnsw
	ON public.products
	USING hnsw (description_embedding vector_cosine_ops);

-- Backfill one plain sentence per sample product (idempotent).
UPDATE public.products
SET description = CASE product_id
	WHEN 'SKU-RICE-25KG' THEN 'Aged long-grain Pakistani super basmati rice in a 25kg bulk sack for restaurants, caterers, and biryani kitchens.'
	WHEN 'SKU-OIL-5L' THEN 'Refined vegetable cooking oil carton containing 5-litre bottles for everyday commercial frying and kitchen prep.'
	WHEN 'SKU-FLOUR-20KG' THEN 'Whole-wheat stone-milled fine chakki atta flour in a 20kg bag for chapati, roti, and bakery dough.'
	WHEN 'SKU-TEA-1KG' THEN 'Strong loose-leaf black tea blend in a 1kg pack for chai stalls, offices, and hotel beverage service.'
	WHEN 'SKU-SUGAR-50KG' THEN 'Pure white crystal refined cane sugar in a 50kg wholesale sack for bakeries, tea makers, and grocers.'
	WHEN 'SKU-MILK-12L' THEN 'Ultra-high-temperature full-cream dairy milk in twelve 1-litre cartons; shelf-stable until opened, then keep chilled in cold storage.'
	WHEN 'SKU-GHEE-5KG' THEN 'Traditional pure banaspati cooking ghee in a 5kg tin for rich frying, mithai sweets, and restaurant dishes.'
	WHEN 'SKU-SALT-10KG' THEN 'Fine food-grade Himalayan pink crystal salt in a 10kg sack for commercial kitchens and seasoning.'
	ELSE COALESCE(description, name)
END
WHERE description IS NULL;

-- Forced Row-Level Security on both new policy tables (same fail-closed pattern as Steps 6-7).
ALTER TABLE public.policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_documents FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.policy_documents;
CREATE POLICY tenant_isolation ON public.policy_documents AS PERMISSIVE FOR ALL
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE public.policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.policy_passages FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON public.policy_passages;
CREATE POLICY tenant_isolation ON public.policy_passages AS PERMISSIVE FOR ALL
	USING (org_id = current_setting('app.tenant_id', true))
	WITH CHECK (org_id = current_setting('app.tenant_id', true));

REVOKE ALL ON public.policy_documents FROM PUBLIC, app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.policy_documents TO app_connector;

REVOKE ALL ON public.policy_passages FROM PUBLIC, app_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.policy_passages TO app_connector;

-- app_connector also needs UPDATE on products.description_embedding? No, embed runs as owner,
-- and app_connector only needs SELECT (already granted) on products.description / description_embedding.
REVOKE TRUNCATE ON public.policy_documents FROM PUBLIC, app_connector;
DROP TRIGGER IF EXISTS trg_block_truncate_public_policy_documents ON public.policy_documents;
CREATE TRIGGER trg_block_truncate_public_policy_documents
	BEFORE TRUNCATE ON public.policy_documents
	FOR EACH STATEMENT EXECUTE FUNCTION public.block_truncate();

REVOKE TRUNCATE ON public.policy_passages FROM PUBLIC, app_connector;
DROP TRIGGER IF EXISTS trg_block_truncate_public_policy_passages ON public.policy_passages;
CREATE TRIGGER trg_block_truncate_public_policy_passages
	BEFORE TRUNCATE ON public.policy_passages
	FOR EACH STATEMENT EXECUTE FUNCTION public.block_truncate();
