-- ============================================================================
-- Migration: 004_create_catalogs.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Cria tabelas de catalogos (catalogs) e itens de catalogo
--            (catalog_items) para vitrine publica mobile-first e comercial.
-- ============================================================================

-- [UP]
BEGIN;

CREATE TABLE IF NOT EXISTS catalogs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug VARCHAR(120) NOT NULL UNIQUE,
    title VARCHAR(160) NOT NULL,
    description TEXT,
    theme_accent VARCHAR(24) NOT NULL DEFAULT '#B45309',
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    valid_until DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_catalogs_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    CONSTRAINT chk_catalogs_title_not_empty CHECK (LENGTH(TRIM(title)) > 0)
);

CREATE TABLE IF NOT EXISTS catalog_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    catalog_id UUID NOT NULL REFERENCES catalogs(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    custom_price NUMERIC(12,2) CHECK (custom_price IS NULL OR custom_price >= 0),
    featured BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(catalog_id, product_id)
);

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP TABLE IF EXISTS catalog_items;
-- DROP TABLE IF EXISTS catalogs;
-- COMMIT;
