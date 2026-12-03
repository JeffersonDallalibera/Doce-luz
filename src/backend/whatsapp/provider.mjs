/**
 * Adaptador de Provedor WhatsApp (Simulated | Evolution API v2 | Meta Cloud API).
 * Suporta conversas 1-a-1 e Grupos de WhatsApp (@g.us) via Evolution API.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { normalizeWhatsAppPhone } from '../security/validation.mjs';

/**
 * Verifica assinatura HMAC-SHA256 do webhook Meta WhatsApp Cloud API (X-Hub-Signature-256).
 * @param {{ rawBody: Buffer | string, signatureHeader?: string, appSecret?: string }} params
 */
export function verifyMetaWhatsAppSignature({ rawBody, signatureHeader, appSecret }) {
  if (!signatureHeader || !appSecret) return false;
  const match = /^sha256=([a-f0-9]{64})$/i.exec(String(signatureHeader).trim());
  if (!match) return false;
  const expected = createHmac('sha256', String(appSecret))
    .update(Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''), 'utf8'))
    .digest('hex');
  const a = Buffer.from(match[1].toLowerCase(), 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export const MIN_WEBHOOK_TOKEN_LENGTH = 24;

/**
 * Compara o token compartilhado do webhook (Evolution API / simulador) em tempo constante.
 * Retorna false se o token esperado nao estiver configurado ou for curto demais (fail-closed).
 * @param {unknown} provided
 * @param {unknown} expected
 * @returns {boolean}
 */
export function verifyWhatsAppWebhookToken(provided, expected) {
  if (typeof expected !== 'string' || expected.length < MIN_WEBHOOK_TOKEN_LENGTH) return false;
  if (typeof provided !== 'string' || provided.length === 0 || provided.length > 512) return false;
  const a = createHash('sha256').update(provided, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

/**
 * Normaliza payloads de webhook recebidos (Meta Cloud API ou Evolution API v2)
 * para uma lista uniforme de mensagens de entrada.
 * @param {string} mode
 * @param {any} payload
 * @returns {Array<{ externalMessageId: string, senderPhone: string, replyTarget: string, groupJid: string | null, isGroup: boolean, text: string }>}
 */
export function extractInboundWhatsAppMessages(mode, payload) {
  if (!payload || typeof payload !== 'object') return [];
  const results = [];

  // 1. Evolution API v2 (MESSAGES_UPSERT)
  if (mode === 'evolution' || payload.event === 'messages.upsert' || payload.data?.key) {
    const event = String(payload.event || '').toLowerCase();
    if (event && event !== 'messages.upsert') return [];
    const data = payload.data || payload;
    const key = data.key || {};
    if (key.fromMe === true) return [];

    const remoteJid = String(key.remoteJid || '');
    const isGroup = remoteJid.endsWith('@g.us');
    const rawSender = isGroup ? (key.participant || data.participant || '') : remoteJid;
    const senderPhone = normalizeWhatsAppPhone(rawSender);

    const msg = data.message || {};
    const text =
      msg.conversation ||
      msg.extendedTextMessage?.text ||
      msg.imageMessage?.caption ||
      msg.videoMessage?.caption ||
      '';

    if (senderPhone && String(text).trim()) {
      results.push({
        externalMessageId: String(key.id || `evo-${Date.now()}`),
        senderPhone,
        replyTarget: isGroup ? remoteJid : senderPhone,
        groupJid: isGroup ? remoteJid : null,
        isGroup,
        text: String(text).trim(),
      });
    }
    return results;
  }

  // 2. Meta WhatsApp Cloud API
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const messages = Array.isArray(change?.value?.messages) ? change.value.messages : [];
      for (const m of messages) {
        if (m?.type !== 'text' || !m?.text?.body) continue;
        const senderPhone = normalizeWhatsAppPhone(m.from);
        if (!senderPhone) continue;
        results.push({
          externalMessageId: String(m.id || `meta-${Date.now()}`),
          senderPhone,
          replyTarget: senderPhone,
          groupJid: null,
          isGroup: false,
          text: String(m.text.body).trim(),
        });
      }
    }
  }
  return results;
}

/**
 * Fabrica do provedor de envio de respostas WhatsApp.
 */
export function createWhatsAppProvider({
  mode = 'simulated',
  metaAccessToken = '',
  metaPhoneNumberId = '',
  evolutionUrl = '',
  evolutionInstance = 'doceluz',
  evolutionApiKey = '',
  logger = console,
  fetchFn = globalThis.fetch,
} = {}) {
  async function sendText({ to, text }) {
    if (!to || !text) return { sent: false, mode };

    if (mode === 'evolution') {
      if (!evolutionUrl || !evolutionApiKey || !evolutionInstance) {
        logger.log?.(`[WARN] Evolution API nao configurada completamente para envio a ${to}.`);
        return { sent: false, mode };
      }
      const endpoint = `${evolutionUrl.replace(/\/+$/, '')}/message/sendText/${encodeURIComponent(evolutionInstance)}`;
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: evolutionApiKey,
        },
        body: JSON.stringify({
          number: to,
          text,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Evolution API respondeu HTTP ${res.status}: ${body.slice(0, 180)}`);
      }
      return { sent: true, mode };
    }

    if (mode === 'meta') {
      if (!metaAccessToken || !metaPhoneNumberId) {
        logger.log?.(`[WARN] Meta WhatsApp Cloud API nao configurada completamente para envio a ${to}.`);
        return { sent: false, mode };
      }
      const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(metaPhoneNumberId)}/messages`;
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${metaAccessToken}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to,
          type: 'text',
          text: { body: text },
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Meta WhatsApp API respondeu HTTP ${res.status}: ${body.slice(0, 180)}`);
      }
      return { sent: true, mode };
    }

    // Modo simulated: sem I/O externo
    return { sent: true, mode: 'simulated', to, text };
  }

  async function getConnectionState() {
    if (mode !== 'evolution') {
      return { mode, connected: mode === 'simulated', state: mode === 'simulated' ? 'simulated' : 'unknown', instance: evolutionInstance };
    }
    if (!evolutionUrl || !evolutionApiKey || !evolutionInstance) {
      return { mode, connected: false, state: 'unconfigured', instance: evolutionInstance };
    }
    try {
      const endpoint = `${evolutionUrl.replace(/\/+$/, '')}/instance/connectionState/${encodeURIComponent(evolutionInstance)}`;
      const res = await fetchFn(endpoint, {
        headers: { apikey: evolutionApiKey },
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json().catch(() => null);
      const state = data?.instance?.state || (res.ok ? 'unknown' : `http_${res.status}`);
      return { mode, connected: state === 'open', state, instance: evolutionInstance };
    } catch (err) {
      return { mode, connected: false, state: 'unreachable', error: err?.message || 'timeout', instance: evolutionInstance };
    }
  }

  async function getQrCode() {
    if (mode !== 'evolution' || !evolutionUrl || !evolutionApiKey || !evolutionInstance) {
      return { ok: false, error: 'Evolution API nao esta ativa ou configurada.' };
    }
    const endpoint = `${evolutionUrl.replace(/\/+$/, '')}/instance/connect/${encodeURIComponent(evolutionInstance)}`;
    const res = await fetchFn(endpoint, {
      headers: { apikey: evolutionApiKey },
      signal: AbortSignal.timeout(20000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: `Evolution API respondeu HTTP ${res.status}` };
    }
    const base64 = data?.base64 || data?.qrcode?.base64 || null;
    const pairingCode = data?.pairingCode || null;
    return { ok: true, base64, pairingCode, instance: evolutionInstance };
  }

  return { mode, sendText, getConnectionState, getQrCode };
}
