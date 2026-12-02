# Banco de Dados e Migrations SQL - Doce Luz ERP

## 1. Politica Arquitetural (Migrations-Only)

- **[INFO] Regime Migrations-Only**: Este repositorio mantem exclusivamente os scripts DDL versionados em `database/migrations/` para dialeto **PostgreSQL 15+**.
- **[INFO] Sem Banco Local Acoplado**: Nenhum arquivo binario `.db` ou `.sqlite` deve ser criado no projeto. Durante desenvolvimento e execucao de testes automatizados locais, a camada de aplicacao opera sobre repositorio desacoplado homologado contra este contrato relacional.
- **[OK] Transacionalidade e Reversibilidade**: Cada arquivo `.sql` contem um bloco `-- [UP]` envolvido em `BEGIN; ... COMMIT;` e um bloco `-- [DOWN]` documentado ao final com as instrucoes de reversao (`-- DROP ...`) na ordem inversa de dependencia.

---

## 2. Ordem Sequencial de Execucao das Migrations

| Ordem | Arquivo | Objetos Criados |
| :--- | :--- | :--- |
| 001 | `001_create_users_and_sessions.sql` | Tabelas `admin_users`, `audit_logs` |
| 002 | `002_create_customers.sql` | Tabela `customers` |
| 003 | `003_create_products.sql` | Tabela `products` |
| 004 | `004_create_catalogs.sql` | Tabelas `catalogs`, `catalog_items` |
| 005 | `005_create_orders_and_financial_entries.sql` | Tabelas `orders`, `order_items`, `financial_entries` |
| 006 | `006_create_indexes_and_views.sql` | Indices secundarios + Views `vw_financial_summary_monthly`, `vw_product_profitability` |
| 007 | `007_create_store_accounts_payments_notifications.sql` | Tabelas da Loja Online `customer_accounts`, `store_orders`, `payments`, `notification_outbox` + indices |
| 008 | `008_create_store_lifecycle_lgpd_webhooks.sql` | Tabelas `order_status_history`, `password_reset_tokens`, `lgpd_consents`, `payment_webhook_events` + indices |

---

## 3. Dicionario de Dados Resumido

### 3.1 Seguranca e Auditoria (`001`)
- **`admin_users`**: Cadastro de usuarios administrativos (`id UUID PK`, `name`, `email UNIQUE`, `password_hash`, `role` em `ADMIN | MANAGER | OPERATOR`, `is_active`, `last_login_at`, `created_at`, `updated_at`).
- **`audit_logs`**: Trilha imutavel de eventos (`id UUID PK`, `admin_user_id FK -> admin_users ON DELETE SET NULL`, `action`, `entity_type`, `entity_id`, `metadata JSONB`, `ip_address`, `created_at`).

### 3.2 Clientes (`002`)
- **`customers`**: Base de clientes (`id UUID PK`, `name`, `document`, `email`, `phone`, `city`, `state CHAR(2)`, `address`, `notes`, `is_active`, `created_at`, `updated_at`).

### 3.3 Produtos e Estoque (`003`)
- **`products`**: Catalogo mestre de itens (`id UUID PK`, `sku UNIQUE`, `name`, `description`, `category`, `unit` em `UN | KG | KIT | CX | PCT`, `cost_price NUMERIC(12,2) >= 0`, `sale_price NUMERIC(12,2) >= 0`, `stock_qty NUMERIC(12,3) >= 0`, `min_stock_qty NUMERIC(12,3) >= 0`, `image_url`, `is_active`, `created_at`, `updated_at`).

### 3.4 Catalogos e Vitrine Publica (`004`)
- **`catalogs`**: Colecoes comerciais e vitrines publicas (`id UUID PK`, `slug UNIQUE`, `title`, `description`, `theme_accent`, `is_published`, `valid_until DATE`, `created_at`, `updated_at`).
- **`catalog_items`**: Associacao N:N enriquecida entre catalogos e produtos (`id UUID PK`, `catalog_id FK -> catalogs ON DELETE CASCADE`, `product_id FK -> products ON DELETE RESTRICT`, `custom_price NUMERIC(12,2)`, `featured`, `sort_order`, `UNIQUE(catalog_id, product_id)`).

### 3.5 Pedidos e Livro Razao Financeiro (`005`)
- **`orders`**: Cabecalho de vendas e pedidos (`id UUID PK`, `customer_id FK -> customers ON DELETE SET NULL`, `order_number UNIQUE`, `status` em `PAGO | PENDENTE | CANCELADO`, `subtotal_amount`, `discount_amount`, `total_amount`, `total_cost` em `NUMERIC(12,2) >= 0`, `payment_method`, `notes`, `occurred_at`, `created_at`, `updated_at`).
- **`order_items`**: Itens vendidos por pedido com snapshot historico de preco e custo (`id UUID PK`, `order_id FK -> orders ON DELETE CASCADE`, `product_id FK -> products ON DELETE RESTRICT`, `quantity NUMERIC(12,3) > 0`, `unit_cost`, `unit_price`, `line_total` em `NUMERIC(12,2) >= 0`).
- **`financial_entries`**: Lancamentos financeiros consolidados (`id UUID PK`, `entry_type` em `ENTRADA | SAIDA`, `classification` em `FATURAMENTO | CUSTO_VARIAVEL | CUSTO_FIXO | DESPESA_OPERACIONAL | APORTE | OUTROS`, `status` em `PAGO | PENDENTE | CANCELADO`, `description`, `amount NUMERIC(12,2) > 0`, `payment_method`, `competence_date DATE`, `paid_at TIMESTAMPTZ`, `customer_id FK`, `order_id FK`, `notes`, `created_by FK -> admin_users`, `created_at`, `updated_at`).

