# Arquitetura e Contratos de Integracao — Sistema Doce Luz

Este documento define o contrato exato entre os quatro dominios (`DBA`, `Security`, `Backend`, `Frontend`) para desenvolvimento desacoplado e testes individuais.

---

## 1. Estrutura de Diretorios

```text
Doce-luz/
├── .agents/
│   ├── agents/          # Definicoes dos agentes (dba, security, backend, frontend)
│   └── skills/          # Skills do projeto para continuidade evolutiva
├── database/
│   ├── migrations/      # Somente migrations SQL numeradas (PostgreSQL 15+)
│   └── README.md        # Guia de execucao futura das migrations e dicionario de dados
├── docs/
│   └── ARCHITECTURE.md  # Contrato entre modulos
├── src/
│   ├── backend/
│   │   ├── security/
│   │   │   ├── crypto.mjs       # Hash de senha (scrypt) e assinatura/verificacao de token HMAC-SHA256
│   │   │   ├── validation.mjs   # Validadores e sanitizadores de payloads (clientes, produtos, lancamentos, catalogos)
│   │   │   └── middleware.mjs   # Headers HTTP de seguranca, CORS, Rate Limiter por IP/rota, extrator de Admin Auth
│   │   ├── store.mjs            # Repositorio de dados em memoria alinhado as migrations + contrato SQL
│   │   ├── app.mjs              # Roteador HTTP puro (recebe store e config injetaveis para testes isolados)
│   │   └── server.mjs           # Entrypoint que sobe o http.Server
│   └── frontend/
│       ├── index.html           # Shell HTML5 Mobile-First + Viewport + Containers
│       ├── manifest.json        # Web App Manifest (instalavel no celular)
│       ├── css/
│       │   └── styles.css       # Design System Mobile-First + Desktop Layout + Impressao/Catalogo
│       └── js/
│           ├── api.mjs          # Cliente HTTP centralizado com gestao de token Admin
│           ├── formatters.mjs   # Formatadores BRL (R$), datas, percentuais, margens e helpers puros
│           ├── charts.mjs       # Gerador puro de graficos SVG responsivos (barras comparativas e rosca/distribuicao)
│           └── app.mjs          # Controlador de rotas/views SPA (Login, Painel, Financeiro, Clientes, Produtos, Catalogos, Vitrine Publica)
└── tests/
    ├── dba.test.mjs             # Suite isolada do DBA
    ├── security.test.mjs        # Suite isolada de Security
    ├── backend.test.mjs         # Suite isolada de Backend
    └── frontend.test.mjs        # Suite isolada de Frontend
```

---

## 2. Dominio DBA (`database/migrations/`)

Regra critica: **Somente criar as migrations SQL**. Nenhum arquivo `.db` ou `.sqlite` deve ser criado.
Dialeto: PostgreSQL 15+, UTF-8, sem emojis, valores monetarios em `NUMERIC(12,2)` (ou centavos inteiros documentados — padrao escolhido: `NUMERIC(12,2)` no SQL e centavos/duas casas arredondadas na aplicacao).
Cada arquivo SQL deve conter blocos claramente demarcados:
- `-- [UP]` (DDL de aplicacao dentro de `BEGIN; ... COMMIT;`)
- `-- [DOWN]` (DDL de reversao comentado ou documentado no rodape para auditoria)

Arquivos obrigatorios:
1. `001_create_users_and_sessions.sql`
   - Tabela `admin_users` (`id UUID PRIMARY KEY`, `name`, `email UNIQUE`, `password_hash`, `role`, `is_active`, `last_login_at`, `created_at`, `updated_at`)
   - Tabela `audit_logs` (`id UUID PRIMARY KEY`, `admin_user_id`, `action`, `entity_type`, `entity_id`, `metadata JSONB`, `ip_address`, `created_at`)
2. `002_create_customers.sql`
   - Tabela `customers` (`id UUID PRIMARY KEY`, `name`, `document`, `email`, `phone`, `city`, `state`, `address`, `notes`, `is_active`, `created_at`, `updated_at`)
3. `003_create_products.sql`
   - Tabela `products` (`id UUID PRIMARY KEY`, `sku UNIQUE`, `name`, `description`, `category`, `unit`, `cost_price NUMERIC(12,2) CHECK (cost_price >= 0)`, `sale_price NUMERIC(12,2) CHECK (sale_price >= 0)`, `stock_qty NUMERIC(12,3) DEFAULT 0`, `min_stock_qty NUMERIC(12,3) DEFAULT 0`, `image_url`, `is_active`, `created_at`, `updated_at`)
