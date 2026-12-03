import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';

import { createApp, normalizePublicBaseUrl } from '../src/backend/app.mjs';
import { createMemoryStore, businessTodayIso, isCatalogExpired, isCatalogLive } from '../src/backend/store.mjs';

const ADMIN = { email: 'admin@teste.com.br', password: 'Admin@Teste2026', name: 'Admin Teste' };
const SECRET = 'segredo-backend-testes-doce-luz-0123456789abcdef';

async function startServer(options = {}) {
  const store = createMemoryStore({ adminSeed: ADMIN });
  const app = createApp({
    store,
    authSecret: SECRET,
    mail: { mode: 'outbox', notifyEmail: 'pedidos@doceluzvelas.com.br' },
    ...options,
  });
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  async function call(method, path, { body, token, headers = {} } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, json, text };
  }

  return { server, app, store, call, close: () => new Promise((r) => server.close(r)) };
}

/**
 * Mailer em modo console com logger capturado: o link de reset nao fica mais na fila
 * notification_outbox (mascarado por seguranca); em desenvolvimento ele so aparece no console.
 */
function captureMail() {
  const lines = [];
  return {
    mail: { mode: 'console', notifyEmail: 'pedidos@doceluzvelas.com.br', logger: { log: (line) => lines.push(String(line)) } },
    links(recipient, pattern) {
      const found = [];
      let current = null;
      for (const line of lines) {
        const to = /Para: (\S+) \|/.exec(line);
        if (to) current = to[1];
        const m = pattern.exec(line);
        if (m && line.includes('Link (somente console') && current === recipient) found.push(m[1]);
      }
      return found;
    },
  };
}

