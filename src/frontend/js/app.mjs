/**
 * Controlador SPA Mobile-First & Web Desktop — Doce Luz
 * Views: #vitrine, #vitrine/<slug>, #login, #painel, #financeiro, #produtos, #clientes, #catalogos
 * Loja Online: #conta, #meus-pedidos, #pedido/<id>
 */

import {
  api,
  clearSession,
  getCustomerToken,
  getStoredAdmin,
  getStoredCart,
  getStoredCustomer,
  getToken,
  onUnauthorized,
  setStoredCart,
} from './api.mjs';
import {
  STORE_DELIVERY_METHODS,
  STORE_PAYMENT_METHODS,
  buildSimulatedBoletoLine,
  buildSimulatedPixCode,
  cartToOrderItems,
  firstName,
  formatCardExpiryInput,
  formatCardNumberInput,
  formatDeliveryLabel,
  formatOrderStatusLabel,
  formatPaymentStatusLabel,
  orderStatusBadgeClass,
} from './store-helpers.mjs';
import {
  renderClassificationBreakdownSvg,
  renderMonthlyComparisonSvg,
} from './charts.mjs';
import {
  calcProfitMargin,
  escapeHtml,
  formatClassificationLabel,
  formatCurrency,
  formatDateBR,
  formatPaymentMethodLabel,
  formatPercent,
  slugifyCatalog,
  startOfRangeISO,
  todayISO,
} from './formatters.mjs';
import {
  openCheckoutModal,
  renderAccountView,
  renderAdminStoreOrdersView,
  renderMyOrdersView,
  renderOrderDetailView,
} from './store-views.mjs';
import {
  renderAdminUsersView,
  renderStockView,
  renderWhatsAppView,
} from './ops-views.mjs';
import { renderTodayView } from './today-view.mjs';
import {
  mountStoreChrome,
  renderContactView,
  renderStorefront,
  updateCartBadge,
} from './storefront-view.mjs';
import { prepareHighQualityUpload } from './image-upload.mjs';

import {
  WA_ICON_SVG,
  mensagemCatalogo,
  mensagemSaudacao,
  normalizeBrPhoneForWa,
  renderWaButton,
} from './whatsapp-links.mjs';

export const SUPPORTED_VIEWS = [
  'hoje',
  'painel',
  'financeiro',
  'produtos',
  'clientes',
  'catalogos',
  'pedidos-online',
  'estoque',
  'whatsapp',
  'usuarios',
  'vitrine',
  'contato',
  'login',
  'conta',
  'meus-pedidos',
  'pedido',
  'redefinir-senha',
];

export const STORE_VIEWS = new Set(['vitrine', 'contato', 'conta', 'meus-pedidos', 'pedido']);

const SECTION_TITLES = {
  hoje: 'Hoje',
  painel: 'Painel Executivo',
  financeiro: 'Financeiro & Vendas',
  produtos: 'Produtos & Estoque',
  clientes: 'Cadastro de Clientes',
  catalogos: 'Gestao de Catalogos',
  'pedidos-online': 'Pedidos Online',
  estoque: 'Estoque Dinamico',
  whatsapp: 'WhatsApp Vendas',
  usuarios: 'Administracao',
  'redefinir-senha': 'Redefinir Senha',
  vitrine: 'Velas Aromaticas',
  contato: 'Contato & Encomendas',
  login: 'Acesso Administrativo',
  conta: 'Minha Conta',
  'meus-pedidos': 'Meus Pedidos',
  pedido: 'Pedido e Pagamento',
};

const COST_CLASSIFICATIONS = new Set([
  'CUSTO_VARIAVEL',
  'CUSTO_FIXO',
  'DESPESA_OPERACIONAL',
]);

/**
 * Interpreta a rota hash atual de forma pura e testavel em Node.js.
 */
export function parseHashRoute(rawHash, isAuthenticated = false) {
  const cleaned = String(rawHash || '')
    .replace(/^#\/?/, '')
    .trim();

  if (!cleaned) {
    return {
      view: isAuthenticated ? 'hoje' : 'vitrine',
      slug: '',
    };
  }

  if (cleaned === 'vitrine' || cleaned.startsWith('vitrine/')) {
    const slugPart = cleaned.slice('vitrine/'.length).trim();
    return {
      view: 'vitrine',
      slug: decodeURIComponent(slugPart || ''),
    };
  }

  if (cleaned.startsWith('pedido/')) {
    const orderId = decodeURIComponent(cleaned.slice('pedido/'.length).split('?')[0].trim());
    if (orderId) {
      return { view: 'pedido', slug: orderId };
    }
    return { view: 'meus-pedidos', slug: '' };
  }

  const baseView = cleaned.split('/')[0].split('?')[0].toLowerCase();
  if (baseView === 'pedido') {
    return { view: 'meus-pedidos', slug: '' };
  }
  if (SUPPORTED_VIEWS.includes(baseView)) {
    return { view: baseView, slug: '' };
  }

  return {
    view: isAuthenticated ? 'hoje' : 'login',
    slug: '',
  };
}

const PUBLIC_VIEWS = new Set([
  'vitrine',
  'contato',
  'login',
  'conta',
  'meus-pedidos',
  'pedido',
  'redefinir-senha',
]);

const ADMIN_VIEW_ORDER = [
  'painel',
  'financeiro',
  'produtos',
  'clientes',
  'catalogos',
  'pedidos-online',
  'estoque',
  'whatsapp',
  'usuarios',
];

/**
 * Views do painel permitidas ao perfil. Retorna null quando o perfil ainda nao
 * foi carregado (sessao legada), situacao em que o backend segue como barreira.
 */
export function getAllowedViews(admin) {
  if (!admin || !Array.isArray(admin.views)) return null;
  return ADMIN_VIEW_ORDER.filter((v) => admin.views.includes(v));
}

export function getDefaultAdminView(admin) {
  const allowed = getAllowedViews(admin);
  if (allowed === null) return 'hoje';
  return allowed[0] || 'hoje';
}

/**
 * Extrai o token de redefinicao de #redefinir-senha?token=<64 hex>.
 */
export function parseResetTokenFromHash(rawHash) {
  const idx = String(rawHash || '').indexOf('?');
  if (idx < 0) return '';
  const token = new URLSearchParams(String(rawHash).slice(idx + 1)).get('token') || '';
  return /^[a-f0-9]{64}$/i.test(token) ? token : '';
}

/**
 * Variante normalizada de parseHashRoute: slug nulo quando ausente e flag isPublic.
 */
export function parseRouteHash(rawHash, isAuthenticated = false) {
  const { view, slug } = parseHashRoute(rawHash, isAuthenticated);
  return {
    view,
    slug: slug || null,
    isPublic: PUBLIC_VIEWS.has(view),
  };
}

function unwrapList(payload, candidateKeys = []) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const searchKeys = [
    ...candidateKeys,
    'items',
    'data',
    'entries',
    'financialEntries',
    'financial_entries',
    'customers',
    'products',
    'catalogs',
    'orders',
  ];
  for (const key of searchKeys) {
    if (Array.isArray(payload[key])) {
      return payload[key];
    }
  }
  return [];
}

function unwrapEntity(payload, candidateKeys = []) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload;
  }
  for (const key of [...candidateKeys, 'data']) {
    if (payload[key] && typeof payload[key] === 'object' && !Array.isArray(payload[key])) {
      return payload[key];
    }
  }
  return payload;
}

function safeHexAccent(color) {
  if (typeof color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(color.trim())) {
    return color.trim();
  }
  return '#B45309';
}

/* ==========================================================================
   Estado Reativo Central da SPA
   ========================================================================== */

const state = {
  admin: null,
  currentView: 'login',
  currentSlug: '',

  dashboardFilters: {
    from: startOfRangeISO(5),
    to: todayISO(),
  },
  dashboardData: null,

  financialFilters: {
    tab: 'TODOS',
    status: '',
    search: '',
    from: '',
    to: '',
  },
  financialEntries: [],

  productFilters: {
    search: '',
    category: '',
  },
  products: [],

  customerFilters: {
    search: '',
    active: '',
  },
  customers: [],

  catalogs: [],
  catalogStatusFilter: 'todos',

  vitrineCatalogs: [],
  vitrineActiveCatalog: null,
  vitrineSearch: '',
  vitrineCategory: '',
  vitrineCart: new Map(),
  vitrineCartSlug: '',

  customer: null,
  pendingCheckout: false,
  storeOrders: [],
};

/* ==========================================================================
   Utilitarios de DOM, Toast e Modal (<dialog>)
   ========================================================================== */

function qs(selector, root = document) {
  return root.querySelector(selector);
}

function qsa(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

function showToast(message, type = 'info') {
  const region = qs('#toast-region');
  if (!region) return;
  const prefix = type === 'error' ? '[ERRO]' : type === 'success' ? '[OK]' : '[INFO]';
  const toast = document.createElement('div');
  toast.className = `toast ${type === 'error' ? 'toast-error' : type === 'success' ? 'toast-success' : ''}`;
  toast.textContent = `${prefix} ${message}`;
  region.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4200);
}

function openModal(title, bodyHtml, onMount) {
  const dialog = qs('#app-modal');
  const titleEl = qs('#modal-title');
  const bodyEl = qs('#modal-body');
  if (!dialog || !titleEl || !bodyEl) return;

  titleEl.textContent = title;
  bodyEl.innerHTML = bodyHtml;

  if (!dialog.open) {
    dialog.showModal();
  }

  if (typeof onMount === 'function') {
    onMount(bodyEl, dialog);
  }
}

function closeModal() {
  const dialog = qs('#app-modal');
  if (dialog && dialog.open) {
    dialog.returnValue = '';
    dialog.close();
  }
}

function openConfirmDeleteModal({ title, description, onConfirm }) {
  const html = `
    <div class="form-grid">
      <p style="margin:0;color:var(--text-secondary);">${escapeHtml(description)}</p>
      <div id="modal-confirm-error" class="alert-banner alert-error hidden"></div>
      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-close-modal autofocus>Cancelar</button>
        <button type="button" id="btn-confirm-danger" class="btn btn-danger-solid">Confirmar Exclusao</button>
      </div>
    </div>
  `;

  openModal(title, html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
    const confirmBtn = qs('#btn-confirm-danger', container);
    const errorBox = qs('#modal-confirm-error', container);

    confirmBtn?.addEventListener('click', async () => {
      confirmBtn.disabled = true;
      errorBox?.classList.add('hidden');
      try {
        await onConfirm();
        closeModal();
      } catch (err) {
        if (errorBox) {
          errorBox.textContent = `[ERRO] ${err.message || 'Nao foi possivel concluir a operacao.'}`;
          errorBox.classList.remove('hidden');
        }
        confirmBtn.disabled = false;
      }
    });
  });
}

function navigateTo(hash) {
  if (window.location.hash === hash) {
    handleRouteChange();
  } else {
    window.location.hash = hash;
  }
}

function syncShellChrome() {
  const appRoot = qs('#app-root');
  const sectionLabel = qs('#topbar-section-label');
  const brandLink = qs('#topbar-brand-link');
  const vitrineLink = qs('#topbar-vitrine-link');
  const adminLink = qs('#topbar-admin-link');
  const logoutBtn = qs('#btn-topbar-logout');
  const userNameEl = qs('#sidebar-user-name');
  const userEmailEl = qs('#sidebar-user-email');

  const storeLink = qs('#topbar-store-link');
  const storeLinkLabel = qs('#topbar-store-link-label');
  const storeNav = qs('#topbar-store-nav');
  const cartBtn = qs('#topbar-cart-btn');

  const isAuth = Boolean(getToken());
  const view = state.currentView;
  const isStoreView = STORE_VIEWS.has(view);

  if (appRoot) {
    appRoot.classList.remove('mode-admin', 'mode-public', 'mode-auth');
    if (isStoreView) {
      appRoot.classList.add('mode-public');
    } else if (view === 'login' || view === 'redefinir-senha' || !isAuth) {
      appRoot.classList.add('mode-auth');
    } else {
      appRoot.classList.add('mode-admin');
    }
  }

  if (sectionLabel) {
    sectionLabel.textContent = SECTION_TITLES[view] || 'Gestao';
  }

  if (brandLink) {
    brandLink.setAttribute(
      'href',
      isStoreView ? '#vitrine' : isAuth ? `#${getDefaultAdminView(state.admin)}` : '#login',
    );
  }

  if (storeNav) {
    storeNav.classList.toggle('hidden', !isStoreView);
    qsa('[data-store-nav]', storeNav).forEach((link) => {
      const target = link.getAttribute('data-store-nav');
      link.classList.toggle('active', target === view);
    });
  }

  if (vitrineLink) {
    vitrineLink.classList.toggle('hidden', isStoreView || view === 'login');
  }

  if (cartBtn) {
    cartBtn.classList.toggle('hidden', !isStoreView);
  }

  if (isStoreView) {
    const storeCtx = getStoreViewCtx();
    mountStoreChrome(storeCtx);
    updateCartBadge(storeCtx);
  }

  if (storeLink) {
    storeLink.classList.toggle('hidden', !isStoreView);
    const customer = state.customer || getStoredCustomer();
    const hasCustomer = Boolean(getCustomerToken() && customer);
    storeLink.setAttribute('href', hasCustomer ? '#meus-pedidos' : '#conta');
    if (storeLinkLabel) {
      storeLinkLabel.textContent = hasCustomer
        ? `Ola, ${firstName(customer.name) || 'Cliente'}`
        : 'Entrar';
    }
  }

  if (adminLink) {
    if (isStoreView) {
      adminLink.classList.remove('hidden');
      const adminLabel = qs('#topbar-admin-link-label');
      if (adminLabel) adminLabel.textContent = isAuth ? 'Painel' : 'Admin';
      adminLink.setAttribute('aria-label', isAuth ? 'Voltar ao painel administrativo' : 'Acesso administrativo');
      adminLink.setAttribute('href', isAuth ? `#${getDefaultAdminView(state.admin)}` : '#login');
    } else {
      adminLink.classList.add('hidden');
    }
  }

  if (logoutBtn) {
    logoutBtn.classList.toggle('hidden', !isAuth || isStoreView || view === 'login');
  }

  if (state.admin) {
    if (userNameEl) userNameEl.textContent = state.admin.name || 'Administrador';
    if (userEmailEl) {
      const roleLabel = state.admin.role_label ? `${state.admin.role_label} | ` : '';
      userEmailEl.textContent = `${roleLabel}${state.admin.email || ''}`;
    }
  }

  const allowedViews = getAllowedViews(state.admin);
  qsa('[data-nav]').forEach((el) => {
    const target = el.getAttribute('data-nav');
    el.classList.toggle('hidden', allowedViews !== null && !allowedViews.includes(target));
    el.classList.toggle('active', target === view);
    if (target === view) {
      el.setAttribute('aria-current', 'page');
    } else {
      el.removeAttribute('aria-current');
    }
  });
}

/* ==========================================================================
   1. Vitrine Publica Mobile-First (#vitrine e #vitrine/<slug>)
   ========================================================================== */

function normalizePublicCatalogDetail(raw, fallbackSlug) {
  const root = unwrapEntity(raw, ['catalog']) || {};
  const rawItems = Array.isArray(raw?.items)
    ? raw.items
    : Array.isArray(root?.items)
      ? root.items
      : [];

  const items = rawItems.map((item, idx) => {
    const prod = item.product || {};
    const productId = String(item.product_id || item.id || prod.id || `item-${idx}`);
    const salePrice = Number(item.sale_price ?? prod.sale_price ?? 0);
    const customPrice =
      item.custom_price !== null && item.custom_price !== undefined
        ? Number(item.custom_price)
        : null;
    const finalPrice = Number(
      item.final_price ?? item.price ?? (customPrice !== null ? customPrice : salePrice),
    );

    return {
      product_id: productId,
      sku: item.sku || prod.sku || '',
      name: item.name || item.product_name || prod.name || 'Produto Doce Luz',
      description: item.description ?? prod.description ?? '',
      category: item.category || prod.category || 'Artesanal',
      unit: item.unit || prod.unit || 'UN',
      sale_price: salePrice,
      custom_price: customPrice,
      final_price: Number.isFinite(finalPrice) ? finalPrice : 0,
      image_url: item.image_url || prod.image_url || null,
      featured: Boolean(item.featured),
      in_stock: (item.in_stock ?? prod.in_stock) === undefined || (item.in_stock ?? prod.in_stock) === null
        ? true
        : Boolean(item.in_stock ?? prod.in_stock),
    };
  });

  return {
    id: root.id || '',
    slug: root.slug || fallbackSlug || '',
    title: root.title || 'Catalogo Doce Luz',
    description: root.description || 'Selecao especial de produtos artesanais Doce Luz.',
    theme_accent: safeHexAccent(root.theme_accent),
    valid_until: root.valid_until || null,
    items,
  };
}

