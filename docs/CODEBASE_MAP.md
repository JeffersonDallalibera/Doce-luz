# Mapa Vivo do Codebase — Doce Luz

Gerado automaticamente por `npm run ai:map` (`scripts/codebase-map.mjs`). Leia este arquivo antes de explorar multiplas pastas.

## 1. Codigo Fonte (`src/`)
- `src/backend/app.mjs` (1206L, ~11781t) | exports: `createApp`
- `src/backend/catalog-export.mjs` (190L, ~2350t) | exports: `buildCatalogCsv, buildCatalogHtml, BRAND`
- `src/backend/db/pg-persistence.mjs` (236L, ~1993t) | exports: `createPgPersistence`
- `src/backend/mailer.mjs` (296L, ~2780t) | exports: `buildNewOrderEmailForBusiness, buildOrderConfirmationEmailForCustomer, buildPaymentApprovedEmailForBusiness, createResendTransport, createMailer`
- `src/backend/payments/mercadopago.mjs` (150L, ~1239t) | exports: `mapMercadoPagoStatus, mapMercadoPagoMethod, verifyMercadoPagoSignature, createMercadoPagoClient`
- `src/backend/payments/pix.mjs` (137L, ~1341t) | exports: `crc16Ccitt, validatePixKey, validatePixAmount, validatePixTxid, deriveTxid, buildPixPayload, maskPixKey, PIX_MAX_AMOUNT`
- `src/backend/payments/qrcode.mjs` (359L, ~2687t) | exports: `reedSolomonRemainder, encodeQr, qrToSvg, QR_MAX_VERSION`
- `src/backend/security/crypto.mjs` (218L, ~1774t) | exports: `hashPassword, verifyPassword, signToken, verifyToken`
- `src/backend/security/middleware.mjs` (555L, ~4432t) | exports: `applySecurityHeaders, createRateLimiter, extractBearerOrCookieToken, requireAdminAuth, readJsonBody, parseTrustProxyHops, getClientIp, buildAuthCookie, ...`
- `src/backend/security/permissions.mjs` (150L, ~1771t) | exports: `normalizeAdminRole, roleHasPermission, resolveRoutePermission, canAccessRoute, listRolePermissions, listRoleViews, buildPermissionMatrix, ADMIN_ROLES, ...`
- `src/backend/security/validation.mjs` (1589L, ~12965t) | exports: `sanitizeText, sanitizeMultilineText, validateLoginInput, validateCustomerInput, validateProductInput, validateCatalogInput, validateFinancialEntryInput, validateOrderInput, ...`
- `src/backend/server.mjs` (158L, ~1562t)
- `src/backend/store.mjs` (3765L, ~33421t) | exports: `roundMoney, roundQty, createMemoryStore, StoreError, SQL_QUERIES`
- `src/backend/whatsapp/parser.mjs` (216L, ~1991t) | exports: `normalizeForSearch, parseWhatsAppCommand, matchCatalogProduct`
- `src/backend/whatsapp/provider.mjs` (183L, ~1701t) | exports: `verifyMetaWhatsAppSignature, verifyWhatsAppWebhookToken, extractInboundWhatsAppMessages, createWhatsAppProvider, MIN_WEBHOOK_TOKEN_LENGTH`
- `src/backend/whatsapp/service.mjs` (289L, ~3005t) | exports: `createWhatsAppService`
- `src/frontend/css/styles.css` (1728L, ~8615t)
- `src/frontend/index.html` (252L, ~3432t)
- `src/frontend/js/api.mjs` (801L, ~5327t) | exports: `getToken, setToken, getStoredAdmin, setStoredAdmin, clearSession, onUnauthorized, getCustomerToken, setCustomerToken, ...`
- `src/frontend/js/app.mjs` (3664L, ~36404t) | exports: `parseHashRoute, getAllowedViews, getDefaultAdminView, parseResetTokenFromHash, parseRouteHash, initApp, SUPPORTED_VIEWS, STORE_VIEWS`
- `src/frontend/js/charts.mjs` (215L, ~2323t) | exports: `renderMonthlyComparisonSvg, renderClassificationBreakdownSvg`
- `src/frontend/js/formatters.mjs` (187L, ~1254t) | exports: `formatCurrency, formatPercent, formatDateBR, formatMonthShort, calcProfitMargin, slugifyCatalog, escapeHtml, formatClassificationLabel, ...`
- `src/frontend/js/ops-views.mjs` (872L, ~9926t) | exports: `renderStockView, renderWhatsAppView, renderAdminUsersView`
- `src/frontend/js/store-helpers.mjs` (152L, ~1230t) | exports: `computeCartSummary, cartToOrderItems, formatOrderStatusLabel, formatPaymentStatusLabel, formatDeliveryLabel, orderStatusBadgeClass, formatCardNumberInput, formatCardExpiryInput, ...`
- `src/frontend/js/store-views.mjs` (1228L, ~12953t) | exports: `openCheckoutModal, renderAccountView, renderMyOrdersView, renderPixBlockHtml, bindPixCopy, renderOrderDetailView, openAdminPixModal, renderAdminStoreOrdersView`
- `src/frontend/js/today-view.mjs` (157L, ~1416t) | exports: `buildTodayHtml, renderTodayView`
- `src/frontend/js/whatsapp-links.mjs` (118L, ~1219t) | exports: `normalizeBrPhoneForWa, buildWaLink, mensagemConfirmacaoPedido, mensagemPedidoPronto, mensagemCobranca, mensagemCatalogo, mensagemSaudacao, renderWaButton, ...`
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
- `database/migrations/010_create_admin_access_and_password_reset.sql` (tables: admin_password_reset_tokens)

## 3. Suites de Teste (`tests/`) e Scripts (`scripts/`)
- `tests/agents.test.mjs` (91L, ~1057t)
- `tests/backend.test.mjs` (1323L, ~15379t)
- `tests/dba.test.mjs` (395L, ~3748t)
- `tests/frontend.test.mjs` (523L, ~5071t)
- `tests/security.test.mjs` (991L, ~10307t)
- `scripts/agent-audit.mjs` (214L, ~1807t)
- `scripts/codebase-map.mjs` (117L, ~1131t)
- `scripts/migrate.mjs` (87L, ~784t)
- `scripts/seed-catalog.mjs` (395L, ~3212t)
- `scripts/token-budget.mjs` (175L, ~1509t)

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
