/**
 * Telas Operacionais Administrativas:
 * - Estoque Dinamico (#estoque): saldos, reservas, alertas, movimentacoes e Kardex.
 * - Central WhatsApp Vendas (#whatsapp): vendedores autorizados, simulador (DM e Grupo) e historico.
 */

import { api } from './api.mjs';
import { escapeHtml, formatCurrency } from './formatters.mjs';

const MOVEMENT_LABELS = {
  ENTRADA_PRODUCAO: 'Entrada (Producao)',
  ENTRADA_COMPRA: 'Entrada (Compra)',
  SAIDA_VENDA: 'Saida (Venda)',
  SAIDA_PERDA: 'Saida (Perda/Avaria)',
  AJUSTE_INVENTARIO: 'Ajuste de Inventario',
  ESTORNO_CANCELAMENTO: 'Estorno (Cancelamento)',
};

const SOURCE_LABELS = {
  ADMIN: 'Painel Admin',
  LOJA_ONLINE: 'Loja Online',
  WHATSAPP: 'WhatsApp',
  SISTEMA: 'Sistema',
};

function formatDateTimeBR(iso) {
  if (!iso) return '-';
  try {
    return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
  } catch {
    return String(iso).slice(0, 16);
  }
}

function stockBadgeClass(status) {
  if (status === 'ESGOTADO') return 'badge-expense';
  if (status === 'ESTOQUE_BAIXO') return 'badge-warning';
  return 'badge-income';
}

/* ==========================================================================
   1. Estoque Dinamico (#estoque)
   ========================================================================== */

