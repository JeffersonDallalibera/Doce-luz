-- ============================================================================
-- Migration: 001_create_users_and_sessions.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Cria tabelas de administradores (admin_users) e trilha de
--            auditoria de seguranca e operacoes (audit_logs).
-- ============================================================================

-- [UP]
BEGIN;

CREATE TABLE IF NOT EXISTS admin_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(120) NOT NULL,
    email VARCHAR(160) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'ADMIN' CHECK (role IN ('ADMIN', 'MANAGER', 'OPERATOR')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_admin_users_name_not_empty CHECK (LENGTH(TRIM(name)) > 0),
    CONSTRAINT chk_admin_users_email_not_empty CHECK (LENGTH(TRIM(email)) > 3)
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    admin_user_id UUID REFERENCES admin_users(id) ON DELETE SET NULL,
    action VARCHAR(64) NOT NULL,
    entity_type VARCHAR(64) NOT NULL,
    entity_id UUID,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_audit_logs_action_not_empty CHECK (LENGTH(TRIM(action)) > 0),
    CONSTRAINT chk_audit_logs_entity_type_not_empty CHECK (LENGTH(TRIM(entity_type)) > 0)
);

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP TABLE IF EXISTS audit_logs;
-- DROP TABLE IF EXISTS admin_users;
-- COMMIT;
