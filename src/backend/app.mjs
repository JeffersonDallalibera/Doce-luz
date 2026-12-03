import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { createMemoryStore, StoreError } from './store.mjs';
import { createMailer } from './mailer.mjs';
import { buildCatalogCsv, buildCatalogHtml } from './catalog-export.mjs';
import {
  createWhatsAppProvider,
  extractInboundWhatsAppMessages,
  verifyMetaWhatsAppSignature,
  verifyWhatsAppWebhookToken,
} from './whatsapp/provider.mjs';
import { createWhatsAppService } from './whatsapp/service.mjs';
import { signToken } from './security/crypto.mjs';
import {
  ROLE_LABELS,
  buildPermissionMatrix,
  canAccessRoute,
  listRolePermissions,
  listRoleViews,
  normalizeAdminRole,
  roleHasPermission,
} from './security/permissions.mjs';
import {
  applySecurityHeaders,
  createRateLimiter,
  requireAdminAuth,
  requireCustomerAuth,
  readJsonBody,
  readBinaryBody,
  getClientIp,
  parseTrustProxyHops,
  buildAuthCookie,
  buildLogoutCookie,
} from './security/middleware.mjs';
import {
  validateLoginInput,
  validateCustomerInput,
  validateProductInput,
  validateCatalogInput,
  validateFinancialEntryInput,
  validateOrderInput,
  validateCustomerSignupInput,
  validateStoreOrderInput,
  validateStorePaymentInput,
  validatePasswordResetRequestInput,
  validatePasswordResetConfirmInput,
  validateStoreOrderStatusInput,
  validateManualPaymentInput,
  validateAccountDeletionInput,
  validateImageUploadPayload,
  IMAGE_UPLOAD_MAX_BYTES,
  validateStockMovementInput,
  validateWhatsAppSellerInput,
  validateWhatsAppSimulateInput,
  validateAdminUserInput,
  validatePublicContactInput,
} from './security/validation.mjs';
import {
  verifyMercadoPagoSignature,
  mapMercadoPagoStatus,
  mapMercadoPagoMethod,
} from './payments/mercadopago.mjs';
import {
  buildPixPayload,
  validatePixKey,
  validatePixAmount,
  validatePixTxid,
  deriveTxid,
} from './payments/pix.mjs';
import { encodeQr, qrToSvg } from './payments/qrcode.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_STATIC_DIR = path.resolve(__dirname, '..', 'frontend');
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_ASSETS_DIR = path.join(PROJECT_ROOT, 'assets');
const DEFAULT_UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(PROJECT_ROOT, 'uploads');
const SAFE_IMAGE_PATH = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*\.(jpg|jpeg|png|webp)$/i;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  constructor(statusCode, message, errors) {
    super(message);
    this.statusCode = statusCode;
    this.errors = errors;
  }
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function assertValid(result) {
  if (!result.ok) {
    throw new HttpError(400, 'Dados invalidos.', result.errors);
  }
  return result.data;
}

/**
 * Fabrica da aplicacao HTTP (API REST + Loja Online + arquivos estaticos).
 * @param {{ store?: object, authSecret?: string, adminSeed?: object, tokenTtlSeconds?: number, staticDir?: string, mailer?: object, mail?: { mode?: string, notifyEmail?: string, transport?: Function, logger?: object }, publicBaseUrl?: string, loginRateLimit?: { windowMs?: number, maxRequests?: number } }} [options]
 */
/**
 * Normaliza a URL publica usada em links de e-mail e retorno de pagamento:
 * remove espacos e barras finais (https://site.com.br/ -> https://site.com.br),
 * evitando links como https://site.com.br//#conta.
 */
export function normalizePublicBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

