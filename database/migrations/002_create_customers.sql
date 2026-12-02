-- ============================================================================
-- Migration: 002_create_customers.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Cria tabela de clientes (customers) com dados de contato,
--            documento opcional (CPF/CNPJ), localizacao e status ativo.
-- ============================================================================

-- [UP]
BEGIN;

CREATE TABLE IF NOT EXISTS customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(160) NOT NULL,
    document VARCHAR(20),
    email VARCHAR(160),
    phone VARCHAR(32),
    city VARCHAR(100),
    state CHAR(2),
    address VARCHAR(255),
    notes TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_customers_name_not_empty CHECK (LENGTH(TRIM(name)) > 0),
    CONSTRAINT chk_customers_state_format CHECK (state IS NULL OR state ~ '^[A-Z]{2}$')
);

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP TABLE IF EXISTS customers;
-- COMMIT;