describe('[BACKEND] API REST Admin', () => {
  let ctx;
  let token;

  before(async () => {
    ctx = await startServer();
    const res = await ctx.call('POST', '/api/auth/login', { body: { email: ADMIN.email, password: ADMIN.password } });
    token = res.json.token;
  });
  after(() => ctx.close());

  it('[OK] GET /api/health responde status ok com headers de seguranca', async () => {
    const res = await ctx.call('GET', '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'ok');
    assert.equal(res.json.dbMode, 'migrations-only-memory-adapter');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.ok(res.headers.get('content-security-policy'));
  });

  it('[OK] login retorna token e rejeita senha incorreta', async () => {
    assert.ok(token);
    const bad = await ctx.call('POST', '/api/auth/login', { body: { email: ADMIN.email, password: 'errada' } });
    assert.equal(bad.status, 401);
    const me = await ctx.call('GET', '/api/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.json.admin.email, ADMIN.email);
  });

  it('[OK] rotas protegidas exigem autenticacao', async () => {
    for (const path of ['/api/dashboard', '/api/customers', '/api/products', '/api/orders', '/api/notifications']) {
      const res = await ctx.call('GET', path);
      assert.equal(res.status, 401, path);
    }
  });

  it('[OK] CRUD de clientes com validacao', async () => {
    const invalid = await ctx.call('POST', '/api/customers', { token, body: { name: 'A' } });
    assert.equal(invalid.status, 400);
    const created = await ctx.call('POST', '/api/customers', { token, body: { name: 'Cliente Novo', state: 'sp' } });
    assert.equal(created.status, 201);
    const id = created.json.customer.id;
    const updated = await ctx.call('PUT', `/api/customers/${id}`, { token, body: { city: 'Campinas' } });
    assert.equal(updated.json.customer.city, 'Campinas');
    const removed = await ctx.call('DELETE', `/api/customers/${id}`, { token });
    assert.equal(removed.json.deleted, true);
    const missing = await ctx.call('GET', `/api/customers/${id}`, { token });
    assert.equal(missing.status, 404);
  });

  it('[OK] venda rapida baixa estoque e gera lancamentos conciliados', async () => {
    const products = (await ctx.call('GET', '/api/products', { token })).json.products;
    const product = products.find((p) => p.stock_qty >= 2);
    const res = await ctx.call('POST', '/api/orders', {
      token,
      body: { items: [{ product_id: product.id, quantity: 2 }], payment_method: 'PIX' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.json.entries.length, 2);
    const after = (await ctx.call('GET', `/api/products/${product.id}`, { token })).json.product;
    assert.equal(after.stock_qty, product.stock_qty - 2);

    const tooMuch = await ctx.call('POST', '/api/orders', {
      token,
      body: { items: [{ product_id: product.id, quantity: 99999 }] },
    });
    assert.equal(tooMuch.status, 409);
  });

  it('[OK] vitrine publica nao expoe cost_price e retorna 404 para slug inexistente', async () => {
    const list = await ctx.call('GET', '/api/public/catalogs');
    assert.ok(list.json.catalogs.length >= 1);
    const detail = await ctx.call('GET', `/api/public/catalogs/${list.json.catalogs[0].slug}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.text.includes('cost_price'), false);
    const missing = await ctx.call('GET', '/api/public/catalogs/nao-existe');
    assert.equal(missing.status, 404);
  });

  it('[OK] ativar/desativar catalogo via PUT parcial controla a vitrine sem alterar demais campos', async () => {
    const pub = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs[0];
    const before = (await ctx.call('GET', `/api/catalogs/${pub.id}`, { token })).json.catalog;
    assert.equal(before.is_published, true);

    const off = await ctx.call('PUT', `/api/catalogs/${pub.id}`, { token, body: { is_published: false } });
    assert.equal(off.status, 200);
    assert.equal(off.json.catalog.is_published, false);
    assert.equal(off.json.catalog.title, before.title);
    assert.equal(off.json.catalog.slug, before.slug);
    assert.equal(off.json.catalog.items.length, before.items.length);

    const listOff = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs;
    assert.equal(listOff.some((c) => c.slug === pub.slug), false);
    assert.equal((await ctx.call('GET', `/api/public/catalogs/${pub.slug}`)).status, 404);

    const invalid = await ctx.call('PUT', `/api/catalogs/${pub.id}`, { token, body: { is_published: 'sim' } });
    assert.equal(invalid.status, 400);

    const on = await ctx.call('PUT', `/api/catalogs/${pub.id}`, { token, body: { is_published: true } });
    assert.equal(on.json.catalog.is_published, true);
    assert.equal((await ctx.call('GET', `/api/public/catalogs/${pub.slug}`)).status, 200);
  });

  it('[OK] catalogo com valid_until vencida sai da vitrine automaticamente e volta ao renovar a data', async () => {
    const pub = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs[0];
    const today = businessTodayIso();
    const yesterday = businessTodayIso(new Date(Date.now() - 24 * 60 * 60 * 1000));

    const expired = await ctx.call('PUT', `/api/catalogs/${pub.id}`, { token, body: { valid_until: yesterday } });
    assert.equal(expired.status, 200);
    assert.equal(expired.json.catalog.is_published, true);
    assert.equal(expired.json.catalog.is_expired, true);
    const list = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs;
    assert.equal(list.some((c) => c.slug === pub.slug), false);
    assert.equal((await ctx.call('GET', `/api/public/catalogs/${pub.slug}`)).status, 404);

    const renewed = await ctx.call('PUT', `/api/catalogs/${pub.id}`, { token, body: { valid_until: today } });
    assert.equal(renewed.json.catalog.is_expired, false);
    assert.equal((await ctx.call('GET', `/api/public/catalogs/${pub.slug}`)).status, 200);

    await ctx.call('PUT', `/api/catalogs/${pub.id}`, { token, body: { valid_until: pub.valid_until ?? null } });
  });

  it('[OK] regras de validade do catalogo (isCatalogExpired / isCatalogLive)', () => {
    const today = '2026-12-02';
    assert.equal(isCatalogExpired({ valid_until: null }, today), false);
    assert.equal(isCatalogExpired({ valid_until: '2026-12-02' }, today), false);
    assert.equal(isCatalogExpired({ valid_until: '2026-12-01' }, today), true);
    assert.equal(isCatalogLive({ is_published: true, valid_until: '2026-12-01' }, today), false);
    assert.equal(isCatalogLive({ is_published: false, valid_until: null }, today), false);
    assert.equal(isCatalogLive({ is_published: true, valid_until: '2027-01-01' }, today), true);
    assert.equal(businessTodayIso(new Date('2026-12-03T02:30:00Z')), '2026-12-02');
  });

  it('[OK] serve arquivos estaticos e bloqueia path traversal', async () => {
    const index = await ctx.call('GET', '/');
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /text\/html/);
    const js = await ctx.call('GET', '/js/app.mjs');
    assert.match(js.headers.get('content-type'), /text\/javascript/);
    const traversal = await ctx.call('GET', '/..%2f..%2fpackage.json');
    assert.ok([403, 404].includes(traversal.status));
    assert.equal(traversal.text.includes('doce-luz-erp'), false);
    const unknownApi = await ctx.call('GET', '/api/nao-existe');
    assert.equal(unknownApi.status, 404);
  });
});

describe('[BACKEND] Loja Online (cadastro, pedido, e-mail e pagamento simulado)', () => {
  let ctx;
  let customerToken;
  let catalog;
  const customer = {
    name: 'Joana Compradora',
    email: 'joana@cliente.com.br',
    phone: '(11) 98888-7777',
    password: 'Joana2026x',
  };

  before(async () => {
    ctx = await startServer();
    const slug = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs[0].slug;
    catalog = (await ctx.call('GET', `/api/public/catalogs/${slug}`)).json.catalog;
  });
  after(() => ctx.close());

  it('[OK] cliente se cadastra, faz login e consulta o proprio perfil', async () => {
    const reg = await ctx.call('POST', '/api/store/auth/register', { body: customer });
    assert.equal(reg.status, 201);
    assert.equal(reg.json.customer.email, customer.email);
    assert.equal(JSON.stringify(reg.json).includes('password_hash'), false);

    const dup = await ctx.call('POST', '/api/store/auth/register', { body: customer });
    assert.equal(dup.status, 409);

    const login = await ctx.call('POST', '/api/store/auth/login', {
      body: { email: customer.email, password: customer.password },
    });
    assert.equal(login.status, 200);
    customerToken = login.json.token;

    const me = await ctx.call('GET', '/api/store/me', { token: customerToken });
    assert.equal(me.json.customer.name, customer.name);
  });

  it('[OK] token de cliente nao acessa rotas administrativas', async () => {
    const res = await ctx.call('GET', '/api/customers', { token: customerToken });
    assert.equal(res.status, 403);
    const noAuth = await ctx.call('POST', '/api/store/orders', { body: {} });
    assert.equal(noAuth.status, 401);
  });

  it('[OK] pedido usa preco do catalogo, fica PENDENTE e envia e-mails com itens e quantidades', async () => {
    const item = catalog.items[0];
    const res = await ctx.call('POST', '/api/store/orders', {
      token: customerToken,
      body: {
        catalog_slug: catalog.slug,
        payment_method: 'PIX',
        delivery_method: 'RETIRADA',
        status: 'PAGO',
        notes: 'Embalar para presente',
        items: [{ product_id: item.product_id, quantity: 3, unit_price: 0.01 }],
      },
    });
    assert.equal(res.status, 201);
    const order = res.json.order;
    assert.equal(order.status, 'PENDENTE');
    assert.equal(order.channel, 'LOJA_ONLINE');
    assert.equal(order.items[0].unit_price, item.final_price);
    assert.equal(order.total_amount, Math.round(item.final_price * 3 * 100) / 100);
    assert.equal(JSON.stringify(order).includes('unit_cost'), false);

    const outbox = ctx.store.listNotifications({ orderId: order.id });
    const business = outbox.find((n) => n.event_type === 'NOVO_PEDIDO');
    assert.ok(business);
    assert.equal(business.recipient, 'pedidos@doceluzvelas.com.br');
    assert.ok(business.body.includes(`3 x ${item.name}`));
    assert.match(business.body, /Embalar para presente/);
    assert.ok(outbox.find((n) => n.event_type === 'CONFIRMACAO_PEDIDO' && n.recipient === customer.email));

    const mine = await ctx.call('GET', '/api/store/orders', { token: customerToken });
    assert.equal(mine.json.orders.length, 1);
  });

  it('[OK] pagamento simulado recusa cartao final 0002 e aprova PIX, conciliando o financeiro', async () => {
    const orderId = (await ctx.call('GET', '/api/store/orders', { token: customerToken })).json.orders[0].id;

    const declined = await ctx.call('POST', `/api/store/orders/${orderId}/pay`, {
      token: customerToken,
      body: {
        method: 'CARTAO_CREDITO',
        card_holder: 'Joana C',
        card_number: '4000000000000002',
        card_expiry: '12/99',
        card_cvv: '123',
      },
    });
    assert.equal(declined.status, 200);
    assert.equal(declined.json.payment.status, 'RECUSADO');
    assert.equal(declined.json.order.status, 'PENDENTE');

    const approved = await ctx.call('POST', `/api/store/orders/${orderId}/pay`, {
      token: customerToken,
      body: { method: 'PIX' },
    });
    assert.equal(approved.json.payment.status, 'APROVADO');
    assert.equal(approved.json.order.status, 'PAGO');
    assert.equal(approved.json.simulated, true);

    const entries = ctx.store.listFinancialEntries({}).filter((e) => e.order_id === orderId);
    assert.equal(entries.length, 2);
    assert.ok(entries.every((e) => e.status === 'PAGO'));

    const again = await ctx.call('POST', `/api/store/orders/${orderId}/pay`, {
      token: customerToken,
      body: { method: 'PIX' },
    });
    assert.equal(again.status, 409);

    assert.ok(ctx.store.listNotifications({ orderId }).some((n) => n.event_type === 'PAGAMENTO_APROVADO'));
  });

  it('[OK] cliente nao enxerga pedidos de outra conta', async () => {
    const other = await ctx.call('POST', '/api/store/auth/register', {
      body: { name: 'Outro Cliente', email: 'outro@cliente.com.br', phone: '11977776666', password: 'Outro2026x' },
    });
    const orderId = (await ctx.call('GET', '/api/store/orders', { token: customerToken })).json.orders[0].id;
    const res = await ctx.call('GET', `/api/store/orders/${orderId}`, { token: other.json.token });
    assert.equal(res.status, 404);
    const pay = await ctx.call('POST', `/api/store/orders/${orderId}/pay`, { token: other.json.token, body: {} });
    assert.equal(pay.status, 404);
  });

  it('[OK] rejeita produto fora do catalogo publicado', async () => {
    const products = ctx.store.listProducts({});
    const inCatalog = new Set(catalog.items.map((i) => i.product_id));
    const outside = products.find((p) => !inCatalog.has(p.id));
    const res = await ctx.call('POST', '/api/store/orders', {
      token: customerToken,
      body: { catalog_slug: catalog.slug, items: [{ product_id: outside.id, quantity: 1 }] },
    });
    assert.equal(res.status, 409);
  });
});

describe('[BACKEND] Ciclo de vida da loja, senha, LGPD e webhook', () => {
  let ctx;
  let adminToken;
  let catalog;
  const MP_SECRET = 'segredo-webhook-mp-testes';
  const mpPayments = new Map();
  const fakeMercadoPago = {
    async createPreference(order) {
      return { id: `pref-${order.id}`, initPoint: `https://mp.exemplo/checkout/${order.id}` };
    },
    async getPayment(id) {
      return mpPayments.get(String(id));
    },
  };

  async function registerAndOrder(email, quantity = 2) {
    const reg = await ctx.call('POST', '/api/store/auth/register', {
      body: { name: 'Cliente Ciclo', email, phone: '11955554444', password: 'Ciclo2026x', accept_terms: true },
    });
    assert.equal(reg.status, 201);
    const item = catalog.items[0];
    const res = await ctx.call('POST', '/api/store/orders', {
      token: reg.json.token,
      body: {
        catalog_slug: catalog.slug,
        payment_method: 'PIX',
        delivery_method: 'ENTREGA',
        delivery_address: 'Rua das Velas, 10',
        items: [{ product_id: item.product_id, quantity }],
      },
    });
    assert.equal(res.status, 201);
    return { token: reg.json.token, order: res.json.order, productId: item.product_id, accountId: reg.json.customer.accountId };
  }

  function signWebhook(dataId, requestId, ts = Math.floor(Date.now() / 1000)) {
    const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
    return `ts=${ts},v1=${createHmac('sha256', MP_SECRET).update(manifest).digest('hex')}`;
  }

  const storeMail = captureMail();

  before(async () => {
    ctx = await startServer({
      mail: storeMail.mail,
      payments: { mode: 'mercadopago', mercadoPago: fakeMercadoPago, webhookSecret: MP_SECRET },
      orderExpiryMinutes: 30,
      loginRateLimit: { windowMs: 60000, maxRequests: 100 },
    });
    const login = await ctx.call('POST', '/api/auth/login', { body: { email: ADMIN.email, password: ADMIN.password } });
    adminToken = login.json.token;
    const slug = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs[0].slug;
    catalog = (await ctx.call('GET', `/api/public/catalogs/${slug}`)).json.catalog;
  });
  after(() => ctx.close());

  it('[OK] com Mercado Pago ativo a baixa manual e recusada (evita cobranca dupla)', async () => {
    const { order } = await registerAndOrder('baixa.mp@cliente.com.br', 1);
    const res = await ctx.call('POST', `/api/admin/store-orders/${order.id}/confirm-payment`, {
      token: adminToken,
      body: { method: 'PIX' },
    });
    assert.equal(res.status, 409);
    assert.match(res.json.error, /Mercado Pago/);
  });

  it('[OK] cadastro com aceite registra consentimento LGPD e rejeita aceite falso', async () => {
    const bad = await ctx.call('POST', '/api/store/auth/register', {
      body: { name: 'Sem Aceite', email: 'semaceite@cliente.com.br', phone: '11955554444', password: 'Ciclo2026x', accept_terms: false },
    });
    assert.equal(bad.status, 400);
    const { token } = await registerAndOrder('consent@cliente.com.br', 1);
    const exp = await ctx.call('GET', '/api/store/me/export', { token });
    assert.equal(exp.status, 200);
    assert.ok(exp.json.export.consents.some((c) => c.purpose === 'TERMOS_E_PRIVACIDADE' && c.granted === true));
    assert.equal(exp.json.export.orders.length, 1);
    assert.equal(JSON.stringify(exp.json).includes('password_hash'), false);
  });

  it('[OK] admin lista pedidos online, atualiza status e cancela devolvendo estoque', async () => {
    const { order, productId } = await registerAndOrder('admin-fluxo@cliente.com.br', 2);
    const stockBefore = ctx.store.getProductById(productId).stock_qty;

    const denied = await ctx.call('GET', '/api/admin/store-orders');
    assert.equal(denied.status, 401);

    const list = await ctx.call('GET', '/api/admin/store-orders', { token: adminToken });
    const found = list.json.orders.find((o) => o.id === order.id);
    assert.equal(found.fulfillment_status, 'RECEBIDO');
    assert.equal(found.customer_email, 'admin-fluxo@cliente.com.br');

    const upd = await ctx.call('PUT', `/api/admin/store-orders/${order.id}/status`, {
      token: adminToken,
      body: { status: 'EM_PREPARO', note: 'Separando velas' },
    });
    assert.equal(upd.status, 200);
    assert.equal(upd.json.order.fulfillment_status, 'EM_PREPARO');
    assert.ok(ctx.store.listNotifications({ orderId: order.id }).some((n) => n.event_type === 'STATUS_PEDIDO'));

    const invalid = await ctx.call('PUT', `/api/admin/store-orders/${order.id}/status`, {
      token: adminToken,
      body: { status: 'VOANDO' },
    });
    assert.equal(invalid.status, 400);

    const cancel = await ctx.call('POST', `/api/admin/store-orders/${order.id}/cancel`, {
      token: adminToken,
      body: { reason: 'Cliente desistiu' },
    });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.json.order.status, 'CANCELADO');
    assert.equal(ctx.store.getProductById(productId).stock_qty, stockBefore + 2);
    const entries = ctx.store.listFinancialEntries({}).filter((e) => e.order_id === order.id);
    assert.ok(entries.every((e) => e.status === 'CANCELADO'));

    const twice = await ctx.call('POST', `/api/admin/store-orders/${order.id}/cancel`, { token: adminToken, body: {} });
    assert.equal(twice.status, 409);
  });

  it('[OK] rotina de expiracao cancela pedidos pendentes antigos', async () => {
    const { order, productId } = await registerAndOrder('expira@cliente.com.br', 1);
    const stockBefore = ctx.store.getProductById(productId).stock_qty;
    const none = await ctx.app.runOrderExpiry(30, new Date());
    assert.equal(none.some((o) => o.id === order.id), false);
    const expired = await ctx.app.runOrderExpiry(30, new Date(Date.now() + 31 * 60 * 1000));
    assert.ok(expired.some((o) => o.id === order.id));
    const returned = expired.flatMap((o) => o.items).filter((i) => i.product_id === productId).reduce((acc, i) => acc + i.quantity, 0);
    assert.ok(returned >= 1);
    assert.equal(ctx.store.getProductById(productId).stock_qty, stockBefore + returned);
    assert.ok(ctx.store.listNotifications({ orderId: order.id }).some((n) => n.event_type === 'PEDIDO_CANCELADO'));
  });

  it('[OK] recuperacao de senha com token de uso unico e resposta neutra', async () => {
    await registerAndOrder('senha@cliente.com.br', 1);
    const unknown = await ctx.call('POST', '/api/store/auth/forgot-password', { body: { email: 'ninguem@cliente.com.br' } });
    assert.equal(unknown.status, 200);
    const res = await ctx.call('POST', '/api/store/auth/forgot-password', { body: { email: 'senha@cliente.com.br' } });
    assert.equal(res.status, 200);
    assert.equal(res.json.message, unknown.json.message);

    const mail = ctx.store.listNotifications({}).find((n) => n.event_type === 'RECUPERACAO_SENHA' && n.recipient === 'senha@cliente.com.br');
    assert.ok(mail, 'e-mail de recuperacao deve ser registrado na fila');
    assert.equal(/[a-f0-9]{64}/.test(mail.body), false, 'token de reset nao pode ficar gravado na fila');
    const [token] = storeMail.links('senha@cliente.com.br', /reset=([a-f0-9]{64})/);
    assert.ok(token);

    const weak = await ctx.call('POST', '/api/store/auth/reset-password', { body: { token, password: 'curta' } });
    assert.equal(weak.status, 400);
    const ok = await ctx.call('POST', '/api/store/auth/reset-password', { body: { token, password: 'NovaSenha2026' } });
    assert.equal(ok.status, 200);
    assert.ok(ok.json.token);
    const reuse = await ctx.call('POST', '/api/store/auth/reset-password', { body: { token, password: 'OutraSenha2026' } });
    assert.equal(reuse.status, 400);

    const oldLogin = await ctx.call('POST', '/api/store/auth/login', { body: { email: 'senha@cliente.com.br', password: 'Ciclo2026x' } });
    assert.equal(oldLogin.status, 401);
    const newLogin = await ctx.call('POST', '/api/store/auth/login', { body: { email: 'senha@cliente.com.br', password: 'NovaSenha2026' } });
    assert.equal(newLogin.status, 200);
  });

  it('[OK] exclusao de conta LGPD exige senha, anonimiza dados e bloqueia login', async () => {
    const { token, order } = await registerAndOrder('excluir@cliente.com.br', 1);
    const wrong = await ctx.call('DELETE', '/api/store/me', { token, body: { password: 'errada123', confirm: 'EXCLUIR' } });
    assert.equal(wrong.status, 401);
    const noConfirm = await ctx.call('DELETE', '/api/store/me', { token, body: { password: 'Ciclo2026x' } });
    assert.equal(noConfirm.status, 400);
    const del = await ctx.call('DELETE', '/api/store/me', { token, body: { password: 'Ciclo2026x', confirm: 'EXCLUIR' } });
    assert.equal(del.status, 200);
    assert.equal(del.json.deleted, true);

    const me = await ctx.call('GET', '/api/store/me', { token });
    assert.equal(me.status, 401);
    const login = await ctx.call('POST', '/api/store/auth/login', { body: { email: 'excluir@cliente.com.br', password: 'Ciclo2026x' } });
    assert.equal(login.status, 401);
    const adminView = ctx.store.getStoreOrderAdmin(order.id);
    assert.equal(adminView.status, 'CANCELADO');
    assert.equal(adminView.customer_name, 'Cliente removido (LGPD)');
  });

  it('[OK] modo Mercado Pago retorna link de checkout e webhook assinado aprova o pedido', async () => {
    const { token, order } = await registerAndOrder('mp@cliente.com.br', 1);
    const pay = await ctx.call('POST', `/api/store/orders/${order.id}/pay`, { token, body: {} });
    assert.equal(pay.status, 200);
    assert.equal(pay.json.simulated, false);
    assert.match(pay.json.redirectUrl, /^https:\/\/mp\.exemplo\/checkout\//);

    mpPayments.set('9001', {
      id: 9001,
      status: 'approved',
      payment_type_id: 'pix',
      external_reference: order.id,
      transaction_amount: order.total_amount,
    });
    const path = '/api/payments/webhook/mercadopago?data.id=9001&type=payment';
    const badSig = await ctx.call('POST', path, {
      body: { type: 'payment', data: { id: '9001' } },
      headers: { 'x-signature': 'ts=1,v1=' + '0'.repeat(64), 'x-request-id': 'req-1' },
    });
    assert.equal(badSig.status, 401);

    const hook = await ctx.call('POST', path, {
      body: { type: 'payment', data: { id: '9001' } },
      headers: { 'x-signature': signWebhook('9001', 'req-2'), 'x-request-id': 'req-2' },
    });
    assert.equal(hook.status, 200);
    assert.equal(hook.json.duplicate, false);

    const view = await ctx.call('GET', `/api/store/orders/${order.id}`, { token });
    assert.equal(view.json.order.status, 'PAGO');
    assert.equal(view.json.order.payment_status, 'APROVADO');

    const replay = await ctx.call('POST', path, {
      body: { type: 'payment', data: { id: '9001' } },
      headers: { 'x-signature': signWebhook('9001', 'req-3'), 'x-request-id': 'req-3' },
    });
    assert.equal(replay.json.duplicate, true);
    const approvals = ctx.store.listNotifications({ orderId: order.id }).filter((n) => n.event_type === 'PAGAMENTO_APROVADO');
    assert.equal(approvals.length, 1);
  });

  it('[OK] snapshot exporta e reimporta o estado completo (base da persistencia PostgreSQL)', () => {
    const snapshot = ctx.store.exportSnapshot();
    const clone = createMemoryStore({ seedDemo: false, adminSeed: ADMIN });
    clone.importSnapshot(snapshot);
    assert.equal(clone.listStoreOrdersAdmin({}).length, ctx.store.listStoreOrdersAdmin({}).length);
    assert.equal(clone.listOrders({}).length, ctx.store.listOrders({}).length);
    assert.deepEqual(clone.exportSnapshot().order_status_history, snapshot.order_status_history);
  });
});

describe('[BACKEND] Upload de Imagens e Exportacao do Catalogo (Somente Admin)', () => {
  let ctx;
  let adminToken;
  let customerToken;
  let tempUploadsDir;

  before(async () => {
    tempUploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'doceluz-uploads-'));
    ctx = await startServer({ uploadsDir: tempUploadsDir });
    const adminLogin = await ctx.call('POST', '/api/auth/login', {
      body: { email: ADMIN.email, password: ADMIN.password },
    });
    adminToken = adminLogin.json.token;

    const reg = await ctx.call('POST', '/api/store/auth/register', {
      body: { name: 'Cliente Export', email: 'export@cliente.com.br', phone: '49999887766', password: 'Export2026x', accept_terms: true },
    });
    customerToken = reg.json.token;
  });

  after(async () => {
    await ctx.close();
    fs.rmSync(tempUploadsDir, { recursive: true, force: true });
  });

  it('[OK] upload de imagem e restrito ao Admin, valida magic bytes e serve a imagem em /uploads/', async () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0, 0, 0, 0]);
    const port = ctx.server.address().port;
    const base = `http://127.0.0.1:${port}`;

    const unauth = await fetch(`${base}/api/uploads/images`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: pngBytes,
    });
    assert.equal(unauth.status, 401);

    const asCustomer = await fetch(`${base}/api/uploads/images`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png', Authorization: `Bearer ${customerToken}` },
      body: pngBytes,
    });
    assert.equal(asCustomer.status, 403);

    const asAdmin = await fetch(`${base}/api/uploads/images`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/png', Authorization: `Bearer ${adminToken}` },
      body: pngBytes,
    });
    assert.equal(asAdmin.status, 201);
    const data = await asAdmin.json();
    assert.match(data.image_url, /^\/uploads\/[a-f0-9-]+\.png$/);

    const served = await fetch(`${base}${data.image_url}`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/png');
    assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  });

  it('[OK] exportacao do catalogo em tempo real (JSON/CSV/HTML) e restrita ao Admin e reflete novos produtos', async () => {
    const anon = await ctx.call('GET', '/api/catalogs/export?format=json');
    assert.equal(anon.status, 401);

    const cust = await ctx.call('GET', '/api/catalogs/export?format=html', { token: customerToken });
    assert.equal(cust.status, 403);

    const created = await ctx.call('POST', '/api/products', {
      token: adminToken,
      body: {
        sku: 'DL-REALTIME-99',
        name: 'Vela Tempo Real Lavanda',
        category: 'Flores e Formas',
        unit: 'UN',
        cost_price: 5,
        sale_price: 18,
        stock_qty: 12,
        min_stock_qty: 2,
      },
    });
    assert.equal(created.status, 201);

    const jsonExp = await ctx.call('GET', '/api/catalogs/export?format=json', { token: adminToken });
    assert.equal(jsonExp.status, 200);
    assert.ok(jsonExp.json.export.total_products >= 20);

    const csvExp = await ctx.call('GET', '/api/catalogs/export?format=csv', { token: adminToken });
    assert.equal(csvExp.status, 200);
    assert.match(csvExp.headers.get('content-type'), /text\/csv/);
    assert.ok(csvExp.text.includes('Vela Tempo Real Lavanda'));

    const htmlExp = await ctx.call('GET', '/api/catalogs/export?format=html', { token: adminToken });
    assert.equal(htmlExp.status, 200);
    assert.match(htmlExp.headers.get('content-type'), /text\/html/);
    assert.ok(htmlExp.text.includes('Vela Tempo Real Lavanda'));
    assert.ok(htmlExp.text.includes('@doce_luzvelas'));
  });
});


