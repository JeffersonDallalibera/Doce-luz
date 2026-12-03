/**
 * Loja Publica Doce Luz (#vitrine, #vitrine/<slug>, #contato)
 * Hero, colecoes, filtros, cards, quick view, sacola lateral (drawer) e contato.
 * Sem handlers inline (CSP script-src 'self'): somente addEventListener / delegacao.
 */

import { api, getCustomerToken, getStoredCart } from './api.mjs';
import { computeCartSummary } from './store-helpers.mjs';
import { escapeHtml, formatCurrency, formatDateBR } from './formatters.mjs';
import { openCheckoutModal } from './store-views.mjs';

/* ==========================================================================
   Constantes de canais oficiais
   ========================================================================== */

export const STORE_CHANNELS = Object.freeze({
  whatsappDisplay: '49 99984-4071',
  whatsappBase: 'https://wa.me/5549999844071',
  instagramHandle: '@doce_luzvelas',
  instagramUrl: 'https://instagram.com/doce_luzvelas',
  email: 'pedidos@doceluzvelas.com.br',
});

export const SORT_OPTIONS = Object.freeze([
  { value: 'destaques', label: 'Destaques' },
  { value: 'menor-preco', label: 'Menor preco' },
  { value: 'maior-preco', label: 'Maior preco' },
  { value: 'nome', label: 'Nome A-Z' },
]);

export const CONTACT_SUBJECTS = Object.freeze([
  { value: 'DUVIDA', label: 'Duvida sobre produtos' },
  { value: 'ENCOMENDA_EVENTO', label: 'Encomenda para evento' },
  { value: 'ATACADO', label: 'Atacado / revenda' },
  { value: 'PEDIDO', label: 'Meu pedido' },
  { value: 'OUTRO', label: 'Outro assunto' },
]);

const ICONS = {
  hand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2c1.5 2 2.5 3.5 2.5 5a2.5 2.5 0 0 1-5 0c0-1.5 1-3 2.5-5Z"></path><rect x="7" y="11" width="10" height="11" rx="1.5"></rect></svg>',
  card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"></rect><line x1="2" y1="10" x2="22" y2="10"></line></svg>',
  truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13" rx="1"></rect><path d="M16 8h4l3 3v5h-7z"></path><circle cx="5.5" cy="18.5" r="2"></circle><circle cx="18.5" cy="18.5" r="2"></circle></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path></svg>',
  instagram: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"></rect><circle cx="12" cy="12" r="4"></circle><circle cx="17.5" cy="6.5" r="0.8"></circle></svg>',
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"></rect><path d="m22 7-10 6L2 7"></path></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>',
  bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"></path><path d="M3 6h18"></path><path d="M16 10a4 4 0 0 1-8 0"></path></svg>',
};

/* ==========================================================================
   Funcoes puras (testaveis em Node.js)
   ========================================================================== */

export function buildWhatsAppUrl(text = '') {
  const message = String(text || '').trim();
  return message
    ? `${STORE_CHANNELS.whatsappBase}?text=${encodeURIComponent(message)}`
    : STORE_CHANNELS.whatsappBase;
}

export function isInStock(item) {
  return !item || item.in_stock === undefined || item.in_stock === null
    ? true
    : Boolean(item.in_stock);
}

/** Percentual de desconto (inteiro) quando custom_price < sale_price; 0 caso contrario. */
export function discountPercent(item) {
  const sale = Number(item?.sale_price);
  const custom = item?.custom_price;
  if (custom === null || custom === undefined) return 0;
  const customNum = Number(custom);
  if (!Number.isFinite(sale) || !Number.isFinite(customNum)) return 0;
  if (sale <= 0 || customNum >= sale) return 0;
  return Math.round(((sale - customNum) / sale) * 100);
}

function matchesSearch(item, term) {
  if (!term) return true;
  return [item.name, item.category, item.description].some((v) =>
    String(v || '').toLowerCase().includes(term),
  );
}

export function filterStoreItems(
  items,
  { search = '', category = '', onlyStock = false, sort = 'destaques' } = {},
) {
  const term = String(search || '').trim().toLowerCase();
  const list = (Array.isArray(items) ? items : [])
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => {
      if (category && item.category !== category) return false;
      if (onlyStock && !isInStock(item)) return false;
      return matchesSearch(item, term);
    });

  const price = (x) => Number(x.item.final_price || 0);
  const comparators = {
    destaques: (a, b) =>
      Number(Boolean(b.item.featured)) - Number(Boolean(a.item.featured)) ||
      Number(isInStock(b.item)) - Number(isInStock(a.item)) ||
      a.index - b.index,
    'menor-preco': (a, b) => price(a) - price(b) || a.index - b.index,
    'maior-preco': (a, b) => price(b) - price(a) || a.index - b.index,
    nome: (a, b) => String(a.item.name).localeCompare(String(b.item.name), 'pt-BR') || a.index - b.index,
  };
  list.sort(comparators[sort] || comparators.destaques);
  return list.map((x) => x.item);
}

/** Contagem por categoria considerando busca e filtro de estoque (sem filtrar categoria). */
export function countByCategory(items, { search = '', onlyStock = false } = {}) {
  const term = String(search || '').trim().toLowerCase();
  const counts = new Map();
  let total = 0;
  for (const item of Array.isArray(items) ? items : []) {
    if (onlyStock && !isInStock(item)) continue;
    if (!matchesSearch(item, term)) continue;
    total += 1;
    counts.set(item.category, (counts.get(item.category) || 0) + 1);
  }
  return { total, counts };
}

