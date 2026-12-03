import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';

import {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
} from '../src/backend/security/crypto.mjs';

import {
  sanitizeText,
  sanitizeMultilineText,
  validateLoginInput,
  validateCustomerInput,
  validateProductInput,
  validateCatalogInput,
  validateFinancialEntryInput,
  validateOrderInput,
  validateCustomerSignupInput,
  validateStoreOrderInput,
  validateStorePaymentInput,
  validateImageUploadPayload,
  IMAGE_UPLOAD_MAX_BYTES,
  normalizeWhatsAppPhone,
  validateStockMovementInput,
  validateWhatsAppSellerInput,
} from '../src/backend/security/validation.mjs';
import { verifyMetaWhatsAppSignature, verifyWhatsAppWebhookToken } from '../src/backend/whatsapp/provider.mjs';
import { getClientIp, parseTrustProxyHops } from '../src/backend/security/middleware.mjs';

describe('[SECURITY] Borda: IP do cliente e token do webhook WhatsApp', () => {
  const fakeReq = (xff, remote = '10.10.10.10') => ({
    headers: xff === undefined ? {} : { 'x-forwarded-for': xff },
    socket: { remoteAddress: remote },
  });

  test('[OK] sem proxy confiavel, X-Forwarded-For e ignorado', () => {
    assert.equal(getClientIp(fakeReq('1.2.3.4'), 0), '10.10.10.10');
    assert.equal(getClientIp(fakeReq('1.2.3.4')), '10.10.10.10');
  });

  test('[OK] com 1 proxy confiavel, valor forjado a esquerda e ignorado', () => {
    assert.equal(getClientIp(fakeReq('6.6.6.6, 203.0.113.9'), 1), '203.0.113.9');
    assert.equal(getClientIp(fakeReq('203.0.113.9'), 1), '203.0.113.9');
    assert.equal(getClientIp(fakeReq(undefined), 1), '10.10.10.10');
    assert.equal(getClientIp(fakeReq('lixo<script>, 203.0.113.9'), 2), '203.0.113.9');
    assert.equal(getClientIp(fakeReq(undefined, '::ffff:192.168.0.5'), 0), '192.168.0.5');
  });

  test('[OK] TRUST_PROXY_HOPS invalido vira 0 e e limitado', () => {
    assert.equal(parseTrustProxyHops(undefined), 0);
    assert.equal(parseTrustProxyHops('abc'), 0);
    assert.equal(parseTrustProxyHops('-1'), 0);
    assert.equal(parseTrustProxyHops('1.5'), 0);
    assert.equal(parseTrustProxyHops('2'), 2);
    assert.equal(parseTrustProxyHops('999'), 10);
  });

  test('[OK] token do webhook e comparado em tempo constante e falha fechado', () => {
    const tok = 'a'.repeat(32);
    assert.equal(verifyWhatsAppWebhookToken(tok, tok), true);
    assert.equal(verifyWhatsAppWebhookToken(`${tok}b`, tok), false);
    assert.equal(verifyWhatsAppWebhookToken('', tok), false);
    assert.equal(verifyWhatsAppWebhookToken(undefined, tok), false);
    assert.equal(verifyWhatsAppWebhookToken('', ''), false);
    assert.equal(verifyWhatsAppWebhookToken('curto', 'curto'), false);
  });
});

import {
  applySecurityHeaders,
  createRateLimiter,
  extractBearerOrCookieToken,
  requireAdminAuth,
  readJsonBody,
  buildAuthCookie,
  buildLogoutCookie,
  requireCustomerAuth,
} from '../src/backend/security/middleware.mjs';

function createMockJsonRequest(chunks, headers = {}) {
  let destroyed = false;
  const stream = new Readable({
    read() {
      while (chunks.length > 0) {
        const next = chunks.shift();
        this.push(next);
      }
      this.push(null);
    },
  });
  stream.headers = headers;
  const origDestroy = stream.destroy.bind(stream);
  stream.destroy = (...args) => {
    destroyed = true;
    return origDestroy(...args);
  };
  stream.wasDestroyed = () => destroyed;
  return stream;
}

describe('[SECURITY] Criptografia de Senhas (scrypt)', () => {
  test('hashPassword gera formato scrypt$<saltHex>$<hashHex> com sais unicos', () => {
    const h1 = hashPassword('DoceLuz#2026!');
    const h2 = hashPassword('DoceLuz#2026!');

    assert.notEqual(h1, h2);
    const parts = h1.split('$');
    assert.equal(parts.length, 3);
    assert.equal(parts[0], 'scrypt');
    assert.equal(parts[1].length, 32);
    assert.equal(parts[2].length, 128);
    assert.match(parts[1], /^[0-9a-f]+$/);
    assert.match(parts[2], /^[0-9a-f]+$/);
  });

  test('hashPassword rejeita entradas vazias, nao-string ou gigantes', () => {
    assert.throws(() => hashPassword(''), TypeError);
    assert.throws(() => hashPassword(null), TypeError);
    assert.throws(() => hashPassword(123456), TypeError);
    assert.throws(() => hashPassword('a'.repeat(1025)), RangeError);
  });

  test('verifyPassword valida senha correta e rejeita senha incorreta ou hash adulterado sem lancar erro', () => {
    const hash = hashPassword('SenhaForte@99');
    assert.equal(verifyPassword('SenhaForte@99', hash), true);
    assert.equal(verifyPassword('SenhaErrada@99', hash), false);

    const [prefix, salt, digest] = hash.split('$');
    const flippedLastChar = digest.endsWith('a') ? 'b' : 'a';
    const tamperedDigest = `${prefix}$${salt}$${digest.slice(0, -1)}${flippedLastChar}`;
    assert.equal(verifyPassword('SenhaForte@99', tamperedDigest), false);

    const flippedSaltChar = salt.endsWith('0') ? '1' : '0';
    const tamperedSalt = `${prefix}$${salt.slice(0, -1)}${flippedSaltChar}$${digest}`;
    assert.equal(verifyPassword('SenhaForte@99', tamperedSalt), false);

    assert.equal(verifyPassword('SenhaForte@99', `sha256$${salt}$${digest}`), false);
    assert.equal(verifyPassword('SenhaForte@99', 'formato-invalido'), false);
    assert.equal(verifyPassword('SenhaForte@99', 'scrypt$zz$ff'), false);
    assert.equal(verifyPassword('SenhaForte@99', 'scrypt$abc$def'), false);
    assert.equal(verifyPassword('', hash), false);
    assert.equal(verifyPassword(null, hash), false);
    assert.equal(verifyPassword('SenhaForte@99', null), false);
  });
});

