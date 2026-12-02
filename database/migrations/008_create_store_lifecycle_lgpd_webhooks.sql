-- ============================================================================
-- Migration: 008_create_store_lifecycle_lgpd_webhooks.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Completa o ciclo de vida da Loja Online:
--            historico de status de atendimento dos pedidos
--            (order_status_history), tokens de redefinicao de senha
--            (password_reset_tokens), registros de consentimento LGPD
--            (lgpd_consents) e eventos recebidos de gateways de pagamento
--            (payment_webhook_events) com idempotencia por provedor.
-- ============================================================================

-- [UP]
BEGIN;

CREATE TABLE IF NOT EXISTS order_status_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    fulfillment_status VARCHAR(24) NOT NULL CHECK (
        fulfillment_status IN ('RECEBIDO', 'EM_PREPARO', 'PRONTO', 'ENVIADO', 'ENTREGUE', 'CANCELADO')
    ),
    note VARCHAR(255),
    changed_by UUID REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_account_id UUID NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_password_reset_tokens_expiry CHECK (expires_at > created_at)
);

CREATE TABLE IF NOT EXISTS lgpd_consents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_account_id UUID REFERENCES customer_accounts(id) ON DELETE SET NULL,
    purpose VARCHAR(40) NOT NULL CHECK (
        purpose IN ('TERMOS_E_PRIVACIDADE', 'MARKETING', 'EXCLUSAO_DE_DADOS')
    ),
    granted BOOLEAN NOT NULL,
    policy_version VARCHAR(20) NOT NULL,
    ip_address VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider VARCHAR(40) NOT NULL,
    external_event_id VARCHAR(120) NOT NULL,
    event_type VARCHAR(60) NOT NULL,
    payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(provider, external_event_id)
);

CREATE INDEX IF NOT EXISTS idx_order_status_history_order ON order_status_history (order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_account ON password_reset_tokens (customer_account_id, expires_at DESC);
CREATE INDEX IF NOT EXISTS idx_lgpd_consents_account ON lgpd_consents (customer_account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_webhook_events_payment ON payment_webhook_events (payment_id);

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP INDEX IF EXISTS idx_payment_webhook_events_payment;
-- DROP INDEX IF EXISTS idx_lgpd_consents_account;
-- DROP INDEX IF EXISTS idx_password_reset_tokens_account;
-- DROP INDEX IF EXISTS idx_order_status_history_order;
-- DROP TABLE IF EXISTS payment_webhook_events;
-- DROP TABLE IF EXISTS lgpd_consents;
-- DROP TABLE IF EXISTS password_reset_tokens;
-- DROP TABLE IF EXISTS order_status_history;
-- COMMIT;