export async function renderStockView(ctx) {
  const { qs, qsa, openModal, closeModal, showToast } = ctx;
  const main = qs('#main-view');
  if (!main) return;

  let filterSearch = '';
  let filterStatus = '';
  let filterSource = '';
  let overview = { kpis: {}, items: [] };
  let movements = [];

  async function loadAndPaint() {
    main.innerHTML = `<div class="card"><p>[INFO] Carregando estoque dinamico e historico de movimentacoes...</p></div>`;
    try {
      const [ovRes, movRes] = await Promise.all([
        api.getStockOverview({ search: filterSearch || undefined, status: filterStatus || undefined }),
        api.getStockMovements({ source: filterSource || undefined, limit: 60 }),
      ]);
      overview = ovRes || { kpis: {}, items: [] };
      movements = Array.isArray(movRes?.movements) ? movRes.movements : [];
      paint();
    } catch (err) {
      main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar estoque: ${escapeHtml(err.message)}</div>`;
    }
  }

  function openMovementModal(preselectedProductId = '') {
    const items = overview.items || [];
    const optionsHtml = items
      .map(
        (p) =>
          `<option value="${escapeHtml(p.product_id)}" ${p.product_id === preselectedProductId ? 'selected' : ''}>${escapeHtml(p.name)} (Atual: ${escapeHtml(String(p.stock_qty))} ${escapeHtml(p.unit)})</option>`
      )
      .join('');

    const html = `
      <form id="modal-stock-mov-form" class="form-grid">
        <div id="stk-mov-error" class="alert-banner alert-error hidden"></div>
        <div>
          <label for="stk-prod">Produto</label>
          <select id="stk-prod" required>${optionsHtml}</select>
        </div>
        <div class="form-row-2">
          <div>
            <label for="stk-type">Tipo de Movimentacao</label>
            <select id="stk-type">
              <option value="ENTRADA_PRODUCAO">Entrada - Producao (+)</option>
              <option value="ENTRADA_COMPRA">Entrada - Compra/Reposicao (+)</option>
              <option value="SAIDA_PERDA">Saida - Perda / Avaria (-)</option>
              <option value="AJUSTE_INVENTARIO">Ajuste de Inventario (Novo Saldo)</option>
            </select>
          </div>
          <div id="stk-qty-wrap">
            <label for="stk-qty" id="stk-qty-label">Quantidade</label>
            <input type="number" id="stk-qty" step="0.001" min="0" required placeholder="Ex: 20">
          </div>
        </div>
        <div>
          <label for="stk-reason">Motivo / Observacao</label>
          <input type="text" id="stk-reason" maxlength="255" placeholder="Ex: Lote de producao semanal">
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
          <button type="submit" id="btn-save-stk-mov" class="btn btn-primary">Registrar Movimentacao</button>
        </div>
      </form>
    `;

    openModal('Movimentar Estoque Dinamico', html, (container) => {
      qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
      const typeSel = qs('#stk-type', container);
      const qtyLabel = qs('#stk-qty-label', container);
      typeSel?.addEventListener('change', () => {
        if (qtyLabel) {
          qtyLabel.textContent =
            typeSel.value === 'AJUSTE_INVENTARIO' ? 'Novo Saldo Fisico Total' : 'Quantidade';
        }
      });

      qs('#modal-stock-mov-form', container)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = qs('#stk-mov-error', container);
        const btn = qs('#btn-save-stk-mov', container);
        errBox?.classList.add('hidden');
        btn.disabled = true;

        const movement_type = typeSel.value;
        const val = Number(qs('#stk-qty', container).value);
        const payload = {
          product_id: qs('#stk-prod', container).value,
          movement_type,
          reason: qs('#stk-reason', container).value.trim() || null,
          ...(movement_type === 'AJUSTE_INVENTARIO' ? { new_balance: val } : { quantity: val }),
        };

        try {
          await api.createStockMovement(payload);
          closeModal();
          showToast('Movimentacao de estoque registrada!', 'success');
          loadAndPaint();
        } catch (err) {
          if (errBox) {
            errBox.textContent = `[ERRO] ${err.message}`;
            errBox.classList.remove('hidden');
          }
          btn.disabled = false;
        }
      });
    });
  }

  function paint() {
    const k = overview.kpis || {};
    const items = overview.items || [];

    const rowsHtml =
      items.length === 0
        ? `<div class="empty-state"><p>Nenhum produto encontrado para o filtro selecionado.</p></div>`
        : `<div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Produto</th>
                  <th>Status</th>
                  <th>Fisico</th>
                  <th>Reservado</th>
                  <th>Minimo</th>
                  <th>Entradas / Saidas (30d)</th>
                  <th>Acao</th>
                </tr>
              </thead>
              <tbody>
                ${items
                  .map(
                    (p) => `
                  <tr>
                    <td>
                      <strong>${escapeHtml(p.name)}</strong>
                      <div class="text-muted-sm">${escapeHtml(p.sku)} | ${escapeHtml(p.category || '')}</div>
                    </td>
                    <td><span class="badge ${stockBadgeClass(p.stock_status)}">[${escapeHtml(p.stock_status)}]</span></td>
                    <td><strong>${escapeHtml(String(p.stock_qty))} ${escapeHtml(p.unit)}</strong></td>
                    <td>${escapeHtml(String(p.reserved_qty))}</td>
                    <td>${escapeHtml(String(p.min_stock_qty))}</td>
                    <td>
                      <span class="text-income">+${escapeHtml(String(p.entries_30d))}</span> /
                      <span class="text-expense">-${escapeHtml(String(p.exits_30d))}</span>
                    </td>
                    <td>
                      <button type="button" class="btn btn-outline btn-sm" data-mov-prod="${escapeHtml(p.product_id)}">Movimentar</button>
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`;

    const movHtml =
      movements.length === 0
        ? `<div class="empty-state"><p>Nenhuma movimentacao registrada ainda.</p></div>`
        : `<div class="orders-list">
            ${movements
              .map((m) => {
                const isPositive = Number(m.quantity_delta) > 0;
                const deltaStr = `${isPositive ? '+' : ''}${m.quantity_delta} ${m.product_unit || ''}`;
                return `
                  <article class="card" style="padding:0.75rem 0.9rem;">
                    <div class="order-card-head">
                      <div>
                        <strong>${escapeHtml(m.product_name)}</strong>
                        <span class="badge badge-neutral" style="margin-left:0.35rem;">${escapeHtml(SOURCE_LABELS[m.source] || m.source)}</span>
                        <div class="text-muted-sm">
                          ${escapeHtml(MOVEMENT_LABELS[m.movement_type] || m.movement_type)} | ${escapeHtml(formatDateTimeBR(m.created_at))} | ${escapeHtml(m.actor_label || 'Sistema')}
                        </div>
                        ${m.reason ? `<div class="text-muted-sm">Motivo: ${escapeHtml(m.reason)}</div>` : ''}
                      </div>
                      <div style="text-align:right;">
                        <strong class="${isPositive ? 'text-income' : 'text-expense'}">${escapeHtml(deltaStr)}</strong>
                        <div class="text-muted-sm">${escapeHtml(String(m.balance_before))} -&gt; <strong>${escapeHtml(String(m.balance_after))}</strong></div>
                      </div>
                    </div>
                  </article>
                `;
              })
              .join('')}
          </div>`;

    main.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1>Estoque Dinamico &amp; Kardex</h1>
          <p>Controle em tempo real de entradas de producao, baixas por venda (Admin, Loja Online e WhatsApp) e alertas de reposicao.</p>
        </div>
        <div class="page-actions">
          <button type="button" id="btn-new-stock-mov" class="btn btn-primary">+ Nova Movimentacao</button>
        </div>
      </div>

      <section class="kpi-grid" style="margin-bottom:1rem;">
        <article class="kpi-card">
          <span class="kpi-label">Total em Estoque</span>
          <strong class="kpi-value">${escapeHtml(String(k.totalUnits ?? 0))} un</strong>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Valor de Venda em Estoque</span>
          <strong class="kpi-value text-income">${escapeHtml(formatCurrency(k.totalSaleValue ?? 0))}</strong>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Em Alerta / Esgotado</span>
          <strong class="kpi-value text-expense">${escapeHtml(String((k.lowStockCount ?? 0) + (k.outOfStockCount ?? 0)))}</strong>
        </article>
        <article class="kpi-card">
          <span class="kpi-label">Movimentacoes (30 dias)</span>
          <strong class="kpi-value">${escapeHtml(String(k.movements30dCount ?? 0))}</strong>
        </article>
      </section>

      <div class="card" style="margin-bottom:1rem;">
        <div class="form-row-2">
          <div>
            <label for="stk-search">Buscar produto ou SKU</label>
            <input type="search" id="stk-search" value="${escapeHtml(filterSearch)}" placeholder="Ex: Ursinhos, Rosas...">
          </div>
          <div>
            <label for="stk-status-filter">Status do Estoque</label>
            <select id="stk-status-filter">
              <option value="">Todos</option>
              <option value="ESGOTADO" ${filterStatus === 'ESGOTADO' ? 'selected' : ''}>Esgotado</option>
              <option value="ESTOQUE_BAIXO" ${filterStatus === 'ESTOQUE_BAIXO' ? 'selected' : ''}>Estoque Baixo</option>
              <option value="OK" ${filterStatus === 'OK' ? 'selected' : ''}>Normal (OK)</option>
            </select>
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom:1.25rem;">
        <h2 style="margin:0 0 0.75rem;font-size:1.05rem;">Posicao Atual por Produto</h2>
        ${rowsHtml}
      </div>

      <div class="card">
        <div class="order-card-head" style="margin-bottom:0.75rem;">
          <h2 style="margin:0;font-size:1.05rem;">Extrato de Movimentacoes (Kardex)</h2>
          <select id="stk-source-filter" style="width:auto;min-width:160px;">
            <option value="">Todas as origens</option>
            <option value="ADMIN" ${filterSource === 'ADMIN' ? 'selected' : ''}>Painel Admin</option>
            <option value="WHATSAPP" ${filterSource === 'WHATSAPP' ? 'selected' : ''}>WhatsApp</option>
            <option value="LOJA_ONLINE" ${filterSource === 'LOJA_ONLINE' ? 'selected' : ''}>Loja Online</option>
          </select>
        </div>
        ${movHtml}
      </div>
    `;

    qs('#btn-new-stock-mov', main)?.addEventListener('click', () => openMovementModal(''));
    qsa('[data-mov-prod]', main).forEach((btn) => {
      btn.addEventListener('click', () => openMovementModal(btn.getAttribute('data-mov-prod')));
    });

    qs('#stk-search', main)?.addEventListener('change', (e) => {
      filterSearch = e.target.value.trim();
      loadAndPaint();
    });
    qs('#stk-status-filter', main)?.addEventListener('change', (e) => {
      filterStatus = e.target.value;
      loadAndPaint();
    });
    qs('#stk-source-filter', main)?.addEventListener('change', (e) => {
      filterSource = e.target.value;
      loadAndPaint();
    });
  }

  await loadAndPaint();
}

/* ==========================================================================
   2. Central WhatsApp Vendas (#whatsapp)
   ========================================================================== */

export async function renderWhatsAppView(ctx) {
  const { qs, qsa, openModal, closeModal, showToast } = ctx;
  const main = qs('#main-view');
  if (!main) return;

  let config = { mode: 'simulated', allowedGroupJid: '', webhookPath: '/api/webhooks/whatsapp' };
  let connStatus = null;
  let sellers = [];
  let messages = [];
  let simLastReply = '';

  async function loadAndPaint() {
    main.innerHTML = `<div class="card"><p>[INFO] Carregando Central WhatsApp...</p></div>`;
    try {
      const [cfgRes, statusRes, selRes, msgRes] = await Promise.all([
        api.getWhatsAppConfig(),
        api.getWhatsAppStatus().catch(() => ({ status: null })),
        api.getWhatsAppSellers(),
        api.getWhatsAppMessages({ limit: 40 }),
      ]);
      config = cfgRes || config;
      connStatus = statusRes?.status || null;
      sellers = Array.isArray(selRes?.sellers) ? selRes.sellers : [];
      messages = Array.isArray(msgRes?.messages) ? msgRes.messages : [];
      paint();
    } catch (err) {
      main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar Central WhatsApp: ${escapeHtml(err.message)}</div>`;
    }
  }

  function openSellerModal(seller = null) {
    const isEdit = Boolean(seller?.id);
    const html = `
      <form id="modal-wa-seller-form" class="form-grid">
        <div id="wa-seller-error" class="alert-banner alert-error hidden"></div>
        <div>
          <label for="wa-sel-name">Nome do Vendedor</label>
          <input type="text" id="wa-sel-name" required maxlength="120" value="${escapeHtml(seller?.name || '')}" placeholder="Ex: Ana Paula">
        </div>
        <div>
          <label for="wa-sel-phone">Telefone WhatsApp (com DDD)</label>
          <input type="tel" id="wa-sel-phone" required maxlength="24" value="${escapeHtml(seller?.phone || '')}" placeholder="Ex: 49 99984-4071">
        </div>
        <label class="checkbox-row">
          <input type="checkbox" id="wa-sel-stock" ${seller?.can_check_stock !== false ? 'checked' : ''}>
          <span>Pode consultar estoque por mensagem</span>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" id="wa-sel-sale" ${seller?.can_register_sale !== false ? 'checked' : ''}>
          <span>Pode cadastrar vendas por mensagem</span>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" id="wa-sel-adjust" ${seller?.can_adjust_stock === true ? 'checked' : ''}>
          <span>Pode lancar entrada de producao/estoque</span>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" id="wa-sel-active" ${seller?.is_active !== false ? 'checked' : ''}>
          <span>Vendedor ativo</span>
        </label>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
          <button type="submit" id="btn-save-wa-seller" class="btn btn-primary">${isEdit ? 'Salvar Vendedor' : 'Cadastrar Vendedor'}</button>
        </div>
      </form>
    `;

    openModal(isEdit ? 'Editar Vendedor WhatsApp' : 'Novo Vendedor WhatsApp', html, (container) => {
      qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
      qs('#modal-wa-seller-form', container)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = qs('#wa-seller-error', container);
        const btn = qs('#btn-save-wa-seller', container);
        errBox?.classList.add('hidden');
        btn.disabled = true;

        const payload = {
          name: qs('#wa-sel-name', container).value.trim(),
          phone: qs('#wa-sel-phone', container).value.trim(),
          can_check_stock: Boolean(qs('#wa-sel-stock', container).checked),
          can_register_sale: Boolean(qs('#wa-sel-sale', container).checked),
          can_adjust_stock: Boolean(qs('#wa-sel-adjust', container).checked),
          is_active: Boolean(qs('#wa-sel-active', container).checked),
        };

        try {
          if (isEdit) {
            await api.updateWhatsAppSeller(seller.id, payload);
            showToast('Vendedor atualizado!', 'success');
          } else {
            await api.createWhatsAppSeller(payload);
            showToast('Vendedor autorizado cadastrado!', 'success');
          }
          closeModal();
          loadAndPaint();
        } catch (err) {
          if (errBox) {
            errBox.textContent = `[ERRO] ${err.message}`;
            errBox.classList.remove('hidden');
          }
          btn.disabled = false;
        }
      });
    });
  }

  function paint() {
    const sellersHtml =
      sellers.length === 0
        ? `<div class="empty-state"><p>Nenhum vendedor cadastrado. Cadastre os telefones autorizados para operar via WhatsApp.</p></div>`
        : `<div class="orders-list">
            ${sellers
              .map(
                (s) => `
              <article class="card" style="padding:0.75rem 0.9rem;">
                <div class="order-card-head">
                  <div>
                    <strong>${escapeHtml(s.name)}</strong>
                    <span class="badge ${s.is_active ? 'badge-income' : 'badge-neutral'}" style="margin-left:0.35rem;">[${s.is_active ? 'ATIVO' : 'INATIVO'}]</span>
                    <div class="text-muted-sm">
                      WhatsApp: <code>${escapeHtml(s.phone)}</code> |
                      Permissoes: ${[
                        s.can_check_stock ? 'Estoque' : null,
                        s.can_register_sale ? 'Vendas' : null,
                        s.can_adjust_stock ? 'Producao' : null,
                      ]
                        .filter(Boolean)
                        .join(', ') || 'Nenhuma'}
                    </div>
                  </div>
                  <div style="display:flex;gap:0.4rem;">
                    <button type="button" class="btn btn-secondary btn-sm" data-edit-wa-seller="${escapeHtml(s.id)}">Editar</button>
                    <button type="button" class="btn btn-danger btn-sm" data-del-wa-seller="${escapeHtml(s.id)}">Remover</button>
                  </div>
                </div>
              </article>
            `
              )
              .join('')}
          </div>`;

    const msgHtml =
      messages.length === 0
        ? `<div class="empty-state"><p>Nenhuma mensagem processada ainda. Use o simulador acima ou envie um comando no grupo WhatsApp.</p></div>`
        : `<div class="orders-list">
            ${messages
              .map(
                (m) => `
              <article class="card" style="padding:0.75rem 0.9rem;">
                <div class="order-card-head">
                  <div>
                    <strong>${escapeHtml(m.seller_name || m.sender_phone)}</strong>
                    ${m.group_jid ? `<span class="badge badge-neutral" style="margin-left:0.3rem;">[GRUPO]</span>` : ''}
                    ${m.order_number ? `<span class="badge badge-income" style="margin-left:0.3rem;">${escapeHtml(m.order_number)}</span>` : ''}
                    <div class="text-muted-sm">${escapeHtml(formatDateTimeBR(m.created_at))} | Intencao: ${escapeHtml(m.parsed_intent || '-')}</div>
                  </div>
                  <span class="badge ${m.status === 'PROCESSADA' ? 'badge-income' : m.status === 'NAO_AUTORIZADA' ? 'badge-expense' : 'badge-warning'}">[${escapeHtml(m.status)}]</span>
                </div>
                <div class="wa-msg-bubble wa-msg-in"><strong>Recebida:</strong> ${escapeHtml(m.message_text)}</div>
                ${m.reply_text ? `<pre class="wa-msg-bubble wa-msg-out">${escapeHtml(m.reply_text)}</pre>` : ''}
              </article>
            `
              )
              .join('')}
          </div>`;

    const firstPhone = sellers[0]?.phone || '5549999844071';

    main.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1>Central WhatsApp &amp; Vendedores</h1>
          <p>Receba consultas de estoque e cadastros de venda direto do grupo de WhatsApp dos vendedores.</p>
        </div>
        <div class="page-actions">
          <button type="button" id="btn-new-wa-seller" class="btn btn-primary">+ Novo Vendedor</button>
        </div>
      </div>

      <div class="card" style="margin-bottom:1rem;background:var(--bg-subtle);">
        <div style="display:flex;gap:0.75rem;flex-wrap:wrap;align-items:center;justify-content:space-between;">
          <div>
            <strong>Modo Ativo:</strong> <span class="badge badge-warning">${escapeHtml(String(config.mode || 'simulated').toUpperCase())}</span>
            ${
              connStatus
                ? `<span class="badge ${connStatus.connected ? 'badge-income' : 'badge-expense'}" style="margin-left:0.4rem;">[${connStatus.connected ? 'CONECTADO' : escapeHtml(String(connStatus.state || 'DESCONECTADO').toUpperCase())}]</span>`
                : ''
            }
            ${
              config.allowedGroupJid
                ? `<span style="margin-left:0.5rem;">Grupo autorizado: <code>${escapeHtml(config.allowedGroupJid)}</code></span>`
                : '<span style="margin-left:0.5rem;" class="text-muted-sm">Nenhum grupo restrito configurado.</span>'
            }
          </div>
          <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;">
            ${
              config.mode === 'evolution' && !connStatus?.connected
                ? `<button type="button" id="btn-wa-qrcode" class="btn btn-primary btn-sm">Conectar WhatsApp (QR Code)</button>`
                : ''
            }
            <span class="text-muted-sm">Webhook: <code>${escapeHtml(config.webhookPath || '/api/webhooks/whatsapp')}</code></span>
          </div>
        </div>
      </div>

      <div class="card" style="margin-bottom:1rem;">
        <h2 style="margin:0 0 0.65rem;font-size:1.05rem;">Simulador de Comando WhatsApp (Teste em Tempo Real)</h2>
        <form id="wa-sim-form" class="form-grid">
          <div class="form-row-2">
            <div>
              <label for="wa-sim-phone">Telefone do Vendedor</label>
              <input type="text" id="wa-sim-phone" required value="${escapeHtml(firstPhone)}" placeholder="5549999844071">
            </div>
            <div>
              <label for="wa-sim-group">Grupo JID (opcional)</label>
              <input type="text" id="wa-sim-group" value="${escapeHtml(config.allowedGroupJid || '')}" placeholder="Ex: 120363433889008112@g.us">
            </div>
          </div>
          <div>
            <label for="wa-sim-msg">Mensagem do Vendedor</label>
            <input type="text" id="wa-sim-msg" required placeholder="Ex: tem 10 ursinhos? ou venda 3 rosas pix">
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" data-wa-sample="estoque">Ex: estoque</button>
            <button type="button" class="btn btn-outline btn-sm" data-wa-sample="tem 10 ursinhos?">Ex: tem 10 ursinhos?</button>
            <button type="button" class="btn btn-outline btn-sm" data-wa-sample="venda 2 ursinhos pix">Ex: venda 2 ursinhos pix</button>
            <button type="button" class="btn btn-outline btn-sm" data-wa-sample="ajuda">Ex: ajuda</button>
            <button type="submit" id="btn-wa-sim-send" class="btn btn-primary btn-sm" style="margin-left:auto;">Testar Comando</button>
          </div>
        </form>
        ${simLastReply ? `<pre class="wa-msg-bubble wa-msg-out" style="margin-top:0.75rem;">${escapeHtml(simLastReply)}</pre>` : ''}
      </div>

      <div class="card" style="margin-bottom:1rem;">
        <h2 style="margin:0 0 0.75rem;font-size:1.05rem;">Vendedores Autorizados (${sellers.length})</h2>
        ${sellersHtml}
      </div>

      <div class="card">
        <div class="order-card-head" style="margin-bottom:0.75rem;">
          <h2 style="margin:0;font-size:1.05rem;">Historico de Mensagens e Vendas WhatsApp</h2>
          <button type="button" id="btn-wa-refresh" class="btn btn-outline btn-sm">Atualizar</button>
        </div>
        ${msgHtml}
      </div>
    `;

    qs('#btn-new-wa-seller', main)?.addEventListener('click', () => openSellerModal(null));
    qs('#btn-wa-refresh', main)?.addEventListener('click', loadAndPaint);
    qs('#btn-wa-qrcode', main)?.addEventListener('click', async () => {
      openModal('Conectar WhatsApp (QR Code)', '<p>[INFO] Solicitando QR Code a Evolution API...</p>', async (container) => {
        try {
          const res = await api.getWhatsAppQrCode();
          const qr = res?.qr || {};
          if (qr.base64) {
            container.innerHTML = `
              <div style="text-align:center;">
                <p style="margin-top:0;">Abra o WhatsApp no celular da loja &gt; <strong>Dispositivos conectados</strong> &gt; <strong>Conectar dispositivo</strong> e escaneie o codigo abaixo:</p>
                <img src="${escapeHtml(qr.base64)}" alt="QR Code WhatsApp" style="max-width:260px;width:100%;border-radius:12px;border:1px solid var(--border-color);padding:8px;background:#fff;">
                ${qr.pairingCode ? `<p style="margin-top:0.75rem;">Codigo de pareamento: <code>${escapeHtml(qr.pairingCode)}</code></p>` : ''}
                <div style="margin-top:1rem;">
                  <button type="button" id="btn-wa-qr-done" class="btn btn-primary">Ja escaneei — Atualizar Status</button>
                </div>
              </div>
            `;
            qs('#btn-wa-qr-done', container)?.addEventListener('click', () => {
              closeModal();
              loadAndPaint();
            });
          } else {
            container.innerHTML = `<div class="alert-banner">A instancia ja pode estar conectada ou reiniciando. Clique em Atualizar para verificar.</div>`;
          }
        } catch (err) {
          container.innerHTML = `<div class="alert-banner alert-error">[ERRO] ${escapeHtml(err.message)}</div>`;
        }
      });
    });

    qsa('[data-wa-sample]', main).forEach((btn) => {
      btn.addEventListener('click', () => {
        const inp = qs('#wa-sim-msg', main);
        if (inp) {
          inp.value = btn.getAttribute('data-wa-sample') || '';
          inp.focus();
        }
      });
    });

    qs('#wa-sim-form', main)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = qs('#btn-wa-sim-send', main);
      btn.disabled = true;
      try {
        const res = await api.simulateWhatsAppMessage({
          phone: qs('#wa-sim-phone', main).value.trim(),
          group_jid: qs('#wa-sim-group', main).value.trim() || null,
          message: qs('#wa-sim-msg', main).value.trim(),
        });
        simLastReply = res?.result?.replyText || `[${res?.result?.status || 'IGNORADA'}] Mensagem ignorada pelo filtro de grupo.`;
        showToast('Comando WhatsApp processado!', 'success');
        await loadAndPaint();
      } catch (err) {
        showToast(`Erro no simulador: ${err.message}`, 'error');
        btn.disabled = false;
      }
    });

    qsa('[data-edit-wa-seller]', main).forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-edit-wa-seller');
        const found = sellers.find((x) => String(x.id) === String(id));
        if (found) openSellerModal(found);
      });
    });

    qsa('[data-del-wa-seller]', main).forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-wa-seller');
        btn.disabled = true;
        try {
          await api.deleteWhatsAppSeller(id);
          showToast('Vendedor removido.', 'info');
          loadAndPaint();
        } catch (err) {
          showToast(`Erro ao remover vendedor: ${err.message}`, 'error');
          btn.disabled = false;
        }
      });
    });
  }

  await loadAndPaint();
}

/* ==========================================================================
   3. Gestao de Administradores (#usuarios)
   ========================================================================== */

const ADMIN_ROLE_LABELS = {
  ADMIN: 'Administrador',
  MANAGER: 'Gerente',
  OPERATOR: 'Operador',
};

export async function renderAdminUsersView(ctx) {
  const { state, qs, qsa, openModal, closeModal, showToast } = ctx;
  const main = qs('#main-view');
  if (!main) return;

  let admins = [];
  let activeTab = 'equipe';
  let permissionsData = null;

  function paintPermissionsMatrix() {
    const roles = Array.isArray(permissionsData?.roles) ? permissionsData.roles : [];
    const perms = Array.isArray(permissionsData?.permissions) ? permissionsData.permissions : [];
    if (roles.length === 0 || perms.length === 0) {
      return `<div class="empty-state"><p>Nenhuma permissao disponivel.</p></div>`;
    }
    const head = roles.map((r) => `<th scope="col" style="text-align:center;white-space:nowrap;">${escapeHtml(r.label || r.role)}</th>`).join('');
    const rows = perms
      .map((p) => {
        const cells = roles
          .map((r) => {
            const has = Array.isArray(p.roles) && p.roles.includes(r.role);
            return `<td style="text-align:center;white-space:nowrap;">${has ? '[SIM]' : '-'}</td>`;
          })
          .join('');
        return `<tr><th scope="row" style="text-align:left;">${escapeHtml(p.label || p.key)}</th>${cells}</tr>`;
      })
      .join('');
    return `
      <div class="card" style="padding:0.5rem;">
        <div class="tabs-scroll" style="overflow-x:auto;" tabindex="0" role="region" aria-label="Matriz de permissoes por perfil">
          <table style="min-width:520px;width:100%;border-collapse:collapse;">
            <thead><tr><th scope="col" style="text-align:left;">Permissao</th>${head}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  async function loadAndPaint() {
    main.innerHTML = `<div class="card"><p>[INFO] Carregando administradores...</p></div>`;
    try {
      const res = await api.getAdminUsers();
      admins = Array.isArray(res?.admins) ? res.admins : [];
      paint();
    } catch (err) {
      main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar administradores: ${escapeHtml(err.message)}</div>`;
    }
  }

  function openAdminModal(admin = null) {
    const isEdit = Boolean(admin?.id);
    const isSelf = isEdit && state.admin?.id && String(state.admin.id) === String(admin.id);
    const html = `
      <form id="modal-admin-user-form" class="form-grid">
        <div id="adm-user-error" class="alert-banner alert-error hidden"></div>
        <div>
          <label for="adm-u-name">Nome Completo</label>
          <input type="text" id="adm-u-name" required minlength="2" maxlength="120" value="${escapeHtml(admin?.name || '')}" placeholder="Ex: Maria Clara" autofocus>
        </div>
        <div>
          <label for="adm-u-email">E-mail de Acesso</label>
          <input type="email" id="adm-u-email" required maxlength="160" value="${escapeHtml(admin?.email || '')}" placeholder="nome@doceluzvelas.com.br">
        </div>
        <div>
          <label for="adm-u-pass">${isEdit ? 'Nova Senha (deixe em branco para manter a atual)' : 'Senha Inicial (minimo 8 caracteres com letras e numeros)'}</label>
          <input type="password" id="adm-u-pass" ${isEdit ? '' : 'required minlength="8"'} autocomplete="new-password" placeholder="Ex: DoceLuz2026">
        </div>
        <div>
          <label for="adm-u-role">Perfil</label>
          <select id="adm-u-role">
            <option value="ADMIN" ${admin?.role === 'ADMIN' ? 'selected' : ''}>ADMIN (Administrador - acesso total)</option>
            <option value="MANAGER" ${admin?.role === 'MANAGER' ? 'selected' : ''}>MANAGER (Gerente)</option>
            <option value="OPERATOR" ${(admin?.role || 'OPERATOR') === 'OPERATOR' ? 'selected' : ''}>OPERATOR (Operador)</option>
          </select>
          <p class="text-muted-sm" style="margin:0.35rem 0 0;">
            Administrador: acesso total, inclusive equipe e acessos. Gerente: tudo, exceto gerir a equipe.
            Operador: rotina de produtos, clientes, catalogos, pedidos e estoque, sem painel, financeiro e WhatsApp.
          </p>
        </div>
        <label class="checkbox-row">
          <input type="checkbox" id="adm-u-active" ${admin?.is_active !== false ? 'checked' : ''} ${isSelf ? 'disabled' : ''}>
          <span>Conta ativa${isSelf ? ' (sua conta atual)' : ''}</span>
        </label>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
          <button type="submit" id="btn-save-adm-user" class="btn btn-primary">${isEdit ? 'Salvar Alteracoes' : 'Cadastrar Administrador'}</button>
        </div>
      </form>
    `;

    openModal(isEdit ? 'Editar Administrador' : 'Novo Administrador', html, (container) => {
      qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
      qs('#modal-admin-user-form', container)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errBox = qs('#adm-user-error', container);
        const btn = qs('#btn-save-adm-user', container);
        errBox?.classList.add('hidden');
        btn.disabled = true;

        const passVal = qs('#adm-u-pass', container).value;
        const payload = {
          name: qs('#adm-u-name', container).value.trim(),
          email: qs('#adm-u-email', container).value.trim().toLowerCase(),
          role: qs('#adm-u-role', container).value,
          is_active: Boolean(qs('#adm-u-active', container).checked),
          ...(passVal ? { password: passVal } : {}),
        };

        try {
          if (isEdit) {
            await api.updateAdminUser(admin.id, payload);
            showToast('Administrador atualizado com sucesso!', 'success');
          } else {
            await api.createAdminUser(payload);
            showToast('Novo administrador cadastrado!', 'success');
          }
          closeModal();
          loadAndPaint();
        } catch (err) {
          if (errBox) {
            errBox.textContent = `[ERRO] ${err.message}`;
            errBox.classList.remove('hidden');
          }
          btn.disabled = false;
        }
      });
    });
  }

  function paint() {
    const currentId = String(state.admin?.id || '');
    const listHtml =
      admins.length === 0
        ? `<div class="empty-state"><p>Nenhum administrador encontrado.</p></div>`
        : `<div class="orders-list">
            ${admins
              .map((a) => {
                const isSelf = currentId && String(a.id) === currentId;
                return `
                  <article class="card" style="padding:0.85rem 1rem;">
                    <div class="order-card-head">
                      <div>
                        <strong>${escapeHtml(a.name)}</strong>
                        ${isSelf ? '<span class="badge badge-warning" style="margin-left:0.35rem;">[VOCE]</span>' : ''}
                        <span class="badge ${a.is_active !== false ? 'badge-income' : 'badge-neutral'}" style="margin-left:0.35rem;">[${a.is_active !== false ? 'ATIVO' : 'INATIVO'}]</span>
                        <span class="badge badge-neutral" style="margin-left:0.35rem;">${escapeHtml(a.role_label || ADMIN_ROLE_LABELS[a.role] || a.role || 'Operador')}</span>
                        <div class="text-muted-sm">
                          E-mail: <code>${escapeHtml(a.email)}</code> |
                          Ultimo acesso: ${escapeHtml(a.last_login_at ? formatDateTimeBR(a.last_login_at) : 'Nunca acessou')}
                        </div>
                      </div>
                      <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
                        <button type="button" class="btn btn-secondary btn-sm" data-edit-adm="${escapeHtml(a.id)}">Editar / Senha</button>
                        ${
                          isSelf
                            ? ''
                            : `<button type="button" class="btn btn-danger btn-sm" data-del-adm="${escapeHtml(a.id)}">Excluir</button>`
                        }
                      </div>
                    </div>
                  </article>
                `;
              })
              .join('')}
          </div>`;

    main.innerHTML = `
      <div class="page-header">
        <div class="page-title-group">
          <h1>Administracao - Equipe e Acessos</h1>
          <p>Gerencie quem acessa o painel Doce Luz e o que cada perfil pode fazer (senhas protegidas com scrypt).</p>
        </div>
        <div class="page-actions">
          ${activeTab === 'equipe' ? '<button type="button" id="btn-new-adm-user" class="btn btn-primary">+ Novo Administrador</button>' : ''}
        </div>
      </div>
      <div class="tab-bar tabs-scroll" role="tablist" aria-label="Secoes da administracao" style="margin-bottom:1rem;">
        <button type="button" role="tab" aria-selected="${activeTab === 'equipe'}" class="tab-chip ${activeTab === 'equipe' ? 'active' : ''}" data-adm-tab="equipe">Equipe</button>
        <button type="button" role="tab" aria-selected="${activeTab === 'perfis'}" class="tab-chip ${activeTab === 'perfis' ? 'active' : ''}" data-adm-tab="perfis">Perfis e Permissoes</button>
      </div>
      ${activeTab === 'equipe' ? listHtml : paintPermissionsMatrix()}
    `;

    qs('#btn-new-adm-user', main)?.addEventListener('click', () => openAdminModal(null));

    qsa('[data-adm-tab]', main).forEach((btn) => {
      btn.addEventListener('click', async () => {
        activeTab = btn.getAttribute('data-adm-tab');
        if (activeTab === 'perfis' && !permissionsData) {
          try {
            permissionsData = await api.getAdminPermissions();
          } catch (err) {
            showToast(`Falha ao carregar permissoes: ${err.message}`, 'error');
            activeTab = 'equipe';
          }
        }
        paint();
      });
    });

    qsa('[data-edit-adm]', main).forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-edit-adm');
        const found = admins.find((x) => String(x.id) === String(id));
        if (found) openAdminModal(found);
      });
    });

    qsa('[data-del-adm]', main).forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-del-adm');
        const found = admins.find((x) => String(x.id) === String(id));
        const html = `
          <div class="form-grid">
            <p style="margin:0;color:var(--text-secondary);">
              Remover definitivamente o acesso administrativo de <strong>${escapeHtml(found?.email || id)}</strong>?
            </p>
            <div class="form-actions">
              <button type="button" class="btn btn-secondary" data-close-modal>Cancelar</button>
              <button type="button" id="btn-confirm-del-adm" class="btn btn-danger-solid">Confirmar Exclusao</button>
            </div>
          </div>
        `;
        openModal('Excluir Administrador', html, (container) => {
          qs('[data-close-modal]', container)?.addEventListener('click', closeModal);
          qs('#btn-confirm-del-adm', container)?.addEventListener('click', async (ev) => {
            ev.target.disabled = true;
            try {
              await api.deleteAdminUser(id);
              closeModal();
              showToast('Administrador removido com sucesso.', 'info');
              loadAndPaint();
            } catch (err) {
              showToast(`Erro ao excluir: ${err.message}`, 'error');
              ev.target.disabled = false;
            }
          });
        });
      });
    });
  }

  await loadAndPaint();
}
