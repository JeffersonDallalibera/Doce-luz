/**
 * Views da Loja Online (Conta do Cliente, Checkout, Meus Pedidos, Pagamento)
 * e Tela Administrativa de Validacao de Pedidos Online (#pedidos-online).
 */

import {
  api,
  clearCustomerSession,
  getCustomerToken,
  getStoredCustomer,
} from './api.mjs';
import {
  FULFILLMENT_STATUSES,
  STORE_DELIVERY_METHODS,
  STORE_PAYMENT_METHODS,
  buildSimulatedBoletoLine,
  buildSimulatedPixCode,
  cartToOrderItems,
  computeCartSummary,
  formatCardExpiryInput,
  formatCardNumberInput,
  formatDeliveryLabel,
  formatFulfillmentLabel,
  formatOrderStatusLabel,
  formatPaymentStatusLabel,
  orderStatusBadgeClass,
  parseResetTokenFromHash,
} from './store-helpers.mjs';
import {
  escapeHtml,
  formatCurrency,
  formatDateBR,
  formatPaymentMethodLabel,
} from './formatters.mjs';
import {
  mensagemCobranca,
  mensagemConfirmacaoPedido,
  mensagemPedidoPronto,
  renderWaButton,
} from './whatsapp-links.mjs';

function formatDateTimeShort(iso) {
  if (!iso) return '-';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return formatDateBR(iso);
  }
}

/* ==========================================================================
   Checkout do Carrinho (Modal)
   ========================================================================== */