describe('[SECURITY] Tokens Assinados HMAC-SHA256', () => {
  const SECRET = 'segredo-hmac-homologacao-doceluz-2026';

  test('signToken e verifyToken assinam e validam token com iat e exp', () => {
    const token = signToken(
      { id: 'adm-01', name: 'Clara Luz', email: 'admin@doceluz.com', role: 'ADMIN' },
      SECRET,
      3600
    );

    const parts = token.split('.');
    assert.equal(parts.length, 3);

    const verified = verifyToken(token, SECRET);
    assert.equal(verified.valid, true);
    assert.equal(verified.payload.id, 'adm-01');
    assert.equal(verified.payload.email, 'admin@doceluz.com');
    assert.equal(typeof verified.payload.iat, 'number');
    assert.equal(typeof verified.payload.exp, 'number');
    assert.equal(verified.payload.exp - verified.payload.iat, 3600);
  });

  test('verifyToken rejeita assinatura adulterada, payload modificado e secret incorreto', () => {
    const token = signToken({ id: 'adm-01', role: 'GUEST' }, SECRET, 3600);
    const [header, , signature] = token.split('.');

    const forgedBody = Buffer.from(
      JSON.stringify({ id: 'adm-01', role: 'ADMIN', iat: 1700000000, exp: 9999999999 }),
      'utf8'
    ).toString('base64url');
    const forgedToken = `${header}.${forgedBody}.${signature}`;

    const forgedRes = verifyToken(forgedToken, SECRET);
    assert.equal(forgedRes.valid, false);
    assert.equal(forgedRes.reason, 'INVALID_SIGNATURE');

    const wrongSecretRes = verifyToken(token, 'outro-segredo-incorreto');
    assert.equal(wrongSecretRes.valid, false);
    assert.equal(wrongSecretRes.reason, 'INVALID_SIGNATURE');

    const corruptedSigToken = `${token.slice(0, -2)}AA`;
    assert.equal(verifyToken(corruptedSigToken, SECRET).valid, false);
  });

  test('verifyToken rejeita tokens expirados e formatos corrompidos', async () => {
    const expiredToken = signToken({ id: 'adm-01' }, SECRET, -5);
    const expiredRes = verifyToken(expiredToken, SECRET);
    assert.equal(expiredRes.valid, false);
    assert.equal(expiredRes.reason, 'TOKEN_EXPIRED');

    const shortLived = signToken({ id: 'adm-01' }, SECRET, 0.02);
    await new Promise((r) => setTimeout(r, 45));
    const shortLivedRes = verifyToken(shortLived, SECRET);
    assert.equal(shortLivedRes.valid, false);
    assert.equal(shortLivedRes.reason, 'TOKEN_EXPIRED');

    assert.equal(verifyToken('', SECRET).valid, false);
    assert.equal(verifyToken('a.b', SECRET).valid, false);
    assert.equal(verifyToken('a.b.c.d', SECRET).valid, false);
    assert.equal(verifyToken('invalido com espaco.b.c', SECRET).valid, false);
    assert.equal(verifyToken(tokenWithInvalidAlg(SECRET), SECRET).reason, 'INVALID_HEADER');
    assert.equal(verifyToken('a.b.c', '').reason, 'MISSING_SECRET');
  });
});

function tokenWithInvalidAlg(secret) {
  const valid = signToken({ id: '1' }, secret, 300);
  const [, body] = valid.split('.');
  const badHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  // Re-assina com o proprio secret para testar especificamente a validacao de alg apos HMAC
  return signRawForTest(`${badHeader}.${body}`, secret);
}