describe('[BACKEND] Estoque Dinamico e Integracao WhatsApp (Evolution Grupos + Simulador)', () => {
  let ctx;
  let adminToken;
  const sentReplies = [];
  const GROUP_JID = '120363433889008112@g.us';
  const WA_TOKEN = 'teste-webhook-token-evolution-0123456789';
  const WA_HEADERS = { 'x-webhook-token': WA_TOKEN };

  before(async () => {
    ctx = await startServer({
      whatsapp: {
        mode: 'evolution',
        webhookToken: WA_TOKEN,
        allowedGroupJid: GROUP_JID,
        provider: {
          mode: 'evolution',
          async sendText(msg) {
            sentReplies.push(msg);
            return { sent: true };
          },
        },
      },
    });
    const login = await ctx.call('POST', '/api/auth/login', {
      body: { email: ADMIN.email, password: ADMIN.password },
    });
    adminToken = login.json.token;
  });

  after(() => ctx.close());

  it('[OK] movimentacao de estoque dinamico registra Kardex, bloqueia saldo negativo e reflete no overview', async () => {
    const overviewBefore = await ctx.call('GET', '/api/stock/overview', { token: adminToken });
    assert.equal(overviewBefore.status, 200);
    const ursinho = overviewBefore.json.items.find((i) => i.name === 'Ursinhos');
    assert.ok(ursinho);

    const entry = await ctx.call('POST', '/api/stock/movements', {
      token: adminToken,
      body: {
        product_id: ursinho.product_id,
        movement_type: 'ENTRADA_PRODUCAO',
        quantity: 15,
        reason: 'Lote semanal',
      },
    });
    assert.equal(entry.status, 201);
    assert.equal(entry.json.product.stock_qty, ursinho.stock_qty + 15);
    assert.equal(entry.json.movement.quantity_delta, 15);

    const tooMuchLoss = await ctx.call('POST', '/api/stock/movements', {
      token: adminToken,
      body: { product_id: ursinho.product_id, movement_type: 'SAIDA_PERDA', quantity: 99999 },
    });
    assert.equal(tooMuchLoss.status, 409);

    const movs = await ctx.call('GET', `/api/stock/movements?product_id=${ursinho.product_id}`, { token: adminToken });
    assert.equal(movs.status, 200);
    assert.ok(movs.json.movements.some((m) => m.movement_type === 'ENTRADA_PRODUCAO' && m.quantity_delta === 15));
  });

  it('[OK] WhatsApp em grupo ignora conversa comum, consulta estoque, cadastra venda e respeita idempotencia', async () => {
    const seller = await ctx.call('POST', '/api/whatsapp/sellers', {
      token: adminToken,
      body: { name: 'Vendedor Teste', phone: '49 99984-4071', can_check_stock: true, can_register_sale: true },
    });
    assert.equal(seller.status, 201);

    // 1. Mensagem privada (fora do grupo) e outro grupo sao ignoradas silenciosamente sem enviar resposta
    const repliesBefore = sentReplies.length;
    const privateMsg = await ctx.call('POST', '/api/webhooks/whatsapp', {
      headers: WA_HEADERS,
      body: {
        event: 'messages.upsert',
        data: {
          key: { id: 'msg-dm-1', remoteJid: '5549988887777@s.whatsapp.net', fromMe: false },
          message: { conversation: 'Oi, tudo bem? Quero ver velas' },
        },
      },
    });
    assert.equal(privateMsg.status, 200);
    assert.equal(privateMsg.json.processed[0].status, 'IGNORADA');
    assert.equal(sentReplies.length, repliesBefore);

    // 2. Conversa solta no grupo e ignorada silenciosamente
    const chatter = await ctx.call('POST', '/api/webhooks/whatsapp', { headers: WA_HEADERS,
      body: {
        event: 'messages.upsert',
        data: {
          key: { id: 'msg-chat-1', remoteJid: GROUP_JID, participant: '5549999844071@s.whatsapp.net', fromMe: false },
          message: { conversation: 'Bom dia pessoal, tudo bem?' },
        },
      },
    });
    assert.equal(chatter.status, 200);
    assert.equal(chatter.json.processed[0].status, 'IGNORADA');

    // 2. Consulta de estoque no grupo
    const check = await ctx.call('POST', '/api/webhooks/whatsapp', { headers: WA_HEADERS,
      body: {
        event: 'messages.upsert',
        data: {
          key: { id: 'msg-stock-1', remoteJid: GROUP_JID, participant: '5549999844071@s.whatsapp.net', fromMe: false },
          message: { conversation: 'tem 10 ursinhos?' },
        },
      },
    });
    assert.equal(check.status, 200);
    assert.equal(check.json.processed[0].intent, 'CONSULTA_ESTOQUE');
    assert.equal(sentReplies.at(-1).to, GROUP_JID);
    assert.match(sentReplies.at(-1).text, /Ursinhos/);

    // 3. Cadastro de venda via mensagem no grupo baixa estoque e concilia financeiro
    const beforeStock = (await ctx.call('GET', '/api/stock/overview', { token: adminToken })).json.items.find(
      (i) => i.name === 'Ursinhos'
    ).stock_qty;

    const salePayload = {
      event: 'messages.upsert',
      data: {
        key: { id: 'msg-sale-1', remoteJid: GROUP_JID, participant: '5549999844071@s.whatsapp.net', fromMe: false },
        message: { conversation: 'venda 3 ursinhos pix cliente Maria' },
      },
    };
    const sale = await ctx.call('POST', '/api/webhooks/whatsapp', { headers: WA_HEADERS, body: salePayload });
    assert.equal(sale.status, 200);
    assert.equal(sale.json.processed[0].status, 'PROCESSADA');
    assert.equal(sale.json.processed[0].intent, 'CADASTRO_VENDA');
    assert.match(sentReplies.at(-1).text, /Venda registrada/);

    const afterStock = (await ctx.call('GET', '/api/stock/overview', { token: adminToken })).json.items.find(
      (i) => i.name === 'Ursinhos'
    ).stock_qty;
    assert.equal(afterStock, beforeStock - 3);

    // 4. Retry do mesmo externalMessageId nao duplica a venda nem baixa estoque de novo
    const replay = await ctx.call('POST', '/api/webhooks/whatsapp', { headers: WA_HEADERS, body: salePayload });
    assert.equal(replay.status, 200);
    assert.equal(replay.json.processed[0].duplicate, true);
    const afterReplayStock = (await ctx.call('GET', '/api/stock/overview', { token: adminToken })).json.items.find(
      (i) => i.name === 'Ursinhos'
    ).stock_qty;
    assert.equal(afterReplayStock, beforeStock - 3);
  });

  it('[OK] webhook Evolution recusa requisicao sem token, com token errado e aceita token via query string', async () => {
    const payload = {
      event: 'messages.upsert',
      data: {
        key: { id: 'msg-forjada-1', remoteJid: GROUP_JID, participant: '5549999844071@s.whatsapp.net', fromMe: false },
        message: { conversation: 'venda 50 ursinhos' },
      },
    };
    const semToken = await ctx.call('POST', '/api/webhooks/whatsapp', { body: payload });
    assert.equal(semToken.status, 401);
    const tokenErrado = await ctx.call('POST', '/api/webhooks/whatsapp', {
      headers: { 'x-webhook-token': `${WA_TOKEN}x` },
      body: payload,
    });
    assert.equal(tokenErrado.status, 401);
    const viaQuery = await ctx.call('POST', `/api/webhooks/whatsapp?token=${WA_TOKEN}`, {
      body: { event: 'messages.upsert', data: { key: { id: 'msg-q-1', remoteJid: GROUP_JID, fromMe: true }, message: {} } },
    });
    assert.equal(viaQuery.status, 200);
  });
});