export function openCheckoutModal(ctx, catalog) {
  const { state, qs, openModal, closeModal, showToast, navigateTo, persistCart } = ctx;
  const summary = computeCartSummary(catalog.items, state.vitrineCart);
  if (summary.count <= 0) {
    showToast('Seu carrinho esta vazio. Adicione produtos antes de finalizar.', 'info');
    return;
  }

  const customer = state.customer || getStoredCustomer() || {};
  const defaultAddress = [customer.address, customer.city, customer.state]
    .filter(Boolean)
    .join(', ');

  const linesHtml = summary.lines
    .map(
      (line) => `
      <div class="checkout-line">
        <div>
          <strong>${escapeHtml(line.name)}</strong>
          <div class="text-muted-sm">${escapeHtml(String(line.quantity))}x ${escapeHtml(formatCurrency(line.unit_price))} (${escapeHtml(line.unit)})</div>
        </div>
        <strong>${escapeHtml(formatCurrency(line.line_total))}</strong>
      </div>
    `
    )
    .join('');

  const html = `
    <form id="modal-checkout-form" class="form-grid">
      <div id="checkout-error" class="alert-banner alert-error hidden"></div>

      <div class="card" style="background:var(--bg-subtle);padding:0.85rem;">
        <div style="font-size:0.82rem;color:var(--text-muted);margin-bottom:0.45rem;">
          Catalogo: <strong>${escapeHtml(catalog.title)}</strong>
        </div>
        <div class="checkout-lines">${linesHtml}</div>
        <div class="checkout-total-row">
          <span>Total do Pedido (${summary.count} item(ns))</span>
          <strong>${escapeHtml(formatCurrency(summary.total))}</strong>
        </div>
      </div>

      <div class="form-row-2">
        <div>
          <label for="chk-delivery">Recebimento</label>
          <select id="chk-delivery">
            ${STORE_DELIVERY_METHODS.map(
              (m) => `<option value="${escapeHtml(m)}">${escapeHtml(formatDeliveryLabel(m))}</option>`
            ).join('')}
          </select>
        </div>
        <div>
          <label for="chk-payment">Forma de Pagamento</label>
          <select id="chk-payment">
            ${STORE_PAYMENT_METHODS.map(
              (m) => `<option value="${escapeHtml(m)}">${escapeHtml(formatPaymentMethodLabel(m))}</option>`
            ).join('')}
          </select>
        </div>
      </div>

      <div id="chk-address-wrap" class="hidden">
        <label for="chk-address">Endereco completo para entrega</label>
        <input type="text" id="chk-address" maxlength="255" value="${escapeHtml(defaultAddress)}" placeholder="Rua, numero, bairro, cidade - UF">
      </div>

      <div>
        <label for="chk-notes">Observacoes (cores, aromas, cartao personalizado)</label>
        <textarea id="chk-notes" rows="2" maxlength="1000" placeholder="Ex: Velas na cor branca com aroma de lavanda..."></textarea>
      </div>

      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-close-modal>Voltar ao Carrinho</button>
        <button type="submit" id="btn-submit-checkout" class="btn btn-primary">Confirmar Pedido</button>
      </div>
    </form>
  `;

  openModal('Finalizar Pedido', html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
    const deliverySel = qs('#chk-delivery', container);
    const addrWrap = qs('#chk-address-wrap', container);
    const addrInput = qs('#chk-address', container);

    const syncDelivery = () => {
      const isDelivery = deliverySel?.value === 'ENTREGA';
      addrWrap?.classList.toggle('hidden', !isDelivery);
      if (addrInput) addrInput.required = isDelivery;
    };
    deliverySel?.addEventListener('change', syncDelivery);
    syncDelivery();

    qs('#modal-checkout-form', container)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = qs('#checkout-error', container);
      const submitBtn = qs('#btn-submit-checkout', container);
      errBox?.classList.add('hidden');
      submitBtn.disabled = true;

      const payload = {
        catalog_slug: catalog.slug,
        delivery_method: deliverySel.value,
        delivery_address: deliverySel.value === 'ENTREGA' ? addrInput.value.trim() : null,
        payment_method: qs('#chk-payment', container).value,
        notes: qs('#chk-notes', container).value.trim() || null,
        items: cartToOrderItems(state.vitrineCart),
      };

      try {
        const res = await api.createStoreOrder(payload);
        const order = res?.order;
        state.vitrineCart.clear();
        persistCart();
        closeModal();
        showToast(`Pedido ${order?.order_number || ''} criado com sucesso!`, 'success');
        if (order?.id) {
          navigateTo(`#pedido/${encodeURIComponent(order.id)}`);
        } else {
          navigateTo('#meus-pedidos');
        }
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
   Conta do Cliente: Entrar, Criar Conta e Recuperar Senha (#conta)
   ========================================================================== */

export async function renderAccountView(ctx) {
  const { state, qs, showToast, navigateTo, syncShellChrome } = ctx;
  const main = qs('#main-view');
  if (!main) return;

  const resetToken = parseResetTokenFromHash(window.location.hash);

  if (getCustomerToken() && !resetToken) {
    if (state.pendingCheckout && state.vitrineCart.size > 0) {
      const slug = state.vitrineCartSlug || state.vitrineActiveCatalog?.slug || '';
      navigateTo(slug ? `#vitrine/${encodeURIComponent(slug)}` : '#vitrine');
      return;
    }
    navigateTo('#meus-pedidos');
    return;
  }

  let activeTab = resetToken ? 'reset' : state.pendingCheckout ? 'register' : 'login';

  function paint() {
    const noticeHtml = state.pendingCheckout
      ? `<div class="alert-banner" style="background:rgba(180,83,9,0.09);border-color:rgba(180,83,9,0.28);color:var(--text-primary);">
          [INFO] Entre ou crie sua conta abaixo para concluir o pedido do seu carrinho.
         </div>`
      : '';

    const loginFormHtml = `
      <form id="store-login-form" class="form-grid">
        <div id="store-auth-error" class="alert-banner alert-error hidden"></div>
        <div>
          <label for="st-login-email">E-mail</label>
          <input type="email" id="st-login-email" required autocomplete="email" placeholder="seuemail@exemplo.com">
        </div>
        <div>
          <label for="st-login-pass">Senha</label>
          <input type="password" id="st-login-pass" required autocomplete="current-password" placeholder="Sua senha">
        </div>
        <button type="submit" id="btn-store-login" class="btn btn-primary btn-block">Entrar na Minha Conta</button>
        <div style="text-align:center;">
          <button type="button" id="btn-goto-forgot" class="btn btn-ghost btn-sm">Esqueci minha senha</button>
        </div>
      </form>
    `;

    const registerFormHtml = `
      <form id="store-register-form" class="form-grid">
        <div id="store-auth-error" class="alert-banner alert-error hidden"></div>
        <div>
          <label for="st-reg-name">Nome completo</label>
          <input type="text" id="st-reg-name" required minlength="2" maxlength="160" placeholder="Ex: Maria Silva">
        </div>
        <div class="form-row-2">
          <div>
            <label for="st-reg-email">E-mail</label>
            <input type="email" id="st-reg-email" required autocomplete="email" placeholder="seuemail@exemplo.com">
          </div>
          <div>
            <label for="st-reg-phone">WhatsApp / Telefone</label>
            <input type="tel" id="st-reg-phone" required maxlength="30" placeholder="(49) 99999-9999">
          </div>
        </div>
        <div>
          <label for="st-reg-pass">Senha (minimo 8 caracteres com letras e numeros)</label>
          <input type="password" id="st-reg-pass" required minlength="8" autocomplete="new-password" placeholder="Ex: DoceLuz2026">
        </div>
        <div class="form-row-2">
          <div>
            <label for="st-reg-city">Cidade (opcional)</label>
            <input type="text" id="st-reg-city" maxlength="100" placeholder="Sua cidade">
          </div>
          <div>
            <label for="st-reg-state">UF (opcional)</label>
            <input type="text" id="st-reg-state" maxlength="2" placeholder="SC">
          </div>
        </div>
        <div>
          <label for="st-reg-address">Endereco (opcional)</label>
          <input type="text" id="st-reg-address" maxlength="255" placeholder="Rua, numero e bairro">
        </div>
        <label class="checkbox-row">
          <input type="checkbox" id="st-reg-terms" required>
          <span>Li e aceito os Termos de Uso e a Politica de Privacidade (LGPD) da Doce Luz.</span>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" id="st-reg-marketing">
          <span>Desejo receber novidades e colecoes sazonais por e-mail (opcional).</span>
        </label>
        <button type="submit" id="btn-store-register" class="btn btn-primary btn-block">Criar Conta e Continuar</button>
      </form>
    `;

    const forgotFormHtml = `
      <form id="store-forgot-form" class="form-grid">
        <div id="store-auth-error" class="alert-banner alert-error hidden"></div>
        <div id="store-auth-ok" class="alert-banner hidden" style="background:rgba(21,128,61,0.1);border-color:rgba(21,128,61,0.3);color:var(--color-income);"></div>
        <p style="margin:0;font-size:0.9rem;color:var(--text-secondary);">
          Informe seu e-mail cadastrado para receber o link de redefinicao de senha.
        </p>
        <div>
          <label for="st-forgot-email">E-mail</label>
          <input type="email" id="st-forgot-email" required placeholder="seuemail@exemplo.com">
        </div>
        <button type="submit" id="btn-store-forgot" class="btn btn-primary btn-block">Enviar Link de Recuperacao</button>
      </form>
    `;

    const resetFormHtml = `
      <form id="store-reset-form" class="form-grid">
        <div id="store-auth-error" class="alert-banner alert-error hidden"></div>
        <p style="margin:0;font-size:0.9rem;color:var(--text-secondary);">
          Defina uma nova senha forte (minimo 8 caracteres com letras e numeros).
        </p>
        <div>
          <label for="st-reset-pass">Nova senha</label>
          <input type="password" id="st-reset-pass" required minlength="8" autocomplete="new-password">
        </div>
        <button type="submit" id="btn-store-reset" class="btn btn-primary btn-block">Redefinir Senha</button>
      </form>
    `;

    main.innerHTML = `
      <div class="store-auth-wrap">
        <div class="page-header" style="margin-bottom:1rem;">
          <div class="page-title-group">
            <h1>Minha Conta Doce Luz</h1>
            <p>Acesse sua conta ou cadastre-se para finalizar pedidos e acompanhar suas encomendas.</p>
          </div>
          <div class="page-actions">
            <a href="#vitrine" class="btn btn-outline btn-sm">Voltar a Vitrine</a>
          </div>
        </div>

        ${noticeHtml}

        <div class="card">
          ${
            activeTab !== 'reset'
              ? `<div class="tab-bar" style="margin-bottom:1.1rem;">
                  <button type="button" class="tab-chip ${activeTab === 'login' ? 'active' : ''}" data-auth-tab="login">Ja tenho conta</button>
                  <button type="button" class="tab-chip ${activeTab === 'register' ? 'active' : ''}" data-auth-tab="register">Criar conta</button>
                  <button type="button" class="tab-chip ${activeTab === 'forgot' ? 'active' : ''}" data-auth-tab="forgot">Recuperar senha</button>
                </div>`
              : ''
          }
          ${
            activeTab === 'register'
              ? registerFormHtml
              : activeTab === 'forgot'
                ? forgotFormHtml
                : activeTab === 'reset'
                  ? resetFormHtml
                  : loginFormHtml
          }
        </div>
      </div>
    `;

    ctx.qsa('[data-auth-tab]', main).forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.getAttribute('data-auth-tab');
        paint();
      });
    });

    qs('#btn-goto-forgot', main)?.addEventListener('click', () => {
      activeTab = 'forgot';
      paint();
    });

    const afterAuthSuccess = (customer) => {
      state.customer = customer;
      syncShellChrome();
      if (state.pendingCheckout && state.vitrineCart.size > 0) {
        const slug = state.vitrineCartSlug || state.vitrineActiveCatalog?.slug || '';
        navigateTo(slug ? `#vitrine/${encodeURIComponent(slug)}` : '#vitrine');
      } else {
        navigateTo('#meus-pedidos');
      }
    };

    qs('#store-login-form', main)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = qs('#store-auth-error', main);
      const btn = qs('#btn-store-login', main);
      errBox?.classList.add('hidden');
      btn.disabled = true;
      try {
        const res = await api.storeLogin({
          email: qs('#st-login-email', main).value.trim(),
          password: qs('#st-login-pass', main).value,
        });
        showToast(`Bem-vindo(a), ${res.customer?.name || 'Cliente'}!`, 'success');
        afterAuthSuccess(res.customer);
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
        btn.disabled = false;
      }
    });

    qs('#store-register-form', main)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = qs('#store-auth-error', main);
      const btn = qs('#btn-store-register', main);
      errBox?.classList.add('hidden');
      btn.disabled = true;
      try {
        const res = await api.storeRegister({
          name: qs('#st-reg-name', main).value.trim(),
          email: qs('#st-reg-email', main).value.trim(),
          phone: qs('#st-reg-phone', main).value.trim(),
          password: qs('#st-reg-pass', main).value,
          city: qs('#st-reg-city', main).value.trim() || null,
          state: qs('#st-reg-state', main).value.trim().toUpperCase() || null,
          address: qs('#st-reg-address', main).value.trim() || null,
          accept_terms: Boolean(qs('#st-reg-terms', main).checked),
          accept_marketing: Boolean(qs('#st-reg-marketing', main).checked),
        });
        showToast('Conta criada com sucesso!', 'success');
        afterAuthSuccess(res.customer);
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
        btn.disabled = false;
      }
    });

    qs('#store-forgot-form', main)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = qs('#store-auth-error', main);
      const okBox = qs('#store-auth-ok', main);
      const btn = qs('#btn-store-forgot', main);
      errBox?.classList.add('hidden');
      okBox?.classList.add('hidden');
      btn.disabled = true;
      try {
        const res = await api.storeForgotPassword(qs('#st-forgot-email', main).value.trim());
        if (okBox) {
          okBox.textContent = `[OK] ${res.message || 'Solicitacao enviada.'}`;
          okBox.classList.remove('hidden');
        }
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
      } finally {
        btn.disabled = false;
      }
    });

    qs('#store-reset-form', main)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = qs('#store-auth-error', main);
      const btn = qs('#btn-store-reset', main);
      errBox?.classList.add('hidden');
      btn.disabled = true;
      try {
        const res = await api.storeResetPassword({
          token: resetToken,
          password: qs('#st-reset-pass', main).value,
        });
        showToast('Senha redefinida com sucesso!', 'success');
        afterAuthSuccess(res.customer);
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
        btn.disabled = false;
      }
    });
  }

  paint();
}