4. `004_create_catalogs.sql`
   - Tabela `catalogs` (`id UUID PRIMARY KEY`, `slug UNIQUE`, `title`, `description`, `theme_accent`, `is_published`, `valid_until DATE`, `created_at`, `updated_at`)
   - Tabela `catalog_items` (`id UUID PRIMARY KEY`, `catalog_id REFERENCES catalogs(id) ON DELETE CASCADE`, `product_id REFERENCES products(id) ON DELETE RESTRICT`, `custom_price NUMERIC(12,2)`, `featured BOOLEAN DEFAULT FALSE`, `sort_order INTEGER DEFAULT 0`, `UNIQUE(catalog_id, product_id)`)
5. `005_create_orders_and_financial_entries.sql`
   - Tabela `orders` (`id UUID PRIMARY KEY`, `customer_id REFERENCES customers(id) ON DELETE SET NULL`, `order_number UNIQUE`, `status`, `subtotal_amount NUMERIC(12,2)`, `discount_amount NUMERIC(12,2)`, `total_amount NUMERIC(12,2)`, `total_cost NUMERIC(12,2)`, `payment_method`, `notes`, `occurred_at`, `created_at`, `updated_at`)
   - Tabela `order_items` (`id UUID PRIMARY KEY`, `order_id REFERENCES orders(id) ON DELETE CASCADE`, `product_id REFERENCES products(id) ON DELETE RESTRICT`, `quantity NUMERIC(12,3) CHECK (quantity > 0)`, `unit_cost NUMERIC(12,2)`, `unit_price NUMERIC(12,2)`, `line_total NUMERIC(12,2)`)
   - Tabela `financial_entries` (`id UUID PRIMARY KEY`, `entry_type VARCHAR(16) CHECK (entry_type IN ('ENTRADA', 'SAIDA'))`, `classification VARCHAR(24) CHECK (classification IN ('FATURAMENTO', 'CUSTO_VARIAVEL', 'CUSTO_FIXO', 'DESPESA_OPERACIONAL', 'APORTE', 'OUTROS'))`, `status VARCHAR(16) CHECK (status IN ('PAGO', 'PENDENTE', 'CANCELADO'))`, `description`, `amount NUMERIC(12,2) CHECK (amount > 0)`, `payment_method VARCHAR(24)`, `competence_date DATE`, `paid_at TIMESTAMPTZ`, `customer_id REFERENCES customers(id) ON DELETE SET NULL`, `order_id REFERENCES orders(id) ON DELETE SET NULL`, `notes`, `created_by UUID REFERENCES admin_users(id) ON DELETE SET NULL`, `created_at`, `updated_at`)
6. `006_create_indexes_and_views.sql`
   - Indices de performance (`idx_financial_entries_competence`, `idx_financial_entries_type_status`, `idx_products_category_active`, `idx_customers_name`, `idx_catalogs_slug_published`, etc.)
   - Views analiticas para os paineis:
     - `vw_financial_summary_monthly` (agregando `faturamento_total`, `custos_totais`, `entradas_pagas`, `saidas_pagas`, `saldo_liquido`, `entradas_pendentes`, `saidas_pendentes` por mes)
     - `vw_product_profitability` (margem unitaria em R$ e %, giro e alerta de estoque abaixo do minimo)

---

## 3. Dominio Security (`src/backend/security/`)

Exportacoes obrigatorias para consumo pelo Backend e pelos testes `tests/security.test.mjs`:

### `src/backend/security/crypto.mjs`
- `hashPassword(plainPassword)`: retorna string `scrypt$<saltHex>$<hashHex>` usando `node:crypto.scryptSync`.
- `verifyPassword(plainPassword, storedHash)`: usa `timingSafeEqual`, retorna `boolean` sem vazar timing.
- `signToken(payload, secret, ttlSeconds = 28800)`: assina token compacto Base64URL `<header>.<bodyBase64Url>.<hmacSha256Base64Url>` com `iat` e `exp`.
- `verifyToken(token, secret)`: valida formato, assinatura via `timingSafeEqual` e expiracao (`exp`), retornando `{ valid: true, payload }` ou `{ valid: false, reason }`.