describe('[BACKEND] Webhook WhatsApp fail-closed por modo', () => {
  const payload = { event: 'messages.upsert', data: { key: { id: 'x', remoteJid: 'a@g.us', fromMe: true }, message: {} } };

  it('[OK] modo evolution sem WHATSAPP_WEBHOOK_TOKEN configurado recusa tudo', async () => {
    const ctx = await startServer({ whatsapp: { mode: 'evolution', webhookToken: '', provider: { mode: 'evolution', async sendText() { return { sent: true }; } } } });
    try {
      const res = await ctx.call('POST', '/api/webhooks/whatsapp', { headers: { 'x-webhook-token': '' }, body: payload });
      assert.equal(res.status, 401);
    } finally {
      await ctx.close();
    }
  });

  it('[OK] modo simulated em producao desabilita o webhook (403)', async () => {
    const ctx = await startServer({ nodeEnv: 'production', whatsapp: { mode: 'simulated', webhookToken: '' } });
    try {
      const res = await ctx.call('POST', '/api/webhooks/whatsapp', { body: payload });
      assert.equal(res.status, 403);
    } finally {
      await ctx.close();
    }
  });

  it('[OK] modo meta sem assinatura valida e recusado (401)', async () => {
    const ctx = await startServer({ whatsapp: { mode: 'meta', appSecret: 'segredo-meta-teste', provider: { mode: 'meta', async sendText() { return { sent: true }; } } } });
    try {
      const res = await ctx.call('POST', '/api/webhooks/whatsapp', { body: payload });
      assert.equal(res.status, 401);
    } finally {
      await ctx.close();
    }
  });
});

