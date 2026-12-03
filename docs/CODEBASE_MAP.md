# Mapa Vivo do Codebase — Doce Luz

Gerado automaticamente por `npm run ai:map` (`scripts/codebase-map.mjs`). Leia este arquivo antes de explorar multiplas pastas.

## 1. Codigo Fonte (`src/`)
- `src/backend/app.mjs` (1018L, ~9799t) | exports: `createApp`
- `src/backend/catalog-export.mjs` (190L, ~2302t) | exports: `buildCatalogCsv, buildCatalogHtml, BRAND`
- `src/backend/db/pg-persistence.mjs` (235L, ~1984t) | exports: `createPgPersistence`
- `src/backend/mailer.mjs` (264L, ~2388t) | exports: `buildNewOrderEmailForBusiness, buildOrderConfirmationEmailForCustomer, buildPaymentApprovedEmailForBusiness, createResendTransport, createMailer`
- `src/backend/payments/mercadopago.mjs` (150L, ~1239t) | exports: `mapMercadoPagoStatus, mapMercadoPagoMethod, verifyMercadoPagoSignature, createMercadoPagoClient`
- `src/backend/security/crypto.mjs` (218L, ~1774t) | exports: `hashPassword, verifyPassword, signToken, verifyToken`
- `src/backend/security/middleware.mjs` (554L, ~4409t) | exports: `applySecurityHeaders, createRateLimiter, extractBearerOrCookieToken, requireAdminAuth, readJsonBody, parseTrustProxyHops, getClientIp, buildAuthCookie, ...`
- `src/backend/security/validation.mjs` (1518L, ~12410t) | exports: `sanitizeText, sanitizeMultilineText, validateLoginInput, validateCustomerInput, validateProductInput, validateCatalogInput, validateFinancialEntryInput, validateOrderInput, ...`
- `src/backend/server.mjs` (148L, ~1479t)
- `src/backend/store.mjs` (3447L, ~30220t) | exports: `roundMoney, roundQty, createMemoryStore, StoreError, SQL_QUERIES`
- `src/backend/whatsapp/parser.mjs` (216L, ~1938t) | exports: `normalizeForSearch, parseWhatsAppCommand, matchCatalogProduct`
- `src/backend/whatsapp/provider.mjs` (183L, ~1655t) | exports: `verifyMetaWhatsAppSignature, verifyWhatsAppWebhookToken, extractInboundWhatsAppMessages, createWhatsAppProvider, MIN_WEBHOOK_TOKEN_LENGTH`
- `src/backend/whatsapp/service.mjs` (297L, ~3007t) | exports: `createWhatsAppService`
- `src/frontend/css/styles.css` (1598L, ~8095t)
- `src/frontend/index.html` (228L, ~3084t)
- `src/frontend/js/api.mjs` (729L, ~4846t) | exports: `getToken, setToken, getStoredAdmin, setStoredAdmin, clearSession, onUnauthorized, getCustomerToken, setCustomerToken, ...`
- `src/frontend/js/app.mjs` (3373L, ~33668t) | exports: `parseHashRoute, parseRouteHash, initApp, SUPPORTED_VIEWS, STORE_VIEWS`
- `src/frontend/js/charts.mjs` (215L, ~2323t) | exports: `renderMonthlyComparisonSvg, renderClassificationBreakdownSvg`
- `src/frontend/js/formatters.mjs` (187L, ~1254t) | exports: `formatCurrency, formatPercent, formatDateBR, formatMonthShort, calcProfitMargin, slugifyCatalog, escapeHtml, formatClassificationLabel, ...`
- `src/frontend/js/ops-views.mjs` (616L, ~6740t) | exports: `renderStockView, renderWhatsAppView`
- `src/frontend/js/store-helpers.mjs` (152L, ~1230t) | exports: `computeCartSummary, cartToOrderItems, formatOrderStatusLabel, formatPaymentStatusLabel, formatDeliveryLabel, orderStatusBadgeClass, formatCardNumberInput, formatCardExpiryInput, ...`
- `src/frontend/js/store-views.mjs` (1082L, ~11120t) | exports: `openCheckoutModal, renderAccountView, renderMyOrdersView, renderOrderDetailView, renderAdminStoreOrdersView`
- `src/frontend/manifest.json` (27L, ~193t)

## 2. Migrations SQL (`database/migrations/`)
- `database/migrations/001_create_users_and_sessions.sql` (tables: admin_users, audit_logs)
- `database/migrations/002_create_customers.sql` (tables: customers)
- `database/migrations/003_create_products.sql` (tables: products)
- `database/migrations/004_create_catalogs.sql` (tables: catalogs, catalog_items)
- `database/migrations/005_create_orders_and_financial_entries.sql` (tables: orders, order_items, financial_entries)
- `database/migrations/006_create_indexes_and_views.sql` (views: vw_financial_summary_monthly, vw_product_profitability)
- `database/migrations/007_create_store_accounts_payments_notifications.sql` (tables: customer_accounts, store_orders, payments, notification_outbox)
- `database/migrations/008_create_store_lifecycle_lgpd_webhooks.sql` (tables: order_status_history, password_reset_tokens, lgpd_consents, payment_webhook_events)
- `database/migrations/009_create_dynamic_stock_and_whatsapp.sql` (tables: stock_movements, whatsapp_sellers, whatsapp_messages | views: vw_stock_dynamic_status)

## 3. Suites de Teste (`tests/`) e Scripts (`scripts/`)
- `tests/agents.test.mjs` (91L, ~1034t)
- `tests/backend.test.mjs` (798L, ~8745t)
- `tests/dba.test.mjs` (382L, ~3509t)
- `tests/frontend.test.mjs` (368L, ~3362t)
- `tests/security.test.mjs` (837L, ~8427t)
- `scripts/agent-audit.mjs` (214L, ~1754t)
- `scripts/codebase-map.mjs` (117L, ~1102t)
- `scripts/migrate.mjs` (87L, ~784t)
- `scripts/seed-catalog.mjs` (395L, ~3114t)
- `scripts/token-budget.mjs` (175L, ~1465t)

## 4. Comandos `package.json`
- `npm run start`: `node src/backend/server.mjs`
- `npm run dev`: `node --watch src/backend/server.mjs`
- `npm run db:migrate`: `node scripts/migrate.mjs`
- `npm run db:status`: `node scripts/migrate.mjs --status`
- `npm run db:seed:catalog`: `node scripts/seed-catalog.mjs`
- `npm run agent:audit`: `node scripts/agent-audit.mjs`
- `npm run ai:tokens`: `node scripts/token-budget.mjs`
- `npm run ai:map`: `node scripts/codebase-map.mjs`
- `npm run test`: `node --test tests/*.test.mjs`
- `npm run test:dba`: `node --test tests/dba.test.mjs`
- `npm run test:security`: `node --test tests/security.test.mjs`
- `npm run test:backend`: `node --test tests/backend.test.mjs`
- `npm run test:frontend`: `node --test tests/frontend.test.mjs`
- `npm run test:agents`: `node --test tests/agents.test.mjs`