/* ==========================================================================
   Meus Pedidos e Privacidade LGPD (#meus-pedidos)
   ========================================================================== */

export async function renderMyOrdersView(ctx) {
  const { state, qs, showToast, navigateTo, openModal, closeModal, syncShellChrome } = ctx;
  const main = qs('#main-view');
  if (!main) return;

  if (!getCustomerToken()) {
    navigateTo('#conta');
    return;
  }

  main.innerHTML = `<div class="card"><p>[INFO] Carregando seus pedidos...</p></div>`;

  try {
    const [meRes, ordersRes] = await Promise.all([api.storeMe(), api.getStoreOrders()]);
    state.customer = meRes?.customer || getStoredCustomer();
    state.storeOrders = Array.isArray(ordersRes?.orders) ? ordersRes.orders : [];
    syncShellChrome();
  } catch (err) {
    if (err.status === 401) {
      state.customer = null;
      clearCustomerSession();
      syncShellChrome();
      navigateTo('#conta');
      return;
    }
    main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar pedidos: ${escapeHtml(err.message)}</div>`;
    return;
  }

  const c = state.customer || {};
  const ordersHtml =
    state.storeOrders.length === 0
      ? `<div class="empty-state">
          <p>Voce ainda nao realizou nenhum pedido na loja online.</p>
          <a href="#vitrine" class="btn btn-primary" style="margin-top:0.75rem;">Explorar Catalogo</a>
         </div>`
      : `<div class="orders-list">
          ${state.storeOrders
            .map(
              (o) => `
            <article class="card order-card">
              <div class="order-card-head">
                <div>
                  <strong>Pedido ${escapeHtml(o.order_number)}</strong>
                  <div class="text-muted-sm">${escapeHtml(formatDateTimeShort(o.created_at))} | ${escapeHtml(formatDeliveryLabel(o.delivery_method))}</div>
                </div>
                <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                  <span class="badge ${orderStatusBadgeClass(o.status)}">[${escapeHtml(formatOrderStatusLabel(o.status))}]</span>
                  <span class="badge badge-neutral">${escapeHtml(formatFulfillmentLabel(o.fulfillment_status))}</span>
                </div>
              </div>
              <div class="order-card-items">
                ${(o.items || [])
                  .map(
                    (it) =>
                      `<span>${escapeHtml(String(it.quantity))}x ${escapeHtml(it.product_name || it.name || 'Item')}</span>`
                  )
                  .join(' | ')}
              </div>
              <div class="order-card-foot">
                <strong class="vitrine-price" style="font-size:1.1rem;">${escapeHtml(formatCurrency(o.total_amount))}</strong>
                <a href="#pedido/${encodeURIComponent(o.id)}" class="btn ${o.status === 'PENDENTE' ? 'btn-primary' : 'btn-outline'} btn-sm">
                  ${o.status === 'PENDENTE' ? 'Pagar / Ver Pedido' : 'Ver Detalhes'}
                </a>
              </div>
            </article>
          `
            )
            .join('')}
        </div>`;

  main.innerHTML = `
    <div class="page-header">
      <div class="page-title-group">
        <h1>Meus Pedidos</h1>
        <p>Conta: ${escapeHtml(c.name || '')} (${escapeHtml(c.email || '')})</p>
      </div>
      <div class="page-actions">
        <a href="#vitrine" class="btn btn-outline btn-sm">Voltar ao Catalogo</a>
        <button type="button" id="btn-store-logout" class="btn btn-secondary btn-sm">Sair</button>
      </div>
    </div>

    ${ordersHtml}

    <div class="card" style="margin-top:1.25rem;">
      <h2 style="margin:0 0 0.5rem;font-size:1rem;">Privacidade e Dados (LGPD)</h2>
      <p style="margin:0 0 0.85rem;font-size:0.86rem;color:var(--text-secondary);">
        Voce pode baixar uma copia dos seus dados ou solicitar a exclusao definitiva da sua conta.
      </p>
      <div style="display:flex;gap:0.6rem;flex-wrap:wrap;">
        <button type="button" id="btn-lgpd-export" class="btn btn-secondary btn-sm">Exportar Meus Dados (JSON)</button>
        <button type="button" id="btn-lgpd-delete" class="btn btn-danger btn-sm">Excluir Minha Conta</button>
      </div>
    </div>
  `;

  qs('#btn-store-logout', main)?.addEventListener('click', () => {
    api.storeLogout();
    state.customer = null;
    syncShellChrome();
    showToast('Sessao encerrada.', 'info');
    navigateTo('#vitrine');
  });

  qs('#btn-lgpd-export', main)?.addEventListener('click', async () => {
    try {
      const res = await api.storeExportData();
      const blob = new Blob([JSON.stringify(res.export, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'meus-dados-doceluz.json';
      a.click();
      URL.revokeObjectURL(url);
      showToast('Copia dos seus dados baixada.', 'success');
    } catch (err) {
      showToast(`Erro ao exportar dados: ${err.message}`, 'error');
    }
  });

  qs('#btn-lgpd-delete', main)?.addEventListener('click', () => {
    const html = `
      <form id="modal-delete-account-form" class="form-grid">
        <div id="del-acc-error" class="alert-banner alert-error hidden"></div>
        <p style="margin:0;color:var(--text-secondary);font-size:0.9rem;">
          Esta acao e irreversivel. Seus dados pessoais serao anonimizados conforme a LGPD.
        </p>
        <div>
          <label for="del-acc-pass">Confirme sua senha</label>
          <input type="password" id="del-acc-pass" required>
        </div>
        <div>
          <label for="del-acc-confirm">Digite EXCLUIR para confirmar</label>
          <input type="text" id="del-acc-confirm" required placeholder="EXCLUIR">
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
          <button type="submit" id="btn-del-acc-submit" class="btn btn-danger-solid">Excluir Conta</button>
        </div>
      </form>
    `;
    openModal('Excluir Minha Conta', html, (container) => {
      qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
      qs('#modal-delete-account-form', container)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = qs('#del-acc-error', container);
        const btn = qs('#btn-del-acc-submit', container);
        errBox?.classList.add('hidden');
        btn.disabled = true;
        try {
          await api.storeDeleteAccount({
            password: qs('#del-acc-pass', container).value,
            confirm: qs('#del-acc-confirm', container).value.trim(),
          });
          state.customer = null;
          closeModal();
          syncShellChrome();
          showToast('Conta excluida e dados anonimizados.', 'info');
          navigateTo('#vitrine');
        } catch (err) {
          if (errBox) {
            errBox.textContent = `[ERRO] ${err.message}`;
            errBox.classList.remove('hidden');
          }
          btn.disabled = false;
        }
      });
    });
  });
}

/* ==========================================================================
   Detalhe e Pagamento do Pedido (#pedido/<id>)
   ========================================================================== */

/**
 * Bloco Pix (QR Code SVG gerado no servidor + copia-e-cola com botao Copiar).
 * O SVG vem do proprio backend (mesma origem); o payload e escapado.
 */
export function renderPixBlockHtml(pix) {
  return `
    <div class="pix-block">
      <div class="pix-qr" role="img" aria-label="QR Code Pix">${pix.svg}</div>
      <div class="pix-copy">
        <label for="pix-payload">Pix Copia e Cola</label>
        <textarea id="pix-payload" class="pix-payload" readonly rows="4">${escapeHtml(pix.payload)}</textarea>
        <button type="button" class="btn btn-secondary btn-sm" data-pix-copy>Copiar</button>
      </div>
    </div>
  `;
}

export function bindPixCopy(container, showToast) {
  const btn = container.querySelector('[data-pix-copy]');
  const field = container.querySelector('#pix-payload');
  if (!btn || !field) return;
  btn.addEventListener('click', async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(field.value);
      } else {
        throw new Error('clipboard indisponivel');
      }
      showToast('Codigo Pix copiado.', 'success');
    } catch {
      field.focus();
      field.select();
      const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
      showToast(ok ? 'Codigo Pix copiado.' : 'Selecione o codigo e copie manualmente.', ok ? 'success' : 'info');
    }
  });
}

export async function renderOrderDetailView(ctx, orderId) {
  const { qs, showToast, navigateTo } = ctx;
  const main = qs('#main-view');
  if (!main) return;

  if (!getCustomerToken()) {
    navigateTo('#conta');
    return;
  }

  main.innerHTML = `<div class="card"><p>[INFO] Carregando detalhes do pedido...</p></div>`;

  let order;
  let config;
  try {
    const [orderRes, cfgRes] = await Promise.all([
      api.getStoreOrder(orderId),
      api.getStoreConfig().catch(() => ({ paymentMode: 'simulated' })),
    ]);
    order = orderRes?.order;
    config = cfgRes || { paymentMode: 'simulated' };
  } catch (err) {
    main.innerHTML = `
      <div class="alert-banner alert-error">[ERRO] ${escapeHtml(err.message)}</div>
      <a href="#meus-pedidos" class="btn btn-secondary">Voltar para Meus Pedidos</a>
    `;
    return;
  }

  if (!order) {
    main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Pedido nao encontrado.</div>`;
    return;
  }

  let selectedMethod = order.payment_method || 'PIX';
  let pixData = null;
  let pixError = '';

  async function loadPix() {
    const box = qs('#order-pix-box', main);
    if (!box) return;
    if (!pixData && !pixError) {
      try {
        pixData = await api.getStoreOrderPix(order.id);
      } catch (err) {
        pixError = err.message;
      }
    }
    const current = qs('#order-pix-box', main);
    if (!current) return;
    if (pixData) {
      current.innerHTML = renderPixBlockHtml(pixData);
      bindPixCopy(current, showToast);
    } else {
      current.innerHTML = `<p class="text-muted-sm">[AVISO] Nao foi possivel gerar o Pix: ${escapeHtml(pixError)}</p>`;
    }
  }

  function paintOrder() {
    const itemsHtml = (order.items || [])
      .map(
        (it) => `
        <div class="checkout-line">
          <div>
            <strong>${escapeHtml(it.product_name || it.name || 'Produto')}</strong>
            <div class="text-muted-sm">${escapeHtml(String(it.quantity))}x ${escapeHtml(formatCurrency(it.unit_price))}</div>
          </div>
          <strong>${escapeHtml(formatCurrency(it.line_total))}</strong>
        </div>
      `
      )
      .join('');

    const trackingHtml = (order.tracking || [])
      .map(
        (t) => `
        <li class="tracking-item">
          <strong>${escapeHtml(formatFulfillmentLabel(t.fulfillment_status))}</strong>
          <span class="text-muted-sm"> - ${escapeHtml(formatDateTimeShort(t.created_at))}</span>
          ${t.note ? `<div class="text-muted-sm">${escapeHtml(t.note)}</div>` : ''}
        </li>
      `
      )
      .join('');

    let paymentSectionHtml = '';
    const manualPayment = config.onlinePayment === false || config.paymentMode === 'manual';
    if (order.status === 'PENDENTE' && manualPayment) {
      const expiryMin = Number(config.orderExpiryMinutes) || 1440;
      const expiryLabel =
        expiryMin >= 60 ? `${Math.round(expiryMin / 60)} hora(s)` : `${expiryMin} minuto(s)`;
      const instructions = String(config.manualPaymentInstructions || '').trim();
      paymentSectionHtml = `
        <div class="card" style="margin-top:1rem;">
          <h2 style="margin:0 0 0.6rem;font-size:1.08rem;">Aguardando confirmacao do pagamento</h2>
          <p style="margin:0 0 0.6rem;font-size:0.92rem;color:var(--text-secondary);">
            Seu pedido foi registrado e aguarda a confirmacao do pagamento pela loja.
            Prazo para pagamento: ${escapeHtml(expiryLabel)}.
          </p>
          ${
            instructions
              ? `<div class="card" style="background:var(--bg-subtle);padding:0.8rem;">
                  <div style="font-size:0.82rem;color:var(--text-muted);margin-bottom:0.35rem;">Instrucoes de pagamento:</div>
                  <div style="white-space:pre-line;word-break:break-word;font-size:0.92rem;">${escapeHtml(instructions)}</div>
                </div>`
              : ''
          }
        </div>
      `;
    } else if (order.status === 'PENDENTE') {
      const isCard = selectedMethod === 'CARTAO_CREDITO' || selectedMethod === 'CARTAO_DEBITO';
      const pixCode = buildSimulatedPixCode(order.order_number, order.total_amount);
      const boletoLine = buildSimulatedBoletoLine(order.order_number, order.total_amount);

      paymentSectionHtml = `
        <div class="card" style="margin-top:1rem;">
          <h2 style="margin:0 0 0.6rem;font-size:1.08rem;">Pagamento do Pedido</h2>
          <form id="order-pay-form" class="form-grid">
            <div id="pay-error" class="alert-banner alert-error hidden"></div>
            <div>
              <label for="pay-method">Forma de Pagamento</label>
              <select id="pay-method">
                ${STORE_PAYMENT_METHODS.map(
                  (m) =>
                    `<option value="${escapeHtml(m)}" ${selectedMethod === m ? 'selected' : ''}>${escapeHtml(formatPaymentMethodLabel(m))}</option>`
                ).join('')}
              </select>
            </div>

            ${
              config.paymentMode === 'mercadopago'
                ? `<p style="margin:0;font-size:0.88rem;color:var(--text-secondary);">Voce sera redirecionado para o checkout seguro do Mercado Pago.</p>`
                : selectedMethod === 'PIX' && config.pixEnabled
                  ? `<div id="order-pix-box" class="card" style="background:var(--bg-subtle);padding:0.8rem;"><p class="text-muted-sm">[INFO] Gerando Pix...</p></div>`
                : selectedMethod === 'PIX'
                  ? `<div class="card" style="background:var(--bg-subtle);padding:0.8rem;">
                      <div style="font-size:0.82rem;color:var(--text-muted);margin-bottom:0.35rem;">Codigo PIX Copia e Cola (ambiente de demonstracao):</div>
                      <code style="word-break:break-all;font-size:0.82rem;">${escapeHtml(pixCode)}</code>
                    </div>`
                  : selectedMethod === 'BOLETO'
                    ? `<div class="card" style="background:var(--bg-subtle);padding:0.8rem;">
                        <div style="font-size:0.82rem;color:var(--text-muted);margin-bottom:0.35rem;">Linha digitavel (ambiente de demonstracao):</div>
                        <code style="word-break:break-all;font-size:0.82rem;">${escapeHtml(boletoLine)}</code>
                      </div>`
                    : isCard
                      ? `<div class="form-grid">
                          <div>
                            <label for="card-holder">Nome impresso no cartao</label>
                            <input type="text" id="card-holder" required maxlength="80" placeholder="NOME COMPLETO">
                          </div>
                          <div>
                            <label for="card-number">Numero do cartao</label>
                            <input type="text" id="card-number" required inputmode="numeric" placeholder="0000 0000 0000 0000">
                          </div>
                          <div class="form-row-2">
                            <div>
                              <label for="card-expiry">Validade (MM/AA)</label>
                              <input type="text" id="card-expiry" required inputmode="numeric" placeholder="12/29">
                            </div>
                            <div>
                              <label for="card-cvv">CVV</label>
                              <input type="text" id="card-cvv" required inputmode="numeric" maxlength="4" placeholder="123">
                            </div>
                          </div>
                        </div>`
                      : ''
            }

            <button type="submit" id="btn-pay-now" class="btn btn-primary">
              ${config.paymentMode === 'mercadopago' ? 'Ir para Mercado Pago' : `Confirmar Pagamento (${formatCurrency(order.total_amount)})`}
            </button>
          </form>
        </div>
      `;
    } else if (order.status === 'PAGO') {
      paymentSectionHtml = `
        <div class="alert-banner" style="margin-top:1rem;background:rgba(21,128,61,0.1);border-color:rgba(21,128,61,0.3);color:var(--color-income);">
          [OK] Pagamento aprovado! Acompanhe o andamento da producao e entrega abaixo.
        </div>
      `;
    }

    main.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1>Pedido ${escapeHtml(order.order_number)}</h1>
          <p>Realizado em ${escapeHtml(formatDateTimeShort(order.created_at))}</p>
        </div>
        <div class="page-actions">
          <a href="#meus-pedidos" class="btn btn-outline btn-sm">Meus Pedidos</a>
          <a href="#vitrine" class="btn btn-secondary btn-sm">Catalogo</a>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.85rem;">
          <span class="badge ${orderStatusBadgeClass(order.status)}">Pagamento: ${escapeHtml(formatOrderStatusLabel(order.status))}</span>
          <span class="badge badge-neutral">Atendimento: ${escapeHtml(formatFulfillmentLabel(order.fulfillment_status))}</span>
          <span class="badge badge-neutral">${escapeHtml(formatDeliveryLabel(order.delivery_method))}</span>
        </div>
        ${
          order.delivery_address
            ? `<p style="margin:0 0 0.75rem;font-size:0.88rem;color:var(--text-secondary);"><strong>Endereco de entrega:</strong> ${escapeHtml(order.delivery_address)}</p>`
            : ''
        }
        ${
          order.customer_notes
            ? `<p style="margin:0 0 0.75rem;font-size:0.88rem;color:var(--text-secondary);"><strong>Observacoes:</strong> ${escapeHtml(order.customer_notes)}</p>`
            : ''
        }
        <div class="checkout-lines">${itemsHtml}</div>
        <div class="checkout-total-row">
          <span>Total</span>
          <strong>${escapeHtml(formatCurrency(order.total_amount))}</strong>
        </div>
      </div>

      ${paymentSectionHtml}

      <div class="card" style="margin-top:1rem;">
        <h2 style="margin:0 0 0.6rem;font-size:1rem;">Historico do Pedido</h2>
        <ul class="tracking-list">${trackingHtml || '<li class="text-muted-sm">Pedido recebido.</li>'}</ul>
      </div>
    `;

    loadPix();

    const methodSel = qs('#pay-method', main);
    methodSel?.addEventListener('change', () => {
      selectedMethod = methodSel.value;
      paintOrder();
    });

    const cardNum = qs('#card-number', main);
    cardNum?.addEventListener('input', () => {
      cardNum.value = formatCardNumberInput(cardNum.value);
    });
    const cardExp = qs('#card-expiry', main);
    cardExp?.addEventListener('input', () => {
      cardExp.value = formatCardExpiryInput(cardExp.value);
    });

    qs('#order-pay-form', main)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = qs('#pay-error', main);
      const btn = qs('#btn-pay-now', main);
      errBox?.classList.add('hidden');
      btn.disabled = true;

      const payload = { method: selectedMethod };
      if (selectedMethod === 'CARTAO_CREDITO' || selectedMethod === 'CARTAO_DEBITO') {
        payload.card_holder = qs('#card-holder', main)?.value.trim() || '';
        payload.card_number = qs('#card-number', main)?.value.trim() || '';
        payload.card_expiry = qs('#card-expiry', main)?.value.trim() || '';
        payload.card_cvv = qs('#card-cvv', main)?.value.trim() || '';
      }

      try {
        const res = await api.payStoreOrder(order.id, payload);
        if (res?.redirectUrl) {
          window.location.href = res.redirectUrl;
          return;
        }
        if (res?.order) {
          order = res.order;
        }
        if (res?.payment?.status === 'RECUSADO') {
          showToast('Pagamento recusado pela operadora. Tente outra forma.', 'error');
        } else {
          showToast('Pagamento confirmado com sucesso!', 'success');
        }
        paintOrder();
      } catch (err) {
        if (errBox) {
          errBox.textContent = `[ERRO] ${err.message}`;
          errBox.classList.remove('hidden');
        }
        btn.disabled = false;
      }
    });
  }

  paintOrder();
}

/* ==========================================================================
   Validacao de Pedidos Online - Area Administrativa (#pedidos-online)
   ========================================================================== */

export function openAdminPixModal(ctx, { amount = '', txid = '', description = '' } = {}) {
  const { qs, openModal, closeModal, showToast } = ctx;
  const html = `
    <form id="modal-pix-form" class="form-grid">
      <div id="pix-admin-error" class="alert-banner alert-error hidden"></div>
      <div class="form-row-2">
        <div>
          <label for="pix-admin-amount">Valor (R$)</label>
          <input type="text" id="pix-admin-amount" inputmode="decimal" required value="${escapeHtml(amount)}" placeholder="10.50">
        </div>
        <div>
          <label for="pix-admin-txid">Identificador (txid)</label>
          <input type="text" id="pix-admin-txid" maxlength="25" pattern="[A-Za-z0-9]{0,25}" value="${escapeHtml(txid)}" placeholder="PED123">
        </div>
      </div>
      <div>
        <label for="pix-admin-desc">Descricao (opcional)</label>
        <input type="text" id="pix-admin-desc" maxlength="40" value="${escapeHtml(description)}">
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-secondary" data-close-modal>Fechar</button>
        <button type="submit" id="btn-pix-generate" class="btn btn-primary">Gerar Pix</button>
      </div>
      <div id="pix-admin-result"></div>
    </form>
  `;
  openModal('Gerar Pix', html, (container) => {
    qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
    qs('#modal-pix-form', container)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = qs('#pix-admin-error', container);
      const result = qs('#pix-admin-result', container);
      errBox.classList.add('hidden');
      try {
        const pix = await api.getAdminPix({
          amount: qs('#pix-admin-amount', container).value.trim(),
          txid: qs('#pix-admin-txid', container).value.trim(),
          description: qs('#pix-admin-desc', container).value.trim(),
        });
        result.innerHTML = renderPixBlockHtml(pix);
        bindPixCopy(result, showToast);
      } catch (err) {
        result.innerHTML = '';
        errBox.textContent = `[ERRO] ${err.message}`;
        errBox.classList.remove('hidden');
      }
    });
  });
}

export async function renderAdminStoreOrdersView(ctx) {
  const { qs, qsa, showToast, openModal, closeModal } = ctx;
  const main = qs('#main-view');
  if (!main) return;

  let filterStatus = '';
  let filterFulfillment = '';
  let orders = [];

  async function loadAndPaint() {
    main.innerHTML = `<div class="card"><p>[INFO] Carregando pedidos da loja online...</p></div>`;
    try {
      const res = await api.getAdminStoreOrders({
        status: filterStatus || undefined,
        fulfillment: filterFulfillment || undefined,
      });
      orders = Array.isArray(res?.orders) ? res.orders : [];
      paint();
    } catch (err) {
      main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar pedidos online: ${escapeHtml(err.message)}</div>`;
    }
  }

  function paint() {
    const listHtml =
      orders.length === 0
        ? `<div class="empty-state"><p>Nenhum pedido da loja online encontrado para os filtros selecionados.</p></div>`
        : `<div class="orders-list">
            ${orders
              .map(
                (o) => `
              <article class="card order-card">
                <div class="order-card-head">
                  <div>
                    <strong>${escapeHtml(o.order_number)}</strong> - ${escapeHtml(o.customer_name || 'Cliente')}
                    <div class="text-muted-sm">
                      ${escapeHtml(o.customer_email || '-')} | ${escapeHtml(o.customer_phone || '-')} | ${escapeHtml(formatDateTimeShort(o.created_at))}
                    </div>
                  </div>
                  <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
                    <span class="badge ${orderStatusBadgeClass(o.status)}">[${escapeHtml(formatOrderStatusLabel(o.status))}]</span>
                    <span class="badge badge-neutral">${escapeHtml(formatFulfillmentLabel(o.fulfillment_status))}</span>
                  </div>
                </div>

                <div class="order-card-items">
                  ${(o.items || [])
                    .map(
                      (it) =>
                        `<div>${escapeHtml(String(it.quantity))}x <strong>${escapeHtml(it.product_name || it.name || 'Produto')}</strong> (${escapeHtml(formatCurrency(it.unit_price))}) = ${escapeHtml(formatCurrency(it.line_total))}</div>`
                    )
                    .join('')}
                </div>

                <div class="text-muted-sm" style="margin-top:0.35rem;">
                  <strong>Recebimento:</strong> ${escapeHtml(formatDeliveryLabel(o.delivery_method))}
                  ${o.delivery_address ? ` - ${escapeHtml(o.delivery_address)}` : ''}
                  | <strong>Pagamento:</strong> ${escapeHtml(formatPaymentMethodLabel(o.payment_method))}
                  ${o.customer_notes ? `<br><strong>Obs.:</strong> ${escapeHtml(o.customer_notes)}` : ''}
                </div>

                <div class="order-card-foot" style="margin-top:0.65rem;">
                  <strong class="vitrine-price" style="font-size:1.1rem;">Total: ${escapeHtml(formatCurrency(o.total_amount))}</strong>
                  ${
                    o.status !== 'CANCELADO'
                      ? `<div style="display:flex;gap:0.45rem;flex-wrap:wrap;align-items:center;">
                          <select data-admin-order-status="${escapeHtml(o.id)}" aria-label="Status de atendimento do pedido ${escapeHtml(o.order_number)}" style="width:auto;min-width:155px;">
                            ${FULFILLMENT_STATUSES.filter((st) => st !== 'CANCELADO')
                              .map(
                                (st) =>
                                  `<option value="${escapeHtml(st)}" ${o.fulfillment_status === st ? 'selected' : ''}>${escapeHtml(formatFulfillmentLabel(st))}</option>`
                              )
                              .join('')}
                          </select>
                          ${
                            o.status === 'PENDENTE'
                              ? `<button type="button" class="btn btn-success btn-sm" data-admin-order-confirm-pay="${escapeHtml(o.id)}">Confirmar pagamento</button>` +
                                `<button type="button" class="btn btn-outline btn-sm" data-admin-order-pix="${escapeHtml(o.id)}">Gerar Pix</button>`
                              : ''
                          }
                          <button type="button" class="btn btn-primary btn-sm" data-admin-order-save="${escapeHtml(o.id)}">Validar / Atualizar</button>
                          <button type="button" class="btn btn-danger btn-sm" data-admin-order-cancel="${escapeHtml(o.id)}">Cancelar</button>
                        </div>`
                      : `<span class="text-muted-sm">Pedido cancelado (estoque estornado).</span>`
                  }
                </div>
                ${
                  o.status !== 'CANCELADO'
                    ? `<div class="wa-actions" style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-top:0.55rem;">
                        ${renderWaButton({ phone: o.customer_phone, message: mensagemConfirmacaoPedido(o), label: 'WhatsApp: Confirmar' })}
                        ${renderWaButton({ phone: o.customer_phone, message: mensagemPedidoPronto(o), label: 'WhatsApp: Pronto' })}
                        ${o.status === 'PENDENTE' ? renderWaButton({ phone: o.customer_phone, message: mensagemCobranca(o), label: 'WhatsApp: Cobrar' }) : ''}
                      </div>`
                    : ''
                }
              </article>
            `
              )
              .join('')}
          </div>`;

    main.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1>Validacao de Pedidos Online</h1>
          <p>Aprove, acompanhe a producao e valide a entrega dos pedidos recebidos pelo catalogo digital.</p>
        </div>
        <div class="page-actions">
          <button type="button" id="btn-refresh-store-orders" class="btn btn-outline btn-sm">Atualizar Lista</button>
        </div>
      </div>

      <div class="card" style="margin-bottom:1rem;">
        <div class="form-row-2">
          <div>
            <label for="adm-ord-status">Status do Pagamento</label>
            <select id="adm-ord-status">
              <option value="">Todos</option>
              <option value="PENDENTE" ${filterStatus === 'PENDENTE' ? 'selected' : ''}>Aguardando Pagamento</option>
              <option value="PAGO" ${filterStatus === 'PAGO' ? 'selected' : ''}>Pago</option>
              <option value="CANCELADO" ${filterStatus === 'CANCELADO' ? 'selected' : ''}>Cancelado</option>
            </select>
          </div>
          <div>
            <label for="adm-ord-fulfill">Status de Atendimento</label>
            <select id="adm-ord-fulfill">
              <option value="">Todos</option>
              ${FULFILLMENT_STATUSES.map(
                (st) =>
                  `<option value="${escapeHtml(st)}" ${filterFulfillment === st ? 'selected' : ''}>${escapeHtml(formatFulfillmentLabel(st))}</option>`
              ).join('')}
            </select>
          </div>
        </div>
      </div>

      ${listHtml}
    `;

    qs('#btn-refresh-store-orders', main)?.addEventListener('click', loadAndPaint);
    qs('#adm-ord-status', main)?.addEventListener('change', (e) => {
      filterStatus = e.target.value;
      loadAndPaint();
    });
    qs('#adm-ord-fulfill', main)?.addEventListener('change', (e) => {
      filterFulfillment = e.target.value;
      loadAndPaint();
    });

    qsa('[data-admin-order-save]', main).forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-admin-order-save');
        const sel = qs(`[data-admin-order-status="${CSS.escape(id)}"]`, main);
        const status = sel?.value;
        if (!status) return;
        btn.disabled = true;
        try {
          await api.updateAdminStoreOrderStatus(id, { status, note: `Atualizado pelo admin para ${formatFulfillmentLabel(status)}.` });
          showToast('Status do pedido atualizado com sucesso!', 'success');
          loadAndPaint();
        } catch (err) {
          showToast(`Erro ao atualizar status: ${err.message}`, 'error');
          btn.disabled = false;
        }
      });
    });

    qsa('[data-admin-order-confirm-pay]', main).forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-admin-order-confirm-pay');
        const order = orders.find((x) => String(x.id) === String(id));
        const preMethod = STORE_PAYMENT_METHODS.includes(order?.payment_method) ? order.payment_method : 'PIX';
        const html = `
          <form id="modal-confirm-pay-form" class="form-grid">
            <div id="confirm-pay-error" class="alert-banner alert-error hidden"></div>
            <p style="margin:0;color:var(--text-secondary);">
              Pedido <strong>${escapeHtml(order?.order_number || id)}</strong> - Total ${escapeHtml(formatCurrency(order?.total_amount || 0))}
            </p>
            <div class="alert-banner">[ALERTA] Confirme somente apos ver o valor creditado na conta.</div>
            <div>
              <label for="confirm-pay-method">Metodo de pagamento</label>
              <select id="confirm-pay-method">
                ${STORE_PAYMENT_METHODS.map(
                  (m) =>
                    `<option value="${escapeHtml(m)}" ${preMethod === m ? 'selected' : ''}>${escapeHtml(formatPaymentMethodLabel(m))}</option>`
                ).join('')}
              </select>
            </div>
            <div>
              <label for="confirm-pay-reference">Referencia / ID da transacao (opcional)</label>
              <input type="text" id="confirm-pay-reference" maxlength="80" placeholder="Ex: ID da transacao Pix">
            </div>
            <div class="form-actions">
              <button type="button" class="btn btn-secondary" data-close-modal>Voltar</button>
              <button type="submit" id="btn-confirm-pay-ord" class="btn btn-success">Confirmar pagamento</button>
            </div>
          </form>
        `;
        openModal('Confirmar pagamento', html, (container) => {
          qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
          qs('#modal-confirm-pay-form', container)?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = qs('#btn-confirm-pay-ord', container);
            const errBox = qs('#confirm-pay-error', container);
            errBox?.classList.add('hidden');
            submitBtn.disabled = true;
            const payload = { method: qs('#confirm-pay-method', container).value };
            const reference = qs('#confirm-pay-reference', container).value.trim();
            if (reference) payload.reference = reference;
            try {
              await api.confirmStoreOrderPayment(id, payload);
              closeModal();
              showToast('Pagamento confirmado com sucesso!', 'success');
              loadAndPaint();
            } catch (err) {
              if (errBox) {
                errBox.textContent = `[ERRO] ${err.message}`;
                errBox.classList.remove('hidden');
              }
              submitBtn.disabled = false;
            }
          });
        });
      });
    });

    qsa('[data-admin-order-pix]', main).forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-admin-order-pix');
        const order = orders.find((x) => String(x.id) === String(id));
        openAdminPixModal(ctx, {
          amount: Number(order?.total_amount || 0).toFixed(2),
          txid: String(order?.order_number || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25),
          description: order ? `Pedido ${order.order_number}` : '',
        });
      });
    });

    qsa('[data-admin-order-cancel]', main).forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-admin-order-cancel');
        const order = orders.find((x) => String(x.id) === String(id));
        const html = `
          <form id="modal-cancel-order-form" class="form-grid">
            <p style="margin:0;color:var(--text-secondary);">
              Cancelar o pedido <strong>${escapeHtml(order?.order_number || id)}</strong>? O estoque dos produtos sera devolvido automaticamente.
            </p>
            <div>
              <label for="cancel-order-reason">Motivo do cancelamento</label>
              <input type="text" id="cancel-order-reason" maxlength="200" placeholder="Ex: Solicitado pelo cliente">
            </div>
            <div class="form-actions">
              <button type="button" class="btn btn-secondary" data-close-modal>Voltar</button>
              <button type="submit" id="btn-confirm-cancel-ord" class="btn btn-danger-solid">Confirmar Cancelamento</button>
            </div>
          </form>
        `;
        openModal('Cancelar Pedido Online', html, (container) => {
          qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
          qs('#modal-cancel-order-form', container)?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = qs('#btn-confirm-cancel-ord', container);
            submitBtn.disabled = true;
            try {
              await api.cancelAdminStoreOrder(id, qs('#cancel-order-reason', container).value.trim() || 'Cancelado pelo administrador.');
              closeModal();
              showToast('Pedido cancelado e estoque estornado.', 'info');
              loadAndPaint();
            } catch (err) {
              showToast(`Erro ao cancelar pedido: ${err.message}`, 'error');
              submitBtn.disabled = false;
            }
          });
        });
      });
    });
  }

  await loadAndPaint();
}