export function buildCartWhatsAppMessage(catalog, summary) {
  const lines = ['Ola! Gostaria de fazer um pedido na Doce Luz.'];
  if (catalog?.title) lines.push(`Catalogo: ${catalog.title}`);
  lines.push('');
  for (const line of summary?.lines || []) {
    lines.push(
      `- ${line.quantity}x ${line.name} (${line.unit}) - ${formatCurrency(line.unit_price)} = ${formatCurrency(line.line_total)}`,
    );
  }
  lines.push('', `Total estimado: ${formatCurrency(summary?.total || 0)}`);
  return lines.join('\n');
}

function safeAccent(color) {
  return /^#[0-9a-fA-F]{6}$/.test(String(color || '')) ? color : '#B45309';
}

/* ==========================================================================
   Estado local do modulo (filtros de UI, drawer, foco)
   ========================================================================== */

const ui = {
  sort: 'destaques',
  onlyStock: false,
  drawerOpen: false,
  lastFocus: null,
  mounted: false,
  ctx: null,
};

function sumCartQty(ctx) {
  const { state } = ctx;
  let total = 0;
  if (state.vitrineCart.size === 0 && !state.vitrineCartSlug) {
    const stored = getStoredCart();
    for (const qty of Object.values(stored?.items || {})) {
      const n = Number(qty);
      if (Number.isFinite(n) && n > 0) total += n;
    }
    return total;
  }
  for (const qty of state.vitrineCart.values()) {
    const n = Number(qty);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

/* ==========================================================================
   Sacola: mutacoes, badge e atualizacao de UI
   ========================================================================== */

function setQty(ctx, productId, qty) {
  const { state, persistCart } = ctx;
  if (qty <= 0) state.vitrineCart.delete(productId);
  else state.vitrineCart.set(productId, qty);
  persistCart();
  refreshCartUi(ctx);
}

function addToCart(ctx, productId, amount = 1) {
  const current = ctx.state.vitrineCart.get(productId) || 0;
  setQty(ctx, productId, current + amount);
}

export function updateCartBadge(ctx) {
  const { qs, state } = ctx;
  const count = sumCartQty(ctx);
  const badge = qs('#topbar-cart-badge');
  const btn = qs('#topbar-cart-btn');
  if (badge) {
    badge.textContent = String(count);
    badge.classList.toggle('hidden', count <= 0);
  }
  if (btn) {
    btn.setAttribute('aria-label', count > 0 ? `Abrir sacola, ${count} item(ns)` : 'Abrir sacola');
  }
  const root = qs('#app-root');
  if (root) root.classList.toggle('sf-has-cart', count > 0);

  const barLabel = qs('#sf-cartbar-label');
  if (barLabel) {
    const cat = state.vitrineActiveCatalog;
    const summary = cat ? computeCartSummary(cat.items, state.vitrineCart) : null;
    barLabel.textContent = summary
      ? `Ver Sacola (${count}) - ${formatCurrency(summary.total)}`
      : `Ver Sacola (${count})`;
  }
}

function refreshCartUi(ctx) {
  updateCartBadge(ctx);
  if (ctx.qs('#sf-grid')) paintResults(ctx);
  renderDrawer(ctx);
}

/* ==========================================================================
   Chrome persistente: drawer da sacola, botao WhatsApp e barra mobile
   ========================================================================== */

function focusableIn(container) {
  return Array.from(
    container.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'),
  ).filter((el) => !el.closest('[hidden], .hidden'));
}

export function mountStoreChrome(ctx) {
  ui.ctx = ctx;
  const { qs } = ctx;
  if (ui.mounted && qs('#sf-drawer')) {
    if (ui.drawerOpen) closeDrawer(ctx, false);
    return;
  }
  const root = qs('#app-root');
  if (!root) return;

  root.insertAdjacentHTML(
    'beforeend',
    `
    <div id="sf-drawer-root" class="sf-drawer-root">
      <div id="sf-backdrop" class="sf-backdrop"></div>
      <aside id="sf-drawer" class="sf-drawer" role="dialog" aria-modal="true" aria-labelledby="sf-drawer-title" aria-hidden="true" inert>
        <header class="sf-drawer-head">
          <h2 id="sf-drawer-title" class="sf-drawer-title">Sua Sacola</h2>
          <button type="button" id="sf-drawer-close" class="sf-icon-btn" aria-label="Fechar sacola">${ICONS.close}</button>
        </header>
        <div id="sf-drawer-body" class="sf-drawer-body"></div>
        <footer id="sf-drawer-foot" class="sf-drawer-foot"></footer>
      </aside>
    </div>
    <a id="sf-wa-fab" class="sf-wa-fab" href="${escapeHtml(buildWhatsAppUrl('Ola! Vim pela loja online da Doce Luz.'))}" target="_blank" rel="noopener noreferrer" aria-label="Falar com a Doce Luz no WhatsApp">${ICONS.chat}</a>
    <button type="button" id="sf-cartbar" class="sf-cartbar" aria-haspopup="dialog">
      ${ICONS.bag}
      <span id="sf-cartbar-label">Ver Sacola</span>
    </button>
  `,
  );

  qs('#sf-backdrop')?.addEventListener('click', () => closeDrawer(ui.ctx));
  qs('#sf-drawer-close')?.addEventListener('click', () => closeDrawer(ui.ctx));
  qs('#sf-cartbar')?.addEventListener('click', () => openCartDrawer(ui.ctx));
  qs('#topbar-cart-btn')?.addEventListener('click', () => openCartDrawer(ui.ctx));

  const drawer = qs('#sf-drawer');
  drawer?.addEventListener('click', (ev) => handleDrawerClick(ev));

  document.addEventListener('keydown', (ev) => {
    if (!ui.drawerOpen) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeDrawer(ui.ctx);
      return;
    }
    if (ev.key === 'Tab') {
      const items = focusableIn(drawer);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  });

  ui.mounted = true;
  updateCartBadge(ctx);
  renderDrawer(ctx);
}

function handleDrawerClick(ev) {
  const ctx = ui.ctx;
  if (!ctx) return;
  const target = ev.target instanceof Element ? ev.target : null;
  if (!target) return;
  const dec = target.closest('[data-sf-dec]');
  const inc = target.closest('[data-sf-inc]');
  const remove = target.closest('[data-sf-remove]');
  if (dec) {
    const id = dec.getAttribute('data-sf-dec');
    setQty(ctx, id, (ctx.state.vitrineCart.get(id) || 0) - 1);
  } else if (inc) {
    addToCart(ctx, inc.getAttribute('data-sf-inc'), 1);
  } else if (remove) {
    setQty(ctx, remove.getAttribute('data-sf-remove'), 0);
  } else if (target.closest('[data-sf-close]')) {
    closeDrawer(ctx);
  } else if (target.closest('#sf-clear')) {
    ctx.state.vitrineCart.clear();
    ctx.persistCart();
    refreshCartUi(ctx);
  } else if (target.closest('#sf-checkout')) {
    startCheckout(ctx);
  }
}

export function openCartDrawer(ctx) {
  const { state, qs, navigateTo } = ctx;
  if (!state.vitrineActiveCatalog) {
    const stored = getStoredCart();
    const slug = stored?.catalogSlug || '';
    navigateTo(slug ? `#vitrine/${encodeURIComponent(slug)}` : '#vitrine');
    return;
  }
  mountStoreChrome(ctx);
  renderDrawer(ctx);
  const drawer = qs('#sf-drawer');
  const root = qs('#sf-drawer-root');
  if (!drawer || !root) return;
  ui.lastFocus = document.activeElement;
  ui.drawerOpen = true;
  root.classList.add('is-open');
  drawer.removeAttribute('inert');
  drawer.setAttribute('aria-hidden', 'false');
  document.body.classList.add('sf-lock');
  qs('#topbar-cart-btn')?.setAttribute('aria-expanded', 'true');
  qs('#sf-drawer-close')?.focus();
}

export function closeDrawer(ctx, restoreFocus = true) {
  const { qs } = ctx;
  const drawer = qs('#sf-drawer');
  const root = qs('#sf-drawer-root');
  ui.drawerOpen = false;
  root?.classList.remove('is-open');
  if (drawer) {
    drawer.setAttribute('inert', '');
    drawer.setAttribute('aria-hidden', 'true');
  }
  document.body.classList.remove('sf-lock');
  qs('#topbar-cart-btn')?.setAttribute('aria-expanded', 'false');
  if (restoreFocus && ui.lastFocus && typeof ui.lastFocus.focus === 'function') {
    ui.lastFocus.focus();
  }
  ui.lastFocus = null;
}

function renderDrawer(ctx) {
  const { state, qs } = ctx;
  const body = qs('#sf-drawer-body');
  const foot = qs('#sf-drawer-foot');
  if (!body || !foot) return;

  const cat = state.vitrineActiveCatalog;
  const summary = cat ? computeCartSummary(cat.items, state.vitrineCart) : { lines: [], count: 0, total: 0 };

  if (summary.lines.length === 0) {
    body.innerHTML = `
      <div class="sf-drawer-empty">
        <p><strong>Sua sacola esta vazia.</strong></p>
        <p>Escolha suas velas favoritas e adicione aqui.</p>
        <button type="button" class="btn btn-outline" data-sf-close>Continuar comprando</button>
      </div>
    `;
    foot.innerHTML = '';
    foot.classList.add('hidden');
    return;
  }

  const byId = new Map(cat.items.map((i) => [i.product_id, i]));
  body.innerHTML = `<ul class="sf-lines">${summary.lines
    .map((line) => {
      const item = byId.get(line.product_id);
      const thumb = item?.image_url
        ? `<img src="${escapeHtml(item.image_url)}" alt="" loading="lazy">`
        : ICONS.hand;
      const name = escapeHtml(line.name);
      const id = escapeHtml(line.product_id);
      return `
        <li class="sf-line">
          <div class="sf-line-thumb">${thumb}</div>
          <div class="sf-line-info">
            <strong class="sf-line-name">${name}</strong>
            <span class="sf-line-unit">${escapeHtml(formatCurrency(line.unit_price))} / ${escapeHtml(line.unit)}</span>
            <div class="sf-stepper" role="group" aria-label="Quantidade de ${name}">
              <button type="button" class="sf-step-btn" data-sf-dec="${id}" aria-label="Diminuir quantidade de ${name}">-</button>
              <span class="sf-step-qty" aria-live="polite">${escapeHtml(String(line.quantity))}</span>
              <button type="button" class="sf-step-btn" data-sf-inc="${id}" aria-label="Aumentar quantidade de ${name}">+</button>
            </div>
          </div>
          <div class="sf-line-side">
            <strong>${escapeHtml(formatCurrency(line.line_total))}</strong>
            <button type="button" class="sf-link-btn" data-sf-remove="${id}" aria-label="Remover ${name} da sacola">Remover</button>
          </div>
        </li>
      `;
    })
    .join('')}</ul>`;

  const waUrl = buildWhatsAppUrl(buildCartWhatsAppMessage(cat, summary));
  foot.classList.remove('hidden');
  foot.innerHTML = `
    <div class="sf-subtotal"><span>Subtotal (${escapeHtml(String(summary.count))} item(ns))</span><strong>${escapeHtml(formatCurrency(summary.total))}</strong></div>
    <button type="button" id="sf-checkout" class="btn btn-primary btn-block">Finalizar Compra</button>
    <a id="sf-cart-wa" class="btn btn-outline btn-block" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer">Enviar Pedido pelo WhatsApp</a>
    <button type="button" id="sf-clear" class="sf-link-btn sf-clear-btn">Esvaziar sacola</button>
  `;
}

/**
 * Fluxo de checkout preservado: sem login de cliente vai para #conta com
 * pendingCheckout=true; o retorno a vitrine reabre o checkout automaticamente.
 */
function startCheckout(ctx) {
  const { state, showToast, navigateTo } = ctx;
  const cat = state.vitrineActiveCatalog;
  if (!cat) return;
  closeDrawer(ctx, false);
  if (!getCustomerToken()) {
    state.pendingCheckout = true;
    showToast('Entre ou crie sua conta para finalizar o pedido.', 'info');
    navigateTo('#conta');
    return;
  }
  openCheckoutModal(ctx, cat);
}

/* ==========================================================================
   Blocos HTML compartilhados
   ========================================================================== */

function renderTrustBar() {
  const pillars = [
    ['hand', 'Producao Artesanal', 'Cada vela feita a mao, em pequenos lotes.'],
    ['card', 'PIX e Cartao', 'Pague do jeito mais pratico para voce.'],
    ['truck', 'Entrega ou Retirada', 'Receba em casa ou retire no atelie.'],
    ['chat', 'Atendimento Humano', 'Fale com a gente direto no WhatsApp.'],
  ];
  return `
    <section class="sf-trust" aria-label="Diferenciais da loja">
      ${pillars
        .map(
          ([icon, title, text]) => `
        <div class="sf-trust-item">
          <span class="sf-trust-icon">${ICONS[icon]}</span>
          <div><strong>${escapeHtml(title)}</strong><span>${escapeHtml(text)}</span></div>
        </div>`,
        )
        .join('')}
    </section>
  `;
}

function renderStoreFooter() {
  const c = STORE_CHANNELS;
  return `
    <footer class="sf-footer">
      <div class="sf-footer-grid">
        <div>
          <strong class="sf-footer-brand">Doce Luz Velas Aromaticas</strong>
          <p>Velas artesanais feitas com carinho para iluminar seus momentos.</p>
        </div>
        <nav aria-label="Links rapidos">
          <a href="#vitrine">Loja</a>
          <a href="#contato">Contato</a>
          <a href="#meus-pedidos">Meus Pedidos</a>
        </nav>
        <div class="sf-footer-channels">
          <a href="${escapeHtml(c.whatsappBase)}" target="_blank" rel="noopener noreferrer">WhatsApp ${escapeHtml(c.whatsappDisplay)}</a>
          <a href="${escapeHtml(c.instagramUrl)}" target="_blank" rel="noopener noreferrer">Instagram ${escapeHtml(c.instagramHandle)}</a>
          <a href="mailto:${escapeHtml(c.email)}">${escapeHtml(c.email)}</a>
        </div>
      </div>
      <div class="sf-footer-bottom">
        <span>Doce Luz Velas Aromaticas</span>
        <a href="#login" class="sf-admin-link">Area Administrativa</a>
      </div>
    </footer>
  `;
}

function bindScrollButtons(root) {
  root.querySelectorAll('[data-sf-scroll]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = root.querySelector(`#${btn.getAttribute('data-sf-scroll')}`);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
}

/* ==========================================================================
   Vitrine (#vitrine e #vitrine/<slug>)
   ========================================================================== */

export async function renderStorefront(ctx, slug) {
  const { state, qs } = ctx;
  const main = qs('#main-view');
  if (!main) return;
  mountStoreChrome(ctx);

  main.innerHTML = `<div class="card"><p>[INFO] Carregando a loja Doce Luz...</p></div>`;

  try {
    const catalogsRes = await api.getPublicCatalogs();
    state.vitrineCatalogs = ctx.unwrapList(catalogsRes, ['catalogs']);

    if (state.vitrineCatalogs.length === 0) {
      main.innerHTML = `
        <div class="sf-store">
          <section class="sf-hero">
            <div class="sf-hero-copy">
              <h1 class="sf-hero-title">Doce Luz Velas Aromaticas</h1>
              <p>Nossos catalogos estao sendo atualizados no momento. Volte em breve ou fale com a gente.</p>
              <div class="sf-hero-cta">
                <a class="btn btn-primary" href="${escapeHtml(buildWhatsAppUrl('Ola! Gostaria de conhecer as velas da Doce Luz.'))}" target="_blank" rel="noopener noreferrer">Falar no WhatsApp</a>
                <a class="btn btn-outline" href="#contato">Enviar mensagem</a>
              </div>
            </div>
          </section>
          ${renderStoreFooter()}
        </div>
      `;
      updateCartBadge(ctx);
      return;
    }

    const activeSlug =
      slug ||
      (state.vitrineActiveCatalog?.slug &&
      state.vitrineCatalogs.some((c) => c.slug === state.vitrineActiveCatalog.slug)
        ? state.vitrineActiveCatalog.slug
        : state.vitrineCatalogs[0].slug);

    const detailRes = await api.getPublicCatalogBySlug(activeSlug);
    state.vitrineActiveCatalog = ctx.normalizePublicCatalogDetail(detailRes, activeSlug);
    ctx.restoreCartForCatalog(state.vitrineActiveCatalog.slug);
    paintStorefront(ctx);
    refreshCartUi(ctx);

    if (state.pendingCheckout && getCustomerToken() && state.vitrineCart.size > 0) {
      state.pendingCheckout = false;
      openCheckoutModal(ctx, state.vitrineActiveCatalog);
    }
  } catch (err) {
    main.innerHTML = `
      <div class="alert-banner alert-error" role="alert">
        [ERRO] Nao foi possivel carregar o catalogo solicitado: ${escapeHtml(err.message)}
      </div>
      <div class="sf-error-actions">
        <a href="#vitrine" class="btn btn-secondary">Ver Todos os Catalogos</a>
        <a href="#contato" class="btn btn-outline">Falar com a Doce Luz</a>
      </div>
    `;
  }
}

function paintStorefront(ctx) {
  const { state, qs } = ctx;
  const main = qs('#main-view');
  const cat = state.vitrineActiveCatalog;
  if (!main || !cat) return;

  const collectionsHtml =
    state.vitrineCatalogs.length > 1
      ? `<section id="sf-collections" class="sf-section" aria-labelledby="sf-collections-title">
          <h2 id="sf-collections-title" class="sf-section-title">Nossas Colecoes</h2>
          <div class="sf-collections">
            ${state.vitrineCatalogs
              .map((c) => {
                const isActive = c.slug === cat.slug;
                const count = c.item_count ?? c.items_count ?? c.product_count;
                return `
                <a href="#vitrine/${encodeURIComponent(c.slug)}" class="sf-collection ${isActive ? 'is-active' : ''}" style="--sf-accent: ${escapeHtml(safeAccent(c.theme_accent))};"${isActive ? ' aria-current="true"' : ''}>
                  <strong>${escapeHtml(c.title)}</strong>
                  ${count !== undefined && count !== null && count !== '' ? `<span>${escapeHtml(String(count))} produto(s)</span>` : ''}
                  ${isActive ? '<span class="sf-collection-tag">Colecao atual</span>' : ''}
                </a>`;
              })
              .join('')}
          </div>
        </section>`
      : '';

  main.innerHTML = `
    <div class="sf-store" style="--sf-accent: ${escapeHtml(cat.theme_accent)};">
      <section class="sf-hero">
        <img src="/assets/brand/logo-doce-luz.png" alt="Doce Luz Velas Aromaticas" class="sf-hero-logo">
        <div class="sf-hero-copy">
          <span class="sf-eyebrow">Velas aromaticas artesanais</span>
          <h1 class="sf-hero-title">${escapeHtml(cat.title)}</h1>
          <p>${escapeHtml(cat.description)}</p>
          ${cat.valid_until ? `<p class="sf-hero-valid">Valido ate ${escapeHtml(formatDateBR(cat.valid_until))}</p>` : ''}
          <div class="sf-hero-cta">
            <button type="button" class="btn btn-primary" data-sf-scroll="sf-products">Explorar Produtos</button>
            ${state.vitrineCatalogs.length > 1 ? '<button type="button" class="btn btn-outline" data-sf-scroll="sf-collections">Ver Catalogos</button>' : ''}
            <a class="btn btn-outline" href="${escapeHtml(buildWhatsAppUrl('Ola! Gostaria de conhecer as velas da Doce Luz.'))}" target="_blank" rel="noopener noreferrer">Falar no WhatsApp</a>
          </div>
        </div>
      </section>

      ${renderTrustBar()}
      ${collectionsHtml}

      <section id="sf-products" class="sf-section" aria-labelledby="sf-products-title">
        <div class="sf-section-head">
          <h2 id="sf-products-title" class="sf-section-title">Nossos Produtos</h2>
          <span id="sf-result-count" class="sf-result-count" aria-live="polite"></span>
        </div>
        <div class="sf-toolbar">
          <div class="sf-field sf-field-search">
            <label for="sf-search-input">Buscar por nome ou aroma</label>
            <input type="search" id="sf-search-input" placeholder="Digite nome, aroma ou categoria..." value="${escapeHtml(state.vitrineSearch)}" autocomplete="off">
          </div>
          <div class="sf-field">
            <label for="sf-sort">Ordenar por</label>
            <select id="sf-sort">
              ${SORT_OPTIONS.map((o) => `<option value="${o.value}" ${ui.sort === o.value ? 'selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}
            </select>
          </div>
          <label class="sf-check" for="sf-only-stock">
            <input type="checkbox" id="sf-only-stock" ${ui.onlyStock ? 'checked' : ''}>
            <span>Somente em estoque</span>
          </label>
        </div>
        <div id="sf-chips" class="sf-chips" role="group" aria-label="Filtrar por categoria"></div>
        <div id="sf-grid" class="sf-grid"></div>
      </section>

      ${renderStoreFooter()}
    </div>
  `;

  bindScrollButtons(main);

  qs('#sf-search-input', main)?.addEventListener('input', (e) => {
    state.vitrineSearch = e.target.value;
    paintResults(ctx);
  });
  qs('#sf-sort', main)?.addEventListener('change', (e) => {
    ui.sort = e.target.value;
    paintResults(ctx);
  });
  qs('#sf-only-stock', main)?.addEventListener('change', (e) => {
    ui.onlyStock = Boolean(e.target.checked);
    paintResults(ctx);
  });
  qs('#sf-chips', main)?.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('[data-sf-cat]') : null;
    if (!btn) return;
    state.vitrineCategory = btn.getAttribute('data-sf-cat') || '';
    paintResults(ctx);
  });
  qs('#sf-grid', main)?.addEventListener('click', (e) => handleGridClick(ctx, e));

  paintResults(ctx);
}

function productCardHtml(item, qty) {
  const out = !isInStock(item);
  const pct = discountPercent(item);
  const name = escapeHtml(item.name);
  const id = escapeHtml(item.product_id);
  const media = item.image_url
    ? `<img src="${escapeHtml(item.image_url)}" alt="${name}" loading="lazy">`
    : `<span class="sf-media-placeholder">${ICONS.hand}</span>`;

  const waUrl = buildWhatsAppUrl(`Ola! Gostaria de encomendar a vela "${item.name}".`);
  let actionHtml;
  if (out) {
    actionHtml = `<a class="btn btn-outline btn-block" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer">Encomendar no WhatsApp</a>`;
  } else if (qty > 0) {
    actionHtml = `
      <div class="sf-stepper sf-stepper-block" role="group" aria-label="Quantidade de ${name}">
        <button type="button" class="sf-step-btn" data-sf-dec="${id}" aria-label="Diminuir quantidade de ${name}">-</button>
        <span class="sf-step-qty" aria-live="polite">${escapeHtml(String(qty))} na sacola</span>
        <button type="button" class="sf-step-btn" data-sf-inc="${id}" aria-label="Aumentar quantidade de ${name}">+</button>
      </div>`;
  } else {
    actionHtml = `<button type="button" class="btn btn-primary btn-block" data-sf-add="${id}">Adicionar a Sacola</button>`;
  }

  return `
    <article class="sf-card ${out ? 'is-out-of-stock' : ''} ${item.featured ? 'is-featured' : ''}">
      <button type="button" class="sf-card-media" data-sf-open="${id}" aria-label="Ver detalhes de ${name}">
        ${media}
        <span class="sf-badges">
          ${item.featured ? '<span class="sf-badge sf-badge-featured">Destaque</span>' : ''}
          ${pct > 0 ? `<span class="sf-badge sf-badge-discount">-${pct}%</span>` : ''}
        </span>
        ${out ? '<span class="sf-stock-badge">SEM ESTOQUE</span>' : ''}
      </button>
      <div class="sf-card-body">
        <span class="sf-cat">${escapeHtml(item.category)}</span>
        <h3 class="sf-card-title"><button type="button" class="sf-title-btn" data-sf-open="${id}">${name}</button></h3>
        ${item.description ? `<p class="sf-card-desc">${escapeHtml(item.description)}</p>` : ''}
        <div class="sf-price-row">
          ${pct > 0 ? `<span class="sf-price-old">${escapeHtml(formatCurrency(item.sale_price))}</span>` : ''}
          <span class="sf-price">${escapeHtml(formatCurrency(item.final_price))}</span>
          <span class="sf-unit">por ${escapeHtml(item.unit)}</span>
        </div>
        <div class="sf-card-action">${actionHtml}</div>
      </div>
    </article>
  `;
}

function paintResults(ctx) {
  const { state, qs } = ctx;
  const cat = state.vitrineActiveCatalog;
  const grid = qs('#sf-grid');
  const chips = qs('#sf-chips');
  if (!cat || !grid) return;

  const { total, counts } = countByCategory(cat.items, {
    search: state.vitrineSearch,
    onlyStock: ui.onlyStock,
  });
  if (state.vitrineCategory && !counts.has(state.vitrineCategory)) {
    const exists = cat.items.some((i) => i.category === state.vitrineCategory);
    if (!exists) state.vitrineCategory = '';
  }
  const categories = [...new Set(cat.items.map((i) => i.category).filter(Boolean))];

  if (chips) {
    chips.innerHTML =
      categories.length > 1
        ? `<button type="button" class="sf-chip ${state.vitrineCategory === '' ? 'active' : ''}" data-sf-cat="" aria-pressed="${state.vitrineCategory === ''}">Todas (${total})</button>${categories
            .map(
              (name) =>
                `<button type="button" class="sf-chip ${state.vitrineCategory === name ? 'active' : ''}" data-sf-cat="${escapeHtml(name)}" aria-pressed="${state.vitrineCategory === name}">${escapeHtml(name)} (${counts.get(name) || 0})</button>`,
            )
            .join('')}`
        : '';
  }

  const items = filterStoreItems(cat.items, {
    search: state.vitrineSearch,
    category: state.vitrineCategory,
    onlyStock: ui.onlyStock,
    sort: ui.sort,
  });

  const countEl = qs('#sf-result-count');
  if (countEl) countEl.textContent = `${items.length} produto(s)`;

  grid.innerHTML =
    items.length === 0
      ? `<div class="empty-state sf-empty"><p>Nenhum produto encontrado para os filtros escolhidos.</p></div>`
      : items.map((item) => productCardHtml(item, state.vitrineCart.get(item.product_id) || 0)).join('');
}

function handleGridClick(ctx, ev) {
  const target = ev.target instanceof Element ? ev.target : null;
  if (!target) return;
  const open = target.closest('[data-sf-open]');
  const add = target.closest('[data-sf-add]');
  const inc = target.closest('[data-sf-inc]');
  const dec = target.closest('[data-sf-dec]');
  if (add) {
    addToCart(ctx, add.getAttribute('data-sf-add'), 1);
    ctx.showToast('Adicionado a sacola.', 'success');
  } else if (inc) {
    addToCart(ctx, inc.getAttribute('data-sf-inc'), 1);
  } else if (dec) {
    const id = dec.getAttribute('data-sf-dec');
    setQty(ctx, id, (ctx.state.vitrineCart.get(id) || 0) - 1);
  } else if (open) {
    const item = ctx.state.vitrineActiveCatalog?.items.find(
      (i) => i.product_id === open.getAttribute('data-sf-open'),
    );
    if (item) openQuickView(ctx, item);
  }
}

/* ==========================================================================
   Quick View (modal de detalhe do produto)
   ========================================================================== */

function openQuickView(ctx, item) {
  const { openModal, closeModal, showToast } = ctx;
  const out = !isInStock(item);
  const pct = discountPercent(item);
  const name = escapeHtml(item.name);
  const waUrl = buildWhatsAppUrl(
    out
      ? `Ola! Gostaria de encomendar a vela "${item.name}".`
      : `Ola! Tenho uma duvida sobre a vela "${item.name}".`,
  );

  const html = `
    <div class="sf-quick ${out ? 'is-out-of-stock' : ''}">
      <div class="sf-quick-media">
        ${item.image_url ? `<img src="${escapeHtml(item.image_url)}" alt="${name}">` : `<span class="sf-media-placeholder">${ICONS.hand}</span>`}
        ${out ? '<span class="sf-stock-badge">SEM ESTOQUE</span>' : ''}
      </div>
      <div class="sf-quick-info">
        <span class="sf-cat">${escapeHtml(item.category)}${item.sku ? ` | SKU ${escapeHtml(item.sku)}` : ''}</span>
        <div class="sf-price-row">
          ${pct > 0 ? `<span class="sf-price-old">${escapeHtml(formatCurrency(item.sale_price))}</span><span class="sf-badge sf-badge-discount">-${pct}%</span>` : ''}
          <span class="sf-price">${escapeHtml(formatCurrency(item.final_price))}</span>
          <span class="sf-unit">por ${escapeHtml(item.unit)}</span>
        </div>
        <p class="sf-availability ${out ? 'is-out' : 'is-in'}">${out ? 'Sem estoque no momento. Encomende pelo WhatsApp.' : 'Disponivel em estoque'}</p>
        ${item.description ? `<p class="sf-quick-desc">${escapeHtml(item.description)}</p>` : ''}
        ${
          out
            ? ''
            : `<div class="sf-quick-qty">
                <span class="sf-qty-label" id="sf-q-label">Quantidade</span>
                <div class="sf-stepper" role="group" aria-labelledby="sf-q-label">
                  <button type="button" class="sf-step-btn" id="sf-q-dec" aria-label="Diminuir quantidade">-</button>
                  <span class="sf-step-qty" id="sf-q-val" aria-live="polite">1</span>
                  <button type="button" class="sf-step-btn" id="sf-q-inc" aria-label="Aumentar quantidade">+</button>
                </div>
              </div>
              <div class="sf-quick-actions">
                <button type="button" class="btn btn-primary" id="sf-q-add">Adicionar a Sacola</button>
                <button type="button" class="btn btn-secondary" id="sf-q-buy">Comprar Agora</button>
              </div>`
        }
        <a class="btn btn-outline" href="${escapeHtml(waUrl)}" target="_blank" rel="noopener noreferrer">${out ? 'Encomendar no WhatsApp' : 'Tirar duvida no WhatsApp'}</a>
      </div>
    </div>
  `;

  openModal(item.name, html, (container) => {
    let qty = 1;
    const valEl = container.querySelector('#sf-q-val');
    const sync = () => {
      if (valEl) valEl.textContent = String(qty);
    };
    container.querySelector('#sf-q-dec')?.addEventListener('click', () => {
      qty = Math.max(1, qty - 1);
      sync();
    });
    container.querySelector('#sf-q-inc')?.addEventListener('click', () => {
      qty = Math.min(99, qty + 1);
      sync();
    });
    container.querySelector('#sf-q-add')?.addEventListener('click', () => {
      addToCart(ctx, item.product_id, qty);
      showToast('Adicionado a sacola.', 'success');
      closeModal();
    });
    container.querySelector('#sf-q-buy')?.addEventListener('click', () => {
      addToCart(ctx, item.product_id, qty);
      closeModal();
      startCheckout(ctx);
    });
  });
}

/* ==========================================================================
   Contato (#contato)
   ========================================================================== */

const FAQ_ITEMS = [
  ['Como faco um pedido?', 'Escolha as velas na loja, adicione a sacola e finalize a compra online. Se preferir, envie o pedido pelo WhatsApp.'],
  ['Quais formas de pagamento?', 'Aceitamos PIX e cartao. Voce escolhe a opcao na hora de finalizar o pedido.'],
  ['Como funciona a entrega?', 'Voce pode retirar no atelie ou receber em casa. Combinamos prazo e valor do frete pelo WhatsApp.'],
  ['Fazem velas para eventos e lembrancinhas?', 'Sim. Casamentos, batizados e presentes corporativos: envie o formulario com a quantidade e a data desejada.'],
  ['O produto esta sem estoque, e agora?', 'Voce pode encomendar pelo WhatsApp e avisamos o prazo de producao.'],
];

export function renderContactView(ctx) {
  const { qs, showToast } = ctx;
  const main = qs('#main-view');
  if (!main) return;
  mountStoreChrome(ctx);
  const c = STORE_CHANNELS;

  main.innerHTML = `
    <div class="sf-store">
      <section class="sf-contact-head">
        <span class="sf-eyebrow">Contato</span>
        <h1 class="sf-hero-title">Fale com a Doce Luz</h1>
        <p>Tire duvidas, peca um orcamento ou encomende velas para o seu evento.</p>
      </section>

      <section class="sf-channels" aria-label="Canais de atendimento">
        <a class="sf-channel" href="${escapeHtml(buildWhatsAppUrl('Ola! Vim pelo site da Doce Luz.'))}" target="_blank" rel="noopener noreferrer">
          <span class="sf-trust-icon">${ICONS.chat}</span>
          <div><strong>WhatsApp</strong><span>${escapeHtml(c.whatsappDisplay)}</span></div>
        </a>
        <a class="sf-channel" href="${escapeHtml(c.instagramUrl)}" target="_blank" rel="noopener noreferrer">
          <span class="sf-trust-icon">${ICONS.instagram}</span>
          <div><strong>Instagram</strong><span>${escapeHtml(c.instagramHandle)}</span></div>
        </a>
        <a class="sf-channel" href="mailto:${escapeHtml(c.email)}">
          <span class="sf-trust-icon">${ICONS.mail}</span>
          <div><strong>E-mail</strong><span>${escapeHtml(c.email)}</span></div>
        </a>
      </section>

      <div class="sf-contact-grid">
        <section class="sf-panel" aria-labelledby="sf-form-title">
          <h2 id="sf-form-title" class="sf-section-title">Envie sua mensagem</h2>
          <div id="sf-contact-feedback" class="hidden" role="status" aria-live="polite"></div>
          <form id="sf-contact-form" class="form-grid" novalidate>
            <div>
              <label for="sf-contact-name">Nome</label>
              <input type="text" id="sf-contact-name" name="name" required minlength="2" maxlength="120" autocomplete="name">
            </div>
            <div>
              <label for="sf-contact-email">E-mail</label>
              <input type="email" id="sf-contact-email" name="email" required maxlength="160" autocomplete="email">
            </div>
            <div>
              <label for="sf-contact-phone">WhatsApp (opcional)</label>
              <input type="tel" id="sf-contact-phone" name="phone" maxlength="30" autocomplete="tel">
            </div>
            <div>
              <label for="sf-contact-subject">Assunto</label>
              <select id="sf-contact-subject" name="subject">
                ${CONTACT_SUBJECTS.map((s) => `<option value="${s.value}">${escapeHtml(s.label)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label for="sf-contact-message">Mensagem</label>
              <textarea id="sf-contact-message" name="message" rows="5" required minlength="10" maxlength="2000"></textarea>
            </div>
            <div class="sf-hp" aria-hidden="true">
              <label for="sf-contact-website">Nao preencha este campo</label>
              <input type="text" id="sf-contact-website" name="website" tabindex="-1" autocomplete="off">
            </div>
            <button type="submit" id="sf-contact-submit" class="btn btn-primary btn-block">Enviar mensagem</button>
          </form>
        </section>

        <section class="sf-panel" aria-labelledby="sf-faq-title">
          <h2 id="sf-faq-title" class="sf-section-title">Como comprar e duvidas frequentes</h2>
          <div class="sf-faq">
            ${FAQ_ITEMS.map(
              ([q, a]) => `<details class="sf-faq-item"><summary>${escapeHtml(q)}</summary><p>${escapeHtml(a)}</p></details>`,
            ).join('')}
          </div>
        </section>
      </div>

      ${renderStoreFooter()}
    </div>
  `;

  const form = qs('#sf-contact-form', main);
  const feedback = qs('#sf-contact-feedback', main);
  const submitBtn = qs('#sf-contact-submit', main);

  const showFeedback = (kind, text) => {
    if (!feedback) return;
    feedback.className = `alert-banner ${kind === 'error' ? 'alert-error' : 'alert-success'}`;
    feedback.textContent = `${kind === 'error' ? '[ERRO]' : '[OK]'} ${text}`;
    feedback.classList.remove('hidden');
  };

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const payload = {
      name: String(data.get('name') || '').trim(),
      email: String(data.get('email') || '').trim(),
      phone: String(data.get('phone') || '').trim(),
      subject: String(data.get('subject') || 'OUTRO'),
      message: String(data.get('message') || '').trim(),
      website: String(data.get('website') || ''),
    };
    if (!payload.phone) delete payload.phone;

    if (payload.name.length < 2) return showFeedback('error', 'Informe seu nome.');
    if (!/^\S+@\S+\.\S+$/.test(payload.email)) return showFeedback('error', 'Informe um e-mail valido.');
    if (payload.message.length < 10) return showFeedback('error', 'Escreva uma mensagem com pelo menos 10 caracteres.');
    if (typeof api.sendPublicContact !== 'function') {
      return showFeedback('error', 'Envio indisponivel no momento. Use o WhatsApp.');
    }

    if (submitBtn) submitBtn.disabled = true;
    try {
      const res = await api.sendPublicContact(payload);
      form.reset();
      showFeedback('success', res?.message || 'Mensagem enviada! Retornaremos em breve.');
      showToast('Mensagem enviada com sucesso.', 'success');
    } catch (err) {
      showFeedback('error', err?.message || 'Nao foi possivel enviar sua mensagem.');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

/** Alias de contrato usado por app.mjs: repinta a loja a partir do estado atual. */
export function paintStorefrontView(ctx) {
  paintStorefront(ctx);
  refreshCartUi(ctx);
}