### `src/backend/security/validation.mjs`
- `sanitizeText(value, maxLen = 255)`: remove caracteres de controle e faz trim seguro; escapa/rejeita payloads invalidos.
- `validateLoginInput(body)`: retorna `{ ok, data, errors }`.
- `validateCustomerInput(body, { partial = false } = {})`: valida `name` (obrigatorio), `email` (formato se presente), `phone`, `document` (CPF 11 ou CNPJ 14 digitos opcional), `city`, `state`, `address`, `notes`, `is_active`.
- `validateProductInput(body, { partial = false } = {})`: valida `sku`, `name`, `category`, `unit` (`UN`, `KG`, `KIT`, `CX`, `PCT`), `cost_price >= 0`, `sale_price >= 0`, `stock_qty >= 0`, `min_stock_qty >= 0`, `description`, `image_url`, `is_active`.
- `validateCatalogInput(body, { partial = false } = {})`: valida `title`, `slug` (kebab-case seguro `[a-z0-9-]+`), `description`, `theme_accent`, `is_published`, `valid_until`, `items` (array de `{ product_id, custom_price, featured, sort_order }`).
- `validateFinancialEntryInput(body, { partial = false } = {})`: valida `entry_type` (`ENTRADA` | `SAIDA`), `classification` (`FATURAMENTO` | `CUSTO_VARIAVEL` | `CUSTO_FIXO` | `DESPESA_OPERACIONAL` | `APORTE` | `OUTROS`), `status` (`PAGO` | `PENDENTE` | `CANCELADO`), `description`, `amount > 0`, `payment_method` (`PIX` | `CARTAO_CREDITO` | `CARTAO_DEBITO` | `DINHEIRO` | `BOLETO` | `TRANSFERENCIA`), `competence_date` (`YYYY-MM-DD`), `customer_id`, `notes`.
- `validateOrderInput(body)`: valida `customer_id` (opcional), `payment_method`, `discount_amount >= 0`, `status` (`PAGO` | `PENDENTE`), `competence_date`, `notes`, `items` (array nao-vazio de `{ product_id, quantity > 0, unit_price }`).

### `src/backend/security/middleware.mjs`
- `applySecurityHeaders(res)`: aplica `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Content-Security-Policy` compativel com arquivos locais (`default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'`).
- `createRateLimiter({ windowMs, maxRequests })`: retorna `{ check(key), reset(key) }` retornando `{ allowed, remaining, retryAfterSeconds }`.
- `extractBearerOrCookieToken(req)`: extrai token de `Authorization: Bearer <token>` ou cookie `doceluz_token`.
- `requireAdminAuth(req, secret)`: retorna `{ authenticated: true, admin }` ou `{ authenticated: false, status: 401|403, error }`.
- `readJsonBody(req, maxBytes = 1048576)`: le body JSON com limite estrito de tamanho (retorna erro 413 se exceder, 400 se JSON malformado).

---

## 4. Dominio Backend (`src/backend/`)

Exportacao principal em `src/backend/app.mjs`:
- `createApp({ store, authSecret, adminSeed } = {})`: retorna `{ handler, store, config }` onde `handler(req, res)` pode ser passado direto ao `http.createServer(handler)`.

### Endpoints REST Padronizados (JSON UTF-8)

#### Publicos
- `GET /api/health` -> `{ status: "ok", timestamp, dbMode: "migrations-only-memory-adapter" }`
- `POST /api/auth/login` -> `{ token, admin: { id, name, email, role }, expiresIn }` (com rate limit anti-brute-force!)
- `POST /api/auth/logout` -> limpa cookie e retorna `{ ok: true }`
- `GET /api/public/catalogs` -> lista catalogos com `is_published: true` e contagem de itens
- `GET /api/public/catalogs/:slug` -> retorna catalogo publicado + itens enriquecidos com nome, descricao, unidade, preco final (`custom_price ?? sale_price`)

#### Protegidos (Requer Admin Auth: `Authorization: Bearer <token>` ou Cookie)
- `GET /api/auth/me` -> `{ admin: { id, name, email, role } }`
- `GET /api/dashboard?from=YYYY-MM-DD&to=YYYY-MM-DD` -> retorna:
  ```json
  {
    "kpis": {
      "faturamentoBruto": 0,
      "custosTotais": 0,
      "totalEntradas": 0,
      "totalSaidas": 0,
      "saldoLiquido": 0,
      "entradasPendentes": 0,
      "saidasPendentes": 0,
      "margemLiquidaPct": 0,
      "ticketMedio": 0,
      "clientesAtivos": 0,
      "produtosEstoqueBaixo": 0
    },
    "seriesMensal": [
      { "month": "2026-12", "entradas": 0, "saidas": 0, "faturamento": 0, "custos": 0, "saldo": 0 }
    ],
    "porClassificacao": [
      { "classification": "FATURAMENTO", "total": 0 }
    ],
    "estoqueBaixo": [],
    "ultimosLancamentos": []
  }
  ```