### 3.6 Views Analiticas (`006`)
- **`vw_financial_summary_monthly`**: Consolida por `reference_month` (`YYYY-MM`) os indicadores `faturamento_total`, `custos_totais`, `entradas_pagas`, `saidas_pagas`, `saldo_liquido`, `entradas_pendentes` e `saidas_pendentes`.
- **`vw_product_profitability`**: Calcula por produto `unit_margin_amount`, `unit_margin_pct`, `is_low_stock` (`stock_qty <= min_stock_qty`), `units_sold` e `gross_revenue`.

### 3.7 Loja Online (`007`)
- **`customer_accounts`**: Login dos clientes da loja (`id UUID PK`, `customer_id FK -> customers ON DELETE CASCADE UNIQUE`, `email UNIQUE` minusculo, `password_hash` scrypt, `is_active`, `last_login_at`, `created_at`, `updated_at`).
- **`store_orders`**: Metadados do pedido feito pelo site (`order_id FK -> orders ON DELETE CASCADE UNIQUE`, `customer_account_id FK -> customer_accounts ON DELETE SET NULL`, `catalog_id FK -> catalogs ON DELETE SET NULL`, `channel = LOJA_ONLINE`, `delivery_method` em `RETIRADA | ENTREGA`, `delivery_address` obrigatorio para entrega, `customer_notes`).
- **`payments`**: Tentativas de pagamento online (`order_id FK -> orders ON DELETE CASCADE`, `method` em `PIX | CARTAO_CREDITO | CARTAO_DEBITO | BOLETO`, `status` em `PENDENTE | APROVADO | RECUSADO | CANCELADO`, `amount > 0`, `provider` padrao `SIMULADO` enquanto o gateway real nao for integrado, `provider_ref` unico por provedor, `failure_reason`, `paid_at`).
- **`notification_outbox`**: Fila de e-mails transacionais (`channel = EMAIL`, `recipient`, `subject`, `body`, `status` em `PENDENTE | ENVIADO | FALHOU`, `event_type`, `order_id FK -> orders ON DELETE SET NULL`, `attempts`, `last_error`, `sent_at`).

### 3.8 Ciclo de Vida da Loja, LGPD e Webhooks (`008`)
- **`order_status_history`**: Historico de atendimento dos pedidos online (`fulfillment_status` em `RECEBIDO | EM_PREPARO | PRONTO | ENVIADO | ENTREGUE | CANCELADO`, `note`, `changed_by FK -> admin_users`).
- **`password_reset_tokens`**: Tokens de redefinicao de senha (apenas o hash SHA-256 `token_hash CHAR(64) UNIQUE` e armazenado, `expires_at`, `used_at`).
- **`lgpd_consents`**: Registro de consentimentos e solicitacoes LGPD (`purpose` em `TERMOS_E_PRIVACIDADE | MARKETING | EXCLUSAO_DE_DADOS`, `granted`, `policy_version`, `ip_address`).
- **`payment_webhook_events`**: Eventos recebidos do gateway (Mercado Pago) com idempotencia `UNIQUE(provider, external_event_id)` e `payload JSONB`.
---

## 4. Instrucoes de Execucao em Homologacao / Producao (`psql`)

Defina a variavel `DATABASE_URL` apontando para uma instancia PostgreSQL 15+ e aplique as migrations em ordem estrita com parada imediata em caso de erro (`ON_ERROR_STOP=1`).

### PowerShell (Windows)

```powershell
Get-ChildItem -Path .\database\migrations\*.sql | Sort-Object Name | ForEach-Object {
    Write-Host "[INFO] Aplicando migration: $($_.Name)"
    psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f $_.FullName
    if ($LASTEXITCODE -ne 0) {
        throw "[ERRO] Falha ao aplicar $($_.Name)"
    }
}
Write-Host "[OK] Todas as migrations foram aplicadas com sucesso."
```

### Bash (Linux / macOS / CI)

```bash
set -euo pipefail
for migration in $(ls -1 database/migrations/*.sql | sort); do
  echo "[INFO] Aplicando migration: ${migration}"
  psql "${DATABASE_URL}" -v ON_ERROR_STOP=1 -f "${migration}"
done
echo "[OK] Todas as migrations foram aplicadas com sucesso."
```

---

## 5. Validacao Automatizada de Schema

Para validar estaticamente a integridade estrutural das migrations, constraints, views e conformidade arquitetural:

```powershell
npm run test:dba
```
