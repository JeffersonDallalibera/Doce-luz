-- ============================================================================
-- Migration: 005_create_orders_and_financial_entries.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Cria tabelas de pedidos/vendas (orders, order_items) e livro
--            razao financeiro de entradas, saidas, faturamento e custos
--            (financial_entries).
-- ============================================================================

-- [UP]
BEGIN;

CREATE TABLE IF NOT EXISTS orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
    order_number VARCHAR(40) NOT NULL UNIQUE,
    status VARCHAR(16) NOT NULL DEFAULT 'PAGO' CHECK (status IN ('PAGO', 'PENDENTE', 'CANCELADO')),
    subtotal_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (subtotal_amount >= 0),
    discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (discount_amount >= 0),
    total_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (total_amount >= 0),
    total_cost NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (total_cost >= 0),
    payment_method VARCHAR(24) NOT NULL CHECK (
        payment_method IN ('PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'DINHEIRO', 'BOLETO', 'TRANSFERENCIA')
    ),
    notes TEXT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_orders_discount_lte_subtotal CHECK (discount_amount <= subtotal_amount)
);

CREATE TABLE IF NOT EXISTS order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
    unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0.00 CHECK (unit_cost >= 0),
    unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
    line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE IF NOT EXISTS financial_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_type VARCHAR(16) NOT NULL CHECK (entry_type IN ('ENTRADA', 'SAIDA')),
    classification VARCHAR(24) NOT NULL CHECK (
        classification IN (
            'FATURAMENTO',
            'CUSTO_VARIAVEL',
            'CUSTO_FIXO',
            'DESPESA_OPERACIONAL',
            'APORTE',
            'OUTROS'
        )
    ),
    status VARCHAR(16) NOT NULL DEFAULT 'PAGO' CHECK (status IN ('PAGO', 'PENDENTE', 'CANCELADO')),
    description VARCHAR(255) NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    payment_method VARCHAR(24) CHECK (
        payment_method IS NULL OR payment_method IN (
            'PIX',
            'CARTAO_CREDITO',
            'CARTAO_DEBITO',
            'DINHEIRO',
            'BOLETO',
            'TRANSFERENCIA'
        )
    ),
    competence_date DATE NOT NULL,
    paid_at TIMESTAMPTZ,
    customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
    order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
    notes TEXT,
    created_by UUID REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_financial_entries_description_not_empty CHECK (LENGTH(TRIM(description)) > 0)
);

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP TABLE IF EXISTS financial_entries;
-- DROP TABLE IF EXISTS order_items;
-- DROP TABLE IF EXISTS orders;
-- COMMIT;