async function renderVitrineView(slug) {
  await renderStorefront(getStoreViewCtx(), slug);
}

/**
 * O carrinho da Loja Online pertence a um unico catalogo por vez (pedido referencia catalog_slug).
 */
function restoreCartForCatalog(slug) {
  if (state.vitrineCartSlug === slug) return;
  const stored = getStoredCart();
  state.vitrineCart = new Map();
  if (stored && stored.catalogSlug === slug) {
    for (const [productId, qty] of Object.entries(stored.items)) {
      const n = Number(qty);
      if (Number.isFinite(n) && n > 0) state.vitrineCart.set(productId, n);
    }
  }
  state.vitrineCartSlug = slug;
}

function persistCart() {
  setStoredCart({
    catalogSlug: state.vitrineCartSlug,
    items: Object.fromEntries(state.vitrineCart.entries()),
  });
}

function getStoreViewCtx() {
  return {
    state,
    qs,
    qsa,
    openModal,
    closeModal,
    showToast,
    navigateTo,
    persistCart,
    syncShellChrome,
    unwrapList,
    normalizePublicCatalogDetail,
    restoreCartForCatalog,
    escapeHtml,
  };
}

const PRODUCT_FALLBACK_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2c1.5 2 2.5 3.5 2.5 5a2.5 2.5 0 0 1-5 0c0-1.5 1-3 2.5-5Z"></path><rect x="7" y="11" width="10" height="11" rx="1.5"></rect></svg>`;

/* ==========================================================================
   2. Tela de Login Administrativo (#login)
   ========================================================================== */

function renderLoginView() {
  const main = qs('#main-view');
  if (!main) return;

  main.innerHTML = `
    <div class="auth-wrapper">
      <div class="auth-card">
        <div style="display:flex;align-items:center;gap:0.75rem;margin-bottom:1rem;">
          <div class="brand-mark brand-mark-photo" aria-hidden="true">
            <img src="/assets/brand/logo-doce-luz-icon-192.png" alt="Logo Doce Luz" class="brand-logo-img">
          </div>
          <div>
            <h1 style="margin:0;font-size:1.25rem;">Acesso Administrativo</h1>
            <p style="margin:0;font-size:0.85rem;color:var(--text-muted);">Gestao Financeira, Estoque e Catalogos Doce Luz</p>
          </div>
        </div>

        <div id="login-error-banner" class="alert-banner alert-error hidden"></div>

        <form id="login-form" class="form-grid" novalidate>
          <div>
            <label for="login-email">E-mail Administrativo</label>
            <input type="email" id="login-email" name="email" autocomplete="username" required placeholder="seuemail@doceluzvelas.com.br">
          </div>
          <div>
            <label for="login-password">Senha</label>
            <input type="password" id="login-password" name="password" autocomplete="current-password" required placeholder="Digite sua senha">
          </div>
          <button type="submit" id="btn-login-submit" class="btn btn-primary btn-block">
            Entrar no Painel
          </button>
          <button type="button" id="btn-admin-forgot-toggle" class="btn btn-outline btn-block" aria-expanded="false" aria-controls="admin-forgot-form">
            Esqueci minha senha
          </button>
        </form>

        <form id="admin-forgot-form" class="form-grid hidden" style="margin-top:1rem;" novalidate>
          <p style="margin:0;font-size:0.88rem;color:var(--text-secondary);">
            Informe o e-mail administrativo para receber o link de redefinicao de senha.
          </p>
          <div id="admin-forgot-message" class="alert-banner hidden" role="status"></div>
          <div>
            <label for="admin-forgot-email">E-mail Administrativo</label>
            <input type="email" id="admin-forgot-email" name="email" autocomplete="email" required placeholder="seuemail@doceluzvelas.com.br">
          </div>
          <button type="submit" id="btn-admin-forgot-submit" class="btn btn-primary btn-block">Enviar link de redefinicao</button>
        </form>

        <div style="margin-top:1.1rem;padding-top:1rem;border-top:1px solid var(--border-color);text-align:center;">
          <a href="#vitrine" class="btn btn-outline btn-block">
            Abrir Vitrine Publica de Catalogos
          </a>
        </div>
      </div>
    </div>
  `;

  const emailInput = qs('#login-email', main);
  const passInput = qs('#login-password', main);
  const errorBanner = qs('#login-error-banner', main);
  const submitBtn = qs('#btn-login-submit', main);

  const forgotForm = qs('#admin-forgot-form', main);
  const forgotMsg = qs('#admin-forgot-message', main);
  const forgotToggle = qs('#btn-admin-forgot-toggle', main);

  forgotToggle?.addEventListener('click', () => {
    const willShow = forgotForm?.classList.contains('hidden');
    forgotForm?.classList.toggle('hidden', !willShow);
    forgotToggle.setAttribute('aria-expanded', willShow ? 'true' : 'false');
    if (willShow) {
      const forgotEmail = qs('#admin-forgot-email', main);
      if (forgotEmail && !forgotEmail.value) forgotEmail.value = emailInput?.value.trim() || '';
      forgotEmail?.focus();
    }
  });

  forgotForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = qs('#btn-admin-forgot-submit', main);
    const email = qs('#admin-forgot-email', main)?.value.trim() || '';
    if (!email) {
      if (forgotMsg) {
        forgotMsg.className = 'alert-banner alert-error';
        forgotMsg.textContent = '[ALERTA] Informe o e-mail administrativo.';
      }
      return;
    }
    btn.disabled = true;
    try {
      const res = await api.adminForgotPassword(email);
      if (forgotMsg) {
        forgotMsg.className = 'alert-banner alert-success';
        forgotMsg.textContent = `[OK] ${res?.message || 'Se o e-mail estiver cadastrado, enviaremos o link de redefinicao.'}`;
      }
    } catch (err) {
      if (forgotMsg) {
        forgotMsg.className = 'alert-banner alert-error';
        forgotMsg.textContent = `[ERRO] ${err.message}`;
      }
    } finally {
      btn.disabled = false;
    }
  });

  qs('#login-form', main)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = emailInput?.value.trim() || '';
    const password = passInput?.value || '';

    if (!email || !password) {
      if (errorBanner) {
        errorBanner.textContent = '[ALERTA] Informe o e-mail e a senha administrativa.';
        errorBanner.classList.remove('hidden');
      }
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Autenticando...';
    errorBanner?.classList.add('hidden');

    try {
      const res = await api.login({ email, password });
      state.admin = res?.admin || getStoredAdmin() || { name: 'Administrador', email };
      showToast(`Bem-vindo(a), ${state.admin.name}!`, 'success');
      navigateTo(`#${getDefaultAdminView(state.admin)}`);
    } catch (err) {
      const prefix = err.status === 429 ? '[ALERTA] Limite de tentativas atingido:' : '[ERRO]';
      if (errorBanner) {
        errorBanner.textContent = `${prefix} ${err.message}`;
        errorBanner.classList.remove('hidden');
      }
      submitBtn.disabled = false;
      submitBtn.textContent = 'Entrar no Painel';
    }
  });
}

function renderResetPasswordView() {
  const main = qs('#main-view');
  if (!main) return;

  const token = parseResetTokenFromHash(window.location.hash);
  if (token && window.history?.replaceState) {
    // Remove o token da barra de endereco e do historico (replaceState nao dispara hashchange).
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#redefinir-senha`);
  }

  if (!token) {
    main.innerHTML = `
      <div class="auth-wrapper">
        <div class="auth-card">
          <h1 style="margin:0 0 0.75rem;font-size:1.25rem;">Redefinir Senha</h1>
          <div class="alert-banner alert-error">[ERRO] Link de redefinicao invalido ou expirado.</div>
          <a href="#login" class="btn btn-primary btn-block">Voltar ao login</a>
        </div>
      </div>
    `;
    return;
  }

  main.innerHTML = `
    <div class="auth-wrapper">
      <div class="auth-card">
        <h1 style="margin:0 0 0.35rem;font-size:1.25rem;">Redefinir Senha</h1>
        <p style="margin:0 0 1rem;font-size:0.88rem;color:var(--text-muted);">Use no minimo 8 caracteres, com letras e numeros.</p>
        <div id="reset-error-banner" class="alert-banner alert-error hidden"></div>
        <form id="admin-reset-form" class="form-grid" novalidate>
          <div>
            <label for="reset-password">Nova senha</label>
            <input type="password" id="reset-password" autocomplete="new-password" minlength="8" required>
          </div>
          <div>
            <label for="reset-password-confirm">Confirmar nova senha</label>
            <input type="password" id="reset-password-confirm" autocomplete="new-password" minlength="8" required>
          </div>
          <button type="submit" id="btn-reset-submit" class="btn btn-primary btn-block">Salvar nova senha</button>
          <a href="#login" class="btn btn-outline btn-block">Cancelar</a>
        </form>
      </div>
    </div>
  `;

  const errorBanner = qs('#reset-error-banner', main);
  const showError = (msg) => {
    if (!errorBanner) return;
    errorBanner.textContent = msg;
    errorBanner.classList.remove('hidden');
  };

  qs('#admin-reset-form', main)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = qs('#reset-password', main)?.value || '';
    const confirm = qs('#reset-password-confirm', main)?.value || '';
    errorBanner?.classList.add('hidden');

    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      showError('[ALERTA] A senha deve ter no minimo 8 caracteres, com letras e numeros.');
      return;
    }
    if (password !== confirm) {
      showError('[ALERTA] A confirmacao nao confere com a nova senha.');
      return;
    }

    const btn = qs('#btn-reset-submit', main);
    btn.disabled = true;
    try {
      await api.adminResetPassword(token, password);
      showToast('Senha redefinida com sucesso. Entre com a nova senha.', 'success');
      navigateTo('#login');
    } catch (err) {
      showError(`[ERRO] ${err.message}`);
      btn.disabled = false;
    }
  });
}

/* ==========================================================================
   3. Painel Executivo (#painel)
   ========================================================================== */