import { createHmac } from 'node:crypto';
function signRawForTest(signingInput, secret) {
  const sig = createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${sig}`;
}

describe('[SECURITY] Sanitizacao e Validadores de Fronteira', () => {
  test('sanitizeText e sanitizeMultilineText removem control chars e aplicam limite de tamanho', () => {
    const dirty = '  \x00Doce\x07 Luz\nBrigaderia\tGourmet\x1F\x7F  ';
    assert.equal(sanitizeText(dirty, 255), 'Doce LuzBrigaderiaGourmet');
    assert.equal(sanitizeText('ABCDEFGHIJ', 5), 'ABCDE');
    assert.equal(sanitizeText(12345), '');
    assert.equal(sanitizeText(null), '');

    const multiline = '  Linha 1\r\nLinha 2\tDetalhe\x00\x07\x1B  ';
    assert.equal(sanitizeMultilineText(multiline, 200), 'Linha 1\nLinha 2\tDetalhe');
  });

  test('validateLoginInput normaliza e-mail e rejeita credenciais invalidas', () => {
    const okRes = validateLoginInput({
      email: '  ADMIN@DoceLuz.com.br ',
      password: '  Senha Exata 123 ',
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.data.email, 'admin@doceluz.com.br');
    assert.equal(okRes.data.password, '  Senha Exata 123 ');
    assert.deepEqual(okRes.errors, []);

    assert.equal(validateLoginInput({ email: 'invalido', password: '123' }).ok, false);
    assert.equal(validateLoginInput({ email: 'a@b.com', password: '' }).ok, false);
    assert.equal(validateLoginInput({ email: 'a@b.com', password: 'abc\x00def' }).ok, false);
    assert.equal(validateLoginInput(null).ok, false);
  });

  test('validateCustomerInput valida CPF/CNPJ, UF, campos opcionais e modo parcial', () => {
    const full = validateCustomerInput({
      name: '  Maria Clara\x00  ',
      email: 'MARIA@CLIENTE.COM',
      document: '123.456.789-01',
      phone: '(11) 99876-5432',
      city: 'Sao Paulo',
      state: 'sp',
      address: 'Rua das Flores, 100',
      notes: 'Cliente VIP\r\nPrefere entrega a tarde',
    });

    assert.equal(full.ok, true);
    assert.equal(full.data.name, 'Maria Clara');
    assert.equal(full.data.email, 'maria@cliente.com');
    assert.equal(full.data.document, '12345678901');
    assert.equal(full.data.state, 'SP');
    assert.equal(full.data.notes, 'Cliente VIP\nPrefere entrega a tarde');
    assert.equal(full.data.is_active, true);

    const cnpjRes = validateCustomerInput({
      name: 'Confeitaria Parceira LTDA',
      document: '12.345.678/0001-99',
    });
    assert.equal(cnpjRes.ok, true);
    assert.equal(cnpjRes.data.document, '12345678000199');

    const partial = validateCustomerInput({ phone: '11988887777', is_active: false }, { partial: true });
    assert.equal(partial.ok, true);
    assert.deepEqual(partial.data, { phone: '11988887777', is_active: false });

    assert.equal(validateCustomerInput({}, { partial: true }).ok, false);
    assert.equal(validateCustomerInput({ name: 'A' }).ok, false);
    assert.equal(validateCustomerInput({ name: 'Valido', document: '12345' }).ok, false);
    assert.equal(validateCustomerInput({ name: 'Valido', state: '12' }).ok, false);
    assert.equal(validateCustomerInput({ name: '<script>alert(1)</script>' }).ok, false);
  });

  test('validateProductInput normaliza decimais (2 monetario, 3 quantidade) e bloqueia negativos', () => {
    const okRes = validateProductInput({
      sku: 'DOCE-BRIG-01',
      name: 'Caixa Brigadeiro Belga',
      category: 'Brigadeiros',
      unit: 'cx',
      cost_price: 12.346,
      sale_price: '29.9',
      stock_qty: 15.1256,
      min_stock_qty: '3.5',
      image_url: 'https://cdn.doceluz.com/brigadeiro.jpg',
    });

    assert.equal(okRes.ok, true);
    assert.equal(okRes.data.unit, 'CX');
    assert.equal(okRes.data.cost_price, 12.35);
    assert.equal(okRes.data.sale_price, 29.9);
    assert.equal(okRes.data.stock_qty, 15.126);
    assert.equal(okRes.data.min_stock_qty, 3.5);

    const partialRes = validateProductInput({ stock_qty: 8.5 }, { partial: true });
    assert.equal(partialRes.ok, true);
    assert.deepEqual(partialRes.data, { stock_qty: 8.5 });

    assert.equal(
      validateProductInput({
        sku: 'P1',
        name: 'Produto',
        cost_price: -1,
        sale_price: 10,
      }).ok,
      false
    );
    assert.equal(
      validateProductInput({
        sku: 'P1',
        name: 'Produto',
        cost_price: 1,
        sale_price: 10,
        stock_qty: -0.001,
      }).ok,
      false
    );
    assert.equal(
      validateProductInput({
        sku: 'P1',
        name: 'Produto',
        unit: 'LITRO',
        cost_price: 1,
        sale_price: 10,
      }).ok,
      false
    );
    assert.equal(
      validateProductInput({
        sku: 'P1',
        name: 'Produto',
        cost_price: 1,
        sale_price: 10,
        image_url: 'javascript:alert(1)',
      }).ok,
      false
    );
  });

  test('validateCatalogInput garante slug kebab-case seguro, datas reais e unicidade de itens', () => {
    const okRes = validateCatalogInput({
      title: 'Especial de Natal 2026',
      slug: 'especial-natal-2026',
      theme_accent: '#c2410c',
      is_published: true,
      valid_until: '2026-12-25',
      items: [
        { product_id: 'prod-1', custom_price: 45.999, featured: true, sort_order: 1 },
        { product_id: 'prod-2', custom_price: null },
      ],
    });

    assert.equal(okRes.ok, true);
    assert.equal(okRes.data.items.length, 2);
    assert.equal(okRes.data.items[0].custom_price, 46);
    assert.equal(okRes.data.items[1].custom_price, null);
    assert.equal(okRes.data.items[1].featured, false);

    assert.equal(validateCatalogInput({ title: 'Cat', slug: '../etc/passwd' }).ok, false);
    assert.equal(validateCatalogInput({ title: 'Cat', slug: 'Slug Maiusculo' }).ok, false);
    assert.equal(validateCatalogInput({ title: 'Cat', slug: '-invalido-' }).ok, false);
    assert.equal(
      validateCatalogInput({ title: 'Cat', slug: 'valido', valid_until: '2026-02-30' }).ok,
      false
    );
    assert.equal(
      validateCatalogInput({
        title: 'Cat',
        slug: 'valido',
        items: [
          { product_id: 'prod-1', custom_price: 10 },
          { product_id: 'prod-1', custom_price: 12 },
        ],
      }).ok,
      false
    );
    assert.equal(
      validateCatalogInput({
        title: 'Cat',
        slug: 'valido',
        items: [{ product_id: 'prod-1', custom_price: -5 }],
      }).ok,
      false
    );
  });

  test('validateFinancialEntryInput valida enumeracoes, data de competencia e amount > 0', () => {
    const okRes = validateFinancialEntryInput({
      entry_type: 'entrada',
      classification: 'faturamento',
      status: 'pago',
      description: 'Encomenda Casamento',
      amount: 450.556,
      payment_method: 'pix',
      competence_date: '2026-12-02',
      customer_id: 'cust-1',
    });

    assert.equal(okRes.ok, true);
    assert.equal(okRes.data.entry_type, 'ENTRADA');
    assert.equal(okRes.data.classification, 'FATURAMENTO');
    assert.equal(okRes.data.status, 'PAGO');
    assert.equal(okRes.data.payment_method, 'PIX');
    assert.equal(okRes.data.amount, 450.56);

    const partialRes = validateFinancialEntryInput({ status: 'CANCELADO' }, { partial: true });
    assert.equal(partialRes.ok, true);
    assert.deepEqual(partialRes.data, { status: 'CANCELADO' });

    assert.equal(
      validateFinancialEntryInput({
        entry_type: 'ENTRADA',
        classification: 'FATURAMENTO',
        description: 'Zero nao pode',
        amount: 0,
      }).ok,
      false
    );
    assert.equal(
      validateFinancialEntryInput({
        entry_type: 'SAIDA',
        classification: 'CUSTO_FIXO',
        description: 'Negativo nao pode',
        amount: -50,
      }).ok,
      false
    );
    assert.equal(
      validateFinancialEntryInput({
        entry_type: 'INVALIDO',
        classification: 'FATURAMENTO',
        description: 'Teste',
        amount: 10,
      }).ok,
      false
    );
  });

  test('validateOrderInput normaliza quantidades (3 casas) e valores (2 casas) e exige itens validos', () => {
    const okRes = validateOrderInput({
      customer_id: 'cust-99',
      payment_method: 'cartao_credito',
      discount_amount: 5.555,
      status: 'pendente',
      competence_date: '2026-12-02',
      recordCmv: false,
      items: [
        { product_id: 'prod-1', quantity: 1.2556, unit_price: 39.994 },
        { product_id: 'prod-2', quantity: 2 },
      ],
    });

    assert.equal(okRes.ok, true);
    assert.equal(okRes.data.payment_method, 'CARTAO_CREDITO');
    assert.equal(okRes.data.discount_amount, 5.56);
    assert.equal(okRes.data.status, 'PENDENTE');
    assert.equal(okRes.data.recordCmv, false);
    assert.equal(okRes.data.items[0].quantity, 1.256);
    assert.equal(okRes.data.items[0].unit_price, 39.99);
    assert.equal(okRes.data.items[1].unit_price, null);

    assert.equal(validateOrderInput({ items: [] }).ok, false);
    assert.equal(
      validateOrderInput({ items: [{ product_id: 'p1', quantity: 0 }] }).ok,
      false
    );
    assert.equal(
      validateOrderInput({ items: [{ product_id: 'p1', quantity: -2 }] }).ok,
      false
    );
    assert.equal(
      validateOrderInput({
        discount_amount: -1,
        items: [{ product_id: 'p1', quantity: 1 }],
      }).ok,
      false
    );
    assert.equal(
      validateOrderInput({
        status: 'CANCELADO',
        items: [{ product_id: 'p1', quantity: 1 }],
      }).ok,
      false
    );
  });
});

describe('[SECURITY] Middleware HTTP, Rate Limiter, Auth e Limite de Payload', () => {
  test('applySecurityHeaders injeta todos os headers defensivos obrigatorios', () => {
    const headers = new Map();
    const mockRes = {
      setHeader(key, value) {
        headers.set(key, value);
      },
    };

    applySecurityHeaders(mockRes);

    assert.equal(headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(headers.get('X-Frame-Options'), 'DENY');
    assert.equal(headers.get('Referrer-Policy'), 'strict-origin-when-cross-origin');
    assert.ok(headers.get('Permissions-Policy').includes('camera=()'));
    const csp = headers.get('Content-Security-Policy');
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
  });

  test('createRateLimiter bloqueia apos maxRequests, respeita janela temporal e permite reset', () => {
    let fakeNow = 1_000_000;
    const limiter = createRateLimiter({
      windowMs: 60_000,
      maxRequests: 3,
      nowFn: () => fakeNow,
    });

    assert.deepEqual(limiter.check('192.168.0.10'), {
      allowed: true,
      remaining: 2,
      retryAfterSeconds: 0,
    });
    assert.deepEqual(limiter.check('192.168.0.10'), {
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
    assert.deepEqual(limiter.check('192.168.0.10'), {
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 0,
    });

    const blocked = limiter.check('192.168.0.10');
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.equal(blocked.retryAfterSeconds, 60);

    // Outra chave nao e afetada
    assert.equal(limiter.check('192.168.0.11').allowed, true);

    // Reset manual libera imediatamente
    limiter.reset('192.168.0.10');
    assert.equal(limiter.check('192.168.0.10').allowed, true);

    // Expiracao natural da janela
    limiter.check('192.168.0.10');
    limiter.check('192.168.0.10');
    assert.equal(limiter.check('192.168.0.10').allowed, false);

    fakeNow += 60_001;
    assert.equal(limiter.check('192.168.0.10').allowed, true);
  });

  test('extractBearerOrCookieToken e requireAdminAuth suportam Bearer, Cookie, 401 e 403', () => {
    const secret = 'segredo-admin-middleware';
    const adminToken = signToken(
      { id: 'u-1', name: 'Admin Doce Luz', email: 'admin@doceluz.com', role: 'ADMIN' },
      secret,
      3600
    );

    const bearerReq = { headers: { authorization: `Bearer ${adminToken}` } };
    assert.equal(extractBearerOrCookieToken(bearerReq), adminToken);

    const authFromBearer = requireAdminAuth(bearerReq, secret);
    assert.equal(authFromBearer.authenticated, true);
    assert.equal(authFromBearer.admin.id, 'u-1');
    assert.equal(authFromBearer.admin.role, 'ADMIN');

    const cookieString = buildAuthCookie(adminToken, 3600);
    assert.ok(cookieString.includes('HttpOnly'));
    assert.ok(buildLogoutCookie().includes('Max-Age=0'));

    const cookieReq = { headers: { cookie: `theme=warm; doceluz_token=${encodeURIComponent(adminToken)}` } };
    assert.equal(extractBearerOrCookieToken(cookieReq), adminToken);
    assert.equal(requireAdminAuth(cookieReq, secret).authenticated, true);

    // Sem credenciais -> 401
    const missingAuth = requireAdminAuth({ headers: {} }, secret);
    assert.equal(missingAuth.authenticated, false);
    assert.equal(missingAuth.status, 401);

    // Token expirado -> 401
    const expired = signToken({ id: 'u-1', role: 'ADMIN' }, secret, -10);
    const expiredAuth = requireAdminAuth({ headers: { authorization: `Bearer ${expired}` } }, secret);
    assert.equal(expiredAuth.authenticated, false);
    assert.equal(expiredAuth.status, 401);

    // Role sem privilegio administrativo -> 403
    const viewerToken = signToken({ id: 'u-2', email: 'v@doceluz.com', role: 'CUSTOMER' }, secret, 3600);
    const viewerAuth = requireAdminAuth({ headers: { authorization: `Bearer ${viewerToken}` } }, secret);
    assert.equal(viewerAuth.authenticated, false);
    assert.equal(viewerAuth.status, 403);

    // Conta inativa -> 403
    const inactiveToken = signToken(
      { id: 'u-3', email: 'i@doceluz.com', role: 'ADMIN', is_active: false },
      secret,
      3600
    );
    const inactiveAuth = requireAdminAuth(
      { headers: { authorization: `Bearer ${inactiveToken}` } },
      secret
    );
    assert.equal(inactiveAuth.authenticated, false);
    assert.equal(inactiveAuth.status, 403);
  });

  test('readJsonBody le JSON valido, retorna {} para vazio e rejeita 413/400 com seguranca', async () => {
    const validReq = createMockJsonRequest(['{"name":"Trufa","price":', '8.5}']);
    const parsed = await readJsonBody(validReq, 1024);
    assert.deepEqual(parsed, { name: 'Trufa', price: 8.5 });

    const emptyReq = createMockJsonRequest([]);
    assert.deepEqual(await readJsonBody(emptyReq, 1024), {});

    const whitespaceReq = createMockJsonRequest(['   \n  ']);
    assert.deepEqual(await readJsonBody(whitespaceReq, 1024), {});

    // Excede maxBytes via stream -> 413
    const oversizedStreamReq = createMockJsonRequest([Buffer.alloc(120, 'a')]);
    await assert.rejects(() => readJsonBody(oversizedStreamReq, 64), {
      statusCode: 413,
    });
    assert.equal(oversizedStreamReq.wasDestroyed(), true);

    // Excede maxBytes via header Content-Length -> 413
    const oversizedHeaderReq = createMockJsonRequest(['{}'], { 'content-length': '2048' });
    await assert.rejects(() => readJsonBody(oversizedHeaderReq, 128), {
      statusCode: 413,
    });

    // JSON malformado -> 400
    const badJsonReq = createMockJsonRequest(['{"incompleto": true']);
    await assert.rejects(() => readJsonBody(badJsonReq, 1024), {
      statusCode: 400,
    });

    // Raiz nao-objeto (array) -> 400
    const arrayJsonReq = createMockJsonRequest(['[1, 2, 3]']);
    await assert.rejects(() => readJsonBody(arrayJsonReq, 1024), {
      statusCode: 400,
    });

    // Tentativa de Prototype Pollution -> 400
    const protoReq = createMockJsonRequest(['{"__proto__":{"admin":true}}']);
    await assert.rejects(() => readJsonBody(protoReq, 1024), {
      statusCode: 400,
    });
  });
});

describe('[SECURITY] Loja Online: cadastro de clientes, pedidos publicos e pagamento simulado', () => {
  const SECRET = 'segredo-de-teste-loja-online-doce-luz-32chars';

  test('[OK] cadastro exige e-mail, telefone e senha forte', () => {
    const weak = validateCustomerSignupInput({ name: 'Ana', email: 'ana@x.com', phone: '11999990000', password: 'abc' });
    assert.equal(weak.ok, false);
    const missing = validateCustomerSignupInput({ name: 'Ana', password: 'Senha1234' });
    assert.equal(missing.ok, false);
    const good = validateCustomerSignupInput({
      name: 'Ana Souza', email: 'ANA@Exemplo.com.br', phone: '(11) 99999-0000', password: 'Senha1234', is_active: false,
    });
    assert.equal(good.ok, true);
    assert.equal(good.data.email, 'ana@exemplo.com.br');
    assert.equal(good.data.is_active, undefined);
  });

  test('[OK] pedido publico ignora preco, desconto e status enviados pelo cliente', () => {
    const result = validateStoreOrderInput({
      catalog_slug: 'colecao-presentes',
      payment_method: 'pix',
      status: 'PAGO',
      discount_amount: 999,
      items: [
        { product_id: 'p1', quantity: 2, unit_price: 0.01 },
        { product_id: 'p1', quantity: 1 },
      ],
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.data.items, [{ product_id: 'p1', quantity: 3 }]);
    assert.equal(result.data.status, undefined);
    assert.equal(result.data.discount_amount, undefined);
  });

  test('[OK] pedido publico exige endereco para entrega e rejeita metodos nao aceitos', () => {
    assert.equal(
      validateStoreOrderInput({ catalog_slug: 'a', delivery_method: 'ENTREGA', items: [{ product_id: 'p', quantity: 1 }] }).ok,
      false
    );
    assert.equal(
      validateStoreOrderInput({ catalog_slug: 'a', payment_method: 'DINHEIRO', items: [{ product_id: 'p', quantity: 1 }] }).ok,
      false
    );
  });

  test('[OK] pagamento com cartao valida Luhn, validade e CVV e devolve apenas os 4 ultimos digitos', () => {
    const bad = validateStorePaymentInput(
      { method: 'CARTAO_CREDITO', card_holder: 'Ana', card_number: '4111111111111112', card_expiry: '12/99', card_cvv: '123' },
      'PIX'
    );
    assert.equal(bad.ok, false);
    const good = validateStorePaymentInput(
      { method: 'CARTAO_CREDITO', card_holder: 'Ana Souza', card_number: '4111 1111 1111 1111', card_expiry: '12/99', card_cvv: '123' },
      'PIX'
    );
    assert.equal(good.ok, true);
    assert.deepEqual(good.data, { method: 'CARTAO_CREDITO', card_last4: '1111' });
    assert.equal(validateStorePaymentInput({}, 'PIX').ok, true);
  });

  test('[OK] tokens de cliente e de admin sao isolados entre si', () => {
    const customerToken = signToken(
      { type: 'customer', customer: { id: 'c1', accountId: 'a1', name: 'Ana', email: 'ana@x.com' } },
      SECRET,
      600
    );
    const adminToken = signToken({ sub: 'adm1', admin: { id: 'adm1', email: 'a@b.com', role: 'ADMIN' } }, SECRET, 600);

    const asAdmin = requireAdminAuth({ headers: { authorization: `Bearer ${customerToken}` } }, SECRET);
    assert.equal(asAdmin.authenticated, false);
    assert.equal(asAdmin.status, 403);

    const asCustomer = requireCustomerAuth({ headers: { authorization: `Bearer ${adminToken}` } }, SECRET);
    assert.equal(asCustomer.authenticated, false);

    const ok = requireCustomerAuth({ headers: { authorization: `Bearer ${customerToken}` } }, SECRET);
    assert.equal(ok.authenticated, true);
    assert.equal(ok.customer.accountId, 'a1');
  });
});
import {
  validatePasswordResetRequestInput,
  validatePasswordResetConfirmInput,
  validateStoreOrderStatusInput,
  validateAccountDeletionInput,
} from '../src/backend/security/validation.mjs';
import { verifyMercadoPagoSignature, mapMercadoPagoStatus } from '../src/backend/payments/mercadopago.mjs';

describe('[SECURITY] Recuperacao de senha, LGPD, status de pedido e webhook', () => {
  test('[OK] recuperacao de senha valida e-mail e exige token hex de 64 caracteres com senha forte', () => {
    assert.equal(validatePasswordResetRequestInput({ email: 'NAO-EMAIL' }).ok, false);
    assert.deepEqual(validatePasswordResetRequestInput({ email: ' Ana@Teste.com.br ' }).data, { email: 'ana@teste.com.br' });
    const token = 'a'.repeat(64);
    assert.equal(validatePasswordResetConfirmInput({ token: 'abc', password: 'Senha2026x' }).ok, false);
    assert.equal(validatePasswordResetConfirmInput({ token, password: 'somenteletras' }).ok, false);
    assert.equal(validatePasswordResetConfirmInput({ token, password: 'Senha2026x' }).ok, true);
  });

  test('[OK] status de atendimento aceita apenas enumeracao e bloqueia script na observacao', () => {
    assert.equal(validateStoreOrderStatusInput({ status: 'PAGO' }).ok, false);
    assert.equal(validateStoreOrderStatusInput({ status: 'enviado', note: 'Correios' }).data.status, 'ENVIADO');
    assert.equal(validateStoreOrderStatusInput({ status: 'PRONTO', note: '<script>alert(1)</script>' }).ok, false);
  });

  test('[OK] exclusao de conta exige senha e confirmacao literal EXCLUIR', () => {
    assert.equal(validateAccountDeletionInput({ password: 'x', confirm: 'excluir' }).ok, false);
    assert.equal(validateAccountDeletionInput({ confirm: 'EXCLUIR' }).ok, false);
    assert.equal(validateAccountDeletionInput({ password: 'Senha2026x', confirm: 'EXCLUIR' }).ok, true);
  });

  test('[OK] assinatura do webhook Mercado Pago usa HMAC-SHA256 com janela de tempo', () => {
    const secret = 'segredo-mp';
    const ts = Math.floor(Date.now() / 1000);
    const manifest = `id:123;request-id:req-9;ts:${ts};`;
    const v1 = createHmac('sha256', secret).update(manifest).digest('hex');
    const header = `ts=${ts},v1=${v1}`;
    assert.equal(verifyMercadoPagoSignature({ signatureHeader: header, requestId: 'req-9', dataId: '123', secret }), true);
    assert.equal(verifyMercadoPagoSignature({ signatureHeader: header, requestId: 'req-9', dataId: '124', secret }), false);
    assert.equal(verifyMercadoPagoSignature({ signatureHeader: header, requestId: 'req-9', dataId: '123', secret: 'outro' }), false);
    assert.equal(
      verifyMercadoPagoSignature({ signatureHeader: header, requestId: 'req-9', dataId: '123', secret, now: (ts + 3600) * 1000 }),
      false
    );
    assert.equal(verifyMercadoPagoSignature({ signatureHeader: 'lixo', dataId: '123', secret }), false);
    assert.equal(mapMercadoPagoStatus('approved'), 'APROVADO');
    assert.equal(mapMercadoPagoStatus('rejected'), 'RECUSADO');
    assert.equal(mapMercadoPagoStatus('desconhecido'), 'PENDENTE');
  });

  test('[OK] validacao de upload de imagem exige magic bytes reais (JPG/PNG/WebP) e limite de 5MB', () => {
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0, 0]);
    const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0]);
    const webpHeader = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'latin1');
    const svgFake = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

    assert.equal(validateImageUploadPayload({ mimeType: 'image/png', buffer: pngHeader }).ok, true);
    assert.equal(validateImageUploadPayload({ mimeType: 'image/jpeg', buffer: jpgHeader }).ok, true);
    assert.equal(validateImageUploadPayload({ mimeType: 'image/webp', buffer: webpHeader }).ok, true);

    assert.equal(validateImageUploadPayload({ mimeType: 'image/png', buffer: svgFake }).ok, false);
    assert.equal(validateImageUploadPayload({ mimeType: 'image/svg+xml', buffer: svgFake }).ok, false);
    assert.equal(validateImageUploadPayload({ mimeType: 'image/jpeg', buffer: pngHeader }).ok, false);

    const oversized = Buffer.alloc(IMAGE_UPLOAD_MAX_BYTES + 16);
    pngHeader.copy(oversized, 0);
    assert.equal(validateImageUploadPayload({ mimeType: 'image/png', buffer: oversized }).ok, false);
  });

  test('[OK] validacao de estoque dinamico, telefone WhatsApp e assinatura HMAC Meta', () => {
    assert.equal(normalizeWhatsAppPhone('(49) 99984-4071'), '5549999844071');
    assert.equal(normalizeWhatsAppPhone('5549999844071@s.whatsapp.net'), '5549999844071');

    assert.equal(validateStockMovementInput({ product_id: 'p1', movement_type: 'ENTRADA_PRODUCAO', quantity: 10 }).ok, true);
    assert.equal(validateStockMovementInput({ product_id: 'p1', movement_type: 'AJUSTE_INVENTARIO', new_balance: 0 }).ok, true);
    assert.equal(validateStockMovementInput({ product_id: 'p1', movement_type: 'INVALIDO', quantity: 5 }).ok, false);

    assert.equal(validateWhatsAppSellerInput({ name: 'Vendedor Ana', phone: '49 99984-4071' }).ok, true);
    assert.equal(validateWhatsAppSellerInput({ name: 'A', phone: '123' }).ok, false);

    const secret = 'segredo-meta-wa';
    const raw = JSON.stringify({ object: 'whatsapp_business_account' });
    const sig = 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
    assert.equal(verifyMetaWhatsAppSignature({ rawBody: raw, signatureHeader: sig, appSecret: secret }), true);
    assert.equal(verifyMetaWhatsAppSignature({ rawBody: raw, signatureHeader: 'sha256=' + '0'.repeat(64), appSecret: secret }), false);
  });
});

describe('[SECURITY] Permissoes por perfil (permissions.mjs)', async () => {
  const perms = await import('../src/backend/security/permissions.mjs');

  test('[OK] rota administrativa desconhecida e fail-closed (somente ADMIN)', () => {
    assert.equal(perms.canAccessRoute('ADMIN', 'GET', '/api/rota-inexistente'), true);
    assert.equal(perms.canAccessRoute('MANAGER', 'GET', '/api/rota-inexistente'), false);
    assert.equal(perms.canAccessRoute('OPERATOR', 'POST', '/api/rota-inexistente'), false);
    assert.equal(perms.canAccessRoute('OPERATOR', 'DELETE', '/api/admin/qualquer-coisa'), false);
  });

  test('[OK] regras por perfil em rotas conhecidas', () => {
    assert.equal(perms.canAccessRoute('OPERATOR', 'GET', '/api/dashboard'), false);
    assert.equal(perms.canAccessRoute('MANAGER', 'GET', '/api/dashboard'), true);
    assert.equal(perms.canAccessRoute('OPERATOR', 'GET', '/api/products'), true);
    assert.equal(perms.canAccessRoute('OPERATOR', 'POST', '/api/products'), false);
    assert.equal(perms.canAccessRoute('MANAGER', 'GET', '/api/admin-users'), false);
    assert.equal(perms.canAccessRoute('ADMIN', 'GET', '/api/admin-users'), true);
    assert.equal(perms.canAccessRoute('OPERATOR', 'GET', '/api/auth/me'), true);
  });

  test('[OK] normalizeAdminRole aceita aliases e rejeita valores invalidos', () => {
    assert.equal(perms.normalizeAdminRole('operador'), 'OPERATOR');
    assert.equal(perms.normalizeAdminRole(' OPERADOR '), 'OPERATOR');
    assert.equal(perms.normalizeAdminRole('gerente'), 'MANAGER');
    assert.equal(perms.normalizeAdminRole('Administrador'), 'ADMIN');
    assert.equal(perms.normalizeAdminRole('ADMIN'), 'ADMIN');
    assert.equal(perms.normalizeAdminRole('ROOT'), null);
    assert.equal(perms.normalizeAdminRole(''), null);
    assert.equal(perms.normalizeAdminRole(undefined), null);
    assert.equal(perms.normalizeAdminRole(42), null);
  });

  test('[OK] matriz de permissoes contem os 3 perfis e views por perfil', () => {
    const matrix = perms.buildPermissionMatrix();
    assert.deepEqual(matrix.roles.map((r) => r.role).sort(), ['ADMIN', 'MANAGER', 'OPERATOR']);
    assert.ok(matrix.permissions.length > 0);
    assert.ok(matrix.permissions.every((p) => p.roles.includes('ADMIN')));
    assert.equal(perms.listRoleViews('OPERATOR').includes('usuarios'), false);
    assert.equal(perms.listRoleViews('OPERATOR').includes('painel'), false);
    assert.ok(perms.listRoleViews('ADMIN').includes('usuarios'));
  });
});

import {
  crc16Ccitt,
  buildPixPayload,
  validatePixKey,
  validatePixAmount,
  validatePixTxid,
  deriveTxid,
} from '../src/backend/payments/pix.mjs';
import { encodeQr, qrToSvg, reedSolomonRemainder } from '../src/backend/payments/qrcode.mjs';

describe('[SECURITY] Pix estatico (BR Code)', () => {
  const base = { key: 'a@b.com', merchantName: 'Doce Luz Velas', merchantCity: 'Sao Paulo', amount: 10.5, txid: 'PED1' };

  test('[OK] CRC16-CCITT bate com o vetor padrao e com o payload', () => {
    assert.equal(crc16Ccitt('123456789'), '29B1');
    const payload = buildPixPayload(base);
    const body = payload.slice(0, -4);
    assert.ok(body.endsWith('6304'));
    assert.equal(payload.slice(-4), crc16Ccitt(body));
    assert.match(payload, /^00020126/);
    assert.ok(payload.includes('0014br.gov.bcb.pix'));
    assert.ok(payload.includes('540510.50'));
    assert.ok(payload.includes('5802BR'));
    assert.ok(payload.includes('5914DOCE LUZ VELAS'));
  });

  test('[OK] normaliza acentos, limita nome (25) e cidade (15)', () => {
    const p = buildPixPayload({ ...base, merchantName: 'Doce Luz Velas Aromaticas e Presentes Ltda', merchantCity: 'Sao Jose dos Pinhais' });
    assert.ok(p.includes('5925DOCE LUZ VELAS AROMATICAS'));
    assert.ok(p.includes('6015SAO JOSE DOS PI'));
    const acc = buildPixPayload({ ...base, merchantName: 'Jose Acucar', merchantCity: 'Brasilia' });
    assert.ok(acc.includes('JOSE ACUCAR'));
  });

  test('[ERRO] valida valor, txid e chave', () => {
    assert.equal(validatePixAmount('10.50').ok, true);
    assert.equal(validatePixAmount('10,5').amount, '10.50');
    for (const bad of ['0', '-1', '1000000', '10.505', 'abc', '', null]) {
      assert.equal(validatePixAmount(bad).ok, false, String(bad));
    }
    assert.equal(validatePixAmount('999999.99').ok, true);
    assert.equal(validatePixTxid('PED123').ok, true);
    for (const bad of ['', 'PED-1', 'a'.repeat(26), 'ped 1']) {
      assert.equal(validatePixTxid(bad).ok, false, bad);
    }
    assert.equal(deriveTxid('LOJA-2026-0001'), 'LOJA20260001');
    assert.equal(validatePixKey('a@b.com').type, 'EMAIL');
    assert.equal(validatePixKey('12345678901').type, 'CPF');
    assert.equal(validatePixKey('12345678000195').type, 'CNPJ');
    assert.equal(validatePixKey('+5511987654321').type, 'TELEFONE');
    assert.equal(validatePixKey('123e4567-e89b-12d3-a456-426614174000').type, 'EVP');
    assert.equal(validatePixKey('abc').ok, false);
    assert.equal(validatePixKey('').ok, false);
    assert.throws(() => buildPixPayload({ ...base, amount: 0 }), RangeError);
    assert.throws(() => buildPixPayload({ ...base, txid: 'a-b' }), RangeError);
    assert.throws(() => buildPixPayload({ ...base, key: 'xx' }), RangeError);
  });
});

describe('[SECURITY] Encoder QR Code', () => {
  test('[OK] Reed-Solomon bate com o vetor HELLO WORLD 1-M', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    assert.deepEqual(reedSolomonRemainder(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  test('[OK] versao 1 tem 21x21 com finder patterns nos 3 cantos', () => {
    const m = encodeQr('HELLO');
    assert.equal(m.length, 21);
    const finderAt = (ox, oy) => {
      for (let y = 0; y < 7; y += 1) {
        for (let x = 0; x < 7; x += 1) {
          const edge = x === 0 || y === 0 || x === 6 || y === 6;
          const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
          assert.equal(m[oy + y][ox + x], edge || core, `finder ${ox},${oy} em ${x},${y}`);
        }
      }
    };
    finderAt(0, 0);
    finderAt(14, 0);
    finderAt(0, 14);
  });

  test('[OK] tamanho cresce por versao e excesso de bytes e rejeitado', () => {
    assert.equal(encodeQr('x'.repeat(14)).length, 21);
    assert.equal(encodeQr('x'.repeat(15)).length, 25);
    assert.equal(encodeQr('x'.repeat(62)).length, 33);
    assert.equal(encodeQr('x'.repeat(122)).length, 45);
    assert.equal(encodeQr('x'.repeat(213)).length, 57);
    assert.throws(() => encodeQr('x'.repeat(214)), RangeError);
  });

  test('[OK] payload Pix gera SVG com path unico', () => {
    const svg = qrToSvg(encodeQr(buildPixPayload({ key: 'a@b.com', merchantName: 'Loja', merchantCity: 'Rio', amount: 5 })));
    assert.ok(svg.startsWith('<svg'));
    assert.equal(svg.match(/<path/g).length, 1);
    assert.ok(svg.includes('crispEdges'));
  });
});

describe('[SECURITY] Permissoes das rotas Hoje e Pix', () => {
  test('[OK] /api/today e /api/pix liberados aos tres perfis; financeiro segue restrito', async () => {
    const { canAccessRoute } = await import('../src/backend/security/permissions.mjs');
    for (const role of ['ADMIN', 'MANAGER', 'OPERATOR']) {
      assert.equal(canAccessRoute(role, 'GET', '/api/today'), true);
      assert.equal(canAccessRoute(role, 'GET', '/api/pix'), true);
    }
    assert.equal(canAccessRoute('OPERATOR', 'POST', '/api/pix'), false);
    assert.equal(canAccessRoute('OPERATOR', 'GET', '/api/financial-entries'), false);
  });
});

import { validatePublicContactInput } from '../src/backend/security/validation.mjs';

describe('[SECURITY] validatePublicContactInput', () => {
  const base = { name: 'Maria Silva', email: 'maria@exemplo.com.br', message: 'Gostaria de um orcamento para lembrancinhas.' };
  test('[OK] payload valido aplica padroes', () => {
    const r = validatePublicContactInput({ ...base, phone: '+55 (11) 99999-0000', subject: 'atacado' });
    assert.equal(r.ok, true);
    assert.equal(r.spam, false);
    assert.equal(r.data.subject, 'ATACADO');
    assert.equal(validatePublicContactInput(base).data.subject, 'OUTRO');
    assert.equal(validatePublicContactInput(base).data.phone, null);
  });
  test('[OK] rejeita e-mail invalido, mensagem curta e subject invalido', () => {
    assert.equal(validatePublicContactInput({ ...base, email: 'nao-e-email' }).ok, false);
    assert.equal(validatePublicContactInput({ ...base, message: 'curta' }).ok, false);
    assert.equal(validatePublicContactInput({ ...base, subject: 'HACK' }).ok, false);
    assert.equal(validatePublicContactInput({ ...base, phone: 'abc' }).ok, false);
  });
  test('[OK] rejeita payload perigoso', () => {
    assert.equal(validatePublicContactInput({ ...base, message: '<script>alert(1)</script> mensagem longa' }).ok, false);
    assert.equal(validatePublicContactInput({ ...base, name: '<script>x</script>' }).ok, false);
  });
  test('[OK] honeypot website marca spam sem erro', () => {
    const r = validatePublicContactInput({ ...base, website: 'http://spam.example' });
    assert.deepEqual({ ok: r.ok, spam: r.spam, data: r.data }, { ok: true, spam: true, data: null });
  });
});