describe('[BACKEND] Rate limit nao pode ser contornado forjando X-Forwarded-For', () => {
  it('[OK] sem proxy confiavel, trocar X-Forwarded-For nao reinicia o limite de login', async () => {
    const ctx = await startServer({ loginRateLimit: { windowMs: 60_000, maxRequests: 2 } });
    try {
      const statuses = [];
      for (let i = 0; i < 4; i += 1) {
        const res = await ctx.call('POST', '/api/auth/login', {
          headers: { 'x-forwarded-for': `10.0.0.${i}` },
          body: { email: ADMIN.email, password: 'senha-errada-123' },
        });
        statuses.push(res.status);
      }
      assert.equal(statuses.at(-1), 429);
    } finally {
      await ctx.close();
    }
  });
});


const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function createStaff(ctx, adminToken, { name, email, password = 'Equipe2026x', role }) {
  const body = { name, email, password };
  if (role !== undefined) body.role = role;
  const res = await ctx.call('POST', '/api/admin-users', { token: adminToken, body });
  assert.equal(res.status, 201, res.text);
  const login = await ctx.call('POST', '/api/auth/login', { body: { email, password } });
  assert.equal(login.status, 200, login.text);
  return { id: res.json.admin.id, token: login.json.token, password, created: res.json.admin };
}

describe('[BACKEND] Controle de acesso por perfil (RBAC)', () => {
  let ctx;
  let adminToken;
  let operator;
  let manager;

  before(async () => {
    ctx = await startServer({ loginRateLimit: { windowMs: 60000, maxRequests: 100 } });
    const login = await ctx.call('POST', '/api/auth/login', { body: { email: ADMIN.email, password: ADMIN.password } });
    adminToken = login.json.token;
    operator = await createStaff(ctx, adminToken, { name: 'Operador Teste', email: 'operador@doceluz.com.br', role: 'OPERATOR' });
    manager = await createStaff(ctx, adminToken, { name: 'Gerente Teste', email: 'gerente@doceluz.com.br', role: 'MANAGER' });
  });
  after(() => ctx.close());

  it('[OK] OPERATOR recebe 403 em rotas gerenciais e 200 nas operacionais', async () => {
    const t = operator.token;
    const catalogId = ctx.store.listCatalogs({})[0].id;
    const denied = [
      ['GET', '/api/dashboard'],
      ['GET', '/api/financial-entries'],
      ['POST', '/api/products', { name: 'Vela X', sku: 'VX-1', sale_price: 10, cost_price: 5 }],
      ['PUT', `/api/catalogs/${catalogId}`, { name: 'Renomeado' }],
      ['GET', '/api/admin-users'],
      ['GET', '/api/whatsapp/config'],
    ];
    for (const [method, url, body] of denied) {
      const res = await ctx.call(method, url, { token: t, body });
      assert.equal(res.status, 403, `${method} ${url} => ${res.status}`);
      assert.equal(res.json.error, 'Seu perfil de acesso nao permite esta operacao.');
    }
    for (const url of ['/api/products', '/api/customers', '/api/stock/overview', '/api/admin/store-orders']) {
      const res = await ctx.call('GET', url, { token: t });
      assert.equal(res.status, 200, `GET ${url} => ${res.status}`);
    }
  });

  it('[OK] /api/auth/me do OPERATOR nao expoe views painel e usuarios', async () => {
    const me = await ctx.call('GET', '/api/auth/me', { token: operator.token });
    assert.equal(me.status, 200);
    assert.equal(me.json.admin.role, 'OPERATOR');
    assert.ok(Array.isArray(me.json.admin.views));
    assert.equal(me.json.admin.views.includes('painel'), false);
    assert.equal(me.json.admin.views.includes('usuarios'), false);
    assert.ok(me.json.admin.views.includes('produtos'));
    assert.ok(Array.isArray(me.json.admin.permissions));
  });

  it('[OK] MANAGER acessa dashboard e financeiro, mas nao gere a equipe', async () => {
    const t = manager.token;
    assert.equal((await ctx.call('GET', '/api/dashboard', { token: t })).status, 200);
    assert.equal((await ctx.call('GET', '/api/financial-entries', { token: t })).status, 200);
    assert.equal((await ctx.call('GET', '/api/admin-users', { token: t })).status, 403);
    assert.equal((await ctx.call('GET', '/api/admin/permissions', { token: t })).status, 200);
  });

  it('[OK] ADMIN le a matriz de permissoes com os 3 perfis', async () => {
    const res = await ctx.call('GET', '/api/admin/permissions', { token: adminToken });
    assert.equal(res.status, 200);
    const roles = JSON.stringify(res.json);
    for (const r of ['ADMIN', 'MANAGER', 'OPERATOR']) assert.ok(roles.includes(r));
    assert.equal((await ctx.call('GET', '/api/admin/permissions')).status, 401);
  });

  it('[OK] admin desativado por outro ADMIN perde acesso imediatamente', async () => {
    const victim = await createStaff(ctx, adminToken, { name: 'Vai Sair', email: 'sair@doceluz.com.br', role: 'MANAGER' });
    assert.equal((await ctx.call('GET', '/api/dashboard', { token: victim.token })).status, 200);
    const off = await ctx.call('PUT', `/api/admin-users/${victim.id}`, { token: adminToken, body: { is_active: false } });
    assert.equal(off.status, 200, off.text);
    assert.equal((await ctx.call('GET', '/api/dashboard', { token: victim.token })).status, 401);
    const relogin = await ctx.call('POST', '/api/auth/login', { body: { email: 'sair@doceluz.com.br', password: victim.password } });
    assert.notEqual(relogin.status, 200);
  });

  it('[OK] rebaixar ADMIN para OPERATOR muda o acesso sem novo login', async () => {
    const other = await createStaff(ctx, adminToken, { name: 'Outro Admin', email: 'outroadmin@doceluz.com.br', role: 'ADMIN' });
    assert.equal((await ctx.call('GET', '/api/admin-users', { token: other.token })).status, 200);
    const down = await ctx.call('PUT', `/api/admin-users/${other.id}`, { token: adminToken, body: { role: 'OPERATOR' } });
    assert.equal(down.status, 200, down.text);
    assert.equal((await ctx.call('GET', '/api/admin-users', { token: other.token })).status, 403);
    assert.equal((await ctx.call('GET', '/api/products', { token: other.token })).status, 200);
  });

  it('[OK] trocar senha via PUT invalida o token emitido antes', async () => {
    const user = await createStaff(ctx, adminToken, { name: 'Troca Senha', email: 'troca@doceluz.com.br', role: 'MANAGER' });
    assert.equal((await ctx.call('GET', '/api/auth/me', { token: user.token })).status, 200);
    await sleep(1100);
    const put = await ctx.call('PUT', `/api/admin-users/${user.id}`, { token: adminToken, body: { password: 'NovaEquipe2026x' } });
    assert.equal(put.status, 200, put.text);
    assert.equal((await ctx.call('GET', '/api/auth/me', { token: user.token })).status, 401);
    const login = await ctx.call('POST', '/api/auth/login', { body: { email: 'troca@doceluz.com.br', password: 'NovaEquipe2026x' } });
    assert.equal(login.status, 200);
    assert.equal((await ctx.call('GET', '/api/auth/me', { token: login.json.token })).status, 200);
  });

  it('[OK] regras de perfil: ultimo ADMIN, alias OPERADOR, role invalido e padrao OPERATOR', async () => {
    const adminId = ctx.store.listAdminUsers({}).find((a) => a.email === ADMIN.email).id;
    const demote = await ctx.call('PUT', `/api/admin-users/${adminId}`, { token: adminToken, body: { role: 'OPERATOR' } });
    assert.equal(demote.status, 409);

    const alias = await ctx.call('POST', '/api/admin-users', {
      token: adminToken,
      body: { name: 'Alias Operador', email: 'alias@doceluz.com.br', password: 'Equipe2026x', role: 'OPERADOR' },
    });
    assert.equal(alias.status, 201, alias.text);
    assert.equal(alias.json.admin.role, 'OPERATOR');

    const invalid = await ctx.call('POST', '/api/admin-users', {
      token: adminToken,
      body: { name: 'Role Ruim', email: 'ruim@doceluz.com.br', password: 'Equipe2026x', role: 'SUPERUSER' },
    });
    assert.equal(invalid.status, 400);

    const noRole = await ctx.call('POST', '/api/admin-users', {
      token: adminToken,
      body: { name: 'Sem Role', email: 'semrole@doceluz.com.br', password: 'Equipe2026x' },
    });
    assert.equal(noRole.status, 201, noRole.text);
    assert.equal(noRole.json.admin.role, 'OPERATOR');
  });
});