async function renderDashboardView() {
  const main = qs('#main-view');
  if (!main) return;

  main.innerHTML = `<div class="card"><p>[INFO] Carregando indicadores executivos...</p></div>`;

  try {
    const data = await api.getDashboard(state.dashboardFilters);
    state.dashboardData = data || {};
    paintDashboard();
  } catch (err) {
    main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar o painel: ${escapeHtml(err.message)}</div>`;
  }
}

function paintDashboard() {
  const main = qs('#main-view');
  if (!main) return;

  const d = state.dashboardData || {};
  const kpis = d.kpis || {};
  const seriesMensal = Array.isArray(d.seriesMensal) ? d.seriesMensal : [];
  const porClassificacao = Array.isArray(d.porClassificacao) ? d.porClassificacao : [];
  const estoqueBaixo = Array.isArray(d.estoqueBaixo) ? d.estoqueBaixo : [];
  const ultimosLancamentos = Array.isArray(d.ultimosLancamentos) ? d.ultimosLancamentos : [];

  const saldoVal = Number(kpis.saldoLiquido || 0);
  const saldoClass = saldoVal >= 0 ? 'text-income' : 'text-expense';

  const lowStockHtml =
    estoqueBaixo.length === 0
      ? `<div class="empty-state" style="padding:1.25rem;"><p style="margin:0;">[OK] Todos os produtos ativos estao acima do estoque minimo.</p></div>`
      : `<div style="display:flex;flex-direction:column;gap:0.55rem;">
          ${estoqueBaixo
            .map(
              (prod) => `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:0.6rem;padding:0.65rem 0.75rem;background:var(--bg-warning);border:1px solid var(--border-warning);border-radius:var(--radius-sm);">
                <div>
                  <strong style="font-size:0.9rem;">${escapeHtml(prod.name)}</strong>
                  <div style="font-size:0.78rem;color:var(--text-secondary);">SKU: ${escapeHtml(prod.sku || '-')} | Min: ${escapeHtml(String(prod.min_stock_qty ?? 0))} ${escapeHtml(prod.unit || 'UN')}</div>
                </div>
                <span class="badge badge-warning">[ESTOQUE: ${escapeHtml(String(prod.stock_qty ?? 0))}]</span>
              </div>
            `,
            )
            .join('')}
        </div>`;

  const recentCardsHtml =
    ultimosLancamentos.length === 0
      ? `<div class="empty-state" style="padding:1.25rem;"><p style="margin:0;">Nenhum lancamento recente no periodo.</p></div>`
      : `
        <div class="mobile-cards-list">
          ${ultimosLancamentos
            .map((entry) => {
              const isIn = entry.entry_type === 'ENTRADA';
              return `
                <div class="item-card">
                  <div class="item-card-top">
                    <div>
                      <div class="item-card-title">${escapeHtml(entry.description)}</div>
                      <div class="item-card-sub">${escapeHtml(formatDateBR(entry.competence_date))} • ${escapeHtml(formatClassificationLabel(entry.classification))}</div>
                    </div>
                    <span class="${isIn ? 'text-income' : 'text-expense'}">${isIn ? '+' : '-'} ${escapeHtml(formatCurrency(entry.amount))}</span>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
        <div class="desktop-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Descricao</th>
                <th>Classificacao</th>
                <th>Status</th>
                <th class="text-right">Valor</th>
              </tr>
            </thead>
            <tbody>
              ${ultimosLancamentos
                .map((entry) => {
                  const isIn = entry.entry_type === 'ENTRADA';
                  const statusBadge =
                    entry.status === 'PAGO'
                      ? 'badge-income'
                      : entry.status === 'PENDENTE'
                        ? 'badge-warning'
                        : 'badge-neutral';
                  return `
                    <tr>
                      <td>${escapeHtml(formatDateBR(entry.competence_date))}</td>
                      <td><strong>${escapeHtml(entry.description)}</strong></td>
                      <td>${escapeHtml(formatClassificationLabel(entry.classification))}</td>
                      <td><span class="badge ${statusBadge}">[${escapeHtml(entry.status || 'PAGO')}]</span></td>
                      <td class="text-right ${isIn ? 'text-income' : 'text-expense'}">${isIn ? '+' : '-'} ${escapeHtml(formatCurrency(entry.amount))}</td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;

  main.innerHTML = `
    <div class="page-header">
      <div class="page-title-group">
        <h1>Painel Executivo</h1>
        <p>Visao consolidada de faturamento, custos, fluxo de caixa e operacao Doce Luz.</p>
      </div>
      <div class="page-actions">
        <button type="button" id="dash-btn-quick-order" class="btn btn-primary">+ Nova Venda</button>
        <button type="button" id="dash-btn-quick-entry" class="btn btn-outline">+ Novo Lancamento</button>
      </div>
    </div>

    <form id="dashboard-filter-form" class="filter-bar">
      <div>
        <label for="dash-from">Data Inicial</label>
        <input type="date" id="dash-from" value="${escapeHtml(state.dashboardFilters.from)}">
      </div>
      <div>
        <label for="dash-to">Data Final</label>
        <input type="date" id="dash-to" value="${escapeHtml(state.dashboardFilters.to)}">
      </div>
      <div>
        <button type="submit" class="btn btn-secondary btn-block">Filtrar Periodo</button>
      </div>
      <div>
        <button type="button" id="dash-btn-clear-dates" class="btn btn-ghost btn-block">Todo o Historico</button>
      </div>
    </form>

    <section class="kpi-grid" aria-label="Indicadores Principais">
      <article class="kpi-card kpi-income">
        <span class="kpi-label">Faturamento Bruto</span>
        <strong class="kpi-value">${escapeHtml(formatCurrency(kpis.faturamentoBruto))}</strong>
        <span class="kpi-meta">Vendas e receitas operacionais</span>
      </article>

      <article class="kpi-card kpi-expense">
        <span class="kpi-label">Custos Totais</span>
        <strong class="kpi-value">${escapeHtml(formatCurrency(kpis.custosTotais))}</strong>
        <span class="kpi-meta">Custos fixos, variaveis e despesas</span>
      </article>

      <article class="kpi-card kpi-income">
        <span class="kpi-label">Total Entradas Pagas</span>
        <strong class="kpi-value text-income">${escapeHtml(formatCurrency(kpis.totalEntradas))}</strong>
        <span class="kpi-meta">Caixa efetivamente recebido</span>
      </article>

      <article class="kpi-card kpi-expense">
        <span class="kpi-label">Total Saidas Pagas</span>
        <strong class="kpi-value text-expense">${escapeHtml(formatCurrency(kpis.totalSaidas))}</strong>
        <span class="kpi-meta">Desembolsos liquidados</span>
      </article>

      <article class="kpi-card">
        <span class="kpi-label">Saldo Liquido</span>
        <strong class="kpi-value ${saldoClass}">${escapeHtml(formatCurrency(saldoVal))}</strong>
        <span class="kpi-meta">Entradas pagas menos saidas pagas</span>
      </article>

      <article class="kpi-card">
        <span class="kpi-label">Margem Liquida</span>
        <strong class="kpi-value">${escapeHtml(formatPercent(kpis.margemLiquidaPct))}</strong>
        <span class="kpi-meta">Rentabilidade no periodo</span>
      </article>

      <article class="kpi-card kpi-warning">
        <span class="kpi-label">Pendencias (Receber / Pagar)</span>
        <strong class="kpi-value" style="font-size:1.08rem;">
          +${escapeHtml(formatCurrency(kpis.entradasPendentes))} / -${escapeHtml(formatCurrency(kpis.saidasPendentes))}
        </strong>
        <span class="kpi-meta">Titulos em aberto</span>
      </article>

      <article class="kpi-card">
        <span class="kpi-label">Ticket Medio &amp; Operacao</span>
        <strong class="kpi-value">${escapeHtml(formatCurrency(kpis.ticketMedio))}</strong>
        <span class="kpi-meta">${escapeHtml(String(kpis.clientesAtivos ?? 0))} clientes ativos • ${escapeHtml(String(kpis.produtosEstoqueBaixo ?? estoqueBaixo.length))} alertas de estoque</span>
      </article>
    </section>

    <section class="charts-grid">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Evolucao Mensal (Entradas vs Saidas)</h2>
        </div>
        <div class="chart-container">
          ${renderMonthlyComparisonSvg(seriesMensal)}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Composicao por Classificacao</h2>
        </div>
        <div class="chart-container">
          ${renderClassificationBreakdownSvg(porClassificacao)}
        </div>
      </div>
    </section>

    <section class="dashboard-bottom-grid">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Alertas de Estoque Baixo</h2>
          <a href="#produtos" class="btn btn-ghost btn-sm">Ver Produtos</a>
        </div>
        ${lowStockHtml}
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Ultimos Lancamentos</h2>
          <a href="#financeiro" class="btn btn-ghost btn-sm">Ver Todos</a>
        </div>
        ${recentCardsHtml}
      </div>
    </section>
  `;

  qs('#dashboard-filter-form', main)?.addEventListener('submit', (e) => {
    e.preventDefault();
    state.dashboardFilters.from = qs('#dash-from', main)?.value || '';
    state.dashboardFilters.to = qs('#dash-to', main)?.value || '';
    renderDashboardView();
  });

  qs('#dash-btn-clear-dates', main)?.addEventListener('click', () => {
    state.dashboardFilters.from = '';
    state.dashboardFilters.to = '';
    renderDashboardView();
  });

  qs('#dash-btn-quick-order', main)?.addEventListener('click', () => {
    openQuickOrderModal(() => renderDashboardView());
  });

  qs('#dash-btn-quick-entry', main)?.addEventListener('click', () => {
    openFinancialEntryModal(null, () => renderDashboardView());
  });
}

/* ==========================================================================
   4. Controle Financeiro e Vendas Rapidas (#financeiro)
   ========================================================================== */

async function renderFinancialView() {
  const main = qs('#main-view');
  if (!main) return;

  main.innerHTML = `<div class="card"><p>[INFO] Carregando lancamentos financeiros...</p></div>`;

  try {
    const apiFilters = {};
    if (state.financialFilters.status) apiFilters.status = state.financialFilters.status;
    if (state.financialFilters.from) apiFilters.from = state.financialFilters.from;
    if (state.financialFilters.to) apiFilters.to = state.financialFilters.to;
    if (state.financialFilters.search) apiFilters.search = state.financialFilters.search;

    if (state.financialFilters.tab === 'ENTRADA' || state.financialFilters.tab === 'SAIDA') {
      apiFilters.type = state.financialFilters.tab;
    } else if (state.financialFilters.tab === 'FATURAMENTO') {
      apiFilters.classification = 'FATURAMENTO';
    }

    const [entriesRes, customersRes] = await Promise.all([
      api.getFinancialEntries(apiFilters),
      api.getCustomers().catch(() => []),
    ]);

    state.financialEntries = unwrapList(entriesRes, ['entries', 'financialEntries']);
    state.customers = unwrapList(customersRes, ['customers']);
    paintFinancialView();
  } catch (err) {
    main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar financeiro: ${escapeHtml(err.message)}</div>`;
  }
}

function getFilteredFinancialEntries() {
  const tab = state.financialFilters.tab;
  const search = state.financialFilters.search.trim().toLowerCase();

  return state.financialEntries.filter((entry) => {
    if (tab === 'ENTRADA' && entry.entry_type !== 'ENTRADA') return false;
    if (tab === 'SAIDA' && entry.entry_type !== 'SAIDA') return false;
    if (tab === 'FATURAMENTO' && entry.classification !== 'FATURAMENTO') return false;
    if (tab === 'CUSTOS' && !COST_CLASSIFICATIONS.has(entry.classification)) return false;

    if (state.financialFilters.status && entry.status !== state.financialFilters.status) {
      return false;
    }

    if (search) {
      const hay = `${entry.description || ''} ${entry.notes || ''} ${entry.classification || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }

    return true;
  });
}

function paintFinancialView() {
  const main = qs('#main-view');
  if (!main) return;

  const entries = getFilteredFinancialEntries();
  const customersMap = new Map(state.customers.map((c) => [c.id, c.name]));

  let sumEntradas = 0;
  let sumSaidas = 0;
  let sumPendentes = 0;

  for (const e of entries) {
    const val = Number(e.amount || 0);
    if (e.status === 'PAGO') {
      if (e.entry_type === 'ENTRADA') sumEntradas += val;
      if (e.entry_type === 'SAIDA') sumSaidas += val;
    } else if (e.status === 'PENDENTE') {
      sumPendentes += val;
    }
  }

  const saldoFiltro = sumEntradas - sumSaidas;
  const tabs = [
    { id: 'TODOS', label: 'Todos' },
    { id: 'ENTRADA', label: 'Entradas' },
    { id: 'SAIDA', label: 'Saidas' },
    { id: 'FATURAMENTO', label: 'Faturamento' },
    { id: 'CUSTOS', label: 'Custos & Despesas' },
  ];

  const listMarkup =
    entries.length === 0
      ? `<div class="empty-state"><p>Nenhum lancamento encontrado para os filtros atuais.</p></div>`
      : `
      <div class="mobile-cards-list">
        ${entries
          .map((item) => {
            const isIn = item.entry_type === 'ENTRADA';
            const statusClass =
              item.status === 'PAGO'
                ? 'badge-income'
                : item.status === 'PENDENTE'
                  ? 'badge-warning'
                  : 'badge-neutral';
            const customerName = item.customer_name || customersMap.get(item.customer_id) || '-';
            return `
              <article class="item-card">
                <div class="item-card-top">
                  <div>
                    <h2 class="item-card-title">${escapeHtml(item.description)}</h2>
                    <div class="item-card-sub">${escapeHtml(formatDateBR(item.competence_date))} • ${escapeHtml(formatClassificationLabel(item.classification))}</div>
                  </div>
                  <span class="${isIn ? 'text-income' : 'text-expense'}">${isIn ? '+' : '-'} ${escapeHtml(formatCurrency(item.amount))}</span>
                </div>
                <div class="item-card-grid">
                  <div><strong>Status:</strong> <span class="badge ${statusClass}">[${escapeHtml(item.status)}]</span></div>
                  <div><strong>Metodo:</strong> ${escapeHtml(formatPaymentMethodLabel(item.payment_method))}</div>
                  <div style="grid-column:span 2;"><strong>Cliente:</strong> ${escapeHtml(customerName)}</div>
                </div>
                <div class="item-card-actions">
                  ${
                    item.status === 'PENDENTE'
                      ? `<button type="button" class="btn btn-success btn-sm" data-pay-entry="${escapeHtml(item.id)}">Confirmar Pagamento</button>`
                      : ''
                  }
                  ${
                    item.order_id && item.entry_type === 'ENTRADA' && item.status !== 'CANCELADO'
                      ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-order="${escapeHtml(item.order_id)}">Estornar Venda</button>`
                      : ''
                  }
                  <button type="button" class="btn btn-secondary btn-sm" data-edit-entry="${escapeHtml(item.id)}">Editar</button>
                  <button type="button" class="btn btn-danger btn-sm" data-del-entry="${escapeHtml(item.id)}">Excluir</button>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>

      <div class="desktop-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Competencia</th>
              <th>Descricao</th>
              <th>Tipo / Classificacao</th>
              <th>Pagamento</th>
              <th>Status</th>
              <th class="text-right">Valor</th>
              <th class="text-right">Acoes</th>
            </tr>
          </thead>
          <tbody>
            ${entries
              .map((item) => {
                const isIn = item.entry_type === 'ENTRADA';
                const statusClass =
                  item.status === 'PAGO'
                    ? 'badge-income'
                    : item.status === 'PENDENTE'
                      ? 'badge-warning'
                      : 'badge-neutral';
                const customerName = item.customer_name || customersMap.get(item.customer_id) || '';
                return `
                  <tr>
                    <td>${escapeHtml(formatDateBR(item.competence_date))}</td>
                    <td>
                      <strong>${escapeHtml(item.description)}</strong>
                      ${customerName ? `<div style="font-size:0.78rem;color:var(--text-muted);">Cliente: ${escapeHtml(customerName)}</div>` : ''}
                    </td>
                    <td>
                      <span class="badge ${isIn ? 'badge-income' : 'badge-expense'}">${escapeHtml(item.entry_type)}</span>
                      <span style="margin-left:0.35rem;font-size:0.83rem;">${escapeHtml(formatClassificationLabel(item.classification))}</span>
                    </td>
                    <td>${escapeHtml(formatPaymentMethodLabel(item.payment_method))}</td>
                    <td><span class="badge ${statusClass}">[${escapeHtml(item.status)}]</span></td>
                    <td class="text-right ${isIn ? 'text-income' : 'text-expense'}">${isIn ? '+' : '-'} ${escapeHtml(formatCurrency(item.amount))}</td>
                    <td class="text-right">
                      <div class="table-actions">
                        ${
                          item.status === 'PENDENTE'
                            ? `<button type="button" class="btn btn-success btn-sm" data-pay-entry="${escapeHtml(item.id)}">Confirmar Pagamento</button>`
                            : ''
                        }
                        ${
                          item.order_id && item.entry_type === 'ENTRADA' && item.status !== 'CANCELADO'
                            ? `<button type="button" class="btn btn-outline btn-sm" data-cancel-order="${escapeHtml(item.order_id)}">Estornar Venda</button>`
                            : ''
                        }
                        <button type="button" class="btn btn-secondary btn-sm" data-edit-entry="${escapeHtml(item.id)}">Editar</button>
                        <button type="button" class="btn btn-danger btn-sm" data-del-entry="${escapeHtml(item.id)}">Excluir</button>
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

  main.innerHTML = `
    <div class="page-header">
      <div class="page-title-group">
        <h1>Controle Financeiro</h1>
        <p>Gestao completa de faturamento, custos fixos/variaveis, entradas, saidas e vendas rapidas.</p>
      </div>
      <div class="page-actions">
        <button type="button" id="fin-btn-dre" class="btn btn-secondary">DRE &amp; Ranking</button>
        <button type="button" id="fin-btn-csv" class="btn btn-outline">Exportar CSV</button>
        <button type="button" id="fin-btn-new-order" class="btn btn-primary">+ Nova Venda / Pedido</button>
        <button type="button" id="fin-btn-new-entry" class="btn btn-outline">+ Novo Lancamento</button>
      </div>
    </div>

    <div class="tabs-scroll" role="tablist" aria-label="Filtro rapido financeiro">
      ${tabs
        .map(
          (t) => `
          <button type="button" class="tab-chip ${state.financialFilters.tab === t.id ? 'active' : ''}" data-fin-tab="${t.id}">
            ${escapeHtml(t.label)}
          </button>
        `,
        )
        .join('')}
    </div>

    <form id="fin-filter-form" class="filter-bar">
      <div>
        <label for="fin-search">Buscar descricao</label>
        <input type="search" id="fin-search" placeholder="Ex: Vela lavanda, embalagem..." value="${escapeHtml(state.financialFilters.search)}">
      </div>
      <div>
        <label for="fin-status">Status</label>
        <select id="fin-status">
          <option value="" ${state.financialFilters.status === '' ? 'selected' : ''}>Todos os status</option>
          <option value="PAGO" ${state.financialFilters.status === 'PAGO' ? 'selected' : ''}>PAGO</option>
          <option value="PENDENTE" ${state.financialFilters.status === 'PENDENTE' ? 'selected' : ''}>PENDENTE</option>
          <option value="CANCELADO" ${state.financialFilters.status === 'CANCELADO' ? 'selected' : ''}>CANCELADO</option>
        </select>
      </div>
      <div>
        <label for="fin-from">De</label>
        <input type="date" id="fin-from" value="${escapeHtml(state.financialFilters.from)}">
      </div>
      <div>
        <label for="fin-to">Ate</label>
        <div style="display:flex;gap:0.4rem;">
          <input type="date" id="fin-to" value="${escapeHtml(state.financialFilters.to)}">
          <button type="submit" class="btn btn-secondary">Filtrar</button>
        </div>
      </div>
    </form>

    <section class="kpi-grid" aria-label="Subtotais Filtrados">
      <article class="kpi-card kpi-income">
        <span class="kpi-label">Entradas Pagas (Filtro)</span>
        <strong class="kpi-value text-income">${escapeHtml(formatCurrency(sumEntradas))}</strong>
      </article>
      <article class="kpi-card kpi-expense">
        <span class="kpi-label">Saidas Pagas (Filtro)</span>
        <strong class="kpi-value text-expense">${escapeHtml(formatCurrency(sumSaidas))}</strong>
      </article>
      <article class="kpi-card">
        <span class="kpi-label">Saldo Realizado (Filtro)</span>
        <strong class="kpi-value ${saldoFiltro >= 0 ? 'text-income' : 'text-expense'}">${escapeHtml(formatCurrency(saldoFiltro))}</strong>
      </article>
      <article class="kpi-card kpi-warning">
        <span class="kpi-label">Pendentes no Filtro</span>
        <strong class="kpi-value">${escapeHtml(formatCurrency(sumPendentes))}</strong>
      </article>
    </section>

    ${listMarkup}
  `;

  qsa('[data-fin-tab]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.financialFilters.tab = btn.getAttribute('data-fin-tab');
      renderFinancialView();
    });
  });

  qs('#fin-filter-form', main)?.addEventListener('submit', (e) => {
    e.preventDefault();
    state.financialFilters.search = qs('#fin-search', main)?.value || '';
    state.financialFilters.status = qs('#fin-status', main)?.value || '';
    state.financialFilters.from = qs('#fin-from', main)?.value || '';
    state.financialFilters.to = qs('#fin-to', main)?.value || '';
    renderFinancialView();
  });

  qs('#fin-btn-new-entry', main)?.addEventListener('click', () => {
    openFinancialEntryModal(null, () => renderFinancialView());
  });

  qs('#fin-btn-new-order', main)?.addEventListener('click', () => {
    openQuickOrderModal(() => renderFinancialView());
  });

  qs('#fin-btn-csv', main)?.addEventListener('click', async () => {
    try {
      const f = state.financialFilters;
      const csv = await api.fetchFinancialCsv({ from: f.from, to: f.to, status: f.status });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `financeiro-doce-luz-${f.from || 'inicio'}-${f.to || 'fim'}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Planilha CSV exportada com sucesso!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  qs('#fin-btn-dre', main)?.addEventListener('click', () => {
    const f = state.financialFilters;
    openModal('DRE Gerencial & Ranking de Produtos', '<p>[INFO] Calculando DRE do periodo...</p>', async (container) => {
      try {
        const res = await api.getDreReport({ from: f.from, to: f.to });
        const d = res?.dre || {};
        const topRev = res?.ranking?.topByRevenue || [];
        const stale = res?.ranking?.staleProducts || [];
        container.innerHTML = `
          <div class="form-grid">
            <div class="card" style="background:var(--bg-subtle);padding:0.9rem;">
              <div style="font-size:0.82rem;color:var(--text-muted);margin-bottom:0.5rem;">
                Periodo: <strong>${escapeHtml(formatDateBR(f.from))}</strong> ate <strong>${escapeHtml(formatDateBR(f.to))}</strong> (${escapeHtml(String(d.totalPedidos || 0))} pedidos)
              </div>
              <div class="checkout-line"><span>Receita Liquida (Faturamento Pago)</span><strong class="text-income">${escapeHtml(formatCurrency(d.receitaLiquida))}</strong></div>
              <div class="checkout-line"><span>(-) CMV / Custos Variaveis</span><strong class="text-expense">-${escapeHtml(formatCurrency(d.cmv))}</strong></div>
              <div class="checkout-line"><span>(=) Lucro Bruto (${escapeHtml(formatPercent(d.margemBrutaPct))})</span><strong>${escapeHtml(formatCurrency(d.lucroBruto))}</strong></div>
              <div class="checkout-line"><span>(-) Custos Fixos</span><span class="text-expense">-${escapeHtml(formatCurrency(d.custosFixos))}</span></div>
              <div class="checkout-line"><span>(-) Despesas Operacionais</span><span class="text-expense">-${escapeHtml(formatCurrency(d.despesasOperacionais))}</span></div>
              <div class="checkout-total-row">
                <span>(=) Resultado Liquido (${escapeHtml(formatPercent(d.margemLiquidaPct))})</span>
                <strong class="${Number(d.resultadoLiquido) >= 0 ? 'text-income' : 'text-expense'}">${escapeHtml(formatCurrency(d.resultadoLiquido))}</strong>
              </div>
              <div style="margin-top:0.5rem;font-size:0.8rem;color:var(--text-muted);">
                Pendente a Receber: ${escapeHtml(formatCurrency(d.pendenteReceber))} | Pendente a Pagar: ${escapeHtml(formatCurrency(d.pendentePagar))}
              </div>
            </div>

            <div>
              <h3 style="margin:0 0 0.45rem;font-size:0.96rem;">Top Produtos (Receita &amp; Lucro)</h3>
              ${
                topRev.length === 0
                  ? '<p class="text-muted-sm">Nenhuma venda registrada neste periodo.</p>'
                  : topRev
                      .map(
                        (p) => `
                    <div class="checkout-line">
                      <div><strong>${escapeHtml(p.name)}</strong><div class="text-muted-sm">${escapeHtml(String(p.qty))} un | Lucro: ${escapeHtml(formatCurrency(p.profit))} (${escapeHtml(formatPercent(p.margin_pct))})</div></div>
                      <strong>${escapeHtml(formatCurrency(p.revenue))}</strong>
                    </div>`
                      )
                      .join('')
              }
            </div>

            ${
              stale.length > 0
                ? `<div>
                    <h3 style="margin:0 0 0.35rem;font-size:0.92rem;">Produtos sem venda no periodo (${stale.length})</h3>
                    <p class="text-muted-sm" style="margin:0;">${stale.map((p) => escapeHtml(p.name)).join(' | ')}</p>
                  </div>`
                : ''
            }
          </div>
        `;
      } catch (err) {
        container.innerHTML = `<div class="alert-banner alert-error">[ERRO] ${escapeHtml(err.message)}</div>`;
      }
    });
  });

  qsa('[data-cancel-order]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const orderId = btn.getAttribute('data-cancel-order');
      openConfirmDeleteModal({
        title: 'Estornar Venda / Pedido',
        description: 'Esta acao cancela o pedido, devolve os itens ao estoque e cancela os lancamentos financeiros vinculados (receita e CMV). Deseja confirmar?',
        onConfirm: async () => {
          await api.cancelOrder(orderId, { reason: 'Estorno via painel financeiro' });
          showToast('Venda estornada e estoque devolvido com sucesso!', 'success');
          renderFinancialView();
        },
      });
    });
  });

  qsa('[data-pay-entry]', main).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-pay-entry');
      btn.disabled = true;
      try {
        await api.updateFinancialEntry(id, { status: 'PAGO' });
        showToast('Pagamento confirmado com sucesso!', 'success');
        renderFinancialView();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });

  qsa('[data-edit-entry]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-entry');
      const found = state.financialEntries.find((x) => String(x.id) === String(id));
      if (found) openFinancialEntryModal(found, () => renderFinancialView());
    });
  });

  qsa('[data-del-entry]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-del-entry');
      const found = state.financialEntries.find((x) => String(x.id) === String(id));
      openConfirmDeleteModal({
        title: 'Excluir Lancamento Financeiro',
        description: `Deseja realmente excluir o lancamento "${found?.description || id}"? Esta acao nao pode ser desfeita.`,
        onConfirm: async () => {
          await api.deleteFinancialEntry(id);
          showToast('Lancamento excluido com sucesso.', 'success');
          renderFinancialView();
        },
      });
    });
  });
}

async function openFinancialEntryModal(entry = null, onSaved = null) {
  if (state.customers.length === 0) {
    try {
      const cRes = await api.getCustomers();
      state.customers = unwrapList(cRes, ['customers']);
    } catch {
      state.customers = [];
    }
  }

  const isEdit = Boolean(entry?.id);
  const currentType = entry?.entry_type || 'ENTRADA';
  const currentClass = entry?.classification || (currentType === 'ENTRADA' ? 'FATURAMENTO' : 'CUSTO_VARIAVEL');
  const currentStatus = entry?.status || 'PAGO';
  const currentMethod = entry?.payment_method || 'PIX';
  const currentDate = (entry?.competence_date || todayISO()).slice(0, 10);

  const customerOptions = state.customers
    .map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${entry?.customer_id === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`,
    )
    .join('');

  const html = `
    <form id="modal-entry-form" class="form-grid">
      <div id="entry-form-error" class="alert-banner alert-error hidden"></div>

      <div class="form-row-2">
        <div>
          <label for="entry-type">Tipo de Movimentacao</label>
          <select id="entry-type" required>
            <option value="ENTRADA" ${currentType === 'ENTRADA' ? 'selected' : ''}>ENTRADA (Receita / Caixa)</option>
            <option value="SAIDA" ${currentType === 'SAIDA' ? 'selected' : ''}>SAIDA (Custo / Despesa)</option>
          </select>
        </div>
        <div>
          <label for="entry-classification">Classificacao Contabil</label>
          <select id="entry-classification" required>
            <option value="FATURAMENTO" ${currentClass === 'FATURAMENTO' ? 'selected' : ''}>Faturamento</option>
            <option value="CUSTO_VARIAVEL" ${currentClass === 'CUSTO_VARIAVEL' ? 'selected' : ''}>Custo Variavel</option>
            <option value="CUSTO_FIXO" ${currentClass === 'CUSTO_FIXO' ? 'selected' : ''}>Custo Fixo</option>
            <option value="DESPESA_OPERACIONAL" ${currentClass === 'DESPESA_OPERACIONAL' ? 'selected' : ''}>Despesa Operacional</option>
            <option value="APORTE" ${currentClass === 'APORTE' ? 'selected' : ''}>Aporte</option>
            <option value="OUTROS" ${currentClass === 'OUTROS' ? 'selected' : ''}>Outros</option>
          </select>
        </div>
      </div>

      <div>
        <label for="entry-description">Descricao do Lancamento</label>
        <input type="text" id="entry-description" required maxlength="255" value="${escapeHtml(entry?.description || '')}" placeholder="Ex: Venda Kit Velas Aromaticas / Compra de Cera Vegetal" autofocus>
      </div>

      <div class="form-row-2">
        <div>
          <label for="entry-amount">Valor (R$)</label>
          <input type="number" id="entry-amount" step="0.01" min="0.01" required value="${escapeHtml(entry?.amount ?? '')}" placeholder="0.00">
        </div>
        <div>
          <label for="entry-date">Data de Competencia</label>
          <input type="date" id="entry-date" required value="${escapeHtml(currentDate)}">
        </div>
      </div>

      <div class="form-row-2">
        <div>
          <label for="entry-method">Forma de Pagamento</label>
          <select id="entry-method">
            <option value="PIX" ${currentMethod === 'PIX' ? 'selected' : ''}>PIX</option>
            <option value="CARTAO_CREDITO" ${currentMethod === 'CARTAO_CREDITO' ? 'selected' : ''}>Cartao de Credito</option>
            <option value="CARTAO_DEBITO" ${currentMethod === 'CARTAO_DEBITO' ? 'selected' : ''}>Cartao de Debito</option>
            <option value="DINHEIRO" ${currentMethod === 'DINHEIRO' ? 'selected' : ''}>Dinheiro</option>
            <option value="BOLETO" ${currentMethod === 'BOLETO' ? 'selected' : ''}>Boleto</option>
            <option value="TRANSFERENCIA" ${currentMethod === 'TRANSFERENCIA' ? 'selected' : ''}>Transferencia</option>
          </select>
        </div>
        <div>
          <label for="entry-status">Status</label>
          <select id="entry-status">
            <option value="PAGO" ${currentStatus === 'PAGO' ? 'selected' : ''}>PAGO</option>
            <option value="PENDENTE" ${currentStatus === 'PENDENTE' ? 'selected' : ''}>PENDENTE</option>
            <option value="CANCELADO" ${currentStatus === 'CANCELADO' ? 'selected' : ''}>CANCELADO</option>
          </select>
        </div>
      </div>

      <div>
        <label for="entry-customer">Cliente Vinculado (Opcional)</label>
        <select id="entry-customer">
          <option value="">Sem vinculo de cliente</option>
          ${customerOptions}
        </select>
      </div>

      <div>
        <label for="entry-notes">Observacoes (Opcional)</label>
        <textarea id="entry-notes" rows="2" placeholder="Detalhes adicionais...">${escapeHtml(entry?.notes || '')}</textarea>
      </div>

      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
        <button type="submit" id="btn-save-entry" class="btn btn-primary">
          ${isEdit ? 'Salvar Alteracoes' : 'Registrar Lancamento'}
        </button>
      </div>
    </form>
  `;

  openModal(isEdit ? 'Editar Lancamento Financeiro' : 'Novo Lancamento Financeiro', html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);

    const typeSel = qs('#entry-type', container);
    const classSel = qs('#entry-classification', container);
    typeSel?.addEventListener('change', () => {
      if (!isEdit && classSel) {
        classSel.value = typeSel.value === 'ENTRADA' ? 'FATURAMENTO' : 'CUSTO_VARIAVEL';
      }
    });

    qs('#modal-entry-form', container)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = qs('#btn-save-entry', container);
      const errBox = qs('#entry-form-error', container);
      errBox?.classList.add('hidden');
      saveBtn.disabled = true;

      const payload = {
        entry_type: qs('#entry-type', container).value,
        classification: qs('#entry-classification', container).value,
        description: qs('#entry-description', container).value.trim(),
        amount: Number(qs('#entry-amount', container).value),
        competence_date: qs('#entry-date', container).value,
        payment_method: qs('#entry-method', container).value,
        status: qs('#entry-status', container).value,
        customer_id: qs('#entry-customer', container).value || null,
        notes: qs('#entry-notes', container).value.trim() || null,
      };

      try {
        if (isEdit) {
          await api.updateFinancialEntry(entry.id, payload);
          showToast('Lancamento atualizado com sucesso!', 'success');
        } else {
          await api.createFinancialEntry(payload);
          showToast('Lancamento registrado com sucesso!', 'success');
        }
        closeModal();
        if (onSaved) onSaved();
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
        saveBtn.disabled = false;
      }
    });
  });
}

