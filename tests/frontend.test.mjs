import test, { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  calcProfitMargin,
  escapeHtml,
  formatClassificationLabel,
  formatCurrency,
  formatDateBR,
  formatMonthShort,
  formatPercent,
  slugifyCatalog,
} from '../src/frontend/js/formatters.mjs';

import {
  buildWaLink,
  mensagemCatalogo,
  mensagemCobranca,
  mensagemConfirmacaoPedido,
  mensagemPedidoPronto,
  mensagemSaudacao,
  normalizeBrPhoneForWa,
  renderWaButton,
} from '../src/frontend/js/whatsapp-links.mjs';

import {
  renderClassificationBreakdownSvg,
  renderMonthlyComparisonSvg,
} from '../src/frontend/js/charts.mjs';

import {
  TOKEN_STORAGE_KEY,
  api,
  clearSession,
  getToken,
  onUnauthorized,
  setToken,
} from '../src/frontend/js/api.mjs';

import {
  SUPPORTED_VIEWS,
  parseRouteHash,
} from '../src/frontend/js/app.mjs';

import * as storefront from '../src/frontend/js/storefront-view.mjs';
import { computeTargetSize, shouldKeepOriginal } from '../src/frontend/js/image-upload.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '../src/frontend');

const EMOJI_REGEX = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

function listFilesRecursive(dirPath) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursive(fullPath));
    } else {
      files.push(fullPath);
    }
  }
  return files;
}

test('[FRONTEND] formatters.mjs - formatCurrency, formatPercent e formatDateBR', () => {
  assert.equal(formatCurrency(1234.56), 'R$ 1.234,56');
  assert.equal(formatCurrency(0), 'R$ 0,00');
  assert.equal(formatCurrency(-0), 'R$ 0,00');
  assert.equal(formatCurrency(null), 'R$ 0,00');
  assert.equal(formatCurrency(Number.NaN), 'R$ 0,00');
  assert.equal(formatCurrency('89.9'), 'R$ 89,90');

  assert.equal(formatPercent(12.5), '12,5%');
  assert.equal(formatPercent(0), '0,0%');
  assert.equal(formatPercent(undefined), '0,0%');
  assert.equal(formatPercent(33.36), '33,4%');

  assert.equal(formatDateBR('2026-12-02'), '02/12/2026');
  assert.equal(formatDateBR('2026-05-19T14:30:00.000Z'), '19/05/2026');
  assert.equal(formatDateBR(''), '-');
  assert.equal(formatDateBR('data-invalida'), '-');

  assert.equal(formatMonthShort('2026-12'), 'Dez/26');
  assert.equal(formatClassificationLabel('CUSTO_VARIAVEL'), 'Custo Variavel');
});

test('[FRONTEND] formatters.mjs - calcProfitMargin, slugifyCatalog e escapeHtml anti-XSS', () => {
  assert.deepEqual(calcProfitMargin(12, 20), {
    profitAmount: 8,
    marginPct: 40,
  });

  assert.deepEqual(calcProfitMargin(15.5, 0), {
    profitAmount: -15.5,
    marginPct: 0,
  });

  assert.equal(
    slugifyCatalog('Catálogo Especial de Páscoa & Natal 2026!'),
    'catalogo-especial-de-pascoa-natal-2026',
  );
  assert.equal(slugifyCatalog('  ---Doce Luz Gourmet---  '), 'doce-luz-gourmet');
  assert.equal(slugifyCatalog(''), '');

  const xssPayload = `<script>alert("XSS")</script><img src=x onerror='steal()'>&`;
  const escaped = escapeHtml(xssPayload);
  assert.ok(!escaped.includes('<script>'));
  assert.ok(!escaped.includes('<img'));
  assert.equal(
    escaped,
    '&lt;script&gt;alert(&quot;XSS&quot;)&lt;/script&gt;&lt;img src=x onerror=&#39;steal()&#39;&gt;&amp;',
  );
});

