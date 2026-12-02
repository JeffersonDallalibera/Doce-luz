/**
 * Integracao Mercado Pago (Checkout Pro + Webhook) sem dependencias externas.
 * Documentacao oficial: https://www.mercadopago.com.br/developers/pt/docs/checkout-pro
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const MP_API = 'https://api.mercadopago.com';

const STATUS_MAP = {
  approved: 'APROVADO',
  authorized: 'PENDENTE',
  in_process: 'PENDENTE',
  in_mediation: 'PENDENTE',
  pending: 'PENDENTE',
  rejected: 'RECUSADO',
  cancelled: 'CANCELADO',
  refunded: 'CANCELADO',
  charged_back: 'CANCELADO',
};

const METHOD_MAP = {
  pix: 'PIX',
  bank_transfer: 'PIX',
  credit_card: 'CARTAO_CREDITO',
  debit_card: 'CARTAO_DEBITO',
  prepaid_card: 'CARTAO_DEBITO',
  ticket: 'BOLETO',
};

export function mapMercadoPagoStatus(status) {
  return STATUS_MAP[String(status || '').toLowerCase()] || 'PENDENTE';
}

export function mapMercadoPagoMethod(paymentTypeId) {
  return METHOD_MAP[String(paymentTypeId || '').toLowerCase()] || null;
}

/**
 * Valida o header x-signature do webhook ("ts=<epoch>,v1=<hmac-hex>").
 * Manifesto assinado: "id:<data.id>;request-id:<x-request-id>;ts:<ts>;"
 * @returns {boolean}
 */
export function verifyMercadoPagoSignature({
  signatureHeader,
  requestId,
  dataId,
  secret,
  toleranceSeconds = 600,
  now = Date.now(),
}) {
  if (!secret || typeof signatureHeader !== 'string' || !dataId) return false;
  const parts = {};
  for (const chunk of signatureHeader.split(',')) {
    const [k, v] = chunk.split('=').map((x) => (x || '').trim());
    if (k && v) parts[k] = v;
  }
  if (!parts.ts || !parts.v1 || !/^[a-f0-9]{64}$/i.test(parts.v1)) return false;

  const tsNumber = Number(parts.ts);
  if (!Number.isFinite(tsNumber)) return false;
  const tsMs = tsNumber > 1e12 ? tsNumber : tsNumber * 1000;
  if (Math.abs(now - tsMs) > toleranceSeconds * 1000) return false;

  let manifest = `id:${String(dataId).toLowerCase()};`;
  if (requestId) manifest += `request-id:${requestId};`;
  manifest += `ts:${parts.ts};`;

  const expected = createHmac('sha256', secret).update(manifest).digest();
  const received = Buffer.from(parts.v1, 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/**
 * @param {{ accessToken: string, fetchImpl?: typeof fetch }} options
 */
export function createMercadoPagoClient({ accessToken, fetchImpl = globalThis.fetch }) {
  if (!accessToken) {
    throw new Error('MP_ACCESS_TOKEN e obrigatorio para PAYMENT_MODE=mercadopago.');
  }

  async function call(method, pathName, body, extraHeaders = {}) {
    const response = await fetchImpl(`${MP_API}${pathName}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!response.ok) {
      const err = new Error(`Mercado Pago respondeu HTTP ${response.status}`);
      err.statusCode = 502;
      err.detail = text.slice(0, 300);
      throw err;
    }
    return json;
  }

  return {
    /**
     * Cria uma preferencia de Checkout Pro para o pedido da loja.
     */
    async createPreference(order, customer, { publicBaseUrl }) {
      const base = String(publicBaseUrl || '').replace(/\/+$/, '');
      const preference = await call(
        'POST',
        '/checkout/preferences',
        {
          external_reference: order.id,
          statement_descriptor: 'DOCELUZ',
          // Quantidades fracionadas (KG) viram 1 linha com o total, pois o MP exige inteiro
          items: order.items.map((item) => {
            const qty = Number(item.quantity);
            const integer = Number.isInteger(qty) && qty > 0;
            return {
              id: item.product_id,
              title: String(item.product_name).slice(0, 120),
              quantity: integer ? qty : 1,
              unit_price: integer ? Number(item.unit_price) : Number(item.line_total),
              currency_id: 'BRL',
            };
          }),
          payer: { name: customer.name, email: customer.email },
          back_urls: {
            success: `${base}/#pedido/${order.id}`,
            pending: `${base}/#pedido/${order.id}`,
            failure: `${base}/#pedido/${order.id}`,
          },
          auto_return: 'approved',
          notification_url: `${base}/api/payments/webhook/mercadopago`,
        },
        { 'X-Idempotency-Key': `pref-${order.id}` }
      );
      return { id: preference.id, initPoint: preference.init_point };
    },

    async getPayment(paymentId) {
      return call('GET', `/v1/payments/${encodeURIComponent(String(paymentId))}`);
    },
  };
}