export function createApp({
  store,
  authSecret,
  adminSeed,
  tokenTtlSeconds = Number(process.env.TOKEN_TTL_SECONDS) || 28800,
  staticDir = DEFAULT_STATIC_DIR,
  mailer,
  mail = {},
  publicBaseUrl = process.env.PUBLIC_BASE_URL || '',
  loginRateLimit = { windowMs: 15 * 60 * 1000, maxRequests: 10 },
  payments = {},
  orderExpiryMinutes = Number(process.env.ORDER_EXPIRY_MINUTES) || 0,
  manualPaymentExpiryMinutes = Number(process.env.MANUAL_PAYMENT_EXPIRY_MINUTES) || 1440,
  manualPaymentInstructions = process.env.MANUAL_PAYMENT_INSTRUCTIONS || '',
  policyVersion = process.env.PRIVACY_POLICY_VERSION || '1.0',
  persistence = null,
  assetsDir = DEFAULT_ASSETS_DIR,
  uploadsDir = DEFAULT_UPLOADS_DIR,
  whatsapp = {},
  trustProxyHops = process.env.TRUST_PROXY_HOPS,
  nodeEnv = process.env.NODE_ENV,
} = {}) {
  publicBaseUrl = normalizePublicBaseUrl(publicBaseUrl);
  const isProduction = nodeEnv === 'production';
  const proxyHops = parseTrustProxyHops(trustProxyHops);
  const clientIp = (req) => getClientIp(req, proxyHops);
  const paymentMode = payments.mode || process.env.PAYMENT_MODE || 'simulated';
  const mercadoPago = payments.mercadoPago || null;
  const webhookSecret = payments.webhookSecret ?? process.env.MP_WEBHOOK_SECRET ?? '';
  const pixConfig = {
    key: String(payments.pix?.key ?? process.env.PIX_KEY ?? '').trim(),
    merchantName: payments.pix?.merchantName ?? process.env.PIX_MERCHANT_NAME ?? 'Doce Luz Velas',
    merchantCity: payments.pix?.merchantCity ?? process.env.PIX_MERCHANT_CITY ?? 'Sao Paulo',
  };
  const pixEnabled = pixConfig.key !== '' && validatePixKey(pixConfig.key).ok;

  function buildPixResponse({ amount, txid, description }) {
    if (!pixEnabled) {
      throw new HttpError(503, 'Pix nao configurado. Defina PIX_KEY no servidor.');
    }
    const payload = buildPixPayload({
      key: pixConfig.key,
      merchantName: pixConfig.merchantName,
      merchantCity: pixConfig.merchantCity,
      amount,
      txid,
      description,
    });
    return { payload, svg: qrToSvg(encodeQr(payload), { margin: 4 }), amount, txid };
  }
  if (paymentMode === 'mercadopago' && !mercadoPago) {
    throw new Error('PAYMENT_MODE=mercadopago exige o cliente Mercado Pago configurado (MP_ACCESS_TOKEN).');
  }
  // Pagamento simulado NUNCA aprova pedidos em producao: sem gateway real o pedido fica
  // PENDENTE e a equipe da baixa manual apos conferir o credito (POST .../confirm-payment).
  const effectivePaymentMode =
    paymentMode === 'mercadopago' ? 'mercadopago' : isProduction ? 'manual' : 'simulated';
  // Na baixa manual a equipe precisa de tempo para conferir: prazo minimo antes de cancelar.
  const effectiveOrderExpiryMinutes =
    effectivePaymentMode === 'manual' && orderExpiryMinutes > 0
      ? Math.max(orderExpiryMinutes, manualPaymentExpiryMinutes)
      : orderExpiryMinutes;
  const paymentInstructions = String(manualPaymentInstructions || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .slice(0, 500);
  const resolvedStore = store || createMemoryStore({ adminSeed });
  const secret =
    typeof authSecret === 'string' && authSecret.length > 0
      ? authSecret
      : process.env.AUTH_SECRET || randomBytes(32).toString('hex');
  const resolvedMailer =
    mailer ||
    createMailer({
      store: resolvedStore,
      mode: mail.mode || process.env.MAIL_MODE || 'console',
      notifyEmail: mail.notifyEmail || process.env.STORE_NOTIFY_EMAIL || 'pedidos@doceluzvelas.com.br',
      transport: mail.transport || null,
      logger: mail.logger || console,
      publicBaseUrl,
    });

  const adminLoginLimiter = createRateLimiter(loginRateLimit);
  const customerAuthLimiter = createRateLimiter(loginRateLimit);
  const storeOrderLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, maxRequests: 30 });
  const contactLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, maxRequests: 5 });
  const passwordResetLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, maxRequests: 5 });
  const passwordResetEmailLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, maxRequests: 3 });
  const staticRoot = path.resolve(staticDir);
  const assetsRoot = path.resolve(assetsDir);
  const uploadsRoot = path.resolve(uploadsDir);

  const whatsappMode = whatsapp.mode || process.env.WHATSAPP_MODE || 'simulated';
  const whatsappVerifyToken = whatsapp.verifyToken ?? process.env.WHATSAPP_VERIFY_TOKEN ?? '';
  const whatsappAppSecret = whatsapp.appSecret ?? process.env.WHATSAPP_APP_SECRET ?? '';
  const whatsappWebhookToken = whatsapp.webhookToken ?? process.env.WHATSAPP_WEBHOOK_TOKEN ?? '';
  const whatsappAllowedGroup = whatsapp.allowedGroupJid ?? process.env.WHATSAPP_ALLOWED_GROUP_JID ?? '';
  const whatsappAllowAnyGroupMember =
    whatsapp.allowAnyGroupMember ?? (process.env.WHATSAPP_ALLOW_ANY_GROUP_MEMBER === 'true');
  const whatsappProvider =
    whatsapp.provider ||
    createWhatsAppProvider({
      mode: whatsappMode,
      metaAccessToken: whatsapp.metaAccessToken ?? process.env.WHATSAPP_ACCESS_TOKEN ?? '',
      metaPhoneNumberId: whatsapp.metaPhoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
      evolutionUrl: whatsapp.evolutionUrl ?? process.env.EVOLUTION_API_URL ?? '',
      evolutionInstance: whatsapp.evolutionInstance ?? process.env.EVOLUTION_INSTANCE ?? 'doceluz',
      evolutionApiKey: whatsapp.evolutionApiKey ?? process.env.EVOLUTION_API_KEY ?? '',
    });
  const whatsappService = createWhatsAppService({
    store: resolvedStore,
    provider: whatsappProvider,
    allowedGroupJid: whatsappAllowedGroup,
    allowAnyGroupMember: whatsappAllowAnyGroupMember,
  });
  const whatsappWebhookLimiter = createRateLimiter({ windowMs: 60 * 1000, maxRequests: 120 });

  /**
   * Autentica a equipe e aplica o controle de acesso por perfil (security/permissions.mjs).
   * O perfil e o status vem SEMPRE do cadastro atual, nao do token: conta desativada,
   * removida, rebaixada ou com senha trocada perde o acesso na hora.
   */
  function requireAdmin(req) {
    const auth = requireAdminAuth(req, secret);
    if (!auth.authenticated) {
      throw new HttpError(auth.status, auth.error);
    }
    // Fail-closed: sem id ou sem iat nao ha como conferir a conta atual nem a revogacao.
    if (!auth.admin.id || typeof auth.issuedAt !== 'number') {
      throw new HttpError(401, 'Token de autenticacao invalido ou expirado.');
    }
    const fresh = resolvedStore.getAdminById(auth.admin.id);
    if (!fresh || fresh.is_active === false) {
      throw new HttpError(401, 'Conta administrativa nao encontrada ou desativada.');
    }
    // iat tem resolucao de segundos: token emitido no mesmo segundo da troca ainda vale.
    const changedAt = fresh.password_changed_at ? Date.parse(fresh.password_changed_at) : NaN;
    if (Number.isFinite(changedAt) && auth.issuedAt * 1000 + 999 < changedAt) {
      throw new HttpError(401, 'Sessao encerrada apos troca de senha. Entre novamente.');
    }
    const admin = { id: fresh.id, name: fresh.name, email: fresh.email, role: fresh.role };
    const role = normalizeAdminRole(admin.role);
    if (!role) {
      throw new HttpError(403, 'Perfil de acesso invalido. Fale com o administrador.');
    }
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      pathname = '/';
    }
    if (!canAccessRoute(role, req.method || 'GET', pathname)) {
      throw new HttpError(403, 'Seu perfil de acesso nao permite esta operacao.');
    }
    return { admin: { ...admin, role }, actor: { adminId: admin.id, ipAddress: clientIp(req) } };
  }

  function describeAdminAccess(admin) {
    const role = normalizeAdminRole(admin.role) || 'ADMIN';
    return {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      role,
      role_label: ROLE_LABELS[role],
      permissions: listRolePermissions(role),
      views: listRoleViews(role),
    };
  }

  function requireCustomer(req) {
    const auth = requireCustomerAuth(req, secret);
    if (!auth.authenticated) {
      throw new HttpError(auth.status, auth.error);
    }
    const session = resolvedStore.getCustomerAccount(auth.customer.accountId);
    if (!session) {
      throw new HttpError(401, 'Conta nao encontrada ou desativada.');
    }
    return session;
  }

  function issueCustomerToken(session) {
    return signToken(
      {
        sub: session.accountId,
        type: 'customer',
        customer: {
          id: session.id,
          accountId: session.accountId,
          name: session.name,
          email: session.email,
        },
      },
      secret,
      tokenTtlSeconds
    );
  }

  function enforceRate(limiter, key, res) {
    const result = limiter.check(key);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
    }
  }

  /* --- Rotas --- */

  const routes = [];
  function route(method, pattern, handler) {
    const keys = [];
    const regex = new RegExp(
      '^' +
        pattern.replace(/:([a-zA-Z_]+)/g, (_, key) => {
          keys.push(key);
          return '([^/]+)';
        }) +
        '/?$'
    );
    routes.push({ method, regex, keys, handler });
  }

  route('GET', '/api/health', async () => {
    let database = 'memory';
    if (persistence) {
      try {
        await persistence.ping();
        database = 'postgresql:ok';
      } catch {
        database = 'postgresql:indisponivel';
      }
    }
    return {
      __status: database === 'postgresql:indisponivel' ? 503 : 200,
      status: database === 'postgresql:indisponivel' ? 'degraded' : 'ok',
      timestamp: new Date().toISOString(),
      dbMode: resolvedStore.mode || 'migrations-only-memory-adapter',
      database,
    };
  });

  /* Autenticacao Admin */
  route('POST', '/api/auth/login', async ({ req, res }) => {
    const ip = clientIp(req);
    enforceRate(adminLoginLimiter, `admin:${ip}`, res);
    const data = assertValid(validateLoginInput(await readJsonBody(req, 16 * 1024)));
    const admin = resolvedStore.authenticateAdmin(data.email, data.password, ip);
    if (!admin) {
      throw new HttpError(401, 'E-mail ou senha invalidos.');
    }
    const publicAdmin = { id: admin.id, name: admin.name, email: admin.email, role: admin.role };
    const token = signToken({ sub: admin.id, admin: publicAdmin }, secret, tokenTtlSeconds);
    res.setHeader('Set-Cookie', buildAuthCookie(token, tokenTtlSeconds));
    return { token, admin: describeAdminAccess(publicAdmin), expiresIn: tokenTtlSeconds };
  });

  /* Equipe - Recuperacao de senha por e-mail (resposta neutra para nao revelar contas) */
  route('POST', '/api/auth/forgot-password', async ({ req, res }) => {
    const ip = clientIp(req);
    enforceRate(passwordResetLimiter, `admin-reset:${ip}`, res);
    const data = assertValid(validatePasswordResetRequestInput(await readJsonBody(req, 4 * 1024)));
    // Limite por e-mail (alem do por IP) contra inundacao da caixa da vitima; estouro e silencioso.
    const perEmail = passwordResetEmailLimiter.check(`admin:${data.email}`);
    const result = perEmail.allowed
      ? resolvedStore.createAdminPasswordResetToken(data.email, { ipAddress: ip, ttlMinutes: 30 })
      : null;
    if (result) {
      // Sem await: o tempo de resposta nao pode revelar se a conta existe.
      resolvedMailer
        .notifyAdminPasswordReset(result.admin, result.token, { ttlMinutes: 30 })
        .catch((err) => console.error(`[ERRO] Falha ao enviar recuperacao de senha: ${err?.message || err}`));
    }
    return {
      ok: true,
      message: 'Se o e-mail pertencer a equipe, enviaremos um link para redefinir a senha.',
    };
  });

  route('POST', '/api/auth/reset-password', async ({ req, res }) => {
    const ip = clientIp(req);
    enforceRate(passwordResetLimiter, `admin-reset-confirm:${ip}`, res);
    const data = assertValid(validatePasswordResetConfirmInput(await readJsonBody(req, 4 * 1024)));
    resolvedStore.resetAdminPasswordWithToken(data.token, data.password, { ipAddress: ip });
    res.setHeader('Set-Cookie', buildLogoutCookie());
    return { ok: true, message: 'Senha redefinida. Entre com a nova senha.' };
  });

  route('POST', '/api/auth/logout', ({ res }) => {
    res.setHeader('Set-Cookie', buildLogoutCookie());
    return { ok: true };
  });

  route('GET', '/api/auth/me', ({ req }) => {
    const { admin } = requireAdmin(req);
    return { admin: describeAdminAccess(admin) };
  });

  route('GET', '/api/admin/permissions', ({ req }) => {
    requireAdmin(req);
    return buildPermissionMatrix();
  });

  /* Vitrine Publica */
  route('GET', '/api/public/catalogs', () => ({ catalogs: resolvedStore.getPublicCatalogs() }));
  route('GET', '/api/public/catalogs/:slug', ({ params }) => {
    const catalog = resolvedStore.getPublicCatalogBySlug(params.slug);
    if (!catalog) {
      throw new HttpError(404, 'Catalogo nao encontrado.');
    }
    return { catalog };
  });

  route('POST', '/api/public/contact', async ({ req, res }) => {
    const ip = clientIp(req);
    enforceRate(contactLimiter, `contact:${ip}`, res);
    const result = validatePublicContactInput(await readJsonBody(req, 8 * 1024));
    if (!result.spam) {
      const data = assertValid(result);
      Promise.resolve(resolvedMailer.notifyContactInquiry(data)).catch((err) => {
        console.log(`[ERRO] Falha ao notificar contato do site: ${err?.message || err}`);
      });
    }
    return {
      __status: 201,
      ok: true,
      message: 'Recebemos sua mensagem. Responderemos em breve.',
    };
  });

  /* Loja Online - Conta do Cliente */
  route('POST', '/api/store/auth/register', async ({ req, res }) => {
    const ip = clientIp(req);
    enforceRate(customerAuthLimiter, `customer:${ip}`, res);
    const data = assertValid(validateCustomerSignupInput(await readJsonBody(req, 16 * 1024)));
    const session = resolvedStore.registerCustomerAccount(data, { ipAddress: ip });
    if (data.accept_terms) {
      resolvedStore.recordConsent(session.accountId, {
        purpose: 'TERMOS_E_PRIVACIDADE',
        granted: true,
        policyVersion,
        ipAddress: ip,
      });
    }
    if (data.accept_marketing !== undefined) {
      resolvedStore.recordConsent(session.accountId, {
        purpose: 'MARKETING',
        granted: data.accept_marketing,
        policyVersion,
        ipAddress: ip,
      });
    }
    return {
      __status: 201,
      token: issueCustomerToken(session),
      customer: session,
      expiresIn: tokenTtlSeconds,
    };
  });

  route('POST', '/api/store/auth/login', async ({ req, res }) => {
    const ip = clientIp(req);
    enforceRate(customerAuthLimiter, `customer:${ip}`, res);
    const data = assertValid(validateLoginInput(await readJsonBody(req, 16 * 1024)));
    const session = resolvedStore.authenticateCustomer(data.email, data.password, ip);
    if (!session) {
      throw new HttpError(401, 'E-mail ou senha invalidos.');
    }
    return { token: issueCustomerToken(session), customer: session, expiresIn: tokenTtlSeconds };
  });

  route('GET', '/api/store/me', ({ req }) => ({ customer: requireCustomer(req) }));

  /* Loja Online - Recuperacao de senha (resposta neutra para nao revelar e-mails cadastrados) */
  route('POST', '/api/store/auth/forgot-password', async ({ req, res }) => {
    const ip = clientIp(req);
    enforceRate(passwordResetLimiter, `reset:${ip}`, res);
    const data = assertValid(validatePasswordResetRequestInput(await readJsonBody(req, 4 * 1024)));
    const perEmail = passwordResetEmailLimiter.check(`store:${data.email}`);
    const result = perEmail.allowed ? resolvedStore.createPasswordResetToken(data.email, { ipAddress: ip }) : null;
    if (result) {
      // Sem await: o tempo de resposta nao pode revelar se a conta existe.
      resolvedMailer
        .notifyPasswordReset(result.session, result.token, { ttlMinutes: 60 })
        .catch((err) => console.error(`[ERRO] Falha ao enviar recuperacao de senha: ${err?.message || err}`));
    }
    return {
      ok: true,
      message: 'Se o e-mail estiver cadastrado, enviaremos um link para redefinir a senha.',
    };
  });

  route('POST', '/api/store/auth/reset-password', async ({ req, res }) => {
    const ip = clientIp(req);
    enforceRate(passwordResetLimiter, `reset-confirm:${ip}`, res);
    const data = assertValid(validatePasswordResetConfirmInput(await readJsonBody(req, 4 * 1024)));
    const session = resolvedStore.resetPasswordWithToken(data.token, data.password, { ipAddress: ip });
    return { token: issueCustomerToken(session), customer: session, expiresIn: tokenTtlSeconds };
  });

  /* Loja Online - LGPD (portabilidade e exclusao pelo titular) */
  route('GET', '/api/store/me/export', ({ req }) => {
    const session = requireCustomer(req);
    return { export: resolvedStore.exportCustomerData(session.accountId) };
  });

  route('DELETE', '/api/store/me', async ({ req, res }) => {
    const session = requireCustomer(req);
    const ip = clientIp(req);
    enforceRate(customerAuthLimiter, `customer:${ip}`, res);
    const data = assertValid(validateAccountDeletionInput(await readJsonBody(req, 4 * 1024)));
    if (!resolvedStore.authenticateCustomer(session.email, data.password, ip)) {
      throw new HttpError(401, 'Senha incorreta.');
    }
    return resolvedStore.deleteCustomerAccount(session.accountId, { ipAddress: ip });
  });

  /* Loja Online - Pedidos e Pagamento */
  route('GET', '/api/store/config', () => ({
    paymentMode: effectivePaymentMode,
    onlinePayment: effectivePaymentMode !== 'manual',
    manualPaymentInstructions: effectivePaymentMode === 'manual' ? paymentInstructions : '',
    paymentMethods: ['PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'BOLETO'],
    deliveryMethods: ['RETIRADA', 'ENTREGA'],
    orderExpiryMinutes: effectiveOrderExpiryMinutes,
    policyVersion,
    pixEnabled,
  }));

  route('GET', '/api/store/orders/:id/pix', ({ req, params }) => {
    const session = requireCustomer(req);
    const order = resolvedStore.getStoreOrderForAccount(params.id, session.accountId);
    if (!order) {
      throw new HttpError(404, 'Pedido nao encontrado.');
    }
    if (!pixEnabled) {
      throw new HttpError(503, 'Pix nao configurado. Defina PIX_KEY no servidor.');
    }
    if (order.status !== 'PENDENTE') {
      throw new HttpError(409, 'Este pedido nao esta aguardando pagamento.');
    }
    const amountCheck = validatePixAmount(Number(order.total_amount).toFixed(2));
    if (!amountCheck.ok) {
      throw new HttpError(409, 'Valor do pedido invalido para Pix.');
    }
    return buildPixResponse({
      amount: amountCheck.amount,
      txid: deriveTxid(order.order_number),
      description: `Pedido ${order.order_number}`,
    });
  });

  route('GET', '/api/store/orders', ({ req }) => {
    const session = requireCustomer(req);
    return { orders: resolvedStore.listStoreOrdersForAccount(session.accountId) };
  });

  route('GET', '/api/store/orders/:id', ({ req, params }) => {
    const session = requireCustomer(req);
    const order = resolvedStore.getStoreOrderForAccount(params.id, session.accountId);
    if (!order) {
      throw new HttpError(404, 'Pedido nao encontrado.');
    }
    return { order };
  });

  route('POST', '/api/store/orders', async ({ req, res }) => {
    const session = requireCustomer(req);
    enforceRate(storeOrderLimiter, `order:${session.accountId}`, res);
    const data = assertValid(validateStoreOrderInput(await readJsonBody(req, 64 * 1024)));
    const order = resolvedStore.createStoreOrder(data, session, { ipAddress: clientIp(req) });
    await resolvedMailer.notifyNewOrder(order, session);
    return { __status: 201, order };
  });

  route('POST', '/api/store/orders/:id/pay', async ({ req, params }) => {
    const session = requireCustomer(req);
    const existing = resolvedStore.getStoreOrderForAccount(params.id, session.accountId);
    if (!existing) {
      throw new HttpError(404, 'Pedido nao encontrado.');
    }
    if (effectivePaymentMode === 'manual') {
      throw new HttpError(
        409,
        'Pagamento online indisponivel. Seu pedido esta registrado e aguarda a confirmacao do pagamento pela loja.'
      );
    }
    if (paymentMode === 'mercadopago') {
      if (existing.status !== 'PENDENTE') {
        throw new HttpError(409, 'Este pedido nao esta aguardando pagamento.');
      }
      const base = publicBaseUrl || `http://${req.headers.host || 'localhost'}`;
      const preference = await mercadoPago.createPreference(existing, session, { publicBaseUrl: base });
      return {
        order: existing,
        payment: null,
        simulated: false,
        redirectUrl: preference.initPoint,
        preferenceId: preference.id,
      };
    }
    const data = assertValid(
      validateStorePaymentInput(await readJsonBody(req, 16 * 1024), existing.payment_method)
    );
    const result = resolvedStore.payStoreOrder(params.id, session.accountId, data, {
      ipAddress: clientIp(req),
    });
    if (result.payment.status === 'APROVADO') {
      await resolvedMailer.notifyPaymentApproved(result.order, result.payment, session);
    }
    return {
      ...result,
      simulated: true,
      pix:
        data.method === 'PIX'
          ? { copyPaste: `00020126SIMULADO-DOCELUZ-${result.order.order_number}`, expiresInSeconds: 1800 }
          : null,
    };
  });

  /* Admin - Pix copia-e-cola e QR Code */
  route('GET', '/api/pix', ({ req, query }) => {
    requireAdmin(req);
    const errors = [];
    const amountCheck = validatePixAmount(query.get('amount'));
    if (!amountCheck.ok) errors.push({ field: 'amount', message: amountCheck.error });
    const rawTxid = query.get('txid');
    let txid = '***';
    if (rawTxid) {
      const txCheck = validatePixTxid(rawTxid);
      if (txCheck.ok) txid = txCheck.txid;
      else errors.push({ field: 'txid', message: txCheck.error });
    }
    if (errors.length) {
      throw new HttpError(400, 'Dados invalidos.', errors);
    }
    const description = String(query.get('description') || '').slice(0, 40);
    return buildPixResponse({ amount: amountCheck.amount, txid, description });
  });

  /* Admin - Painel e Cadastros */
  route('GET', '/api/dashboard', ({ req, query }) => {
    requireAdmin(req);
    return resolvedStore.getDashboard({ from: query.get('from'), to: query.get('to') });
  });

  route('GET', '/api/today', ({ req, query }) => {
    const { admin } = requireAdmin(req);
    const date = query.get('date');
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new StoreError('Data invalida. Use o formato YYYY-MM-DD.', 400, 'INVALID_DATE');
    }
    const overview = resolvedStore.getTodayOverview({ today: date || undefined });
    // Contas a pagar e a receber sao dados financeiros: so para perfis com financial.manage.
    if (!roleHasPermission(admin.role, 'financial.manage')) {
      const { contasVencendo, aReceber, ...rest } = overview;
      return { ...rest, financeiroOculto: true };
    }
    return overview;
  });

  function crud(basePath, { list, get, create, update, remove, validate, listKey, entityKey, listFilters }) {
    route('GET', basePath, ({ req, query }) => {
      requireAdmin(req);
      const filters = {};
      for (const [param, key] of Object.entries(listFilters || {})) {
        const value = query.get(param);
        if (value !== null && value !== '') filters[key] = value;
      }
      return { [listKey]: list(filters) };
    });
    if (get) {
      route('GET', `${basePath}/:id`, ({ req, params }) => {
        requireAdmin(req);
        const entity = get(params.id);
        if (!entity) throw new HttpError(404, 'Registro nao encontrado.');
        return { [entityKey]: entity };
      });
    }
    route('POST', basePath, async ({ req }) => {
      const { actor } = requireAdmin(req);
      const data = assertValid(validate(await readJsonBody(req), { partial: false }));
      return { __status: 201, [entityKey]: create(data, actor) };
    });
    route('PUT', `${basePath}/:id`, async ({ req, params }) => {
      const { actor } = requireAdmin(req);
      const data = assertValid(validate(await readJsonBody(req), { partial: true }));
      return { [entityKey]: update(params.id, data, actor) };
    });
    route('DELETE', `${basePath}/:id`, ({ req, params }) => {
      const { actor } = requireAdmin(req);
      return remove(params.id, actor);
    });
  }

  const s = resolvedStore;
  crud('/api/customers', {
    list: s.listCustomers, get: s.getCustomerById, create: s.createCustomer,
    update: s.updateCustomer, remove: s.deleteCustomer, validate: validateCustomerInput,
    listKey: 'customers', entityKey: 'customer', listFilters: { search: 'search', active: 'active' },
  });
  crud('/api/products', {
    list: s.listProducts, get: s.getProductById, create: s.createProduct,
    update: s.updateProduct, remove: s.deleteProduct, validate: validateProductInput,
    listKey: 'products', entityKey: 'product',
    listFilters: { search: 'search', category: 'category', active: 'active' },
  });
  /* Admin - Upload seguro de imagens e Exportacao em tempo real do catalogo */
  route('POST', '/api/uploads/images', async ({ req }) => {
    requireAdmin(req);
    const buffer = await readBinaryBody(req, IMAGE_UPLOAD_MAX_BYTES);
    const mimeType = req.headers['content-type'] || '';
    const valid = assertValid(validateImageUploadPayload({ mimeType, buffer }));
    fs.mkdirSync(uploadsRoot, { recursive: true });
    const filename = `${randomUUID()}.${valid.ext}`;
    fs.writeFileSync(path.join(uploadsRoot, filename), buffer);
    return {
      __status: 201,
      image_url: `/uploads/${filename}`,
      mimeType: valid.mimeType,
      size: buffer.length,
    };
  });

  function handleCatalogExport({ req, res, query, catalogId = null }) {
    requireAdmin(req);
    const format = String(query.get('format') || 'json').trim().toLowerCase();
    const data = s.getCatalogExportData({ catalogId });
    const slugPart = data.catalog?.slug || 'catalogo-completo-doce-luz';

    if (format === 'json') {
      return { export: data };
    }
    if (format === 'csv') {
      const csv = buildCatalogCsv(data);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${slugPart}.csv"`,
        'Content-Length': Buffer.byteLength(csv),
        'Cache-Control': 'no-store',
      });
      res.end(csv);
      return { __raw: true };
    }
    if (format === 'html') {
      const base = publicBaseUrl || `http://${req.headers.host || 'localhost'}`;
      const html = buildCatalogHtml(data, { baseUrl: base });
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(html),
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return { __raw: true };
    }
    throw new HttpError(400, "Formato invalido. Use 'json', 'csv' ou 'html'.");
  }

  route('GET', '/api/catalogs/export', ({ req, res, query }) =>
    handleCatalogExport({ req, res, query, catalogId: null })
  );
  route('GET', '/api/catalogs/:id/export', ({ req, res, params, query }) =>
    handleCatalogExport({ req, res, query, catalogId: params.id })
  );

  crud('/api/catalogs', {
    list: s.listCatalogs, get: s.getCatalogById, create: s.createCatalog,
    update: s.updateCatalog, remove: s.deleteCatalog, validate: validateCatalogInput,
    listKey: 'catalogs', entityKey: 'catalog',
  });
  crud('/api/financial-entries', {
    list: s.listFinancialEntries, get: s.getFinancialEntryById, create: s.createFinancialEntry,
    update: s.updateFinancialEntry, remove: s.deleteFinancialEntry,
    validate: validateFinancialEntryInput, listKey: 'entries', entityKey: 'entry',
    listFilters: {
      type: 'type', classification: 'classification', status: 'status',
      from: 'from', to: 'to', search: 'search',
    },
  });

  route('GET', '/api/orders', ({ req, query }) => {
    requireAdmin(req);
    return {
      orders: s.listOrders({
        status: query.get('status') || undefined,
        customer_id: query.get('customer_id') || undefined,
        from: query.get('from') || undefined,
        to: query.get('to') || undefined,
      }),
    };
  });

  route('POST', '/api/orders', async ({ req }) => {
    const { actor } = requireAdmin(req);
    const data = assertValid(validateOrderInput(await readJsonBody(req)));
    return { __status: 201, ...s.createOrder(data, actor) };
  });

  route('POST', '/api/orders/:id/cancel', async ({ req, params }) => {
    const { actor } = requireAdmin(req);
    const body = await readJsonBody(req, 8 * 1024).catch(() => ({}));
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 240) : null;
    const order = s.cancelOrder(params.id, { reason, actor });
    return { order };
  });

  route('GET', '/api/customers/:id/summary', ({ req, params }) => {
    requireAdmin(req);
    return s.getCustomerSummary(params.id);
  });

  route('GET', '/api/reports/dre', ({ req, query }) => {
    requireAdmin(req);
    return s.getDreReport({
      from: query.get('from') || undefined,
      to: query.get('to') || undefined,
    });
  });

  route('GET', '/api/reports/financial.csv', ({ req, res, query }) => {
    requireAdmin(req);
    const entries = s.listFinancialEntries({
      from: query.get('from') || undefined,
      to: query.get('to') || undefined,
      type: query.get('type') || undefined,
      classification: query.get('classification') || undefined,
      status: query.get('status') || undefined,
    });
    const safeCell = (val) => {
      let text = String(val ?? '');
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      if (/[";\n\r]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
      return text;
    };
    const header = ['Data', 'Tipo', 'Classificacao', 'Status', 'Descricao', 'Valor', 'Pagamento', 'Observacoes'];
    const lines = [header.join(';')];
    for (const e of entries) {
      lines.push(
        [
          safeCell(e.competence_date),
          safeCell(e.entry_type),
          safeCell(e.classification),
          safeCell(e.status),
          safeCell(e.description),
          Number(e.amount || 0).toFixed(2).replace('.', ','),
          safeCell(e.payment_method || ''),
          safeCell(e.notes || ''),
        ].join(';')
      );
    }
    const csv = `\uFEFF${lines.join('\r\n')}\r\n`;
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="financeiro-doce-luz.csv"',
      'Content-Length': Buffer.byteLength(csv),
      'Cache-Control': 'no-store',
    });
    res.end(csv);
    return { __raw: true };
  });

  route('GET', '/api/notifications', ({ req, query }) => {
    requireAdmin(req);
    return { notifications: s.listNotifications({ status: query.get('status') || undefined }) };
  });

  /* Admin - Estoque Dinamico (Visao Geral, Reservas e Kardex de Movimentacoes) */
  route('GET', '/api/stock/overview', ({ req, query }) => {
    requireAdmin(req);
    return s.getStockOverview({
      search: query.get('search') || undefined,
      status: query.get('status') || undefined,
      category: query.get('category') || undefined,
    });
  });

  route('GET', '/api/stock/movements', ({ req, query }) => {
    requireAdmin(req);
    return {
      movements: s.listStockMovements({
        product_id: query.get('product_id') || undefined,
        type: query.get('type') || undefined,
        source: query.get('source') || undefined,
        from: query.get('from') || undefined,
        to: query.get('to') || undefined,
        limit: query.get('limit') || 100,
      }),
    };
  });

  route('POST', '/api/stock/movements', async ({ req }) => {
    const { admin, actor } = requireAdmin(req);
    const data = assertValid(validateStockMovementInput(await readJsonBody(req, 16 * 1024)));
    return {
      __status: 201,
      ...s.recordStockMovement(data, { ...actor, source: 'ADMIN', actorLabel: admin.name || 'Administrador' }),
    };
  });

  /* Admin - Central WhatsApp (Vendedores, Historico, Config e Simulador) */
  crud('/api/admin-users', {
    list: s.listAdminUsers,
    get: s.getAdminById,
    create: s.createAdminUser,
    update: s.updateAdminUser,
    remove: s.deleteAdminUser,
    validate: validateAdminUserInput,
    listKey: 'admins',
    entityKey: 'admin',
  });

  crud('/api/whatsapp/sellers', {
    list: s.listWhatsAppSellers,
    get: s.getWhatsAppSellerById,
    create: s.createWhatsAppSeller,
    update: s.updateWhatsAppSeller,
    remove: s.deleteWhatsAppSeller,
    validate: validateWhatsAppSellerInput,
    listKey: 'sellers',
    entityKey: 'seller',
  });

  route('GET', '/api/whatsapp/messages', ({ req, query }) => {
    requireAdmin(req);
    return {
      messages: s.listWhatsAppMessages({
        limit: query.get('limit') || 80,
        seller_id: query.get('seller_id') || undefined,
      }),
    };
  });

  route('GET', '/api/whatsapp/config', ({ req }) => {
    requireAdmin(req);
    return {
      mode: whatsappMode,
      allowedGroupJid: whatsappService.allowedGroupJid || '',
      allowAnyGroupMember: whatsappAllowAnyGroupMember,
      evolutionInstance: whatsapp.evolutionInstance ?? process.env.EVOLUTION_INSTANCE ?? 'doceluz',
      webhookPath: '/api/webhooks/whatsapp',
    };
  });

  route('GET', '/api/whatsapp/status', async ({ req }) => {
    requireAdmin(req);
    if (typeof whatsappProvider.getConnectionState === 'function') {
      return { status: await whatsappProvider.getConnectionState() };
    }
    return { status: { mode: whatsappMode, connected: whatsappMode === 'simulated', state: whatsappMode } };
  });

  route('GET', '/api/whatsapp/qrcode', async ({ req }) => {
    requireAdmin(req);
    if (typeof whatsappProvider.getQrCode !== 'function') {
      throw new HttpError(400, 'Provedor WhatsApp atual nao suporta geracao de QR Code.');
    }
    const qr = await whatsappProvider.getQrCode();
    if (!qr.ok) {
      throw new HttpError(502, qr.error || 'Nao foi possivel obter o QR Code do WhatsApp.');
    }
    return { qr };
  });

  route('POST', '/api/whatsapp/simulate', async ({ req }) => {
    requireAdmin(req);
    const data = assertValid(validateWhatsAppSimulateInput(await readJsonBody(req, 16 * 1024)));
    const result = await whatsappService.processInboundMessage({
      externalMessageId: `sim-${randomUUID()}`,
      senderPhone: data.phone,
      replyTarget: data.group_jid || data.phone,
      groupJid: data.group_jid,
      isGroup: Boolean(data.group_jid),
      text: data.message,
      sendReply: false,
    });
    return { result };
  });

  /**
   * Autentica o webhook WhatsApp em TODOS os modos (fail-closed):
   *  - meta: assinatura HMAC-SHA256 (X-Hub-Signature-256) com WHATSAPP_APP_SECRET.
   *  - evolution: token compartilhado WHATSAPP_WEBHOOK_TOKEN no header X-Webhook-Token
   *    (ou ?token= na URL do webhook global da Evolution).
   *  - simulated: recusado em producao; fora de producao exige o token se ele estiver configurado.
   */
  function authenticateWhatsAppWebhook(req, rawBuf, query) {
    if (whatsappMode === 'meta') {
      const ok = verifyMetaWhatsAppSignature({
        rawBody: rawBuf,
        signatureHeader: req.headers['x-hub-signature-256'],
        appSecret: whatsappAppSecret,
      });
      if (!ok) throw new HttpError(401, 'Assinatura do webhook Meta WhatsApp invalida.');
      return;
    }
    if (whatsappMode === 'simulated' && isProduction) {
      throw new HttpError(403, 'Webhook WhatsApp desabilitado no modo simulado em producao.');
    }
    if (whatsappMode === 'simulated' && !whatsappWebhookToken) return;
    const provided = req.headers['x-webhook-token'] || query.get('token') || '';
    if (!verifyWhatsAppWebhookToken(provided, whatsappWebhookToken)) {
      throw new HttpError(401, 'Token do webhook WhatsApp invalido.');
    }
  }

  /* Webhook Publico WhatsApp (Meta Cloud API + Evolution API v2) */
  route('GET', '/api/webhooks/whatsapp', ({ res, query }) => {
    const mode = query.get('hub.mode');
    const token = query.get('hub.verify_token');
    const challenge = query.get('hub.challenge') || '';
    if (mode === 'subscribe' && whatsappVerifyToken && token === whatsappVerifyToken) {
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': Buffer.byteLength(challenge),
      });
      res.end(challenge);
      return { __raw: true };
    }
    throw new HttpError(403, 'Verificacao do webhook WhatsApp recusada.');
  });

  route('POST', '/api/webhooks/whatsapp', async ({ req, res, query }) => {
    enforceRate(whatsappWebhookLimiter, `wa:${clientIp(req)}`, res);
    const rawBuf = await readBinaryBody(req, 256 * 1024);
    authenticateWhatsAppWebhook(req, rawBuf, query);
    let payload;
    try {
      payload = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      throw new HttpError(400, 'Payload JSON do webhook WhatsApp invalido.');
    }

    const inbound = extractInboundWhatsAppMessages(whatsappMode, payload);
    const processed = [];
    for (const msg of inbound) {
      const outcome = await whatsappService.processInboundMessage({
        ...msg,
        sendReply: true,
      });
      processed.push({ status: outcome.status, intent: outcome.intent || null, duplicate: Boolean(outcome.duplicate) });
    }
    return { received: true, count: processed.length, processed };
  });

  /* Admin - Gestao de Pedidos da Loja Online */
  route('GET', '/api/admin/store-orders', ({ req, query }) => {
    requireAdmin(req);
    const status = (query.get('status') || '').toUpperCase() || undefined;
    const fulfillment = (query.get('fulfillment') || '').toUpperCase() || undefined;
    return { orders: s.listStoreOrdersAdmin({ status, fulfillment }) };
  });

  route('PUT', '/api/admin/store-orders/:id/status', async ({ req, params }) => {
    const { actor } = requireAdmin(req);
    const data = assertValid(validateStoreOrderStatusInput(await readJsonBody(req, 8 * 1024)));
    const order = s.updateStoreOrderStatus(params.id, data.status, data.note, actor);
    const contact = s.getStoreOrderContact(params.id);
    if (data.status === 'CANCELADO') {
      await resolvedMailer.notifyOrderCancelled(order, contact, data.note);
    } else {
      await resolvedMailer.notifyOrderStatus(order, contact, data.status, data.note);
    }
    return { order };
  });

  route('POST', '/api/admin/store-orders/:id/confirm-payment', async ({ req, params }) => {
    const { actor } = requireAdmin(req);
    if (effectivePaymentMode === 'mercadopago') {
      // Com gateway ativo a confirmacao vem do webhook; baixa manual poderia cobrar o cliente duas vezes.
      throw new HttpError(409, 'Com o Mercado Pago ativo a confirmacao do pagamento e automatica.');
    }
    const data = assertValid(validateManualPaymentInput(await readJsonBody(req, 4 * 1024)));
    const result = s.confirmStorePaymentManually(params.id, data, actor);
    try {
      await resolvedMailer.notifyPaymentApproved(result.order, result.payment, s.getStoreOrderContact(params.id));
    } catch (err) {
      console.error(`[ERRO] Falha ao notificar pagamento confirmado: ${err?.message || err}`);
    }
    return result;
  });

  route('POST', '/api/admin/store-orders/:id/cancel', async ({ req, params }) => {
    const { actor } = requireAdmin(req);
    const body = await readJsonBody(req, 8 * 1024);
    const data = assertValid(
      validateStoreOrderStatusInput({ status: 'CANCELADO', note: body && body.reason })
    );
    const order = s.updateStoreOrderStatus(params.id, 'CANCELADO', data.note, actor);
    await resolvedMailer.notifyOrderCancelled(order, s.getStoreOrderContact(params.id), data.note);
    return { order };
  });

  /* Webhook Mercado Pago (notificacoes de pagamento) */
  route('POST', '/api/payments/webhook/mercadopago', async ({ req, query }) => {
    if (!webhookSecret || !mercadoPago) {
      throw new HttpError(503, 'Webhook de pagamento nao configurado.');
    }
    const body = (await readJsonBody(req, 64 * 1024)) || {};
    const dataId = query.get('data.id') || (body.data && body.data.id) || '';
    const type = query.get('type') || body.type || body.topic || '';
    const valid = verifyMercadoPagoSignature({
      signatureHeader: req.headers['x-signature'],
      requestId: req.headers['x-request-id'],
      dataId,
      secret: webhookSecret,
    });
    if (!valid) {
      throw new HttpError(401, 'Assinatura do webhook invalida.');
    }
    if (type !== 'payment') {
      return { received: true, ignored: true };
    }
    const mpPayment = await mercadoPago.getPayment(dataId);
    const status = mapMercadoPagoStatus(mpPayment.status);
    const result = s.recordProviderPayment({
      provider: 'MERCADO_PAGO',
      externalEventId: `${mpPayment.id}:${mpPayment.status}`,
      eventType: type,
      orderId: mpPayment.external_reference,
      providerRef: String(mpPayment.id),
      status,
      method: mapMercadoPagoMethod(mpPayment.payment_type_id),
      amount: mpPayment.transaction_amount ?? null,
      payload: { id: mpPayment.id, status: mpPayment.status, status_detail: mpPayment.status_detail },
    });
    if (!result.duplicate && status === 'APROVADO' && result.order && result.payment) {
      await resolvedMailer.notifyPaymentApproved(
        result.order,
        result.payment,
        s.getStoreOrderContact(result.order.id)
      );
    }
    return { received: true, duplicate: result.duplicate };
  });

  /**
   * Cancela pedidos da loja nao pagos dentro do prazo e notifica os envolvidos.
   * Executado periodicamente pelo server.mjs quando ORDER_EXPIRY_MINUTES > 0.
   */
  async function runOrderExpiry(maxAgeMinutes = effectiveOrderExpiryMinutes, now = new Date()) {
    if (!maxAgeMinutes || maxAgeMinutes <= 0) return [];
    const expired = s.expireUnpaidOrders(maxAgeMinutes, now);
    if (persistence && expired.length > 0) {
      await persistence.flush();
    }
    for (const order of expired) {
      await resolvedMailer.notifyOrderCancelled(
        order,
        s.getStoreOrderContact(order.id),
        'Pagamento nao confirmado dentro do prazo.'
      );
    }
    return expired;
  }

  /* --- Arquivos estaticos --- */

  function serveMediaFile(req, res, rootDir, relPath) {
    if (!SAFE_IMAGE_PATH.test(relPath)) {
      return sendJson(res, 403, { error: 'Acesso negado.' });
    }
    const target = path.resolve(rootDir, relPath);
    if (!target.startsWith(rootDir + path.sep)) {
      return sendJson(res, 403, { error: 'Acesso negado.' });
    }
    let stat = null;
    try {
      stat = fs.statSync(target);
    } catch {
      stat = null;
    }
    if (!stat || !stat.isFile()) {
      return sendJson(res, 404, { error: 'Imagem nao encontrada.' });
    }
    const ext = path.extname(target).toLowerCase();
    const content = fs.readFileSync(target);
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': content.length,
      'Cache-Control': 'public, max-age=3600',
    });
    if (req.method === 'HEAD') return res.end();
    return res.end(content);
  }

  function serveStatic(req, res, pathname) {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return sendJson(res, 400, { error: 'Caminho invalido.' });
    }
    if (decoded.includes('\0')) {
      return sendJson(res, 400, { error: 'Caminho invalido.' });
    }

    if (decoded.startsWith('/uploads/')) {
      return serveMediaFile(req, res, uploadsRoot, decoded.slice('/uploads/'.length));
    }
    if (decoded.startsWith('/assets/')) {
      return serveMediaFile(req, res, assetsRoot, decoded.slice('/assets/'.length));
    }

    const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const target = path.resolve(staticRoot, relative);
    if (target !== staticRoot && !target.startsWith(staticRoot + path.sep)) {
      return sendJson(res, 403, { error: 'Acesso negado.' });
    }

    let filePath = target;
    let stat = null;
    try {
      stat = fs.statSync(filePath);
      if (stat.isDirectory()) {
        filePath = path.join(filePath, 'index.html');
        stat = fs.statSync(filePath);
      }
    } catch {
      stat = null;
    }

    if (!stat) {
      if (path.extname(relative)) {
        return sendJson(res, 404, { error: 'Arquivo nao encontrado.' });
      }
      filePath = path.join(staticRoot, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType =
      path.basename(filePath) === 'manifest.json'
        ? 'application/manifest+json; charset=utf-8'
        : MIME_TYPES[ext] || 'application/octet-stream';

    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    if (req.method === 'HEAD') return res.end();
    return res.end(content);
  }

  /* --- Handler principal --- */

  async function handler(req, res) {
    applySecurityHeaders(res);
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return sendJson(res, 400, { error: 'URL invalida.' });
    }
    const pathname = url.pathname;

    try {
      if (pathname.startsWith('/api/')) {
        const method = (req.method || 'GET').toUpperCase();
        let pathMatched = false;
        for (const r of routes) {
          const match = r.regex.exec(pathname);
          if (!match) continue;
          pathMatched = true;
          if (r.method !== method) continue;
          const params = {};
          r.keys.forEach((key, idx) => {
            params[key] = decodeURIComponent(match[idx + 1]);
          });
          let result;
          try {
            result = await r.handler({ req, res, params, query: url.searchParams });
          } finally {
            if (persistence && method !== 'GET' && method !== 'HEAD') {
              await persistence.flush();
            }
          }
          if (result?.__raw || res.headersSent) {
            return;
          }
          const { __status: status = 200, ...payload } = result || {};
          return sendJson(res, status, payload);
        }
        if (pathMatched) {
          return sendJson(res, 405, { error: 'Metodo nao permitido.' });
        }
        return sendJson(res, 404, { error: 'Rota nao encontrada.' });
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendJson(res, 405, { error: 'Metodo nao permitido.' });
      }
      return serveStatic(req, res, pathname);
    } catch (err) {
      const status = err instanceof HttpError || err instanceof StoreError
        ? err.statusCode
        : Number.isInteger(err?.statusCode)
          ? err.statusCode
          : 500;
      const exposeMessage = status < 500 || (err instanceof HttpError && status === 503);
      if (!exposeMessage) {
        console.error(`[ERRO] ${req.method} ${pathname}: ${err?.stack || err}`);
      }
      const payload = { error: exposeMessage ? err.message : 'Erro interno do servidor.' };
      if (Array.isArray(err?.errors)) payload.errors = err.errors;
      if (err?.code && err instanceof StoreError) payload.code = err.code;
      if (res.headersSent) return res.end();
      return sendJson(res, status, payload);
    }
  }

  return {
    handler,
    store: resolvedStore,
    mailer: resolvedMailer,
    runOrderExpiry,
    config: {
      tokenTtlSeconds,
      staticDir: staticRoot,
      publicBaseUrl,
      paymentMode: effectivePaymentMode,
      orderExpiryMinutes: effectiveOrderExpiryMinutes,
    },
  };
}