async function openQuickOrderModal(onSaved = null) {
  try {
    const [prodRes, custRes] = await Promise.all([
      api.getProducts({ active: 'true' }),
      api.getCustomers({ active: 'true' }),
    ]);
    state.products = unwrapList(prodRes, ['products']).filter((p) => p.is_active !== false);
    state.customers = unwrapList(custRes, ['customers']);
  } catch (err) {
    showToast(`Falha ao carregar dados para venda: ${err.message}`, 'error');
    return;
  }

  if (state.products.length === 0) {
    showToast('Cadastre pelo menos um produto ativo antes de registrar uma venda.', 'error');
    navigateTo('#produtos');
    return;
  }

  const orderLines = [
    {
      product_id: state.products[0].id,
      quantity: 1,
      unit_price: Number(state.products[0].sale_price || 0),
    },
  ];

  const customerOptions = state.customers
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
    .join('');

  const html = `
    <form id="modal-order-form" class="form-grid">
      <div id="order-form-error" class="alert-banner alert-error hidden"></div>

      <div class="form-row-2">
        <div>
          <label for="order-customer">Cliente (Opcional)</label>
          <select id="order-customer">
            <option value="">Venda Balcao / Consumidor Final</option>
            ${customerOptions}
          </select>
        </div>
        <div>
          <label for="order-date">Data da Venda</label>
          <input type="date" id="order-date" required value="${escapeHtml(todayISO())}">
        </div>
      </div>

      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.4rem;">
          <span class="field-label" style="margin:0;">Itens do Pedido</span>
          <button type="button" id="btn-add-order-line" class="btn btn-secondary btn-sm">+ Adicionar Item</button>
        </div>
        <div id="order-lines-container"></div>
      </div>

      <div class="form-row-2">
        <div>
          <label for="order-discount">Desconto (R$)</label>
          <input type="number" id="order-discount" step="0.01" min="0" value="0">
        </div>
        <div>
          <label for="order-method">Forma de Pagamento</label>
          <select id="order-method">
            <option value="PIX">PIX</option>
            <option value="CARTAO_CREDITO">Cartao de Credito</option>
            <option value="CARTAO_DEBITO">Cartao de Debito</option>
            <option value="DINHEIRO">Dinheiro</option>
            <option value="BOLETO">Boleto</option>
            <option value="TRANSFERENCIA">Transferencia</option>
          </select>
        </div>
      </div>

      <div class="form-row-2">
        <div>
          <label for="order-status">Status Financeiro</label>
          <select id="order-status">
            <option value="PAGO">PAGO (Baixa imediata no caixa)</option>
            <option value="PENDENTE">PENDENTE (Contas a receber)</option>
          </select>
        </div>
        <div style="display:flex;align-items:end;">
          <label class="checkbox-row">
            <input type="checkbox" id="order-record-cmv" checked>
            <span>Conciliar CMV em Custos Variaveis</span>
          </label>
        </div>
      </div>

      <div>
        <label for="order-notes">Observacoes do Pedido (Opcional)</label>
        <input type="text" id="order-notes" maxlength="400" placeholder="Ex: Embalagem para presente...">
      </div>

      <div id="order-totals-box" class="card" style="background:var(--bg-subtle);padding:0.85rem;"></div>

      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
        <button type="submit" id="btn-submit-order" class="btn btn-primary">Confirmar Venda</button>
      </div>
    </form>
  `;

  openModal('Nova Venda / Pedido Rapido', html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
    const linesContainer = qs('#order-lines-container', container);
    const discountInput = qs('#order-discount', container);
    const totalsBox = qs('#order-totals-box', container);

    function renderLinesAndTotals() {
      linesContainer.innerHTML = orderLines
        .map((line, idx) => {
          const prodOptions = state.products
            .map(
              (p) =>
                `<option value="${escapeHtml(p.id)}" ${String(p.id) === String(line.product_id) ? 'selected' : ''}>${escapeHtml(p.name)} (Est: ${escapeHtml(String(p.stock_qty ?? 0))} ${escapeHtml(p.unit || 'UN')})</option>`,
            )
            .join('');
          return `
            <div class="order-line-row">
              <div>
                <label>Produto</label>
                <select data-line-prod="${idx}">${prodOptions}</select>
              </div>
              <div>
                <label>Qtd</label>
                <input type="number" step="0.001" min="0.001" data-line-qty="${idx}" value="${escapeHtml(String(line.quantity))}">
              </div>
              <div>
                <label>Preco Unit. (R$)</label>
                <input type="number" step="0.01" min="0" data-line-price="${idx}" value="${escapeHtml(String(line.unit_price))}">
              </div>
              <div>
                ${
                  orderLines.length > 1
                    ? `<button type="button" class="btn btn-danger btn-sm" data-line-remove="${idx}">Remover</button>`
                    : ''
                }
              </div>
            </div>
          `;
        })
        .join('');

      qsa('[data-line-prod]', linesContainer).forEach((sel) => {
        sel.addEventListener('change', () => {
          const idx = Number(sel.getAttribute('data-line-prod'));
          const chosen = state.products.find((p) => String(p.id) === sel.value);
          orderLines[idx].product_id = sel.value;
          if (chosen) {
            orderLines[idx].unit_price = Number(chosen.sale_price || 0);
          }
          renderLinesAndTotals();
        });
      });

      qsa('[data-line-qty]', linesContainer).forEach((inp) => {
        inp.addEventListener('input', () => {
          const idx = Number(inp.getAttribute('data-line-qty'));
          orderLines[idx].quantity = Number(inp.value || 0);
          updateSummaryOnly();
        });
      });

      qsa('[data-line-price]', linesContainer).forEach((inp) => {
        inp.addEventListener('input', () => {
          const idx = Number(inp.getAttribute('data-line-price'));
          orderLines[idx].unit_price = Number(inp.value || 0);
          updateSummaryOnly();
        });
      });

      qsa('[data-line-remove]', linesContainer).forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-line-remove'));
          orderLines.splice(idx, 1);
          renderLinesAndTotals();
        });
      });

      updateSummaryOnly();
    }

    function updateSummaryOnly() {
      let subtotal = 0;
      let totalCost = 0;
      for (const l of orderLines) {
        const prod = state.products.find((p) => String(p.id) === String(l.product_id));
        const qty = Math.max(0, Number(l.quantity || 0));
        const price = Math.max(0, Number(l.unit_price || 0));
        subtotal += qty * price;
        totalCost += qty * Number(prod?.cost_price || 0);
      }
      const discount = Math.max(0, Number(discountInput?.value || 0));
      const netTotal = Math.max(0, subtotal - discount);

      totalsBox.innerHTML = `
        <div style="display:flex;justify-content:space-between;font-size:0.88rem;">
          <span>Subtotal dos Itens:</span>
          <strong>${escapeHtml(formatCurrency(subtotal))}</strong>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:0.88rem;color:var(--text-muted);">
          <span>CMV Estimado dos Produtos:</span>
          <span>${escapeHtml(formatCurrency(totalCost))}</span>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:1.08rem;margin-top:0.35rem;padding-top:0.35rem;border-top:1px solid var(--border-color);">
          <strong>Total Liquido da Venda:</strong>
          <strong class="text-income">${escapeHtml(formatCurrency(netTotal))}</strong>
        </div>
      `;
    }

    discountInput?.addEventListener('input', updateSummaryOnly);

    qs('#btn-add-order-line', container)?.addEventListener('click', () => {
      orderLines.push({
        product_id: state.products[0].id,
        quantity: 1,
        unit_price: Number(state.products[0].sale_price || 0),
      });
      renderLinesAndTotals();
    });

    renderLinesAndTotals();

    qs('#modal-order-form', container)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = qs('#btn-submit-order', container);
      const errBox = qs('#order-form-error', container);
      errBox?.classList.add('hidden');
      submitBtn.disabled = true;

      const payload = {
        customer_id: qs('#order-customer', container).value || null,
        competence_date: qs('#order-date', container).value,
        discount_amount: Number(discountInput.value || 0),
        payment_method: qs('#order-method', container).value,
        status: qs('#order-status', container).value,
        recordCmv: Boolean(qs('#order-record-cmv', container).checked),
        notes: qs('#order-notes', container).value.trim() || null,
        items: orderLines.map((l) => ({
          product_id: l.product_id,
          quantity: Number(l.quantity),
          unit_price: Number(l.unit_price),
        })),
      };

      try {
        await api.createOrder(payload);
        showToast('Venda registrada! Faturamento, caixa e estoque atualizados.', 'success');
        closeModal();
        if (onSaved) onSaved();
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
        submitBtn.disabled = false;
      }
    });
  });
}

