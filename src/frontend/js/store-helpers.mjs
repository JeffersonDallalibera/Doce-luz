/**
 * Funcoes puras da Loja Online Doce Luz (carrinho, status, mascaras de pagamento).
 * Sem acesso a DOM para permitir testes isolados em Node.js.
 */

const ORDER_STATUS_LABELS = {
  PENDENTE: 'Aguardando Pagamento',
  PAGO: 'Pago',
  CANCELADO: 'Cancelado',
};

const PAYMENT_STATUS_LABELS = {
  PENDENTE: 'Pendente',
  APROVADO: 'Aprovado',
  RECUSADO: 'Recusado',
  CANCELADO: 'Cancelado',
};

const DELIVERY_LABELS = {
  RETIRADA: 'Retirada no Atelie',
  ENTREGA: 'Entrega no Endereco',
};

export const STORE_PAYMENT_METHODS = ['PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'BOLETO'];
export const STORE_DELIVERY_METHODS = ['RETIRADA', 'ENTREGA'];

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

/**
 * Consolida o carrinho com base nos itens do catalogo ativo.
 * @param {Array<{product_id: string, name: string, unit?: string, final_price: number}>} catalogItems
 * @param {Map<string, number> | Record<string, number>} cart
 */
export function computeCartSummary(catalogItems, cart) {
  const getQty = (id) => {
    if (cart instanceof Map) return Number(cart.get(id) || 0);
    if (cart && typeof cart === 'object') return Number(cart[id] || 0);
    return 0;
  };

  const lines = [];
  let count = 0;
  let total = 0;
  for (const item of Array.isArray(catalogItems) ? catalogItems : []) {
    const qty = getQty(item.product_id);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const lineTotal = round2(qty * Number(item.final_price || 0));
    lines.push({
      product_id: item.product_id,
      name: item.name,
      unit: item.unit || 'UN',
      quantity: qty,
      unit_price: Number(item.final_price || 0),
      line_total: lineTotal,
    });
    count += qty;
    total = round2(total + lineTotal);
  }
  return { lines, count, total };
}

/**
 * Converte o carrinho para o payload aceito por POST /api/store/orders (sem precos).
 */
export function cartToOrderItems(cart) {
  const entries = cart instanceof Map ? [...cart.entries()] : Object.entries(cart || {});
  return entries
    .map(([productId, qty]) => ({ product_id: String(productId), quantity: Number(qty) }))
    .filter((item) => item.product_id && Number.isFinite(item.quantity) && item.quantity > 0);
}

export function formatOrderStatusLabel(status) {
  return ORDER_STATUS_LABELS[status] || String(status || '-');
}

export function formatPaymentStatusLabel(status) {
  return PAYMENT_STATUS_LABELS[status] || String(status || '-');
}

export function formatDeliveryLabel(method) {
  return DELIVERY_LABELS[method] || String(method || '-');
}

export function orderStatusBadgeClass(status) {
  if (status === 'PAGO' || status === 'APROVADO') return 'badge-income';
  if (status === 'CANCELADO' || status === 'RECUSADO') return 'badge-expense';
  return 'badge-warning';
}

/**
 * Mascara de numero de cartao: apenas digitos, agrupados de 4 em 4 (max 19 digitos).
 */
export function formatCardNumberInput(raw) {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

/**
 * Mascara de validade MM/AA.
 */
export function formatCardExpiryInput(raw) {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

/**
 * Codigo PIX copia-e-cola SIMULADO (ambiente de desenvolvimento, sem valor fiscal).
 */
export function buildSimulatedPixCode(orderNumber, amount) {
  const cents = Math.round(Number(amount || 0) * 100);
  return `00020126SIMULADO-DOCELUZ-${String(orderNumber || '')}-${cents}`;
}

/**
 * Linha digitavel de boleto SIMULADA (ambiente de desenvolvimento).
 */
export function buildSimulatedBoletoLine(orderNumber, amount) {
  const digits = String(orderNumber || '').replace(/\D/g, '').padStart(10, '0').slice(-10);
  const cents = String(Math.round(Number(amount || 0) * 100)).padStart(10, '0').slice(-10);
  return `00190.00009 ${digits.slice(0, 5)}.${digits.slice(5)} 00000.000000 1 ${cents}`;
}

export function firstName(fullName) {
  const name = String(fullName || '').trim();
  return name ? name.split(/\s+/)[0] : '';
}

const FULFILLMENT_LABELS = {
  RECEBIDO: 'Recebido',
  EM_PREPARO: 'Em Preparo',
  PRONTO: 'Pronto',
  ENVIADO: 'Enviado',
  ENTREGUE: 'Entregue',
  CANCELADO: 'Cancelado',
};

export const FULFILLMENT_STATUSES = Object.keys(FULFILLMENT_LABELS);

export function formatFulfillmentLabel(status) {
  return FULFILLMENT_LABELS[status] || String(status || '-');
}

/**
 * Extrai o token de redefinicao de senha de uma rota hash (#conta?reset=<64 hex>).
 */
export function parseResetTokenFromHash(rawHash) {
  const match = /[?&]reset=([a-f0-9]{64})(?:&|$)/i.exec(String(rawHash || ''));
  return match ? match[1].toLowerCase() : '';
}