- **Clientes**:
  - `GET /api/customers?search=&active=`
  - `POST /api/customers`
  - `PUT /api/customers/:id`
  - `DELETE /api/customers/:id`
- **Produtos**:
  - `GET /api/products?search=&category=&active=`
  - `POST /api/products`
  - `PUT /api/products/:id`
  - `DELETE /api/products/:id`
- **Catalogos (Admin)**:
  - `GET /api/catalogs`
  - `GET /api/catalogs/:id`
  - `POST /api/catalogs`
  - `PUT /api/catalogs/:id`
  - `DELETE /api/catalogs/:id`
- **Lancamentos Financeiros (Faturamento, Custos, Entradas, Saidas)**:
  - `GET /api/financial-entries?type=&classification=&status=&from=&to=&search=`
  - `POST /api/financial-entries`
  - `PUT /api/financial-entries/:id`
  - `DELETE /api/financial-entries/:id`
- **Pedidos / Vendas Rapidas (Integracao Produto + Cliente + Estoque + Faturamento/Custo)**:
  - `GET /api/orders`
  - `POST /api/orders` -> cria o pedido, baixa estoque dos produtos vendidos, gera automaticamente lancamento de `ENTRADA` (`FATURAMENTO`) com valor liquido do pedido e, se o custo total dos itens > 0, registra o custo correspondente (`total_cost` no pedido + lancamento opcional ou apuracao clara — padrao: gera lancamento `ENTRADA`/`FATURAMENTO` do pedido e lancamento `SAIDA`/`CUSTO_VARIAVEL` de CMV dos itens vendidos quando `recordCmv !== false`, mantendo faturamento, custos, entradas e saidas 100% conciliados!).

#### Arquivos Estaticos do Frontend
- `GET /` e demais assets seguros em `src/frontend/` servidos com MIME types corretos (`text/html`, `text/css`, `text/javascript`, `application/manifest+json`, `image/svg+xml`) e protecao contra Path Traversal.

---

## 5. Dominio Frontend (`src/frontend/`)

Requisitos de UX e Engenharia:
1. **Zero Emojis**: usar icones `<svg>` inline limpos.
2. **Mobile-First Real + Web Desktop**:
   - Mobile (`< 768px`): Header compacto no topo, cards empilhados de facil leitura, botoes de acao primarios acessiveis ao polegar, Bottom Navigation fixa com 5 secoes principais (`Painel`, `Financeiro`, `Vendas/Produtos`, `Clientes`, `Catalogos`).
   - Desktop (`>= 768px`): Sidebar lateral fixa a esquerda com marca Doce Luz, usuario logado e navegacao completa; area principal fluida com grids de KPIs em 4 colunas, graficos lado a lado e tabelas ricas.
3. **Fluxos Completos**:
   - **Tela de Login Admin**: e-mail/senha, feedback de erro claro, atalho para visualizar a **Vitrine Publica de Catalogos** sem login.
   - **Painel Executivo**: filtro de datas, cards de Faturamento, Custos, Entradas, Saidas, Saldo Liquido, Margem (%), Pendencias, grafico SVG comparativo mensal (Entradas vs Saidas / Faturamento vs Custos), alertas de estoque baixo e ultimas movimentacoes.
   - **Modulo Financeiro (Entradas, Saidas, Faturamento e Custos)**: abas rapidas (`Todos`, `Entradas`, `Saidas`, `Faturamento`, `Custos`), busca/filtro por periodo e status, modal/drawer para Novo Lancamento e para **Nova Venda Rapida** (seleciona cliente + itens de produtos -> alimenta faturamento, entradas, CMV e baixa estoque!), marcacao rapida como `PAGO` e exclusao/edicao.
   - **Modulo Clientes**: listagem responsiva, busca, cadastro/edicao/ativacao.
   - **Modulo Produtos**: listagem com SKU, custo, preco de venda, margem calculada em R$ e %, estoque atual vs minimo (badge `[ESTOQUE BAIXO]` quando `stock_qty <= min_stock_qty`), cadastro/edicao.
   - **Modulo Catalogos + Vitrine Publica**: criacao/edicao de catalogos selecionando produtos e precos customizados, toggle publicado/rascunho, link direto para abrir a **Vitrine Publica Mobile-First** (`#vitrine/<slug>`) pronta para apresentar ou compartilhar com clientes no celular.