/* ==========================================================================
   5. Cadastro de Produtos e Estoque (#produtos)
   ========================================================================== */

async function renderProductsView() {
  const main = qs('#main-view');
  if (!main) return;

  main.innerHTML = `<div class="card"><p>[INFO] Carregando catalogo interno de produtos...</p></div>`;

  try {
    const res = await api.getProducts();
    state.products = unwrapList(res, ['products']);
    paintProductsView();
  } catch (err) {
    main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar produtos: ${escapeHtml(err.message)}</div>`;
  }
}

function paintProductsView() {
  const main = qs('#main-view');
  if (!main) return;

  const categories = Array.from(
    new Set(state.products.map((p) => p.category).filter(Boolean)),
  ).sort();

  const search = state.productFilters.search.trim().toLowerCase();
  const catFilter = state.productFilters.category;

  const filtered = state.products.filter((p) => {
    if (catFilter && p.category !== catFilter) return false;
    if (search) {
      const hay = `${p.sku || ''} ${p.name || ''} ${p.category || ''} ${p.description || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const listHtml =
    filtered.length === 0
      ? `<div class="empty-state"><p>Nenhum produto encontrado para os criterios informados.</p></div>`
      : `
      <div class="mobile-cards-list">
        ${filtered
          .map((p) => {
            const { profitAmount, marginPct } = calcProfitMargin(p.cost_price, p.sale_price);
            const isLowStock = Number(p.stock_qty ?? 0) <= Number(p.min_stock_qty ?? 0);
            return `
              <article class="item-card">
                <div class="item-card-top">
                  <div>
                    <h2 class="item-card-title">${escapeHtml(p.name)}</h2>
                    <div class="item-card-sub">SKU: ${escapeHtml(p.sku)} • ${escapeHtml(p.category || 'GERAL')}</div>
                  </div>
                  <strong>${escapeHtml(formatCurrency(p.sale_price))}</strong>
                </div>
                <div class="item-card-grid">
                  <div><strong>Custo:</strong> ${escapeHtml(formatCurrency(p.cost_price))}</div>
                  <div><strong>Margem:</strong> ${escapeHtml(formatCurrency(profitAmount))} (${escapeHtml(formatPercent(marginPct))})</div>
                  <div style="grid-column:span 2;">
                    <strong>Estoque:</strong> ${escapeHtml(String(p.stock_qty ?? 0))} / Min ${escapeHtml(String(p.min_stock_qty ?? 0))} ${escapeHtml(p.unit || 'UN')}
                    ${isLowStock ? '<span class="badge badge-warning" style="margin-left:0.35rem;">[ESTOQUE BAIXO]</span>' : ''}
                  </div>
                </div>
                <div class="item-card-actions">
                  <button type="button" class="btn btn-secondary btn-sm" data-edit-prod="${escapeHtml(p.id)}">Editar</button>
                  <button type="button" class="btn btn-danger btn-sm" data-del-prod="${escapeHtml(p.id)}">Excluir</button>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>

      <div class="desktop-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Produto / Categoria</th>
              <th class="text-right">Custo</th>
              <th class="text-right">Venda</th>
              <th class="text-right">Margem (R$ / %)</th>
              <th>Estoque Atual / Min</th>
              <th>Status</th>
              <th class="text-right">Acoes</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
              .map((p) => {
                const { profitAmount, marginPct } = calcProfitMargin(p.cost_price, p.sale_price);
                const isLowStock = Number(p.stock_qty ?? 0) <= Number(p.min_stock_qty ?? 0);
                return `
                  <tr>
                    <td><code>${escapeHtml(p.sku)}</code></td>
                    <td>
                      <strong>${escapeHtml(p.name)}</strong>
                      <div style="font-size:0.78rem;color:var(--text-muted);">${escapeHtml(p.category || 'GERAL')} • ${escapeHtml(p.unit || 'UN')}</div>
                    </td>
                    <td class="text-right">${escapeHtml(formatCurrency(p.cost_price))}</td>
                    <td class="text-right"><strong>${escapeHtml(formatCurrency(p.sale_price))}</strong></td>
                    <td class="text-right ${profitAmount >= 0 ? 'text-income' : 'text-expense'}">
                      ${escapeHtml(formatCurrency(profitAmount))} (${escapeHtml(formatPercent(marginPct))})
                    </td>
                    <td>
                      <span>${escapeHtml(String(p.stock_qty ?? 0))} / ${escapeHtml(String(p.min_stock_qty ?? 0))} ${escapeHtml(p.unit || 'UN')}</span>
                      ${isLowStock ? '<div style="margin-top:0.2rem;"><span class="badge badge-warning">[ESTOQUE BAIXO]</span></div>' : ''}
                    </td>
                    <td>
                      <span class="badge ${p.is_active !== false ? 'badge-income' : 'badge-neutral'}">
                        [${p.is_active !== false ? 'ATIVO' : 'INATIVO'}]
                      </span>
                    </td>
                    <td class="text-right">
                      <div class="table-actions">
                        <button type="button" class="btn btn-secondary btn-sm" data-edit-prod="${escapeHtml(p.id)}">Editar</button>
                        <button type="button" class="btn btn-danger btn-sm" data-del-prod="${escapeHtml(p.id)}">Excluir</button>
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

  main.innerHTML = `
    <div class="page-header">
      <div class="page-title-group">
        <h1>Produtos &amp; Estoque</h1>
        <p>Controle de SKU, custo unitario, preco de venda, margem de lucro e alertas de reposicao.</p>
      </div>
      <div class="page-actions">
        <button type="button" id="btn-new-product" class="btn btn-primary">+ Novo Produto</button>
      </div>
    </div>

    <div class="filter-bar" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));">
      <div>
        <label for="prod-search">Buscar por nome ou SKU</label>
        <input type="search" id="prod-search" placeholder="Ex: DL-VELA-01, Lavanda..." value="${escapeHtml(state.productFilters.search)}">
      </div>
      <div>
        <label for="prod-category-filter">Categoria</label>
        <select id="prod-category-filter">
          <option value="">Todas as categorias</option>
          ${categories
            .map(
              (cat) =>
                `<option value="${escapeHtml(cat)}" ${state.productFilters.category === cat ? 'selected' : ''}>${escapeHtml(cat)}</option>`,
            )
            .join('')}
        </select>
      </div>
    </div>

    ${listHtml}
  `;

  const searchInput = qs('#prod-search', main);
  searchInput?.addEventListener('input', (e) => {
    state.productFilters.search = e.target.value;
    const pos = e.target.selectionStart;
    paintProductsView();
    const next = qs('#prod-search', main);
    if (next) {
      next.focus();
      if (typeof pos === 'number') next.setSelectionRange(pos, pos);
    }
  });

  qs('#prod-category-filter', main)?.addEventListener('change', (e) => {
    state.productFilters.category = e.target.value;
    paintProductsView();
  });

  qs('#btn-new-product', main)?.addEventListener('click', () => {
    openProductModal(null);
  });

  qsa('[data-edit-prod]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-prod');
      const prod = state.products.find((x) => String(x.id) === String(id));
      if (prod) openProductModal(prod);
    });
  });

  qsa('[data-del-prod]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-del-prod');
      const prod = state.products.find((x) => String(x.id) === String(id));
      openConfirmDeleteModal({
        title: 'Excluir Produto',
        description: `Deseja realmente excluir ou inativar o produto "${prod?.name || id}"?`,
        onConfirm: async () => {
          await api.deleteProduct(id);
          showToast('Produto removido com sucesso.', 'success');
          renderProductsView();
        },
      });
    });
  });
}

function openProductModal(product = null) {
  const isEdit = Boolean(product?.id);
  const unit = product?.unit || 'UN';

  const html = `
    <form id="modal-product-form" class="form-grid">
      <div id="prod-form-error" class="alert-banner alert-error hidden"></div>

      <div class="form-row-2">
        <div>
          <label for="prod-sku">SKU (Codigo Unico)</label>
          <input type="text" id="prod-sku" required maxlength="64" value="${escapeHtml(product?.sku || '')}" placeholder="Ex: DL-VELA-001" autofocus>
        </div>
        <div>
          <label for="prod-unit">Unidade</label>
          <select id="prod-unit">
            <option value="UN" ${unit === 'UN' ? 'selected' : ''}>UN (Unidade)</option>
            <option value="KIT" ${unit === 'KIT' ? 'selected' : ''}>KIT</option>
            <option value="CX" ${unit === 'CX' ? 'selected' : ''}>CX (Caixa)</option>
            <option value="KG" ${unit === 'KG' ? 'selected' : ''}>KG (Quilograma)</option>
            <option value="PCT" ${unit === 'PCT' ? 'selected' : ''}>PCT (Pacote)</option>
          </select>
        </div>
      </div>

      <div class="form-row-2">
        <div>
          <label for="prod-name">Nome do Produto</label>
          <input type="text" id="prod-name" required maxlength="160" value="${escapeHtml(product?.name || '')}" placeholder="Ex: Vela Aromatica Baunilha 180g">
        </div>
        <div>
          <label for="prod-category">Categoria</label>
          <input type="text" id="prod-category" required maxlength="80" value="${escapeHtml(product?.category || 'Velas Aromaticas')}" placeholder="Ex: Velas Aromaticas">
        </div>
      </div>

      <div class="form-row-2">
        <div>
          <label for="prod-cost">Preco de Custo (R$)</label>
          <input type="number" id="prod-cost" step="0.01" min="0" required value="${escapeHtml(String(product?.cost_price ?? 0))}">
        </div>
        <div>
          <label for="prod-sale">Preco de Venda (R$)</label>
          <input type="number" id="prod-sale" step="0.01" min="0" required value="${escapeHtml(String(product?.sale_price ?? 0))}">
        </div>
      </div>

      <div id="prod-margin-preview" class="card" style="background:var(--bg-subtle);padding:0.7rem 0.9rem;font-size:0.88rem;"></div>

      <div class="form-row-2">
        <div>
          <label for="prod-stock">Estoque Atual</label>
          <input type="number" id="prod-stock" step="0.001" min="0" required value="${escapeHtml(String(product?.stock_qty ?? 0))}">
        </div>
        <div>
          <label for="prod-min-stock">Estoque Minimo (Alerta)</label>
          <input type="number" id="prod-min-stock" step="0.001" min="0" required value="${escapeHtml(String(product?.min_stock_qty ?? 5))}">
        </div>
      </div>

      <div>
        <label for="prod-desc">Descricao Comercial (Exibida nos Catalogos)</label>
        <textarea id="prod-desc" rows="2" placeholder="Notas olfativas, composicao artesanal...">${escapeHtml(product?.description || '')}</textarea>
      </div>

      <div class="image-upload-box">
        <span class="field-label">Imagem do Produto (Catalogo e Vitrine)</span>
        <div class="image-upload-row">
          <div id="prod-img-preview" class="image-upload-thumb">
            ${
              product?.image_url
                ? `<img src="${escapeHtml(product.image_url)}" alt="${escapeHtml(product?.name || 'Preview')}">`
                : PRODUCT_FALLBACK_SVG
            }
          </div>
          <div style="flex:1;min-width:180px;display:flex;flex-direction:column;gap:0.45rem;">
            <input type="file" id="prod-image-file" accept="image/jpeg,image/png,image/webp">
            <input type="text" id="prod-image-url" maxlength="500" value="${escapeHtml(product?.image_url || '')}" placeholder="Ou cole uma URL segura (/uploads/... ou https://...)">
            <div style="display:flex;gap:0.45rem;align-items:center;flex-wrap:wrap;">
              <button type="button" id="btn-prod-clear-img" class="btn btn-ghost btn-sm">Remover Imagem</button>
              <span id="prod-img-status" class="text-muted-sm">JPG, PNG ou WebP ate 5 MB.</span>
            </div>
          </div>
        </div>
      </div>

      <label class="checkbox-row">
        <input type="checkbox" id="prod-active" ${product?.is_active !== false ? 'checked' : ''}>
        <span>Produto ativo para vendas e catalogos</span>
      </label>

      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
        <button type="submit" id="btn-save-prod" class="btn btn-primary">
          ${isEdit ? 'Salvar Produto' : 'Cadastrar Produto'}
        </button>
      </div>
    </form>
  `;

  openModal(isEdit ? 'Editar Produto' : 'Novo Produto', html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
    const costInp = qs('#prod-cost', container);
    const saleInp = qs('#prod-sale', container);
    const previewEl = qs('#prod-margin-preview', container);
    const imgUrlInp = qs('#prod-image-url', container);
    const imgFileInp = qs('#prod-image-file', container);
    const imgPreview = qs('#prod-img-preview', container);
    const imgStatus = qs('#prod-img-status', container);

    function syncImgPreview(url) {
      if (!imgPreview) return;
      imgPreview.innerHTML = url
        ? `<img src="${escapeHtml(url)}" alt="Preview do produto">`
        : PRODUCT_FALLBACK_SVG;
    }

    imgUrlInp?.addEventListener('input', () => {
      syncImgPreview(imgUrlInp.value.trim());
    });

    qs('#btn-prod-clear-img', container)?.addEventListener('click', () => {
      if (imgUrlInp) imgUrlInp.value = '';
      if (imgFileInp) imgFileInp.value = '';
      syncImgPreview('');
      if (imgStatus) imgStatus.textContent = 'Imagem removida.';
    });

    imgFileInp?.addEventListener('change', async () => {
      const file = imgFileInp.files?.[0];
      if (!file) return;
      if (imgStatus) imgStatus.textContent = '[INFO] Otimizando e enviando imagem em alta qualidade...';
      try {
        const prepared = await prepareHighQualityUpload(file);
        const res = await api.uploadProductImage(prepared.file);
        if (imgUrlInp) imgUrlInp.value = res.image_url;
        syncImgPreview(res.image_url);
        const warnNote = prepared.lowResWarning
          ? ' [WARN] Resolucao baixa (<500px): prefira uma foto mais nitida.'
          : '';
        if (imgStatus) imgStatus.textContent = `[OK] ${prepared.summary}.${warnNote}`;
        showToast(
          prepared.lowResWarning
            ? 'Imagem enviada (atencao: resolucao abaixo de 500px).'
            : `Imagem enviada em alta qualidade (${prepared.width}x${prepared.height}px)!`,
          prepared.lowResWarning ? 'info' : 'success',
        );
      } catch (err) {
        if (imgStatus) imgStatus.textContent = `[ERRO] ${err.message}`;
        showToast(`Falha no upload: ${err.message}`, 'error');
      }
    });

    function refreshMarginPreview() {
      const { profitAmount, marginPct } = calcProfitMargin(costInp?.value, saleInp?.value);
      if (previewEl) {
        previewEl.innerHTML = `Lucro Unitario Estimado: <strong class="${profitAmount >= 0 ? 'text-income' : 'text-expense'}">${escapeHtml(formatCurrency(profitAmount))} (${escapeHtml(formatPercent(marginPct))})</strong>`;
      }
    }

    costInp?.addEventListener('input', refreshMarginPreview);
    saleInp?.addEventListener('input', refreshMarginPreview);
    refreshMarginPreview();

    qs('#modal-product-form', container)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = qs('#btn-save-prod', container);
      const errBox = qs('#prod-form-error', container);
      errBox?.classList.add('hidden');
      saveBtn.disabled = true;

      const payload = {
        sku: qs('#prod-sku', container).value.trim(),
        unit: qs('#prod-unit', container).value,
        name: qs('#prod-name', container).value.trim(),
        category: qs('#prod-category', container).value.trim(),
        cost_price: Number(costInp.value),
        sale_price: Number(saleInp.value),
        stock_qty: Number(qs('#prod-stock', container).value),
        min_stock_qty: Number(qs('#prod-min-stock', container).value),
        description: qs('#prod-desc', container).value.trim() || null,
        image_url: imgUrlInp?.value.trim() || null,
        is_active: Boolean(qs('#prod-active', container).checked),
      };

      try {
        if (isEdit) {
          await api.updateProduct(product.id, payload);
          showToast('Produto atualizado com sucesso!', 'success');
        } else {
          await api.createProduct(payload);
          showToast('Produto cadastrado com sucesso!', 'success');
        }
        closeModal();
        renderProductsView();
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
        saveBtn.disabled = false;
      }
    });
  });
}

/* ==========================================================================
   6. Cadastro de Clientes (#clientes)
   ========================================================================== */

async function renderCustomersView() {
  const main = qs('#main-view');
  if (!main) return;

  main.innerHTML = `<div class="card"><p>[INFO] Carregando base de clientes...</p></div>`;

  try {
    const res = await api.getCustomers();
    state.customers = unwrapList(res, ['customers']);
    paintCustomersView();
  } catch (err) {
    main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar clientes: ${escapeHtml(err.message)}</div>`;
  }
}

function paintCustomersView() {
  const main = qs('#main-view');
  if (!main) return;

  const search = state.customerFilters.search.trim().toLowerCase();
  const activeFilter = state.customerFilters.active;

  const filtered = state.customers.filter((c) => {
    if (activeFilter === 'true' && c.is_active === false) return false;
    if (activeFilter === 'false' && c.is_active !== false) return false;
    if (search) {
      const hay = `${c.name || ''} ${c.document || ''} ${c.email || ''} ${c.phone || ''} ${c.city || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const listHtml =
    filtered.length === 0
      ? `<div class="empty-state"><p>Nenhum cliente encontrado para a busca informada.</p></div>`
      : `
      <div class="mobile-cards-list">
        ${filtered
          .map((c) => {
            const loc = [c.city, c.state].filter(Boolean).join('/');
            return `
              <article class="item-card">
                <div class="item-card-top">
                  <div>
                    <h2 class="item-card-title">${escapeHtml(c.name)}</h2>
                    <div class="item-card-sub">${escapeHtml(c.email || 'Sem e-mail')}</div>
                  </div>
                  <span class="badge ${c.is_active !== false ? 'badge-income' : 'badge-neutral'}">
                    [${c.is_active !== false ? 'ATIVO' : 'INATIVO'}]
                  </span>
                </div>
                <div class="item-card-grid">
                  <div><strong>Doc:</strong> ${escapeHtml(c.document || '-')}</div>
                  <div><strong>Tel:</strong> ${escapeHtml(c.phone || '-')}</div>
                  <div style="grid-column:span 2;"><strong>Cidade/UF:</strong> ${escapeHtml(loc || '-')}</div>
                </div>
                <div class="item-card-actions">
                  ${renderWaButton({ phone: c.phone, message: mensagemSaudacao(c.name) })}
                  <button type="button" class="btn btn-outline btn-sm" data-history-cust="${escapeHtml(c.id)}">Historico</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-edit-cust="${escapeHtml(c.id)}">Editar</button>
                  <button type="button" class="btn btn-danger btn-sm" data-del-cust="${escapeHtml(c.id)}">Excluir</button>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>

      <div class="desktop-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Nome</th>
              <th>CPF / CNPJ</th>
              <th>Telefone</th>
              <th>E-mail</th>
              <th>Cidade / UF</th>
              <th>Status</th>
              <th class="text-right">Acoes</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
              .map((c) => {
                const loc = [c.city, c.state].filter(Boolean).join('/');
                return `
                  <tr>
                    <td><strong>${escapeHtml(c.name)}</strong></td>
                    <td>${escapeHtml(c.document || '-')}</td>
                    <td>${escapeHtml(c.phone || '-')}</td>
                    <td>${escapeHtml(c.email || '-')}</td>
                    <td>${escapeHtml(loc || '-')}</td>
                    <td>
                      <span class="badge ${c.is_active !== false ? 'badge-income' : 'badge-neutral'}">
                        [${c.is_active !== false ? 'ATIVO' : 'INATIVO'}]
                      </span>
                    </td>
                    <td class="text-right">
                      <div class="table-actions">
                        ${renderWaButton({ phone: c.phone, message: mensagemSaudacao(c.name) })}
                        <button type="button" class="btn btn-outline btn-sm" data-history-cust="${escapeHtml(c.id)}">Historico</button>
                        <button type="button" class="btn btn-secondary btn-sm" data-edit-cust="${escapeHtml(c.id)}">Editar</button>
                        <button type="button" class="btn btn-danger btn-sm" data-del-cust="${escapeHtml(c.id)}">Excluir</button>
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

  main.innerHTML = `
    <div class="page-header">
      <div class="page-title-group">
        <h1>Cadastro de Clientes</h1>
        <p>Relacionamento comercial, contatos e historico cadastral de clientes Doce Luz.</p>
      </div>
      <div class="page-actions">
        <button type="button" id="btn-new-customer" class="btn btn-primary">+ Novo Cliente</button>
      </div>
    </div>

    <div class="filter-bar" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));">
      <div>
        <label for="cust-search">Busca instantanea</label>
        <input type="search" id="cust-search" placeholder="Nome, CPF/CNPJ, telefone ou cidade..." value="${escapeHtml(state.customerFilters.search)}">
      </div>
      <div>
        <label for="cust-active-filter">Situacao</label>
        <select id="cust-active-filter">
          <option value="" ${state.customerFilters.active === '' ? 'selected' : ''}>Todos</option>
          <option value="true" ${state.customerFilters.active === 'true' ? 'selected' : ''}>Somente Ativos</option>
          <option value="false" ${state.customerFilters.active === 'false' ? 'selected' : ''}>Somente Inativos</option>
        </select>
      </div>
    </div>

    ${listHtml}
  `;

  const searchInp = qs('#cust-search', main);
  searchInp?.addEventListener('input', (e) => {
    state.customerFilters.search = e.target.value;
    const pos = e.target.selectionStart;
    paintCustomersView();
    const next = qs('#cust-search', main);
    if (next) {
      next.focus();
      if (typeof pos === 'number') next.setSelectionRange(pos, pos);
    }
  });

  qs('#cust-active-filter', main)?.addEventListener('change', (e) => {
    state.customerFilters.active = e.target.value;
    paintCustomersView();
  });

  qs('#btn-new-customer', main)?.addEventListener('click', () => {
    openCustomerModal(null);
  });

  qsa('[data-history-cust]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-history-cust');
      openModal('Ficha 360 do Cliente', '<p>[INFO] Carregando historico de compras...</p>', async (container) => {
        try {
          const res = await api.getCustomerSummary(id);
          const cust = res?.customer || {};
          const st = res?.stats || {};
          const orders = res?.orders || [];
          container.innerHTML = `
            <div class="form-grid">
              <div class="card" style="background:var(--bg-subtle);padding:0.9rem;">
                <strong style="font-size:1.05rem;">${escapeHtml(cust.name || 'Cliente')}</strong>
                <div class="text-muted-sm">${escapeHtml(cust.phone || 'Sem telefone')} | ${escapeHtml(cust.email || 'Sem e-mail')}</div>
                <div class="item-card-grid" style="margin-top:0.65rem;">
                  <div><strong>Total Gasto (LTV):</strong> ${escapeHtml(formatCurrency(st.totalSpent))}</div>
                  <div><strong>Ticket Medio:</strong> ${escapeHtml(formatCurrency(st.avgTicket))}</div>
                  <div><strong>Pedidos:</strong> ${escapeHtml(String(st.orderCount || 0))}</div>
                  <div><strong>Pendente:</strong> ${escapeHtml(formatCurrency(st.pendingAmount))}</div>
                </div>
              </div>
              <div>
                <h3 style="margin:0 0 0.45rem;font-size:0.95rem;">Historico de Pedidos (${orders.length})</h3>
                ${
                  orders.length === 0
                    ? '<p class="text-muted-sm">Nenhuma compra registrada para este cliente.</p>'
                    : orders
                        .slice(0, 15)
                        .map(
                          (o) => `
                      <div class="checkout-line">
                        <div>
                          <strong>${escapeHtml(o.order_number)}</strong>
                          <span class="badge ${o.status === 'PAGO' ? 'badge-income' : o.status === 'CANCELADO' ? 'badge-neutral' : 'badge-warning'}" style="margin-left:0.3rem;">[${escapeHtml(o.status)}]</span>
                          <div class="text-muted-sm">${escapeHtml(formatDateBR(o.occurred_at || o.created_at))} | ${escapeHtml(formatPaymentMethodLabel(o.payment_method))}</div>
                        </div>
                        <strong>${escapeHtml(formatCurrency(o.total_amount))}</strong>
                      </div>`
                        )
                        .join('')
                }
              </div>
            </div>
          `;
        } catch (err) {
          container.innerHTML = `<div class="alert-banner alert-error">[ERRO] ${escapeHtml(err.message)}</div>`;
        }
      });
    });
  });

  qsa('[data-edit-cust]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-edit-cust');
      const cust = state.customers.find((x) => String(x.id) === String(id));
      if (cust) openCustomerModal(cust);
    });
  });

  qsa('[data-del-cust]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-del-cust');
      const cust = state.customers.find((x) => String(x.id) === String(id));
      openConfirmDeleteModal({
        title: 'Excluir Cliente',
        description: `Confirma a exclusao do cadastro de "${cust?.name || id}"?`,
        onConfirm: async () => {
          await api.deleteCustomer(id);
          showToast('Cliente removido com sucesso.', 'success');
          renderCustomersView();
        },
      });
    });
  });
}