describe('[BACKEND] Recuperacao de senha da equipe (/api/auth/forgot-password e reset-password)', () => {
  let ctx;
  let adminToken;
  const MAIL = 'recupera@doceluz.com.br';
  const OLD = 'Equipe2026x';

  const staffMail = captureMail();

  function resetTokens(email) {
    return staffMail.links(email, /redefinir-senha\?token=([a-f0-9]{64})/);
  }

  before(async () => {
    ctx = await startServer({ mail: staffMail.mail, loginRateLimit: { windowMs: 60000, maxRequests: 100 } });
    const login = await ctx.call('POST', '/api/auth/login', { body: { email: ADMIN.email, password: ADMIN.password } });
    adminToken = login.json.token;
    await createStaff(ctx, adminToken, { name: 'Recupera Senha', email: MAIL, password: OLD, role: 'MANAGER' });
  });
  after(() => ctx.close());

  it('[OK] resposta neutra, e-mail enfileirado so para conta existente', async () => {
    const unknown = await ctx.call('POST', '/api/auth/forgot-password', { body: { email: 'ninguem@doceluz.com.br' } });
    const known = await ctx.call('POST', '/api/auth/forgot-password', { body: { email: MAIL } });
    assert.equal(unknown.status, 200);
    assert.equal(known.status, 200);
    assert.deepEqual(unknown.json, known.json);
    assert.equal(resetTokens(MAIL).length, 1);
    assert.equal(resetTokens('ninguem@doceluz.com.br').length, 0);
    const queued = ctx.store.listNotifications({}).filter((n) => n.event_type === 'RECUPERACAO_SENHA_ADMIN');
    assert.equal(queued.length, 1);
    assert.equal(queued[0].recipient, MAIL);
    assert.equal(/[a-f0-9]{64}/.test(queued[0].body), false, 'token de reset nao pode ficar gravado na fila');
    assert.ok(queued[0].body.includes('omitido do registro por seguranca'));
  });

  it('[OK] MANAGER nao consegue obter link de reset de outra conta pela fila de e-mails', async () => {
    const mgr = (await ctx.call('POST', '/api/auth/login', { body: { email: MAIL, password: OLD } })).json.token;
    await ctx.call('POST', '/api/auth/forgot-password', { body: { email: ADMIN.email } });
    const list = await ctx.call('GET', '/api/notifications', { token: mgr });
    assert.equal(list.status, 200);
    assert.equal(/redefinir-senha\?token=[a-f0-9]{64}/.test(list.text), false);
  });

  it('[OK] segundo pedido invalida o primeiro token', async () => {
    const [first] = resetTokens(MAIL);
    await ctx.call('POST', '/api/auth/forgot-password', { body: { email: MAIL } });
    const all = resetTokens(MAIL);
    assert.equal(all.length, 2);
    const second = all.find((t) => t !== first);
    const old = await ctx.call('POST', '/api/auth/reset-password', { body: { token: first, password: 'Primeira2026x' } });
    assert.equal(old.status, 400);
    const bad = await ctx.call('POST', '/api/auth/reset-password', { body: { token: 'zz-nao-hex', password: 'Primeira2026x' } });
    assert.equal(bad.status, 400);
    const sessionBefore = (await ctx.call('POST', '/api/auth/login', { body: { email: MAIL, password: OLD } })).json.token;
    await sleep(1100);
    const ok = await ctx.call('POST', '/api/auth/reset-password', { body: { token: second, password: 'Redefinida2026x' } });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.token, undefined);
    assert.equal((await ctx.call('GET', '/api/auth/me', { token: sessionBefore })).status, 401);
    assert.equal((await ctx.call('POST', '/api/auth/login', { body: { email: MAIL, password: OLD } })).status, 401);
    assert.equal((await ctx.call('POST', '/api/auth/login', { body: { email: MAIL, password: 'Redefinida2026x' } })).status, 200);
    const reuse = await ctx.call('POST', '/api/auth/reset-password', { body: { token: second, password: 'Outra2026xyz' } });
    assert.equal(reuse.status, 400);
  });

  it('[OK] senha fraca no reset e rejeitada', async () => {
    const before = resetTokens(MAIL);
    await ctx.call('POST', '/api/auth/forgot-password', { body: { email: MAIL } });
    const token = resetTokens(MAIL).find((t) => !before.includes(t));
    assert.ok(token);
    const weak = await ctx.call('POST', '/api/auth/reset-password', { body: { token, password: 'curta' } });
    assert.equal(weak.status, 400);
  });

  it('[OK] limite por e-mail (3/h) descarta pedidos excedentes sem alterar a resposta', async () => {
    const mail = captureMail();
    const isolated = await startServer({ mail: mail.mail });
    try {
      const responses = [];
      for (let i = 0; i < 4; i += 1) {
        responses.push(await isolated.call('POST', '/api/auth/forgot-password', { body: { email: ADMIN.email } }));
      }
      assert.ok(responses.every((r) => r.status === 200));
      assert.equal(new Set(responses.map((r) => r.text)).size, 1);
      assert.equal(mail.links(ADMIN.email, /redefinir-senha\?token=([a-f0-9]{64})/).length, 3);
    } finally {
      isolated.close();
    }
  });
});

