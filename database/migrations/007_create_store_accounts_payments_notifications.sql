-- ============================================================================
-- Migration: 007_create_store_accounts_payments_notifications.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Cria as estruturas da Loja Online (doceluzvelas.com.br):
--            contas de acesso dos clientes (customer_accounts), metadados
--            dos pedidos feitos pelo site (store_orders), tentativas de
--            pagamento online (payments) e fila de notificacoes por e-mail
--            (notification_outbox).
-- ============================================================================

-- [UP]
BEGIN;

CREATE TABLE IF NOT EXISTS customer_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
    email VARCHAR(160) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_customer_accounts_email_lower CHECK (email = LOWER(email))
);

CREATE TABLE IF NOT EXISTS store_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
    customer_account_id UUID REFERENCES customer_accounts(id) ON DELETE SET NULL,
    catalog_id UUID REFERENCES catalogs(id) ON DELETE SET NULL,
    channel VARCHAR(24) NOT NULL DEFAULT 'LOJA_ONLINE' CHECK (channel IN ('LOJA_ONLINE')),
    delivery_method VARCHAR(16) NOT NULL DEFAULT 'RETIRADA' CHECK (delivery_method IN ('RETIRADA', 'ENTREGA')),
    delivery_address VARCHAR(255),
    customer_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_store_orders_delivery_address CHECK (
        delivery_method = 'RETIRADA' OR (delivery_address IS NOT NULL AND LENGTH(TRIM(delivery_address)) > 0)
    )
);

CREATE TABLE IF NOT EXISTS payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    method VARCHAR(24) NOT NULL CHECK (
        method IN ('PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'BOLETO')
    ),
    status VARCHAR(16) NOT NULL DEFAULT 'PENDENTE' CHECK (
        status IN ('PENDENTE', 'APROVADO', 'RECUSADO', 'CANCELADO')
    ),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    provider VARCHAR(40) NOT NULL DEFAULT 'SIMULADO',
    provider_ref VARCHAR(120),
    failure_reason VARCHAR(255),
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel VARCHAR(16) NOT NULL DEFAULT 'EMAIL' CHECK (channel IN ('EMAIL')),
    recipient VARCHAR(160) NOT NULL,
    subject VARCHAR(255) NOT NULL,
    body TEXT NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'PENDENTE' CHECK (status IN ('PENDENTE', 'ENVIADO', 'FALHOU')),
    event_type VARCHAR(40) NOT NULL,
    order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error VARCHAR(255),
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_store_orders_account ON store_orders (customer_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_order_status ON payments (order_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_provider_ref ON payments (provider, provider_ref) WHERE provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_outbox_status ON notification_outbox (status, created_at);

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP INDEX IF EXISTS idx_notification_outbox_status;
-- DROP INDEX IF EXISTS uq_payments_provider_ref;
-- DROP INDEX IF EXISTS idx_payments_order_status;
-- DROP INDEX IF EXISTS idx_store_orders_account;
-- DROP TABLE IF EXISTS notification_outbox;
-- DROP TABLE IF EXISTS payments;
-- DROP TABLE IF EXISTS store_orders;
-- DROP TABLE IF EXISTS customer_accounts;
-- COMMIT;