function openCustomerModal(customer = null) {
  const isEdit = Boolean(customer?.id);

  const html = `
    <form id="modal-customer-form" class="form-grid">
      <div id="cust-form-error" class="alert-banner alert-error hidden"></div>

      <div>
        <label for="cust-name">Nome Completo / Razao Social</label>
        <input type="text" id="cust-name" required maxlength="160" value="${escapeHtml(customer?.name || '')}" placeholder="Ex: Mariana Oliveira" autofocus>
      </div>

      <div class="form-row-2">
        <div>
          <label for="cust-doc">CPF ou CNPJ (Somente digitos ou formatado)</label>
          <input type="text" id="cust-doc" maxlength="20" value="${escapeHtml(customer?.document || '')}" placeholder="11 ou 14 digitos">
        </div>
        <div>
          <label for="cust-phone">Telefone / WhatsApp</label>
          <input type="tel" id="cust-phone" maxlength="25" value="${escapeHtml(customer?.phone || '')}" placeholder="(11) 99999-0000">
        </div>
      </div>

      <div>
        <label for="cust-email">E-mail</label>
        <input type="email" id="cust-email" maxlength="254" value="${escapeHtml(customer?.email || '')}" placeholder="cliente@email.com">
      </div>

      <div class="form-row-2">
        <div>
          <label for="cust-city">Cidade</label>
          <input type="text" id="cust-city" maxlength="120" value="${escapeHtml(customer?.city || '')}" placeholder="Ex: Sao Paulo">
        </div>
        <div>
          <label for="cust-state">UF (2 letras)</label>
          <input type="text" id="cust-state" maxlength="2" value="${escapeHtml(customer?.state || '')}" placeholder="SP">
        </div>
      </div>

      <div>
        <label for="cust-address">Endereco (Opcional)</label>
        <input type="text" id="cust-address" maxlength="255" value="${escapeHtml(customer?.address || '')}">
      </div>

      <div>
        <label for="cust-notes">Observacoes (Opcional)</label>
        <textarea id="cust-notes" rows="2">${escapeHtml(customer?.notes || '')}</textarea>
      </div>

      <label class="checkbox-row">
        <input type="checkbox" id="cust-active" ${customer?.is_active !== false ? 'checked' : ''}>
        <span>Cadastro ativo</span>
      </label>

      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
        <button type="submit" id="btn-save-cust" class="btn btn-primary">
          ${isEdit ? 'Salvar Alteracoes' : 'Cadastrar Cliente'}
        </button>
      </div>
    </form>
  `;

  openModal(isEdit ? 'Editar Cliente' : 'Novo Cliente', html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);

    qs('#modal-customer-form', container)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = qs('#btn-save-cust', container);
      const errBox = qs('#cust-form-error', container);
      errBox?.classList.add('hidden');
      saveBtn.disabled = true;

      const payload = {
        name: qs('#cust-name', container).value.trim(),
        document: qs('#cust-doc', container).value.trim() || null,
        phone: qs('#cust-phone', container).value.trim() || null,
        email: qs('#cust-email', container).value.trim() || null,
        city: qs('#cust-city', container).value.trim() || null,
        state: qs('#cust-state', container).value.trim().toUpperCase() || null,
        address: qs('#cust-address', container).value.trim() || null,
        notes: qs('#cust-notes', container).value.trim() || null,
        is_active: Boolean(qs('#cust-active', container).checked),
      };

      try {
        if (isEdit) {
          await api.updateCustomer(customer.id, payload);
          showToast('Cliente atualizado com sucesso!', 'success');
        } else {
          await api.createCustomer(payload);
          showToast('Cliente cadastrado com sucesso!', 'success');
        }
        closeModal();
        renderCustomersView();
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
        saveBtn.disabled = false;
      }
    });
  });
}

/* ==========================================================================
   7. Gestao de Catalogos Digitais (#catalogos)
   ========================================================================== */

async function renderCatalogsView() {
  const main = qs('#main-view');
  if (!main) return;

  main.innerHTML = `<div class="card"><p>[INFO] Carregando catalogos digitais...</p></div>`;

  try {
    const [catRes, prodRes] = await Promise.all([
      api.getCatalogs(),
      api.getProducts().catch(() => []),
    ]);
    state.catalogs = unwrapList(catRes, ['catalogs']);
    state.products = unwrapList(prodRes, ['products']);
    paintCatalogsView();
  } catch (err) {
    main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar catalogos: ${escapeHtml(err.message)}</div>`;
  }
}

async function triggerAdminCatalogExport({ catalogId = null, format = 'html', slugName = 'catalogo-doce-luz' } = {}) {
  try {
    showToast('Gerando exportacao em tempo real...', 'info');
    const content = await api.fetchCatalogExport({ catalogId, format });
    if (format === 'csv') {
      const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugName}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Planilha CSV exportada com sucesso!', 'success');
      return;
    }
    const win = window.open('', '_blank');
    if (win) {
      win.document.open();
      win.document.write(content);
      win.document.close();
      win.focus();
      setTimeout(() => {
        try {
          win.print();
        } catch {
          // Usuario pode usar Ctrl+P na aba aberta
        }
      }, 450);
    } else {
      const blob = new Blob([content], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slugName}.html`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Popup bloqueado: arquivo HTML editorial baixado para impressao em PDF.', 'info');
    }
  } catch (err) {
    showToast(`Erro na exportacao: ${err.message}`, 'error');
  }
}

