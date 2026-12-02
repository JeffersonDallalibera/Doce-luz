-- ============================================================================
-- Migration: 006_create_indexes_and_views.sql
-- Projeto: Doce Luz ERP
-- Dialeto: PostgreSQL 15+
-- Descricao: Cria indices secundarios de performance e views analiticas
--            para consolidacao mensal financeira e lucratividade de produtos.
-- ============================================================================

-- [UP]
BEGIN;

CREATE INDEX IF NOT EXISTS idx_audit_logs_admin_created
    ON audit_logs (admin_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_customers_name
    ON customers (name);

CREATE INDEX IF NOT EXISTS idx_customers_active
    ON customers (is_active);

CREATE INDEX IF NOT EXISTS idx_products_category_active
    ON products (category, is_active);

CREATE INDEX IF NOT EXISTS idx_products_low_stock
    ON products (is_active)
    WHERE stock_qty <= min_stock_qty;

CREATE INDEX IF NOT EXISTS idx_catalogs_slug_published
    ON catalogs (slug, is_published);

CREATE INDEX IF NOT EXISTS idx_catalog_items_catalog_sort
    ON catalog_items (catalog_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_orders_customer_occurred
    ON orders (customer_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_items_order
    ON order_items (order_id);

CREATE INDEX IF NOT EXISTS idx_order_items_product
    ON order_items (product_id);

CREATE INDEX IF NOT EXISTS idx_financial_entries_competence
    ON financial_entries (competence_date DESC);

CREATE INDEX IF NOT EXISTS idx_financial_entries_type_status
    ON financial_entries (entry_type, status);

CREATE INDEX IF NOT EXISTS idx_financial_entries_classification
    ON financial_entries (classification, status);

CREATE INDEX IF NOT EXISTS idx_financial_entries_order
    ON financial_entries (order_id);

CREATE OR REPLACE VIEW vw_financial_summary_monthly AS
SELECT
    TO_CHAR(DATE_TRUNC('month', fe.competence_date), 'YYYY-MM') AS reference_month,
    COALESCE(
        SUM(fe.amount) FILTER (
            WHERE fe.entry_type = 'ENTRADA'
              AND fe.classification = 'FATURAMENTO'
              AND fe.status <> 'CANCELADO'
        ),
        0.00
    )::NUMERIC(12,2) AS faturamento_total,
    COALESCE(
        SUM(fe.amount) FILTER (
            WHERE fe.entry_type = 'SAIDA'
              AND fe.classification IN ('CUSTO_VARIAVEL', 'CUSTO_FIXO', 'DESPESA_OPERACIONAL')
              AND fe.status <> 'CANCELADO'
        ),
        0.00
    )::NUMERIC(12,2) AS custos_totais,
    COALESCE(
        SUM(fe.amount) FILTER (
            WHERE fe.entry_type = 'ENTRADA'
              AND fe.status = 'PAGO'
        ),
        0.00
    )::NUMERIC(12,2) AS entradas_pagas,
    COALESCE(
        SUM(fe.amount) FILTER (
            WHERE fe.entry_type = 'SAIDA'
              AND fe.status = 'PAGO'
        ),
        0.00
    )::NUMERIC(12,2) AS saidas_pagas,
    (
        COALESCE(
            SUM(fe.amount) FILTER (
                WHERE fe.entry_type = 'ENTRADA'
                  AND fe.status = 'PAGO'
            ),
            0.00
        ) - COALESCE(
            SUM(fe.amount) FILTER (
                WHERE fe.entry_type = 'SAIDA'
                  AND fe.status = 'PAGO'
            ),
            0.00
        )
    )::NUMERIC(12,2) AS saldo_liquido,
    COALESCE(
        SUM(fe.amount) FILTER (
            WHERE fe.entry_type = 'ENTRADA'
              AND fe.status = 'PENDENTE'
        ),
        0.00
    )::NUMERIC(12,2) AS entradas_pendentes,
    COALESCE(
        SUM(fe.amount) FILTER (
            WHERE fe.entry_type = 'SAIDA'
              AND fe.status = 'PENDENTE'
        ),
        0.00
    )::NUMERIC(12,2) AS saidas_pendentes
FROM financial_entries fe
GROUP BY DATE_TRUNC('month', fe.competence_date)
ORDER BY DATE_TRUNC('month', fe.competence_date) DESC;

CREATE OR REPLACE VIEW vw_product_profitability AS
SELECT
    p.id AS product_id,
    p.sku,
    p.name,
    p.category,
    p.unit,
    p.cost_price,
    p.sale_price,
    (p.sale_price - p.cost_price)::NUMERIC(12,2) AS unit_margin_amount,
    CASE
        WHEN p.sale_price > 0 THEN ROUND(((p.sale_price - p.cost_price) / p.sale_price) * 100, 2)
        ELSE 0.00
    END AS unit_margin_pct,
    p.stock_qty,
    p.min_stock_qty,
    (p.stock_qty <= p.min_stock_qty) AS is_low_stock,
    COALESCE(
        SUM(oi.quantity) FILTER (WHERE o.status <> 'CANCELADO'),
        0.000
    )::NUMERIC(12,3) AS units_sold,
    COALESCE(
        SUM(oi.line_total) FILTER (WHERE o.status <> 'CANCELADO'),
        0.00
    )::NUMERIC(12,2) AS gross_revenue,
    p.is_active
FROM products p
LEFT JOIN order_items oi ON oi.product_id = p.id
LEFT JOIN orders o ON o.id = oi.order_id
GROUP BY p.id;

COMMIT;

-- [DOWN]
-- BEGIN;
-- DROP VIEW IF EXISTS vw_product_profitability;
-- DROP VIEW IF EXISTS vw_financial_summary_monthly;
-- DROP INDEX IF EXISTS idx_financial_entries_order;
-- DROP INDEX IF EXISTS idx_financial_entries_classification;
-- DROP INDEX IF EXISTS idx_financial_entries_type_status;
-- DROP INDEX IF EXISTS idx_financial_entries_competence;
-- DROP INDEX IF EXISTS idx_order_items_product;
-- DROP INDEX IF EXISTS idx_order_items_order;
-- DROP INDEX IF EXISTS idx_orders_customer_occurred;
-- DROP INDEX IF EXISTS idx_catalog_items_catalog_sort;
-- DROP INDEX IF EXISTS idx_catalogs_slug_published;
-- DROP INDEX IF EXISTS idx_products_low_stock;
-- DROP INDEX IF EXISTS idx_products_category_active;
-- DROP INDEX IF EXISTS idx_customers_active;
-- DROP INDEX IF EXISTS idx_customers_name;
-- DROP INDEX IF EXISTS idx_audit_logs_admin_created;
-- COMMIT;