describe('[BACKEND] Gestao de Administradores (/api/admin-users)', () => {
  let ctx;
  let adminToken;
  let selfId;

  before(async () => {
    ctx = await startServer();
    const login = await ctx.call('POST', '/api/auth/login', {
      body: { email: ADMIN.email, password: ADMIN.password },
    });
    adminToken = login.json.token;
    selfId = login.json.admin.id;
  });

  after(() => ctx.close());

  it('[OK] cria novo admin, permite login com o novo e-mail, protege contra auto-exclusao e nao vaza password_hash', async () => {
    const created = await ctx.call('POST', '/api/admin-users', {
      token: adminToken,
      body: { name: 'Socia Doce Luz', email: 'socia@doceluzvelas.com.br', password: 'Socia2026x', role: 'ADMIN' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.admin.email, 'socia@doceluzvelas.com.br');
    assert.equal(JSON.stringify(created.json).includes('password_hash'), false);

    const newLogin = await ctx.call('POST', '/api/auth/login', {
      body: { email: 'socia@doceluzvelas.com.br', password: 'Socia2026x' },
    });
    assert.equal(newLogin.status, 200);
    assert.ok(newLogin.json.token);

    const selfDel = await ctx.call('DELETE', `/api/admin-users/${selfId}`, { token: adminToken });
    assert.equal(selfDel.status, 409);

    const removed = await ctx.call('DELETE', `/api/admin-users/${created.json.admin.id}`, { token: adminToken });
    assert.equal(removed.status, 200);
    assert.equal(removed.json.deleted, true);
  });
});

describe('[BACKEND] URL publica para links de e-mail', () => {
  it('[OK] remove barra final e espacos da PUBLIC_BASE_URL', () => {
    assert.equal(normalizePublicBaseUrl('https://doceluzvelas.com.br/'), 'https://doceluzvelas.com.br');
    assert.equal(normalizePublicBaseUrl(' https://doceluzvelas.com.br// '), 'https://doceluzvelas.com.br');
    assert.equal(normalizePublicBaseUrl('https://doceluzvelas.com.br'), 'https://doceluzvelas.com.br');
    assert.equal(normalizePublicBaseUrl(undefined), '');
    const app = createApp({
      store: createMemoryStore({ adminSeed: ADMIN }),
      authSecret: SECRET,
      mail: { mode: 'outbox' },
      publicBaseUrl: 'https://doceluzvelas.com.br/',
    });
    assert.equal(app.config.publicBaseUrl, 'https://doceluzvelas.com.br');
  });
});

describe('[BACKEND] Tela Hoje', () => {
  let ctx;
  let token;
  const TODAY = '2026-06-10';

  before(async () => {
    ctx = await startServer();
    const login = await ctx.call('POST', '/api/auth/login', {
      body: { email: ADMIN.email, password: ADMIN.password },
    });
    token = login.json.token;
  });
  after(() => ctx.close());

  it('[OK] GET /api/today exige token de administrador', async () => {
    const res = await ctx.call('GET', '/api/today');
    assert.equal(res.status, 401);
  });

  it('[OK] GET /api/today rejeita data invalida com 400', async () => {
    const res = await ctx.call('GET', '/api/today?date=10-06-2026', { token });
    assert.equal(res.status, 400);
  });

  it('[OK] estoque baixo aparece na tela Hoje', async () => {
    const created = await ctx.call('POST', '/api/products', {
      token,
      body: {
        sku: 'DL-HOJE-01',
        name: 'Vela Hoje Estoque Critico',
        category: 'Flores e Formas',
        unit: 'UN',
        cost_price: 5,
        sale_price: 18,
        stock_qty: 1,
        min_stock_qty: 3,
      },
    });
    assert.equal(created.status, 201);
    const res = await ctx.call('GET', `/api/today?date=${TODAY}`, { token });
    assert.equal(res.status, 200);
    assert.equal(res.json.hoje, TODAY);
    assert.ok(res.json.estoqueBaixo.itens.some((p) => p.name === 'Vela Hoje Estoque Critico'));
    assert.ok(res.json.geradoEm);
  });

  it('[OK] conta SAIDA pendente vencendo aparece e a vencida e marcada', async () => {
    const mk = (description, competence_date) =>
      ctx.call('POST', '/api/financial-entries', {
        token,
        body: {
          entry_type: 'SAIDA',
          classification: 'CUSTO_FIXO',
          status: 'PENDENTE',
          description,
          amount: 120.5,
          competence_date,
        },
      });
    const late = await mk('Conta vencida hoje-teste', '2026-06-05');
    const soon = await mk('Conta proxima hoje-teste', '2026-06-14');
    const far = await mk('Conta distante hoje-teste', '2026-07-30');
    assert.equal(late.status, 201);
    assert.equal(soon.status, 201);
    assert.equal(far.status, 201);

    const res = await ctx.call('GET', `/api/today?date=${TODAY}`, { token });
    const itens = res.json.contasVencendo.itens;
    const vencida = itens.find((i) => i.descricao === 'Conta vencida hoje-teste');
    const proxima = itens.find((i) => i.descricao === 'Conta proxima hoje-teste');
    assert.equal(vencida.vencida, true);
    assert.equal(proxima.vencida, false);
    assert.equal(itens.some((i) => i.descricao === 'Conta distante hoje-teste'), false);
    assert.equal(res.json.contasVencendo.total, 241);
  });

  it('[OK] pedido da loja RECEBIDO aparece e pagamento pendente e listado', async () => {
    const slug = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs[0].slug;
    const catalog = (await ctx.call('GET', `/api/public/catalogs/${slug}`)).json.catalog;
    await ctx.call('POST', '/api/store/auth/register', {
      body: { name: 'Cliente Hoje', email: 'hoje@cliente.com.br', phone: '(11) 98888-1111', password: 'Hoje2026xx' },
    });
    const login = await ctx.call('POST', '/api/store/auth/login', {
      body: { email: 'hoje@cliente.com.br', password: 'Hoje2026xx' },
    });
    const order = await ctx.call('POST', '/api/store/orders', {
      token: login.json.token,
      body: {
        catalog_slug: catalog.slug,
        payment_method: 'PIX',
        delivery_method: 'RETIRADA',
        items: [{ product_id: catalog.items[0].product_id, quantity: 1 }],
      },
    });
    assert.equal(order.status, 201);

    const res = await ctx.call('GET', '/api/today', { token });
    assert.equal(res.status, 200);
    assert.ok(res.json.pedidosLoja.quantidade >= 1);
    assert.ok(res.json.pedidosLoja.itens.some((o) => o.fulfillment_status === 'RECEBIDO'));
    assert.ok(res.json.pagamentosPendentes.quantidade >= 1);
    assert.ok(res.json.pagamentosPendentes.total > 0);
  });
});

describe('[BACKEND] Tela Hoje por perfil', () => {
  it('[OK] OPERATOR acessa /api/today sem blocos financeiros; ADMIN recebe tudo; hoje e a view padrao', async () => {
    const ctx = await startServer();
    try {
      const admin = (await ctx.call('POST', '/api/auth/login', { body: { email: ADMIN.email, password: ADMIN.password } })).json;
      const op = await createStaff(ctx, admin.token, { name: 'Operador Hoje', email: 'op.hoje@doceluz.com.br', role: 'OPERATOR' });

      const full = await ctx.call('GET', '/api/today', { token: admin.token });
      assert.equal(full.status, 200);
      assert.ok(full.json.contasVencendo);
      assert.ok(full.json.aReceber);

      const limited = await ctx.call('GET', '/api/today', { token: op.token });
      assert.equal(limited.status, 200);
      assert.equal(limited.json.financeiroOculto, true);
      assert.equal(limited.json.contasVencendo, undefined);
      assert.equal(limited.json.aReceber, undefined);
      assert.ok(limited.json.pedidosLoja);

      const me = (await ctx.call('GET', '/api/auth/me', { token: op.token })).json.admin;
      assert.equal(me.views[0], 'hoje');
      assert.equal(admin.admin.views[0], 'hoje');
    } finally {
      ctx.close();
    }
  });
});

describe('[BACKEND] Pix estatico (copia-e-cola e QR Code)', () => {
  const PIX = { key: 'financeiro@doceluz.com.br', merchantName: 'Doce Luz Velas', merchantCity: 'Sao Paulo' };
  const buyer = { name: 'Ana Pix', email: 'ana@cliente.com.br', phone: '(11) 97777-6666', password: 'AnaPix2026x' };
  const other = { name: 'Beto Pix', email: 'beto@cliente.com.br', phone: '(11) 96666-5555', password: 'BetoPix2026x' };

  async function setup(options) {
    const ctx = await startServer(options);
    const admin = (await ctx.call('POST', '/api/auth/login', { body: { email: ADMIN.email, password: ADMIN.password } })).json.token;
    await ctx.call('POST', '/api/store/auth/register', { body: buyer });
    await ctx.call('POST', '/api/store/auth/register', { body: other });
    const t1 = (await ctx.call('POST', '/api/store/auth/login', { body: { email: buyer.email, password: buyer.password } })).json.token;
    const t2 = (await ctx.call('POST', '/api/store/auth/login', { body: { email: other.email, password: other.password } })).json.token;
    const slug = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs[0].slug;
    const catalog = (await ctx.call('GET', `/api/public/catalogs/${slug}`)).json.catalog;
    const created = await ctx.call('POST', '/api/store/orders', {
      token: t1,
      body: {
        catalog_slug: catalog.slug,
        payment_method: 'PIX',
        delivery_method: 'RETIRADA',
        items: [{ product_id: catalog.items[0].product_id, quantity: 1 }],
      },
    });
    return { ctx, admin, t1, t2, order: created.json.order };
  }

  it('[OK] sem PIX_KEY o Pix fica desabilitado e os endpoints retornam 503', async () => {
    const { ctx, admin, t1, order } = await setup({ payments: { pix: { key: '' } } });
    try {
      const cfg = await ctx.call('GET', '/api/store/config');
      assert.equal(cfg.json.pixEnabled, false);
      const a = await ctx.call('GET', '/api/pix?amount=10.50', { token: admin });
      assert.equal(a.status, 503);
      assert.match(a.json.error || a.json.message || a.text, /Pix/);
      const c = await ctx.call('GET', `/api/store/orders/${order.id}/pix`, { token: t1 });
      assert.equal(c.status, 503);
    } finally {
      await ctx.close();
    }
  });

  it('[OK] admin: 401 sem token, 400 para valor/txid invalidos e 200 com payload e SVG', async () => {
    const { ctx, admin } = await setup({ payments: { pix: PIX } });
    try {
      assert.equal((await ctx.call('GET', '/api/store/config')).json.pixEnabled, true);
      assert.equal((await ctx.call('GET', '/api/pix?amount=10.50')).status, 401);
      assert.equal((await ctx.call('GET', '/api/pix?amount=0', { token: admin })).status, 400);
      assert.equal((await ctx.call('GET', '/api/pix?amount=1000000', { token: admin })).status, 400);
      assert.equal((await ctx.call('GET', '/api/pix?amount=10.505', { token: admin })).status, 400);
      assert.equal((await ctx.call('GET', '/api/pix', { token: admin })).status, 400);
      assert.equal((await ctx.call('GET', '/api/pix?amount=10.50&txid=PED-1', { token: admin })).status, 400);
      const ok = await ctx.call('GET', '/api/pix?amount=10.50&txid=PED123&description=Teste', { token: admin });
      assert.equal(ok.status, 200);
      assert.match(ok.json.payload, /^000201/);
      assert.ok(ok.json.payload.includes('540510.50'));
      assert.match(ok.json.payload, /6304[0-9A-F]{4}$/);
      assert.ok(ok.json.svg.startsWith('<svg'));
    } finally {
      await ctx.close();
    }
  });

  it('[OK] cliente gera Pix do proprio pedido; de outro cliente 404; pedido pago 409', async () => {
    const { ctx, t1, t2, order } = await setup({ payments: { pix: PIX } });
    try {
      assert.equal((await ctx.call('GET', `/api/store/orders/${order.id}/pix`)).status, 401);
      assert.equal((await ctx.call('GET', `/api/store/orders/${order.id}/pix`, { token: t2 })).status, 404);
      const mine = await ctx.call('GET', `/api/store/orders/${order.id}/pix`, { token: t1 });
      assert.equal(mine.status, 200);
      assert.ok(mine.json.payload.includes(`54${String(order.total_amount.toFixed(2)).length.toString().padStart(2, '0')}${order.total_amount.toFixed(2)}`));
      assert.ok(mine.json.svg.includes('<path'));
      await ctx.call('POST', `/api/store/orders/${order.id}/pay`, {
        token: t1,
        body: { method: 'PIX' },
      });
      assert.equal((await ctx.call('GET', `/api/store/orders/${order.id}/pix`, { token: t1 })).status, 409);
    } finally {
      await ctx.close();
    }
  });
});

describe('[BACKEND] Contato publico e vitrine sem dados internos', () => {
  const valid = { name: 'Maria Silva', email: 'maria@exemplo.com.br', message: 'Gostaria de um orcamento para lembrancinhas.', subject: 'ATACADO' };
  it('[OK] POST /api/public/contact grava CONTATO_SITE, honeypot e invalido', async () => {
    const ctx = await startServer();
    try {
      const ok = await ctx.call('POST', '/api/public/contact', { body: valid });
      assert.equal(ok.status, 201);
      assert.equal(ok.json.ok, true);
      await new Promise((r) => setTimeout(r, 20));
      const mails = ctx.store.listNotifications({}).filter((n) => n.event_type === 'CONTATO_SITE');
      assert.equal(mails.length, 1);
      assert.equal(mails[0].recipient, 'pedidos@doceluzvelas.com.br');
      assert.match(mails[0].subject, /Contato do site/);
      const spam = await ctx.call('POST', '/api/public/contact', { body: { ...valid, website: 'x' } });
      assert.equal(spam.status, 201);
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(ctx.store.listNotifications({}).filter((n) => n.event_type === 'CONTATO_SITE').length, 1);
      const bad = await ctx.call('POST', '/api/public/contact', { body: { ...valid, email: 'x' } });
      assert.equal(bad.status, 400);
    } finally {
      await ctx.close();
    }
  });
  it('[OK] contato excedendo o limite por IP retorna 429' , async () => {
    const ctx = await startServer();
    try {
      const statuses = [];
      for (let i = 0; i < 7; i += 1) {
        statuses.push((await ctx.call('POST', '/api/public/contact', { body: valid })).status);
      }
      assert.equal(statuses[4], 201);
      assert.equal(statuses.at(-1), 429);
    } finally {
      await ctx.close();
    }
  });
  it('[OK] vitrine publica traz in_stock booleano sem stock_qty/cost_price', async () => {
    const ctx = await startServer();
    try {
      const slug = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs[0].slug;
      const items = (await ctx.call('GET', `/api/public/catalogs/${slug}`)).json.catalog.items;
      assert.ok(items.length > 0);
      for (const item of items) {
        assert.equal(typeof item.in_stock, 'boolean');
        assert.equal('stock_qty' in item, false);
        assert.equal('cost_price' in item, false);
      }
      ctx.store.updateProduct(items[0].product_id, { stock_qty: 0 });
      const after = (await ctx.call('GET', `/api/public/catalogs/${slug}`)).json.catalog.items;
      assert.equal(after.find((i) => i.product_id === items[0].product_id).in_stock, false);
    } finally {
      await ctx.close();
    }
  });
});

describe('[BACKEND] Pagamento simulado bloqueado em producao e baixa manual', () => {
  let ctx;
  let adminToken;
  let catalog;

  async function orderAs(email) {
    const reg = await ctx.call('POST', '/api/store/auth/register', {
      body: { name: 'Cliente Manual', email, phone: '11955550000', password: 'Manual2026x', accept_terms: true },
    });
    assert.equal(reg.status, 201, reg.text);
    const res = await ctx.call('POST', '/api/store/orders', {
      token: reg.json.token,
      body: {
        catalog_slug: catalog.slug,
        payment_method: 'PIX',
        delivery_method: 'RETIRADA',
        items: [{ product_id: catalog.items[0].product_id, quantity: 1 }],
      },
    });
    assert.equal(res.status, 201, res.text);
    return { token: reg.json.token, order: res.json.order };
  }

  before(async () => {
    ctx = await startServer({
      nodeEnv: 'production',
      orderExpiryMinutes: 60,
      manualPaymentInstructions: 'Pix: financeiro@doceluz.com.br',
    });
    adminToken = (await ctx.call('POST', '/api/auth/login', { body: { email: ADMIN.email, password: ADMIN.password } })).json.token;
    const slug = (await ctx.call('GET', '/api/public/catalogs')).json.catalogs[0].slug;
    catalog = (await ctx.call('GET', `/api/public/catalogs/${slug}`)).json.catalog;
  });
  after(() => ctx.close());

  it('[OK] config da loja informa modo manual, instrucoes e prazo minimo de 24h', async () => {
    const cfg = (await ctx.call('GET', '/api/store/config')).json;
    assert.equal(cfg.paymentMode, 'manual');
    assert.equal(cfg.onlinePayment, false);
    assert.equal(cfg.manualPaymentInstructions, 'Pix: financeiro@doceluz.com.br');
    assert.equal(cfg.orderExpiryMinutes, 1440);
  });

  it('[OK] cliente nao consegue aprovar pagamento simulado em producao (pedido segue PENDENTE)', async () => {
    const { token, order } = await orderAs('manual1@cliente.com.br');
    const pay = await ctx.call('POST', `/api/store/orders/${order.id}/pay`, {
      token,
      body: { method: 'PIX' },
    });
    assert.equal(pay.status, 409);
    assert.match(pay.json.error, /Pagamento online indisponivel/);
    const mine = await ctx.call('GET', `/api/store/orders/${order.id}`, { token });
    assert.equal(mine.json.order.status, 'PENDENTE');
    assert.equal(ctx.store.listNotifications({ orderId: order.id }).some((n) => n.event_type === 'PAGAMENTO_APROVADO'), false);
  });

  it('[OK] equipe da baixa manual: pedido PAGO, pagamento MANUAL, e-mails e regras de conflito', async () => {
    const { order } = await orderAs('manual2@cliente.com.br');
    const anon = await ctx.call('POST', `/api/admin/store-orders/${order.id}/confirm-payment`, { body: { method: 'PIX' } });
    assert.equal(anon.status, 401);
    const invalid = await ctx.call('POST', `/api/admin/store-orders/${order.id}/confirm-payment`, {
      token: adminToken,
      body: { method: 'DINHEIRO' },
    });
    assert.equal(invalid.status, 400);

    const ok = await ctx.call('POST', `/api/admin/store-orders/${order.id}/confirm-payment`, {
      token: adminToken,
      body: { method: 'PIX', reference: 'E12345678202612021200' },
    });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.order.status, 'PAGO');
    assert.equal(ok.json.payment.provider, 'MANUAL');
    assert.equal(ok.json.payment.status, 'APROVADO');
    assert.equal(ok.json.payment.provider_ref, 'E12345678202612021200');
    const mails = ctx.store.listNotifications({ orderId: order.id }).map((n) => n.event_type);
    assert.ok(mails.includes('PAGAMENTO_APROVADO'));
    assert.ok(mails.includes('PAGAMENTO_CONFIRMADO'));

    const again = await ctx.call('POST', `/api/admin/store-orders/${order.id}/confirm-payment`, {
      token: adminToken,
      body: { method: 'PIX' },
    });
    assert.equal(again.status, 409);
    const other = await orderAs('manual3@cliente.com.br');
    const dupRef = await ctx.call('POST', `/api/admin/store-orders/${other.order.id}/confirm-payment`, {
      token: adminToken,
      body: { method: 'PIX', reference: 'E12345678202612021200' },
    });
    assert.equal(dupRef.status, 409);
    assert.match(dupRef.json.error, /referencia/);

    const missing = await ctx.call('POST', '/api/admin/store-orders/nao-existe/confirm-payment', {
      token: adminToken,
      body: { method: 'PIX' },
    });
    assert.equal(missing.status, 404);
  });

  it('[OK] fora de producao o modo simulado continua disponivel para desenvolvimento', async () => {
    const dev = await startServer({ nodeEnv: 'development' });
    try {
      const cfg = (await dev.call('GET', '/api/store/config')).json;
      assert.equal(cfg.paymentMode, 'simulated');
      assert.equal(cfg.onlinePayment, true);
      assert.equal(cfg.manualPaymentInstructions, '');
    } finally {
      dev.close();
    }
  });
});

describe('[BACKEND] Onda 1 & 2: WhatsApp Status, Estorno Presencial, DRE, CSV e Ficha 360 Cliente', () => {
  it('[OK] status WhatsApp, DRE/ranking, exportacao CSV, estorno de venda e Ficha 360 do cliente', async () => {
    const ctx = await startServer();
    try {
      const login = await ctx.call('POST', '/api/auth/login', { body: ADMIN });
      const token = login.json.token;

      // 1. WhatsApp status
      const waStatus = await ctx.call('GET', '/api/whatsapp/status', { token });
      assert.equal(waStatus.status, 200);
      assert.equal(waStatus.json.status.mode, 'simulated');
      assert.equal(waStatus.json.status.connected, true);

      // 2. Cria cliente e registra venda presencial
      const custRes = await ctx.call('POST', '/api/customers', {
        token,
        body: { name: 'Joana CRM', email: 'joana@crm.test', phone: '49999990001' },
      });
      assert.equal(custRes.status, 201);
      const custId = custRes.json.customer.id;

      const prod = (await ctx.call('GET', '/api/products', { token })).json.products[0];
      const stockBefore = Number(prod.stock_qty);
      const orderRes = await ctx.call('POST', '/api/orders', {
        token,
        body: {
          customer_id: custId,
          payment_method: 'PIX',
          status: 'PAGO',
          items: [{ product_id: prod.id, quantity: 2 }],
        },
      });
      assert.equal(orderRes.status, 201);
      const orderId = orderRes.json.order.id;

      // 3. Ficha 360 do cliente reflete o pedido e total gasto
      const summary = await ctx.call('GET', `/api/customers/${custId}/summary`, { token });
      assert.equal(summary.status, 200);
      assert.equal(summary.json.stats.orderCount, 1);
      assert.ok(summary.json.stats.totalSpent > 0);

      // 4. DRE gerencial e exportacao CSV
      const dre = await ctx.call('GET', '/api/reports/dre', { token });
      assert.equal(dre.status, 200);
      assert.ok(dre.json.dre.receitaLiquida > 0);
      assert.ok(Array.isArray(dre.json.ranking.topByRevenue));
      assert.ok(dre.json.ranking.topByRevenue.length >= 1);

      const csv = await ctx.call('GET', '/api/reports/financial.csv', { token });
      assert.equal(csv.status, 200);
      assert.match(csv.text, /Data;Tipo;Classificacao;Status;Descricao;Valor/);

      // 5. Estorno de venda presencial devolve estoque e cancela pedido
      const cancelRes = await ctx.call('POST', `/api/orders/${orderId}/cancel`, {
        token,
        body: { reason: 'Teste estorno' },
      });
      assert.equal(cancelRes.status, 200);
      assert.equal(cancelRes.json.order.status, 'CANCELADO');
      const prodAfter = (await ctx.call('GET', '/api/products', { token })).json.products.find((p) => p.id === prod.id);
      assert.equal(Number(prodAfter.stock_qty), stockBefore);
    } finally {
      await ctx.close();
    }
  });
});