function openCatalogImagesModal(catalog) {
  const items = Array.isArray(catalog?.items) ? catalog.items : [];
  const cardsHtml =
    items.length === 0
      ? `<div class="empty-state"><p>Este catalogo ainda nao possui produtos vinculados. Edite o catalogo para adicionar produtos.</p></div>`
      : `<div class="catalog-images-grid">
          ${items
            .map((item) => {
              const pid = String(item.product_id || item.id);
              const prod = state.products.find((p) => String(p.id) === pid);
              const imgUrl = prod?.image_url || item.image_url || '';
              return `
                <article class="catalog-img-card" data-img-card="${escapeHtml(pid)}">
                  <div class="catalog-img-preview" data-img-preview="${escapeHtml(pid)}">
                    ${imgUrl ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.name || prod?.name || 'Produto')}">` : PRODUCT_FALLBACK_SVG}
                  </div>
                  <div class="catalog-img-meta">
                    <strong>${escapeHtml(item.name || prod?.name || 'Produto')}</strong>
                    <small class="text-muted-sm">${escapeHtml(item.category || prod?.category || '')}</small>
                  </div>
                  <label class="btn btn-outline btn-sm btn-block" style="cursor:pointer;">
                    <span>${imgUrl ? 'Trocar Imagem' : 'Inserir Imagem'}</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp" data-cat-img-upload="${escapeHtml(pid)}" class="hidden">
                  </label>
                </article>
              `;
            })
            .join('')}
        </div>`;

  const html = `
    <div class="form-grid">
      <p style="margin:0;font-size:0.88rem;color:var(--text-secondary);">
        Envie ou substitua as fotos dos produtos do catalogo <strong>${escapeHtml(catalog.title)}</strong>. As alteracoes refletem imediatamente na Vitrine Publica e na exportacao em PDF.
      </p>
      ${cardsHtml}
      <div class="form-actions">
        <button type="button" class="btn btn-primary" data-close-modal>Concluir</button>
      </div>
    </div>
  `;

  openModal(`Imagens do Catalogo - ${catalog.title}`, html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
    qsa('[data-cat-img-upload]', container).forEach((input) => {
      input.addEventListener('change', async () => {
        const pid = input.getAttribute('data-cat-img-upload');
        const file = input.files?.[0];
        if (!file || !pid) return;
        const preview = qs(`[data-img-preview="${CSS.escape(pid)}"]`, container);
        try {
          showToast('Otimizando imagem em alta qualidade...', 'info');
          const prepared = await prepareHighQualityUpload(file);
          const up = await api.uploadProductImage(prepared.file);
          await api.updateProduct(pid, { image_url: up.image_url });
          const prod = state.products.find((p) => String(p.id) === pid);
          if (prod) prod.image_url = up.image_url;
          if (preview) {
            preview.innerHTML = `<img src="${escapeHtml(up.image_url)}" alt="Foto atualizada">`;
          }
          showToast(
            prepared.lowResWarning
              ? 'Foto atualizada (atencao: resolucao abaixo de 500px).'
              : `Foto atualizada em alta qualidade (${prepared.summary})!`,
            'success',
          );
        } catch (err) {
          showToast(`Falha ao atualizar foto: ${err.message}`, 'error');
        }
      });
    });
  });
}

function paintCatalogsView() {
  const main = qs('#main-view');
  if (!main) return;

  const statusFilter = state.catalogStatusFilter || 'todos';
  const isLive = (c) => c.is_published === true && c.is_expired !== true;
  const activeCount = state.catalogs.filter(isLive).length;
  const inactiveCount = state.catalogs.length - activeCount;
  const visibleCatalogs = state.catalogs.filter((c) => {
    if (statusFilter === 'ativos') return isLive(c);
    if (statusFilter === 'inativos') return !isLive(c);
    return true;
  });
  const statusTabs = [
    { id: 'todos', label: `Todos (${state.catalogs.length})` },
    { id: 'ativos', label: `Ativos (${activeCount})` },
    { id: 'inativos', label: `Inativos (${inactiveCount})` },
  ];
  const filterHtml =
    state.catalogs.length === 0
      ? ''
      : `
      <div class="tabs-scroll" role="tablist" aria-label="Filtrar catalogos por status">
        ${statusTabs
          .map(
            (t) => `<button type="button" role="tab" aria-selected="${statusFilter === t.id}" class="tab-chip ${statusFilter === t.id ? 'active' : ''}" data-cat-status-filter="${t.id}">${t.label}</button>`
          )
          .join('')}
      </div>`;

  const listHtml =
    state.catalogs.length === 0
      ? `<div class="empty-state"><p>Nenhum catalogo cadastrado. Crie seu primeiro catalogo digital para compartilhar na Vitrine Publica!</p></div>`
      : visibleCatalogs.length === 0
      ? `<div class="empty-state"><p>Nenhum catalogo ${statusFilter === 'ativos' ? 'ativo' : 'inativo'} no momento.</p></div>`
      : `
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:1rem;">
        ${visibleCatalogs
          .map((cat) => {
            const count =
              cat.item_count ??
              cat.items_count ??
              cat.product_count ??
              (Array.isArray(cat.items) ? cat.items.length : 0);
            const accent = safeHexAccent(cat.theme_accent);
            const live = isLive(cat);
            const expired = cat.is_expired === true;
            const statusLabel = live ? 'ATIVO' : expired && cat.is_published ? 'EXPIRADO' : 'INATIVO';
            const statusClass = live ? 'badge-income' : expired && cat.is_published ? 'badge-warning' : 'badge-neutral';
            const toggleLabel = expired ? 'Reativar' : cat.is_published ? 'Desativar' : 'Ativar';
            return `
              <article class="card" style="border-top:4px solid ${escapeHtml(accent)};display:flex;flex-direction:column;justify-content:space-between;gap:0.85rem;">
                <div>
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-bottom:0.45rem;">
                    <span class="badge ${statusClass}">
                      [${statusLabel}]
                    </span>
                    <span style="font-size:0.8rem;color:var(--text-muted);">
                      ${cat.valid_until ? `${expired ? 'Venceu em' : 'Valido ate'} ${escapeHtml(formatDateBR(cat.valid_until))}` : 'Sem expiracao'}
                    </span>
                  </div>
                  <h2 style="margin:0;font-size:1.12rem;">${escapeHtml(cat.title)}</h2>
                  <div style="font-size:0.8rem;color:var(--text-muted);margin-top:0.15rem;">
                    Slug: <code>#vitrine/${escapeHtml(cat.slug)}</code> • ${escapeHtml(String(count))} produto(s)
                  </div>
                  ${
                    cat.description
                      ? `<p style="margin:0.5rem 0 0;font-size:0.88rem;color:var(--text-secondary);">${escapeHtml(cat.description)}</p>`
                      : ''
                  }
                </div>

                <div style="display:flex;flex-wrap:wrap;gap:0.45rem;padding-top:0.75rem;border-top:1px solid var(--border-color);">
                  ${
                    live
                      ? `<a href="#vitrine/${encodeURIComponent(cat.slug)}" class="btn btn-outline btn-sm">Abrir na Vitrine</a>`
                      : ''
                  }
                  <button type="button" class="btn btn-secondary btn-sm" data-cat-images="${escapeHtml(cat.id)}">Imagens</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-export-cat-pdf="${escapeHtml(cat.id)}" data-export-cat-slug="${escapeHtml(cat.slug)}">Exportar PDF</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-copy-cat-link="${escapeHtml(cat.slug)}">Copiar Link</button>
                  ${
                    live
                      ? `<button type="button" class="btn btn-outline btn-sm btn-wa" data-send-cat-wa="${escapeHtml(cat.id)}">${WA_ICON_SVG}<span>Enviar por WhatsApp</span></button>`
                      : ''
                  }
                  <button type="button" class="btn ${live ? 'btn-outline' : 'btn-primary'} btn-sm" data-toggle-cat="${escapeHtml(cat.id)}" data-toggle-cat-next="${live ? 'false' : 'true'}" data-toggle-cat-clear-validity="${expired ? 'true' : 'false'}" aria-label="${toggleLabel} catalogo ${escapeHtml(cat.title)}">${toggleLabel}</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-edit-cat="${escapeHtml(cat.id)}">Editar</button>
                  <button type="button" class="btn btn-danger btn-sm" data-del-cat="${escapeHtml(cat.id)}">Excluir</button>
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `;

  main.innerHTML = `
    <div class="page-header">
      <div class="page-title-group">
        <h1>Gestao de Catalogos</h1>
        <p>Gerencie fotos dos produtos, monte vitrines tematicas e exporte o catalogo em tempo real (exclusivo Admin).</p>
      </div>
      <div class="page-actions">
        <button type="button" id="btn-export-all-pdf" class="btn btn-secondary">Exportar Todos (PDF)</button>
        <button type="button" id="btn-export-all-csv" class="btn btn-outline">Exportar CSV</button>
        <button type="button" id="btn-new-catalog" class="btn btn-primary">+ Novo Catalogo</button>
      </div>
    </div>

    ${filterHtml}
    ${listHtml}
  `;

  qsa('[data-cat-status-filter]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.catalogStatusFilter = btn.getAttribute('data-cat-status-filter') || 'todos';
      paintCatalogsView();
    });
  });

  qsa('[data-toggle-cat]', main).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-toggle-cat');
      const next = btn.getAttribute('data-toggle-cat-next') === 'true';
      const clearValidity = next && btn.getAttribute('data-toggle-cat-clear-validity') === 'true';
      btn.disabled = true;
      try {
        // Catalogo vencido so volta a vitrine removendo a data de validade (ou editando-a no formulario)
        const payload = clearValidity ? { is_published: true, valid_until: null } : { is_published: next };
        await api.updateCatalog(id, payload);
        const cat = state.catalogs.find((x) => String(x.id) === String(id));
        if (cat) {
          cat.is_published = next;
          if (clearValidity) {
            cat.valid_until = null;
            cat.is_expired = false;
          }
        }
        showToast(
          clearValidity
            ? 'Catalogo reativado sem data de validade. Edite o catalogo para definir uma nova data.'
            : next
            ? 'Catalogo ativado: visivel na Vitrine Publica.'
            : 'Catalogo desativado: oculto da Vitrine Publica.',
          'success'
        );
        paintCatalogsView();
      } catch (err) {
        showToast(`Erro ao alterar status do catalogo: ${err.message}`, 'error');
        btn.disabled = false;
      }
    });
  });

  qs('#btn-export-all-pdf', main)?.addEventListener('click', () => {
    triggerAdminCatalogExport({ catalogId: null, format: 'html', slugName: 'catalogo-completo-doce-luz' });
  });

  qs('#btn-export-all-csv', main)?.addEventListener('click', () => {
    triggerAdminCatalogExport({ catalogId: null, format: 'csv', slugName: 'catalogo-completo-doce-luz' });
  });

  qs('#btn-new-catalog', main)?.addEventListener('click', () => {
    openCatalogModal(null);
  });

  qsa('[data-export-cat-pdf]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-export-cat-pdf');
      const slug = btn.getAttribute('data-export-cat-slug') || 'catalogo-doce-luz';
      triggerAdminCatalogExport({ catalogId: id, format: 'html', slugName: slug });
    });
  });

  qsa('[data-cat-images]', main).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-cat-images');
      btn.disabled = true;
      try {
        const detail = await api.getCatalog(id);
        const fullCat = unwrapEntity(detail, ['catalog']) || {};
        if (Array.isArray(detail?.items) && !Array.isArray(fullCat.items)) {
          fullCat.items = detail.items;
        }
        openCatalogImagesModal(fullCat);
      } catch (err) {
        showToast(`Erro ao carregar imagens do catalogo: ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });

  qsa('[data-copy-cat-link]', main).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const slug = btn.getAttribute('data-copy-cat-link');
      const fullUrl = `${window.location.origin}/#vitrine/${encodeURIComponent(slug)}`;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(fullUrl);
        }
        showToast(`Link copiado: ${fullUrl}`, 'success');
      } catch {
        showToast(`Link publico: ${fullUrl}`, 'info');
      }
    });
  });

  qsa('[data-send-cat-wa]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-send-cat-wa');
      const cat = state.catalogs.find((x) => String(x.id) === String(id));
      if (cat) openCatalogWhatsAppModal(cat);
    });
  });

  qsa('[data-edit-cat]', main).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-edit-cat');
      btn.disabled = true;
      try {
        const detail = await api.getCatalog(id);
        const fullCat = unwrapEntity(detail, ['catalog']) || {};
        if (Array.isArray(detail?.items) && !Array.isArray(fullCat.items)) {
          fullCat.items = detail.items;
        }
        openCatalogModal(fullCat);
      } catch (err) {
        showToast(`Erro ao carregar catalogo: ${err.message}`, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  });

  qsa('[data-del-cat]', main).forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-del-cat');
      const cat = state.catalogs.find((x) => String(x.id) === String(id));
      openConfirmDeleteModal({
        title: 'Excluir Catalogo',
        description: `Deseja realmente excluir o catalogo "${cat?.title || id}"?`,
        onConfirm: async () => {
          await api.deleteCatalog(id);
          showToast('Catalogo excluido com sucesso.', 'success');
          renderCatalogsView();
        },
      });
    });
  });
}

async function openCatalogWhatsAppModal(cat) {
  let customers = Array.isArray(state.customers) ? state.customers : [];
  if (customers.length === 0) {
    try {
      customers = unwrapList(await api.getCustomers(), ['customers']);
      state.customers = customers;
    } catch {
      customers = [];
    }
  }
  const withPhone = customers.filter((c) => c.is_active !== false && c.phone);
  const url = `${window.location.origin}/#vitrine/${encodeURIComponent(cat.slug)}`;

  const html = `
    <div class="form-grid">
      <div>
        <label for="cat-wa-customer">Cliente</label>
        <select id="cat-wa-customer">
          <option value="">Digitar telefone manualmente</option>
          ${withPhone
            .map((c, i) => `<option value="${i}">${escapeHtml(c.name)} - ${escapeHtml(c.phone)}</option>`)
            .join('')}
        </select>
      </div>
      <div>
        <label for="cat-wa-phone">Telefone (com DDD)</label>
        <input type="tel" id="cat-wa-phone" inputmode="tel" placeholder="(49) 99999-9999" autocomplete="off">
      </div>
      <p id="cat-wa-hint" class="text-muted-sm" style="margin:0;"></p>
      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-close-modal>Fechar</button>
        <span id="cat-wa-slot"></span>
      </div>
    </div>
  `;

  openModal(`Enviar catalogo - ${cat.title}`, html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
    const select = qs('#cat-wa-customer', container);
    const phoneInput = qs('#cat-wa-phone', container);
    const slot = qs('#cat-wa-slot', container);
    const hint = qs('#cat-wa-hint', container);

    function refresh() {
      const idx = select.value === '' ? -1 : Number(select.value);
      const selected = idx >= 0 ? withPhone[idx] : null;
      const message = mensagemCatalogo({ nomeCliente: selected?.name || '', titulo: cat.title, url });
      slot.innerHTML = renderWaButton({
        phone: phoneInput.value,
        message,
        label: 'Enviar por WhatsApp',
        extraClass: 'btn-primary',
      });
      const ok = Boolean(normalizeBrPhoneForWa(phoneInput.value));
      hint.textContent = ok ? '' : 'Informe um telefone valido com DDD para habilitar o envio.';
    }

    select.addEventListener('change', () => {
      const idx = select.value === '' ? -1 : Number(select.value);
      phoneInput.value = idx >= 0 ? withPhone[idx].phone || '' : '';
      refresh();
    });
    phoneInput.addEventListener('input', refresh);
    refresh();
  });
}

