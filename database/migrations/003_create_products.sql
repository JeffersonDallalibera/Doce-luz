-- ============================================================================
-- Migration: 003_create_products.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Cria tabela de produtos (products) com SKU unico, custo unitario,
--            preco de venda, controle de estoque e estoque minimo.
-- ============================================================================

-- [UP]
BEGIN;

CREATE TABLE IF NOT EXISTS products (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sku VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(160) NOT NULL,
    description TEXT,
    category VARCHAR(80) NOT NULL DEFAULT 'GERAL',
    unit VARCHAR(16) NOT NULL DEFAULT 'UN' CHECK (unit IN ('UN', 'KG', 'KIT', 'CX', 'PCT')),
    cost_price NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (cost_price >= 0),
    sale_price NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (sale_price >= 0),
    stock_qty NUMERIC(12,3) NOT NULL DEFAULT 0.000 CHECK (stock_qty >= 0),
    min_stock_qty NUMERIC(12,3) NOT NULL DEFAULT 0.000 CHECK (min_stock_qty >= 0),
    image_url TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_products_sku_not_empty CHECK (LENGTH(TRIM(sku)) > 0),
    CONSTRAINT chk_products_name_not_empty CHECK (LENGTH(TRIM(name)) > 0)
);

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP TABLE IF EXISTS products;
-- COMMIT;