test('[FRONTEND] charts.mjs - renderMonthlyComparisonSvg com dados reais e lista vazia', () => {
  const emptySvg = renderMonthlyComparisonSvg([]);
  assert.ok(emptySvg.startsWith('<svg'));
  assert.ok(emptySvg.endsWith('</svg>'));
  assert.match(emptySvg, /viewBox="0 0 640 276"/);
  assert.match(emptySvg, /role="img"/);
  assert.match(emptySvg, /aria-label="/);
  assert.match(emptySvg, /Sem movimentacoes financeiras/i);

  const realSvg = renderMonthlyComparisonSvg([
    { month: '2026-10', entradas: 4200.5, saidas: 1800.25, saldo: 2400.25 },
    { month: '2026-11', entradas: 5600, saidas: 2100, saldo: 3500 },
    { month: '2026-12', entradas: 7850, saidas: 2950, saldo: 4900 },
  ]);
  assert.ok(realSvg.startsWith('<svg'));
  assert.ok(realSvg.endsWith('</svg>'));
  assert.match(realSvg, /role="img"/);
  assert.match(realSvg, /aria-label="Grafico comparativo mensal de entradas e saidas"/);
  assert.match(realSvg, /Out\/26/);
  assert.match(realSvg, /Nov\/26/);
  assert.match(realSvg, /Dez\/26/);
  assert.match(realSvg, /#15803D/);
  assert.match(realSvg, /#B91C1C/);

  const xssSvg = renderMonthlyComparisonSvg([
    { month: '<script>bad()</script>', entradas: 100, saidas: 50 },
  ]);
  assert.ok(!xssSvg.includes('<script>'));
});

test('[FRONTEND] charts.mjs - renderClassificationBreakdownSvg com dados reais e lista vazia', () => {
  const emptyBreakdown = renderClassificationBreakdownSvg([]);
  assert.ok(emptyBreakdown.startsWith('<svg'));
  assert.ok(emptyBreakdown.endsWith('</svg>'));
  assert.match(emptyBreakdown, /role="img"/);
  assert.match(emptyBreakdown, /aria-label="/);
  assert.match(emptyBreakdown, /Nenhuma classificacao movimentada/i);

  const realBreakdown = renderClassificationBreakdownSvg([
    { classification: 'FATURAMENTO', total: 8000 },
    { classification: 'CUSTO_VARIAVEL', total: 2500 },
    { classification: 'CUSTO_FIXO', total: 1200 },
    { classification: 'DESPESA_OPERACIONAL', total: 300 },
  ]);
  assert.ok(realBreakdown.startsWith('<svg'));
  assert.ok(realBreakdown.endsWith('</svg>'));
  assert.match(realBreakdown, /viewBox="0 0 560 /);
  assert.match(realBreakdown, /Faturamento/);
  assert.match(realBreakdown, /Custo Variavel/);
  assert.match(realBreakdown, /Custo Fixo/);
  assert.match(realBreakdown, /Despesa Operacional/);
  assert.match(realBreakdown, /R\$ 8\.000,00/);
});

test('[FRONTEND] api.mjs - cobertura completa de endpoints, Bearer token e auto-logout em 401', async () => {
  assert.equal(TOKEN_STORAGE_KEY, 'doceluz_admin_token');

  const expectedMethods = [
    'login',
    'logout',
    'getMe',
    'getDashboard',
    'getFinancialEntries',
    'createFinancialEntry',
    'updateFinancialEntry',
    'deleteFinancialEntry',
    'getOrders',
    'createOrder',
    'getCustomers',
    'createCustomer',
    'updateCustomer',
    'deleteCustomer',
    'getProducts',
    'createProduct',
    'updateProduct',
    'deleteProduct',
    'getCatalogs',
    'getCatalog',
    'createCatalog',
    'updateCatalog',
    'deleteCatalog',
    'getPublicCatalogs',
    'getPublicCatalogBySlug',
  ];

  for (const methodName of expectedMethods) {
    assert.equal(
      typeof api[methodName],
      'function',
      `Metodo obrigatorio ausente em api.mjs: ${methodName}`,
    );
  }

  const originalFetch = globalThis.fetch;
  const capturedCalls = [];
  let unauthorizedCalled = false;

  onUnauthorized(() => {
    unauthorizedCalled = true;
  });

  try {
    clearSession();
    assert.equal(getToken(), null);

    globalThis.fetch = async (url, options = {}) => {
      capturedCalls.push({ url, options });

      if (url === '/api/auth/login') {
        return new Response(
          JSON.stringify({
            token: 'token-homolog-123',
            admin: { id: 'adm-1', name: 'Admin Doce Luz', email: 'admin@doceluz.com.br', role: 'ADMIN' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.startsWith('/api/public/catalogs')) {
        return new Response(JSON.stringify({ catalogs: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url.startsWith('/api/dashboard')) {
        return new Response(JSON.stringify({ kpis: { saldoLiquido: 500 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (url.startsWith('/api/customers')) {
        return new Response(JSON.stringify({ error: 'Token expirado' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    await api.login({ email: 'admin@doceluz.com.br', password: 'secret' });
    assert.equal(getToken(), 'token-homolog-123');

    await api.getDashboard({ from: '2026-01-01', to: '2026-12-31' });
    const dashCall = capturedCalls.find((c) => c.url.startsWith('/api/dashboard'));
    assert.ok(dashCall);
    assert.equal(dashCall.options.headers.Authorization, 'Bearer token-homolog-123');

    await api.getPublicCatalogs();
    const pubCall = capturedCalls.find((c) => c.url === '/api/public/catalogs');
    assert.ok(pubCall);
    assert.equal(pubCall.options.headers.Authorization, undefined);

    await assert.rejects(() => api.getCustomers(), /Token expirado/);
    assert.equal(getToken(), null, 'Token deve ser removido automaticamente em HTTP 401');
    assert.equal(unauthorizedCalled, true, 'Callback onUnauthorized deve ser acionado em HTTP 401');
  } finally {
    setToken(null);
    onUnauthorized(null);
    globalThis.fetch = originalFetch;
  }
});

test('[FRONTEND] index.html e manifest.json - Mobile-First, CSP sem script inline e acessibilidade', () => {
  const htmlPath = path.join(FRONTEND_DIR, 'index.html');
  const manifestPath = path.join(FRONTEND_DIR, 'manifest.json');

  const html = fs.readFileSync(htmlPath, 'utf8');
  const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestRaw);

  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.theme_color.toUpperCase(), '#B45309');
  assert.equal(manifest.background_color.toUpperCase(), '#FAF7F2');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 1);

  assert.match(
    html,
    /<meta\s+name="viewport"\s+content="width=device-width,\s*initial-scale=1,\s*viewport-fit=cover"\s*\/?>/i,
  );
  assert.match(html, /<meta\s+name="theme-color"\s+content="#B45309"\s*\/?>/i);
  assert.match(html, /<link\s+rel="manifest"\s+href="\/manifest\.json"\s*\/?>/i);
  assert.match(html, /<script\s+type="module"\s+src="\/js\/app\.mjs"><\/script>/i);

  // Garante conformidade com Content-Security-Policy (script-src 'self', zero scripts inline ou handlers inline)
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.equal(scriptTags.length, 1, 'Deve existir apenas 1 tag script externa modular');
  assert.equal(scriptTags[0][2].trim(), '', 'Nao deve haver JavaScript inline dentro de <script>');
  assert.doesNotMatch(html, /\son(?:click|submit|change|input|load|error)\s*=/i);

  // Verifica navegacao mobile (.bottom-nav com 5 secoes) e desktop (.sidebar)
  assert.match(html, /class="bottom-nav"/);
  assert.match(html, /class="sidebar"/);
  const bottomNavMatches = [...html.matchAll(/class="bottom-nav__item"/g)];
  assert.equal(bottomNavMatches.length, 6, 'A .bottom-nav deve conter 6 itens ergonomicos (Hoje + 5 secoes)');
});

test('[FRONTEND] styles.css e app.mjs - Design System Mobile-First, breakpoints e 7 views SPA', () => {
  const css = fs.readFileSync(path.join(FRONTEND_DIR, 'css/styles.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/app.mjs'), 'utf8');

  assert.match(css, /#FAF7F2/i);
  assert.match(css, /#1E1B18/i);
  assert.match(css, /#B45309/i);
  assert.match(css, /#15803D/i);
  assert.match(css, /#B91C1C/i);
  assert.match(css, /\.bottom-nav\b/);
  assert.match(css, /\.sidebar\b/);
  assert.match(css, /@media\s*\(\s*min-width:\s*768px\s*\)/);
  assert.match(css, /@media\s*\(\s*min-width:\s*1120px\s*\)/);
  assert.match(css, /font-size:\s*16px/);
  assert.match(css, /min-height:\s*(44|48|54)px/);

  for (const requiredView of ['painel', 'financeiro', 'produtos', 'clientes', 'catalogos', 'pedidos-online', 'estoque', 'whatsapp', 'usuarios', 'vitrine', 'login', 'conta', 'meus-pedidos', 'pedido']) {
    assert.ok(SUPPORTED_VIEWS.includes(requiredView), `View ausente em SUPPORTED_VIEWS: ${requiredView}`);
    assert.ok(appJs.includes(requiredView), `Referencia de view ausente em app.mjs: ${requiredView}`);
  }

  assert.deepEqual(parseRouteHash('#vitrine'), {
    view: 'vitrine',
    slug: null,
    isPublic: true,
  });
  assert.deepEqual(parseRouteHash('#vitrine/especial-pascoa'), {
    view: 'vitrine',
    slug: 'especial-pascoa',
    isPublic: true,
  });
  assert.deepEqual(parseRouteHash('#contato'), {
    view: 'contato',
    slug: null,
    isPublic: true,
  });
  assert.deepEqual(parseRouteHash('#login'), {
    view: 'login',
    slug: null,
    isPublic: true,
  });
  assert.deepEqual(parseRouteHash('#financeiro'), {
    view: 'financeiro',
    slug: null,
    isPublic: false,
  });

  // Valida presenca do e-commerce publico, escala de cinza sem estoque e pipeline de imagem
  const sfJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/storefront-view.mjs'), 'utf8');
  const imgJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/image-upload.mjs'), 'utf8');
  assert.match(sfJs, /is-out-of-stock/);
  assert.match(sfJs, /SEM ESTOQUE/);
  assert.match(sfJs, /sf-quick/);
  assert.match(sfJs, /openCartDrawer/);
  assert.match(sfJs, /renderContactView/);
  assert.match(css, /grayscale\(100%\)/);
  assert.match(imgJs, /prepareHighQualityUpload/);
  assert.equal(typeof api.sendPublicContact, 'function');
});

function collectSfClasses(source) {
  const used = new Set();
  for (const m of source.matchAll(/class="([^"]*)"/g)) {
    const raw = m[1].replace(/\$\{[^}]*\}/g, ' ');
    for (const token of raw.split(/\s+/)) {
      if (/^sf-[a-z0-9-]+$/.test(token)) used.add(token);
    }
  }
  for (const m of source.matchAll(/classList\.(?:add|remove|toggle)\(\s*'(sf-[a-z0-9-]+)'/g)) {
    used.add(m[1]);
  }
  return used;
}

test('[FRONTEND] storefront-view.mjs - exports reais do modulo e ligacao com app.mjs', () => {
  for (const name of [
    'STORE_CHANNELS',
    'SORT_OPTIONS',
    'CONTACT_SUBJECTS',
    'buildWhatsAppUrl',
    'isInStock',
    'discountPercent',
    'filterStoreItems',
    'countByCategory',
    'buildCartWhatsAppMessage',
    'updateCartBadge',
    'mountStoreChrome',
    'openCartDrawer',
    'closeDrawer',
    'renderStorefront',
    'renderContactView',
  ]) {
    assert.ok(name in storefront, `Export ausente em storefront-view.mjs: ${name}`);
  }
  assert.equal('paintStorefrontView' in storefront, false, 'Alias legado paintStorefrontView removido');

  const appJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/app.mjs'), 'utf8');
  assert.match(appJs, /renderStorefront\(getStoreViewCtx\(\), slug\)/);
  assert.match(appJs, /case 'contato':\s*renderContactView\(getStoreViewCtx\(\)\)/);
  assert.match(appJs, /mountStoreChrome\(storeCtx\)/);
  assert.match(appJs, /updateCartBadge\(storeCtx\)/);
  assert.doesNotMatch(appJs, /paintVitrineContent|paintStorefrontView/);
  for (const key of ['unwrapList', 'normalizePublicCatalogDetail', 'restoreCartForCatalog']) {
    assert.match(appJs, new RegExp(`${key},\\n|${key},\\r\\n`), `ctx sem ${key}`);
  }

  assert.deepEqual(parseRouteHash('#contato'), { view: 'contato', slug: null, isPublic: true });
});

test('[FRONTEND] storefront-view.mjs - estoque, desconto, filtros e WhatsApp', () => {
  assert.equal(storefront.isInStock({}), true);
  assert.equal(storefront.isInStock({ in_stock: null }), true);
  assert.equal(storefront.isInStock({ in_stock: false }), false);
  assert.equal(storefront.isInStock({ in_stock: true }), true);

  assert.equal(storefront.discountPercent({ sale_price: 100, custom_price: 80 }), 20);
  assert.equal(storefront.discountPercent({ sale_price: 100, custom_price: null }), 0);
  assert.equal(storefront.discountPercent({ sale_price: 100, custom_price: 120 }), 0);

  const items = [
    { product_id: 'a', name: 'Lavanda', category: 'Velas', description: '', final_price: 30, in_stock: false },
    { product_id: 'b', name: 'Baunilha', category: 'Velas', description: '', final_price: 20, in_stock: true },
    { product_id: 'c', name: 'Difusor', category: 'Aromas', description: 'Home spray', final_price: 50, in_stock: true, featured: true },
  ];
  assert.deepEqual(
    storefront.filterStoreItems(items, { onlyStock: true }).map((i) => i.product_id),
    ['c', 'b'],
  );
  assert.deepEqual(
    storefront.filterStoreItems(items, { sort: 'menor-preco' }).map((i) => i.product_id),
    ['b', 'a', 'c'],
  );
  assert.deepEqual(
    storefront.filterStoreItems(items, { category: 'Aromas', search: 'spray' }).map((i) => i.product_id),
    ['c'],
  );
  const { total, counts } = storefront.countByCategory(items, { onlyStock: true });
  assert.equal(total, 2);
  assert.equal(counts.get('Velas'), 1);

  assert.match(storefront.buildWhatsAppUrl('Ola mundo'), /^https:\/\/wa\.me\/5549999844071\?text=Ola%20mundo$/);
  assert.equal(storefront.buildWhatsAppUrl(''), storefront.STORE_CHANNELS.whatsappBase);
});

test('[FRONTEND] Loja publica - in_stock, grayscale, honeypot e zero handlers inline', () => {
  const sfJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/storefront-view.mjs'), 'utf8');
  const appJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/app.mjs'), 'utf8');
  const css = fs.readFileSync(path.join(FRONTEND_DIR, 'css/styles.css'), 'utf8');

  assert.match(sfJs, /in_stock/);
  assert.match(sfJs, /is-out-of-stock/);
  assert.match(sfJs, /SEM ESTOQUE/);
  assert.match(css, /\.sf-card\.is-out-of-stock[^{]*\{[^}]*grayscale\(100%\)/);
  assert.match(css, /\.sf-stock-badge\s*\{/);

  assert.match(sfJs, /name="website"/);
  assert.match(sfJs, /tabindex="-1"/);
  assert.match(sfJs, /api\.sendPublicContact\(payload\)/);
  assert.match(sfJs, /website: String\(data\.get\('website'\)/);
  assert.match(css, /\.sf-hp\s*\{/);

  assert.match(appJs, /in_stock/, 'normalizePublicCatalogDetail deve preservar in_stock');

  for (const [name, src] of [['storefront-view.mjs', sfJs], ['app.mjs', appJs]]) {
    assert.doesNotMatch(src, /\son(?:click|submit|change|input|load|error|keydown)\s*=/i, `Handler inline em ${name}`);
    assert.doesNotMatch(src, /javascript:/i, `javascript: URL em ${name}`);
  }

  // Grade 1/2/3/4 colunas e drawer lateral
  assert.match(css, /@media\s*\(\s*min-width:\s*520px\s*\)[\s\S]*?\.sf-grid\s*\{[^}]*repeat\(2/);
  assert.match(css, /@media\s*\(\s*min-width:\s*900px\s*\)[\s\S]*?\.sf-grid\s*\{[^}]*repeat\(3/);
  assert.match(css, /@media\s*\(\s*min-width:\s*1200px\s*\)[\s\S]*?\.sf-grid\s*\{[^}]*repeat\(4/);
  assert.match(css, /\.sf-drawer\s*\{[^}]*position:\s*absolute[^}]*right:\s*0/);
  assert.match(css, /\.mode-public\s+\.sf-wa-fab\s*\{/);
});

test('[FRONTEND] Toda classe sf-* usada no markup do modulo possui regra em styles.css', () => {
  const sfJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/storefront-view.mjs'), 'utf8');
  const css = fs.readFileSync(path.join(FRONTEND_DIR, 'css/styles.css'), 'utf8');

  const used = collectSfClasses(sfJs);
  assert.ok(used.size > 40, 'Markup da loja deve usar dezenas de classes sf-*');

  const missing = [...used].filter((cls) => !new RegExp(`\\.${cls}(?![a-z0-9-])`).test(css));
  assert.deepEqual(missing, [], `Classes sf-* sem regra CSS: ${missing.join(', ')}`);

  // Regras orfas: seletores .sf-* no CSS que nenhum markup do modulo usa
  const cssClasses = new Set([...css.matchAll(/\.(sf-[a-z0-9-]+)/g)].map((m) => m[1]));
  const orphan = [...cssClasses].filter((cls) => !used.has(cls));
  assert.deepEqual(orphan, [], `Regras .sf-* orfas: ${orphan.join(', ')}`);
});

test('[FRONTEND] image-upload.mjs - computeTargetSize e shouldKeepOriginal', () => {
  assert.deepEqual(computeTargetSize(4000, 3000), { width: 1600, height: 1200 });
  assert.deepEqual(computeTargetSize(800, 600), { width: 800, height: 600 });
  assert.deepEqual(computeTargetSize(1000, 3200), { width: 500, height: 1600 });

  const MB = 1024 * 1024;
  assert.equal(shouldKeepOriginal({ width: 1600, height: 900, type: 'image/jpeg', size: 4 * MB }), true);
  assert.equal(shouldKeepOriginal({ width: 1601, height: 900, type: 'image/jpeg', size: 4 * MB }), false);
  assert.equal(shouldKeepOriginal({ width: 1600, height: 900, type: 'image/gif', size: 1 * MB }), false);
  assert.equal(shouldKeepOriginal({ width: 1600, height: 900, type: 'image/jpeg', size: 4.6 * MB }), false);
});

test('[FRONTEND] Acesso por perfil, recuperacao de senha admin e aba Perfis e Permissoes', () => {
  const appJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/app.mjs'), 'utf8');
  const apiJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/api.mjs'), 'utf8');
  const opsJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/ops-views.mjs'), 'utf8');

  assert.ok(SUPPORTED_VIEWS.includes('redefinir-senha'));
  assert.equal(parseRouteHash('#redefinir-senha?token=abc').view, 'redefinir-senha');
  assert.equal(parseRouteHash('#redefinir-senha?token=abc').isPublic, true);
  assert.match(appJs, /parseResetTokenFromHash/);
  assert.match(appJs, /case 'redefinir-senha'/);
  assert.match(appJs, /Esqueci minha senha/);

  for (const fn of ['adminForgotPassword', 'adminResetPassword', 'getAdminPermissions']) {
    assert.match(apiJs, new RegExp(`export async function ${fn}\\(`));
  }
  assert.match(apiJs, /\/api\/auth\/forgot-password/);
  assert.match(apiJs, /\/api\/auth\/reset-password/);
  assert.match(apiJs, /\/api\/admin\/permissions/);

  assert.match(opsJs, /Perfis e Permissoes/);
  assert.match(opsJs, /Administracao - Equipe e Acessos/);
  assert.match(opsJs, /value="MANAGER"/);
  assert.match(opsJs, /value="OPERATOR"/);
  assert.doesNotMatch(opsJs, /OPERADOR/);

  assert.match(appJs, /getAllowedViews\(state\.admin\)/);
  assert.match(appJs, /Seu perfil nao tem acesso a esta tela/);
});

test('[FRONTEND] Pagamento manual - api.mjs, tela do cliente e confirmacao admin', () => {
  const apiSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'js/api.mjs'), 'utf8');
  const viewsSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'js/store-views.mjs'), 'utf8');

  assert.match(apiSrc, /export async function confirmStoreOrderPayment\(/);
  assert.match(apiSrc, /confirm-payment/);
  assert.match(apiSrc, /^\s+confirmStoreOrderPayment,/m);

  assert.match(viewsSrc, /config\.onlinePayment === false/);
  assert.match(viewsSrc, /manualPaymentInstructions/);
  assert.match(viewsSrc, /white-space:pre-line/);

  assert.match(viewsSrc, /data-admin-order-confirm-pay/);
  assert.match(viewsSrc, /Confirmar pagamento/);
  assert.match(viewsSrc, /confirm-pay-reference/);
  assert.match(viewsSrc, /api\.confirmStoreOrderPayment\(/);
  assert.match(viewsSrc, /\[ALERTA\] Confirme somente apos ver o valor creditado na conta\./);
});

test('[FRONTEND] Auditoria estrita ZERO EMOJIS em todos os arquivos de src/frontend/ e tests/frontend.test.mjs', () => {
  const allFrontendFiles = listFilesRecursive(FRONTEND_DIR);
  assert.ok(allFrontendFiles.length >= 7, 'Todos os 7 arquivos do frontend devem estar presentes');

  const filesToAudit = [...allFrontendFiles, __filename];
  for (const filePath of filesToAudit) {
    const content = fs.readFileSync(filePath, 'utf8');
    const relative = path.relative(path.resolve(__dirname, '..'), filePath);
    assert.equal(
      EMOJI_REGEX.test(content),
      false,
      `[ERRO] Emoji proibido detectado no arquivo: ${relative}`,
    );
  }
});

describe('[FRONTEND] Links WhatsApp', () => {
  const pedido = {
    order_number: 'DL-0042',
    customer_name: 'Maria da Silva',
    total_amount: 123.45,
    delivery_method: 'RETIRADA',
  };

  it('[OK] normaliza formatos validos de telefone brasileiro', () => {
    assert.equal(normalizeBrPhoneForWa('(49) 99984-4071'), '5549999844071');
    assert.equal(normalizeBrPhoneForWa('5549999844071'), '5549999844071');
    assert.equal(normalizeBrPhoneForWa('49 9984-4071'), '5549999844071');
    assert.equal(normalizeBrPhoneForWa('+55 (49) 3322-1100'), '554933221100');
  });

  it('[OK] rejeita telefones invalidos', () => {
    for (const bad of ['', null, undefined, '123', '99984-4071', '(49) 89984-4071', 'abc', '(00) 99999-9999']) {
      assert.equal(normalizeBrPhoneForWa(bad), null, `deveria ser invalido: ${bad}`);
    }
  });

  it('[OK] buildWaLink codifica acentos, espacos e quebras de linha', () => {
    const msg = 'Ola, Joao!\n\nPedido ação';
    const link = buildWaLink('(49) 99984-4071', msg);
    assert.equal(link, `https://wa.me/5549999844071?text=${encodeURIComponent(msg)}`);
    assert.ok(link.includes('%0A%0A'));
    assert.ok(link.includes('%C3%A7'));
    assert.equal(buildWaLink('xx', 'Oi'), null);
    assert.equal(buildWaLink('(49) 99984-4071', ''), 'https://wa.me/5549999844071');
  });

  it('[OK] templates contem numero do pedido, valor e assinatura', () => {
    const valor = formatCurrency(123.45);
    for (const msg of [
      mensagemConfirmacaoPedido(pedido),
      mensagemPedidoPronto(pedido),
      mensagemCobranca(pedido),
    ]) {
      assert.ok(msg.includes('DL-0042'));
      assert.ok(msg.includes('Doce Luz Velas'));
      assert.ok(msg.includes('Maria'));
    }
    assert.ok(mensagemConfirmacaoPedido(pedido).includes(valor));
    assert.ok(mensagemCobranca(pedido).includes(valor));
  });

  it('[OK] mensagem de pedido pronto difere entre RETIRADA e ENTREGA', () => {
    const retirada = mensagemPedidoPronto(pedido);
    const entrega = mensagemPedidoPronto({ ...pedido, delivery_method: 'ENTREGA' });
    assert.notEqual(retirada, entrega);
    assert.ok(/retirada/i.test(retirada));
    assert.ok(/entrega/i.test(entrega));
  });

  it('[OK] mensagemCatalogo inclui titulo e url', () => {
    const msg = mensagemCatalogo({ nomeCliente: 'Ana Souza', titulo: 'Natal 2026', url: 'https://x.test/#vitrine/natal' });
    assert.ok(msg.includes('Natal 2026'));
    assert.ok(msg.includes('https://x.test/#vitrine/natal'));
    assert.ok(msg.includes('Ana'));
  });

  it('[OK] templates e botoes nao contem emojis', () => {
    const textos = [
      mensagemConfirmacaoPedido(pedido),
      mensagemPedidoPronto(pedido),
      mensagemPedidoPronto({ ...pedido, delivery_method: 'ENTREGA' }),
      mensagemCobranca(pedido),
      mensagemCatalogo({ nomeCliente: 'Ana', titulo: 'T', url: 'https://x.test' }),
      mensagemSaudacao('Ana'),
      renderWaButton({ phone: '49999844071', message: 'Oi' }),
    ];
    for (const t of textos) assert.equal(EMOJI_REGEX.test(t), false);
  });

  it('[OK] renderWaButton gera link seguro ou botao desabilitado', () => {
    const ok = renderWaButton({ phone: '49999844071', message: 'Oi <b>' });
    assert.ok(ok.includes('target="_blank"'));
    assert.ok(ok.includes('rel="noopener noreferrer"'));
    assert.ok(ok.includes('<svg'));
    assert.ok(!ok.includes('<b>'));
    const off = renderWaButton({ phone: '', message: 'Oi' });
    assert.ok(off.includes('disabled'));
    assert.ok(off.includes('title='));
  });

  it('[OK] modulo exporta as funcoes esperadas', () => {
    for (const fn of [normalizeBrPhoneForWa, buildWaLink, mensagemConfirmacaoPedido, mensagemPedidoPronto, mensagemCobranca, mensagemCatalogo]) {
      assert.equal(typeof fn, 'function');
    }
  });
});

test('[FRONTEND] Tela Hoje - view hoje registrada e modulo today-view.mjs exporta renderTodayView', () => {
  assert.ok(SUPPORTED_VIEWS.includes('hoje'));
  const file = path.join(FRONTEND_DIR, 'js/today-view.mjs');
  assert.ok(fs.existsSync(file), 'today-view.mjs ausente');
  const source = fs.readFileSync(file, 'utf8');
  assert.match(source, /export\s+async\s+function\s+renderTodayView/);
  assert.equal(/\p{Extended_Pictographic}/u.test(source), false, 'Emoji proibido em today-view.mjs');
  const html = fs.readFileSync(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
  assert.match(html, /data-nav="hoje"/);
});

test('[OK] Pix: botao Copiar, QR e chamadas de API presentes no frontend', () => {
  const views = fs.readFileSync(path.join(FRONTEND_DIR, 'js/store-views.mjs'), 'utf8');
  assert.ok(views.includes('data-pix-copy'));
  assert.ok(views.includes('>Copiar<'));
  assert.ok(views.includes('navigator.clipboard'));
  assert.ok(views.includes('data-admin-order-pix'));
  const apiSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'js/api.mjs'), 'utf8');
  assert.ok(apiSrc.includes('getStoreOrderPix'));
  assert.ok(apiSrc.includes('getAdminPix'));
  assert.equal(EMOJI_REGEX.test(views), false);
});

test('[FRONTEND] Catalogos: filtro e toggle Ativo/Inativo na tela de gestao', () => {
  const appJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/app.mjs'), 'utf8');
  assert.ok(appJs.includes('catalogStatusFilter'), 'Estado do filtro de status ausente');
  assert.ok(appJs.includes('data-cat-status-filter'), 'Chips de filtro Todos/Ativos/Inativos ausentes');
  assert.ok(appJs.includes('data-toggle-cat'), 'Botao Ativar/Desativar ausente');
  assert.ok(appJs.includes("'ATIVO' : 'INATIVO'"), 'Badge ATIVO/INATIVO ausente');
  assert.ok(appJs.includes('{ is_published: next }'), 'Toggle deve usar PUT parcial');
  assert.ok(appJs.includes("'EXPIRADO'"), 'Badge EXPIRADO ausente');
  assert.ok(appJs.includes('data-toggle-cat-clear-validity'), 'Reativacao de catalogo vencido ausente');
});

test('[FRONTEND] Loja publica: botao de acesso administrativo visivel sem login', () => {
  const html = fs.readFileSync(path.join(FRONTEND_DIR, 'index.html'), 'utf8');
  assert.match(html, /id="topbar-admin-link"[^>]*aria-label="Acesso administrativo"/);
  assert.match(html, /id="topbar-admin-link-label"/);
  const appJs = fs.readFileSync(path.join(FRONTEND_DIR, 'js/app.mjs'), 'utf8');
  assert.ok(/if \(isStoreView\) \{\s*adminLink\.classList\.remove\('hidden'\)/.test(appJs), 'Botao admin deve aparecer na loja mesmo sem login');
  assert.ok(appJs.includes(": '#login'"), 'Sem login o botao admin leva a #login');
  const css = fs.readFileSync(path.join(FRONTEND_DIR, 'css/styles.css'), 'utf8');
  assert.ok(css.includes('.mode-public #topbar-admin-link,'), 'Botao admin precisa de alvo de toque 44px no mobile');
});