function openCatalogModal(catalog = null) {
  const isEdit = Boolean(catalog?.id);
  const existingItems = new Map();
  if (Array.isArray(catalog?.items)) {
    for (const item of catalog.items) {
      const pid = String(item.product_id || item.id);
      existingItems.set(pid, {
        custom_price:
          item.custom_price !== null && item.custom_price !== undefined
            ? String(item.custom_price)
            : '',
        featured: Boolean(item.featured),
      });
    }
  }

  const activeProducts = state.products.filter(
    (p) => p.is_active !== false || existingItems.has(String(p.id)),
  );

  const selectorRowsHtml =
    activeProducts.length === 0
      ? `<div style="padding:1rem;color:var(--text-muted);font-size:0.88rem;">Nenhum produto cadastrado. Cadastre produtos na aba Produtos primeiro.</div>`
      : activeProducts
          .map((p) => {
            const pid = String(p.id);
            const saved = existingItems.get(pid);
            const checked = Boolean(saved);
            const imgUrl = p.image_url || '';
            return `
              <div class="catalog-selector-item-rich" data-cat-prod-row="${escapeHtml(pid)}">
                <div class="catalog-row-top">
                  <div class="catalog-row-thumb" data-cat-thumb="${escapeHtml(pid)}">
                    ${imgUrl ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(p.name)}">` : PRODUCT_FALLBACK_SVG}
                  </div>
                  <label class="checkbox-row" style="min-height:36px;flex:1;">
                    <input type="checkbox" data-cat-include="${escapeHtml(pid)}" ${checked ? 'checked' : ''}>
                    <span>
                      <strong>${escapeHtml(p.name)}</strong>
                      <small style="display:block;color:var(--text-muted);">${escapeHtml(p.category || 'Artesanal')} | Padrao: ${escapeHtml(formatCurrency(p.sale_price))} / ${escapeHtml(p.unit || 'UN')}</small>
                    </span>
                  </label>
                  <label class="checkbox-row" style="min-height:36px;">
                    <input type="checkbox" data-cat-featured="${escapeHtml(pid)}" ${saved?.featured ? 'checked' : ''}>
                    <span>Destaque</span>
                  </label>
                </div>

                <div class="catalog-row-fields">
                  <div>
                    <label class="text-muted-sm" for="cat-price-${escapeHtml(pid)}">Preco no catalogo (R$)</label>
                    <input type="number" id="cat-price-${escapeHtml(pid)}" step="0.01" min="0" data-cat-price="${escapeHtml(pid)}" placeholder="Padrao: ${escapeHtml(String(p.sale_price))}" value="${escapeHtml(saved?.custom_price || '')}" aria-label="Preco de ${escapeHtml(p.name)}">
                  </div>
                  <div>
                    <label class="text-muted-sm" for="cat-img-url-${escapeHtml(pid)}">Imagem do produto</label>
                    <div class="catalog-row-img-controls">
                      <label class="btn btn-outline btn-sm" style="cursor:pointer;white-space:nowrap;">
                        <span>${imgUrl ? 'Trocar Foto' : 'Adicionar Foto'}</span>
                        <input type="file" accept="image/jpeg,image/png,image/webp" data-cat-row-file="${escapeHtml(pid)}" class="hidden">
                      </label>
                      <input type="text" id="cat-img-url-${escapeHtml(pid)}" maxlength="500" data-cat-img-url="${escapeHtml(pid)}" value="${escapeHtml(imgUrl)}" placeholder="URL ou envie foto">
                      <button type="button" class="btn btn-ghost btn-sm" data-cat-img-clear="${escapeHtml(pid)}" title="Remover imagem">Limpar</button>
                    </div>
                  </div>
                </div>

                <div>
                  <label class="text-muted-sm" for="cat-desc-${escapeHtml(pid)}">Descricao do produto (exibida na vitrine e no PDF)</label>
                  <textarea id="cat-desc-${escapeHtml(pid)}" rows="2" maxlength="1000" data-cat-prod-desc="${escapeHtml(pid)}" placeholder="Descreva aroma, tamanho, observacao de quantidade...">${escapeHtml(p.description || '')}</textarea>
                </div>
              </div>
            `;
          })
          .join('');

  const validDate = catalog?.valid_until ? String(catalog.valid_until).slice(0, 10) : '';

  const html = `
    <form id="modal-catalog-form" class="form-grid">
      <div id="cat-form-error" class="alert-banner alert-error hidden"></div>

      <div class="form-row-2">
        <div>
          <label for="cat-title">Titulo do Catalogo</label>
          <input type="text" id="cat-title" required maxlength="160" value="${escapeHtml(catalog?.title || '')}" placeholder="Ex: Colecao Inverno Aconchegante" autofocus>
        </div>
        <div>
          <label for="cat-slug">Slug da URL Publica</label>
          <input type="text" id="cat-slug" required maxlength="120" value="${escapeHtml(catalog?.slug || '')}" placeholder="colecao-inverno-aconchegante">
        </div>
      </div>

      <div>
        <label for="cat-desc">Apresentacao do Catalogo</label>
        <textarea id="cat-desc" rows="2" placeholder="Mensagem de boas-vindas para os clientes na vitrine...">${escapeHtml(catalog?.description || '')}</textarea>
      </div>

      <div class="form-row-2">
        <div>
          <label for="cat-accent">Cor de Destaque da Vitrine</label>
          <select id="cat-accent">
            <option value="#B45309" ${safeHexAccent(catalog?.theme_accent) === '#B45309' ? 'selected' : ''}>Ambar Dourado Doce Luz (#B45309)</option>
            <option value="#92400E" ${safeHexAccent(catalog?.theme_accent) === '#92400E' ? 'selected' : ''}>Caramelo Tostado (#92400E)</option>
            <option value="#15803D" ${safeHexAccent(catalog?.theme_accent) === '#15803D' ? 'selected' : ''}>Verde Botanico (#15803D)</option>
            <option value="#9F1239" ${safeHexAccent(catalog?.theme_accent) === '#9F1239' ? 'selected' : ''}>Framboesa Especial (#9F1239)</option>
            <option value="#1E3A8A" ${safeHexAccent(catalog?.theme_accent) === '#1E3A8A' ? 'selected' : ''}>Azul Noite Sereno (#1E3A8A)</option>
          </select>
        </div>
        <div>
          <label for="cat-valid">Valido Ate (Opcional)</label>
          <input type="date" id="cat-valid" value="${escapeHtml(validDate)}">
        </div>
      </div>

      <label class="checkbox-row">
        <input type="checkbox" id="cat-published" ${catalog?.is_published !== false ? 'checked' : ''}>
        <span>Catalogo ativo (visivel na Vitrine Publica #vitrine)</span>
      </label>

      <div>
        <span class="field-label">Produtos deste Catalogo (selecione itens, imagem, preco, descricao e destaque)</span>
        <div class="catalog-selector-list">
          ${selectorRowsHtml}
        </div>
      </div>

      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
        <button type="submit" id="btn-save-cat" class="btn btn-primary">
          ${isEdit ? 'Salvar Catalogo' : 'Criar Catalogo'}
        </button>
      </div>
    </form>
  `;

  openModal(isEdit ? 'Editar Catalogo Digital' : 'Novo Catalogo Digital', html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
    const titleInp = qs('#cat-title', container);
    const slugInp = qs('#cat-slug', container);
    let slugManuallyEdited = isEdit;

    slugInp?.addEventListener('input', () => {
      slugManuallyEdited = true;
    });

    titleInp?.addEventListener('input', () => {
      if (!slugManuallyEdited && slugInp) {
        slugInp.value = slugifyCatalog(titleInp.value);
      }
    });

    function syncRowThumb(pid, url) {
      const thumb = qs(`[data-cat-thumb="${CSS.escape(pid)}"]`, container);
      if (!thumb) return;
      thumb.innerHTML = url
        ? `<img src="${escapeHtml(url)}" alt="Preview">`
        : PRODUCT_FALLBACK_SVG;
    }

    qsa('[data-cat-row-file]', container).forEach((fileInp) => {
      fileInp.addEventListener('change', async () => {
        const pid = fileInp.getAttribute('data-cat-row-file');
        const file = fileInp.files?.[0];
        if (!file || !pid) return;
        try {
          showToast('Otimizando imagem do produto em alta qualidade...', 'info');
          const prepared = await prepareHighQualityUpload(file);
          const res = await api.uploadProductImage(prepared.file);
          const urlInp = qs(`[data-cat-img-url="${CSS.escape(pid)}"]`, container);
          if (urlInp) urlInp.value = res.image_url;
          syncRowThumb(pid, res.image_url);
          const includeEl = qs(`[data-cat-include="${CSS.escape(pid)}"]`, container);
          if (includeEl && !includeEl.checked) includeEl.checked = true;
          showToast(
            prepared.lowResWarning
              ? 'Imagem carregada (resolucao baixa <500px). Clique em Salvar Catalogo.'
              : `Imagem carregada (${prepared.summary})! Clique em Salvar Catalogo para confirmar.`,
            'success',
          );
        } catch (err) {
          showToast(`Falha no upload: ${err.message}`, 'error');
        }
      });
    });

    qsa('[data-cat-img-url]', container).forEach((urlInp) => {
      urlInp.addEventListener('input', () => {
        const pid = urlInp.getAttribute('data-cat-img-url');
        if (pid) syncRowThumb(pid, urlInp.value.trim());
      });
    });

    qsa('[data-cat-img-clear]', container).forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.getAttribute('data-cat-img-clear');
        if (!pid) return;
        const urlInp = qs(`[data-cat-img-url="${CSS.escape(pid)}"]`, container);
        const fileInp = qs(`[data-cat-row-file="${CSS.escape(pid)}"]`, container);
        if (urlInp) urlInp.value = '';
        if (fileInp) fileInp.value = '';
        syncRowThumb(pid, '');
      });
    });

    qs('#modal-catalog-form', container)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const saveBtn = qs('#btn-save-cat', container);
      const errBox = qs('#cat-form-error', container);
      errBox?.classList.add('hidden');
      saveBtn.disabled = true;

      const selectedItems = [];
      const productUpdates = [];

      qsa('[data-cat-prod-row]', container).forEach((row) => {
        const pid = row.getAttribute('data-cat-prod-row');
        const includeEl = qs(`[data-cat-include="${CSS.escape(pid)}"]`, row);
        const newImgUrl = qs(`[data-cat-img-url="${CSS.escape(pid)}"]`, row)?.value.trim() || null;
        const newDesc = qs(`[data-cat-prod-desc="${CSS.escape(pid)}"]`, row)?.value.trim() || null;
        const orig = state.products.find((p) => String(p.id) === String(pid));

        if (orig) {
          const origImg = orig.image_url || null;
          const origDesc = orig.description || null;
          const patch = {};
          if (newImgUrl !== origImg) patch.image_url = newImgUrl;
          if (newDesc !== origDesc) patch.description = newDesc;
          if (Object.keys(patch).length > 0) {
            productUpdates.push({ pid, patch });
          }
        }

        if (includeEl?.checked) {
          const priceRaw = qs(`[data-cat-price="${CSS.escape(pid)}"]`, row)?.value.trim() || '';
          const feat = Boolean(qs(`[data-cat-featured="${CSS.escape(pid)}"]`, row)?.checked);
          selectedItems.push({
            product_id: pid,
            custom_price: priceRaw !== '' ? Number(priceRaw) : null,
            featured: feat,
            sort_order: selectedItems.length,
          });
        }
      });

      const payload = {
        title: titleInp.value.trim(),
        slug: slugifyCatalog(slugInp.value.trim() || titleInp.value.trim()),
        description: qs('#cat-desc', container).value.trim() || null,
        theme_accent: qs('#cat-accent', container).value,
        valid_until: qs('#cat-valid', container).value || null,
        is_published: Boolean(qs('#cat-published', container).checked),
        items: selectedItems,
      };

      try {
        for (const upd of productUpdates) {
          const res = await api.updateProduct(upd.pid, upd.patch);
          const updatedProd = res?.product;
          if (updatedProd) {
            const idx = state.products.findIndex((p) => String(p.id) === String(upd.pid));
            if (idx >= 0) state.products[idx] = updatedProd;
          }
        }

        if (isEdit) {
          await api.updateCatalog(catalog.id, payload);
          showToast('Catalogo e produtos atualizados com sucesso!', 'success');
        } else {
          await api.createCatalog(payload);
          showToast('Catalogo criado com sucesso!', 'success');
        }
        closeModal();
        renderCatalogsView();
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
        saveBtn.disabled = false;
      }
    });
  });
}

/* ==========================================================================
   Roteador Principal e Inicializacao Segura no Browser
   ========================================================================== */

async function handleRouteChange() {
  const hasToken = Boolean(getToken());
  const parsed = parseHashRoute(window.location.hash, hasToken);

  if (!PUBLIC_VIEWS.has(parsed.view) && !hasToken) {
    state.currentView = 'login';
    state.currentSlug = '';
    syncShellChrome();
    renderLoginView();
    return;
  }

  if (parsed.view === 'login' && hasToken) {
    navigateTo(`#${getDefaultAdminView(state.admin)}`);
    return;
  }

  if (!PUBLIC_VIEWS.has(parsed.view) && hasToken) {
    const allowedViews = getAllowedViews(state.admin);
    if (allowedViews !== null && !allowedViews.includes(parsed.view)) {
      showToast('Seu perfil nao tem acesso a esta tela.', 'error');
      navigateTo(`#${getDefaultAdminView(state.admin)}`);
      return;
    }
  }

  state.currentView = parsed.view;
  state.currentSlug = parsed.slug;
  syncShellChrome();

  switch (parsed.view) {
    case 'vitrine':
      await renderVitrineView(parsed.slug);
      break;
    case 'contato':
      renderContactView(getStoreViewCtx());
      break;
    case 'conta':
      await renderAccountView(getStoreViewCtx());
      break;
    case 'meus-pedidos':
      await renderMyOrdersView(getStoreViewCtx());
      break;
    case 'pedido':
      await renderOrderDetailView(getStoreViewCtx(), parsed.slug);
      break;
    case 'login':
      renderLoginView();
      break;
    case 'hoje':
      await renderTodayView(getStoreViewCtx());
      break;
    case 'redefinir-senha':
      renderResetPasswordView();
      break;
    case 'painel':
      await renderDashboardView();
      break;
    case 'financeiro':
      await renderFinancialView();
      break;
    case 'produtos':
      await renderProductsView();
      break;
    case 'clientes':
      await renderCustomersView();
      break;
    case 'catalogos':
      await renderCatalogsView();
      break;
    case 'pedidos-online':
      await renderAdminStoreOrdersView(getStoreViewCtx());
      break;
    case 'estoque':
      await renderStockView(getStoreViewCtx());
      break;
    case 'whatsapp':
      await renderWhatsAppView(getStoreViewCtx());
      break;
    case 'usuarios':
      await renderAdminUsersView(getStoreViewCtx());
      break;
    default:
      await renderVitrineView('');
  }
}

export async function initApp() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  state.admin = getStoredAdmin();
  state.customer = getStoredCustomer();

  /* Fallback progressivo para clique externo em <dialog closedby="any"> */
  const dialog = qs('#app-modal');
  if (dialog && typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (ev, dlg) => {
      const rect = dlg.getBoundingClientRect();
      return (
        ev.clientX < rect.left ||
        ev.clientX > rect.right ||
        ev.clientY < rect.top ||
        ev.clientY > rect.bottom
      );
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (ev) => {
      pressedOutside = isOutside(ev, dialog);
    });
    dialog.addEventListener('pointerup', (ev) => {
      if (pressedOutside && isOutside(ev, dialog)) {
        closeModal();
      }
    });
  }

  qs('#btn-modal-close')?.addEventListener('click', closeModal);

  const handleLogout = async () => {
    await api.logout();
    state.admin = null;
    closeModal();
    showToast('Sessao administrativa encerrada.', 'info');
    navigateTo('#login');
  };

  qs('#btn-sidebar-logout')?.addEventListener('click', handleLogout);
  qs('#btn-topbar-logout')?.addEventListener('click', handleLogout);

  onUnauthorized(() => {
    state.admin = null;
    clearSession();
    closeModal();
    if (state.currentView !== 'vitrine' && state.currentView !== 'login') {
      showToast('Sua sessao expirou. Realize login novamente.', 'error');
      navigateTo('#login');
    }
  });

  if (getToken()) {
    try {
      const me = await api.getMe();
      if (me?.admin) {
        state.admin = me.admin;
      }
    } catch {
      // Caso 401 ocorra, onUnauthorized ja limpa a sessao automaticamente
    }
  }

  window.addEventListener('hashchange', handleRouteChange);
  await handleRouteChange();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  initApp();
}
