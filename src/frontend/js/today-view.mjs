/**
 * Tela Hoje (#hoje): pendencias do dia para o administrador.
 * Consome GET /api/today e apresenta cards por bloco com contagem, total e atalho.
 */

import { api } from './api.mjs';
import { escapeHtml, formatCurrency, formatDateBR } from './formatters.mjs';

const FULFILLMENT_LABELS = {
  RECEBIDO: 'Recebido',
  EM_PREPARO: 'Em preparo',
  PRONTO: 'Pronto',
};

const DELIVERY_LABELS = {
  RETIRADA: 'Retirada',
  ENTREGA: 'Entrega',
};

function emptyBlock() {
  return `<p class="empty-state" style="margin:0;padding:1rem;">Nada pendente</p>`;
}

function listBlock(items) {
  if (!items.length) return emptyBlock();
  return `<ul class="today-list">${items.join('')}</ul>`;
}

function card({ title, count, total, href, linkLabel, body, tone }) {
  const totalHtml =
    total === null || total === undefined
      ? ''
      : `<span class="today-card__total">${escapeHtml(formatCurrency(total))}</span>`;
  return `
    <section class="card today-card${tone ? ` today-card--${tone}` : ''}">
      <div class="card-header">
        <h2 class="card-title">${escapeHtml(title)}</h2>
        <span class="badge ${count > 0 ? 'badge-warning' : 'badge-income'}">${Number(count) || 0}</span>
      </div>
      ${totalHtml}
      ${body}
      <a class="btn btn-sm btn-secondary today-card__link" href="${escapeHtml(href)}">${escapeHtml(linkLabel)}</a>
    </section>`;
}

function orderRow(o) {
  const status = FULFILLMENT_LABELS[o.fulfillment_status] || o.fulfillment_status || '-';
  const delivery = DELIVERY_LABELS[o.delivery_method] || o.delivery_method || '-';
  return `<li class="today-list__item">
    <span><strong>${escapeHtml(o.numero || '-')}</strong> ${escapeHtml(o.cliente || 'Cliente')}
      <small class="text-muted">(${escapeHtml(status)} / ${escapeHtml(delivery)})</small></span>
    <span>${escapeHtml(formatCurrency(o.total))}</span>
  </li>`;
}

function entryRow(e) {
  const late = e.vencida ? ' <span class="badge badge-expense">Vencida</span>' : '';
  return `<li class="today-list__item">
    <span>${escapeHtml(e.descricao || 'Lancamento')} <small class="text-muted">${escapeHtml(formatDateBR(e.data))}</small>${late}</span>
    <span>${escapeHtml(formatCurrency(e.valor))}</span>
  </li>`;
}

function stockRow(p) {
  return `<li class="today-list__item">
    <span>${escapeHtml(p.name)}</span>
    <span>${escapeHtml(String(p.stock_qty))} / min. ${escapeHtml(String(p.min_stock_qty))}</span>
  </li>`;
}

export function buildTodayHtml(data) {
  const d = data || {};
  const pedidos = d.pedidosLoja || { quantidade: 0, itens: [] };
  const pagtos = d.pagamentosPendentes || { quantidade: 0, total: 0, itens: [] };
  const contas = d.contasVencendo || { quantidade: 0, total: 0, itens: [] };
  const receber = d.aReceber || { quantidade: 0, total: 0, itens: [] };
  const estoque = d.estoqueBaixo || { quantidade: 0, itens: [] };
  const vendas = d.vendasHoje || { quantidade: 0, total: 0 };

  const cards = [
    card({
      title: 'Pedidos da loja em andamento',
      count: pedidos.quantidade,
      total: null,
      href: '#pedidos-online',
      linkLabel: 'Ver pedidos online',
      body: listBlock((pedidos.itens || []).slice(0, 5).map(orderRow)),
    }),
    card({
      title: 'Pagamentos pendentes',
      count: pagtos.quantidade,
      total: pagtos.total,
      href: '#pedidos-online',
      linkLabel: 'Ver pedidos online',
      body: listBlock((pagtos.itens || []).slice(0, 5).map(orderRow)),
    }),
    ...(d.financeiroOculto ? [] : [card({
      title: 'Contas a pagar (7 dias)',
      count: contas.quantidade,
      total: contas.total,
      href: '#financeiro',
      linkLabel: 'Abrir financeiro',
      tone: (contas.itens || []).some((i) => i.vencida) ? 'alert' : '',
      body: listBlock((contas.itens || []).slice(0, 5).map(entryRow)),
    }),
    card({
      title: 'A receber (7 dias)',
      count: receber.quantidade,
      total: receber.total,
      href: '#financeiro',
      linkLabel: 'Abrir financeiro',
      body: listBlock((receber.itens || []).slice(0, 5).map(entryRow)),
    })]),
    card({
      title: 'Estoque baixo',
      count: estoque.quantidade,
      total: null,
      href: '#estoque',
      linkLabel: 'Abrir estoque',
      body: listBlock((estoque.itens || []).slice(0, 5).map(stockRow)),
    }),
  ].join('');

  return `
    <div class="today-view">
      <div class="card today-summary">
        <div>
          <p class="text-muted" style="margin:0;">Vendas de hoje (${escapeHtml(formatDateBR(d.hoje))})</p>
          <strong class="today-summary__value">${escapeHtml(formatCurrency(vendas.total))}</strong>
          <span class="text-muted">${Number(vendas.quantidade) || 0} venda(s)</span>
        </div>
        <button type="button" class="btn btn-sm btn-secondary" id="today-refresh">Atualizar</button>
      </div>
      <div class="today-grid">${cards}</div>
    </div>`;
}

export async function renderTodayView(ctx) {
  const { qs } = ctx;
  const main = qs('#main-view');
  if (!main) return;

  async function load() {
    main.innerHTML = `<div class="card"><p>[INFO] Carregando pendencias de hoje...</p></div>`;
    try {
      const res = await api.getToday();
      main.innerHTML = buildTodayHtml(res);
      const btn = qs('#today-refresh');
      if (btn) btn.addEventListener('click', load);
    } catch (err) {
      main.innerHTML = `<div class="alert-banner alert-error">[ERRO] Falha ao carregar a tela Hoje: ${escapeHtml(err.message)}</div>`;
    }
  }

  await load();
}
