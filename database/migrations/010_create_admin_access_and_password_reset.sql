-- ============================================================================
-- Migration: 010_create_admin_access_and_password_reset.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Controle de acesso administrativo por perfil (ADMIN, MANAGER,
--            OPERATOR), revogacao de sessoes apos troca de senha
--            (admin_users.password_changed_at) e recuperacao de senha por
--            e-mail para a equipe (admin_password_reset_tokens).
-- ============================================================================

-- [UP]
BEGIN;

ALTER TABLE admin_users
    ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS admin_password_reset_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_user_id UUID NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_admin_password_reset_tokens_expiry CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_admin_password_reset_tokens_admin
    ON admin_password_reset_tokens (admin_user_id, expires_at DESC);

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP INDEX IF EXISTS idx_admin_password_reset_tokens_admin;
-- DROP TABLE IF EXISTS admin_password_reset_tokens;
-- ALTER TABLE admin_users DROP COLUMN IF EXISTS password_changed_at;
-- COMMIT;
