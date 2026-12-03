/**
 * Links de WhatsApp (wa.me) com mensagens prontas para clientes.
 * Modulo puro: sem API, sem custo, sem dependencias do DOM.
 */

import { escapeHtml, formatCurrency } from './formatters.mjs';

const ASSINATURA = 'Doce Luz Velas';

export const WA_ICON_SVG =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 20.5l1.6-5.4A8.4 8.4 0 1 1 21 11.5z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .8c-1-.4-1.9-1.3-2.3-2.3l.8-1-1-2z"/></svg>';

/**
 * Normaliza telefone brasileiro para formato wa.me (55 + DDD + numero).
 * Aceita com/sem 55 e com/sem o 9o digito. Retorna null se invalido.
 */
export function normalizeBrPhoneForWa(phone) {
  let digits = String(phone ?? '').replace(/\D+/g, '');
  if (!digits) return null;
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  if (digits.length !== 10 && digits.length !== 11) return null;
  const ddd = digits.slice(0, 2);
  let numero = digits.slice(2);
  if (ddd[0] === '0') return null;
  if (numero.length === 8 && /^[6-9]/.test(numero)) {
    // Celular antigo sem o 9o digito.
    numero = `9${numero}`;
  }
  if (numero.length === 9 && numero[0] !== '9') return null;
  if (numero.length !== 8 && numero.length !== 9) return null;
  if (/^(\d)\1+$/.test(numero)) return null;
  return `55${ddd}${numero}`;
}

export function buildWaLink(phone, message) {
  const numero = normalizeBrPhoneForWa(phone);
  if (!numero) return null;
  const texto = String(message ?? '');
  return texto
    ? `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`
    : `https://wa.me/${numero}`;
}

function primeiroNome(nome) {
  return String(nome ?? '').trim().split(/\s+/)[0] || '';
}

function saudacao(nome) {
  const n = primeiroNome(nome);
  return n ? `Ola, ${n}!` : 'Ola!';
}

function numeroPedido(pedido) {
  return String(pedido?.order_number ?? pedido?.numero ?? '').trim();
}

function nomePedido(pedido) {
  return pedido?.customer_name ?? pedido?.nomeCliente ?? '';
}

function totalPedido(pedido) {
  return pedido?.total_amount ?? pedido?.total ?? 0;
}

export function mensagemConfirmacaoPedido(pedido) {
  return [
    saudacao(nomePedido(pedido)),
    `Recebemos o seu pedido ${numeroPedido(pedido)} no valor de ${formatCurrency(totalPedido(pedido))} e ele ja esta confirmado.`,
    'Avisaremos assim que ele estiver pronto. Qualquer duvida, e so responder esta mensagem.',
    'Obrigada pela preferencia!',
    ASSINATURA,
  ].join('\n\n');
}

export function mensagemPedidoPronto(pedido) {
  const entrega = String(pedido?.delivery_method ?? '').toUpperCase() === 'ENTREGA';
  const corpo = entrega
    ? `Seu pedido ${numeroPedido(pedido)} esta pronto e sera enviado para o endereco informado. Combinaremos os detalhes da entrega por aqui.`
    : `Seu pedido ${numeroPedido(pedido)} esta pronto para retirada. Me avise o melhor horario para voce buscar.`;
  return [saudacao(nomePedido(pedido)), corpo, 'Obrigada pela preferencia!', ASSINATURA].join('\n\n');
}

export function mensagemCobranca(pedido) {
  return [
    saudacao(nomePedido(pedido)),
    `Passando para lembrar do pagamento do pedido ${numeroPedido(pedido)}, no valor de ${formatCurrency(totalPedido(pedido))}.`,
    'Se ja efetuou o pagamento, desconsidere esta mensagem e, por favor, nos envie o comprovante. Estamos a disposicao para ajudar.',
    ASSINATURA,
  ].join('\n\n');
}

export function mensagemCatalogo({ nomeCliente, titulo, url } = {}) {
  return [
    saudacao(nomeCliente),
    `Preparamos o catalogo "${String(titulo ?? '').trim()}" com nossas velas artesanais. Confira pelo link:`,
    String(url ?? '').trim(),
    ASSINATURA,
  ].join('\n\n');
}

export function mensagemSaudacao(nomeCliente) {
  return `${saudacao(nomeCliente)} Aqui e da ${ASSINATURA}.`;
}

/**
 * HTML de um botao/link de WhatsApp; desabilitado quando o telefone e invalido.
 * Toda string interpolada passa por escapeHtml.
 */
export function renderWaButton({ phone, message, label = 'WhatsApp', extraClass = 'btn-outline' }) {
  const href = buildWaLink(phone, message);
  if (!href) {
    return `<button type="button" class="btn ${escapeHtml(extraClass)} btn-sm btn-wa" disabled aria-disabled="true" title="Telefone ausente ou invalido: cadastre um telefone com DDD para usar o WhatsApp">${WA_ICON_SVG}<span>${escapeHtml(label)}</span></button>`;
  }
  return `<a class="btn ${escapeHtml(extraClass)} btn-sm btn-wa" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" title="Abrir conversa no WhatsApp">${WA_ICON_SVG}<span>${escapeHtml(label)}</span></a>`;
}
