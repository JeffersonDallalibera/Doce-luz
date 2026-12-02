-- ============================================================================
-- Migration: 009_create_dynamic_stock_and_whatsapp.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Cria estrutura de estoque dinamico (stock_movements e view
--            vw_stock_dynamic_status) e integracao WhatsApp para vendedores
--            (whatsapp_sellers e whatsapp_messages com idempotencia).
-- ============================================================================

-- [UP]
BEGIN;

CREATE TABLE IF NOT EXISTS stock_movements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    movement_type VARCHAR(24) NOT NULL CHECK (
        movement_type IN (
            'ENTRADA_PRODUCAO',
            'ENTRADA_COMPRA',
            'SAIDA_VENDA',
            'SAIDA_PERDA',
            'AJUSTE_INVENTARIO',
            'ESTORNO_CANCELAMENTO'
        )
    ),
    quantity_delta NUMERIC(12,3) NOT NULL CHECK (quantity_delta <> 0),
    balance_before NUMERIC(12,3) NOT NULL CHECK (balance_before >= 0),
    balance_after NUMERIC(12,3) NOT NULL CHECK (balance_after >= 0),
    unit_cost NUMERIC(12,2) CHECK (unit_cost IS NULL OR unit_cost >= 0),
    source VARCHAR(24) NOT NULL DEFAULT 'ADMIN' CHECK (
        source IN ('ADMIN', 'LOJA_ONLINE', 'WHATSAPP', 'SISTEMA')
    ),
    order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
    reason VARCHAR(255),
    actor_label VARCHAR(120),
    created_by UUID REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_sellers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(120) NOT NULL,
    phone VARCHAR(24) NOT NULL UNIQUE,
    can_check_stock BOOLEAN NOT NULL DEFAULT TRUE,
    can_register_sale BOOLEAN NOT NULL DEFAULT TRUE,
    can_adjust_stock BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_whatsapp_sellers_name_not_empty CHECK (LENGTH(TRIM(name)) > 0),
    CONSTRAINT chk_whatsapp_sellers_phone_not_empty CHECK (LENGTH(TRIM(phone)) >= 10)
);

CREATE TABLE IF NOT EXISTS whatsapp_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    external_message_id VARCHAR(128) UNIQUE,
    seller_id UUID REFERENCES whatsapp_sellers(id) ON DELETE SET NULL,
    sender_phone VARCHAR(24) NOT NULL,
    group_jid VARCHAR(120),
    direction VARCHAR(12) NOT NULL DEFAULT 'INBOUND' CHECK (direction IN ('INBOUND', 'OUTBOUND')),
    message_text TEXT NOT NULL,
    parsed_intent VARCHAR(32),
    order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
    reply_text TEXT,
    status VARCHAR(24) NOT NULL DEFAULT 'PROCESSADA' CHECK (
        status IN ('PROCESSADA', 'ERRO', 'IGNORADA', 'NAO_AUTORIZADA')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_product_date
    ON stock_movements (product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_movements_source
    ON stock_movements (source, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_sellers_phone
    ON whatsapp_sellers (phone);

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_created
    ON whatsapp_messages (created_at DESC);

CREATE OR REPLACE VIEW vw_stock_dynamic_status AS
SELECT
    p.id AS product_id,
    p.sku,
    p.name,
    p.category,
    p.unit,
    p.cost_price,
    p.sale_price,
    p.stock_qty,
    p.min_stock_qty,
    COALESCE(res.reserved_qty, 0.000)::NUMERIC(12,3) AS reserved_qty,
    GREATEST(p.stock_qty - COALESCE(res.reserved_qty, 0.000), 0.000)::NUMERIC(12,3) AS available_qty,
    COALESCE(mov.entries_30d, 0.000)::NUMERIC(12,3) AS entries_30d,
    COALESCE(mov.exits_30d, 0.000)::NUMERIC(12,3) AS exits_30d,
    CASE
        WHEN p.stock_qty <= 0 THEN 'ESGOTADO'
        WHEN p.stock_qty <= p.min_stock_qty THEN 'ESTOQUE_BAIXO'
        ELSE 'OK'
    END AS stock_status,
    p.is_active
FROM products p
LEFT JOIN (
    SELECT oi.product_id, SUM(oi.quantity) AS reserved_qty
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    WHERE o.status = 'PENDENTE'
    GROUP BY oi.product_id
) res ON res.product_id = p.id
LEFT JOIN (
    SELECT
        sm.product_id,
        SUM(CASE WHEN sm.quantity_delta > 0 THEN sm.quantity_delta ELSE 0 END) AS entries_30d,
        SUM(CASE WHEN sm.quantity_delta < 0 THEN ABS(sm.quantity_delta) ELSE 0 END) AS exits_30d
    FROM stock_movements sm
    WHERE sm.created_at >= NOW() - INTERVAL '30 days'
    GROUP BY sm.product_id
) mov ON mov.product_id = p.id;

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP VIEW IF EXISTS vw_stock_dynamic_status;
-- DROP INDEX IF EXISTS idx_whatsapp_messages_created;
-- DROP INDEX IF EXISTS idx_whatsapp_sellers_phone;
-- DROP INDEX IF EXISTS idx_stock_movements_source;
-- DROP INDEX IF EXISTS idx_stock_movements_product_date;
-- DROP TABLE IF EXISTS whatsapp_messages;
-- DROP TABLE IF EXISTS whatsapp_sellers;
-- DROP TABLE IF EXISTS stock_movements;
-- COMMIT;
