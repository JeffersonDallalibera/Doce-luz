import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createApp } from './app.mjs';
import { createMemoryStore } from './store.mjs';
import { createResendTransport } from './mailer.mjs';
import { createMercadoPagoClient } from './payments/mercadopago.mjs';
import { createPgPersistence } from './db/pg-persistence.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

if (fs.existsSync(ENV_PATH) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(ENV_PATH);
}

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.length < 32)) {
  console.error('[ERRO] AUTH_SECRET deve ter pelo menos 32 caracteres em producao.');
  process.exit(1);
}
if (!process.env.AUTH_SECRET) {
  console.log('[WARN] AUTH_SECRET nao definido: usando segredo aleatorio (sessoes expiram ao reiniciar).');
}

const PAYMENT_MODE = process.env.PAYMENT_MODE || 'simulated';
const MAIL_MODE = process.env.MAIL_MODE || 'console';
const ORDER_EXPIRY_MINUTES = Number(process.env.ORDER_EXPIRY_MINUTES) || 0;

if (isProduction && !process.env.PUBLIC_BASE_URL) {
  console.log('[WARN] PUBLIC_BASE_URL nao definido: links de e-mail e retorno de pagamento ficarao incompletos.');
}

const adminSeed = {
  email: process.env.ADMIN_EMAIL,
  password: process.env.ADMIN_PASSWORD,
  name: process.env.ADMIN_NAME,
};
// Em producao com banco, nao gera dados de demonstracao
const store = createMemoryStore({
  adminSeed,
  seedDemo: process.env.SEED_DEMO ? process.env.SEED_DEMO === 'true' : !process.env.DATABASE_URL,
});

let persistence = null;
if (process.env.DATABASE_URL) {
  try {
    persistence = await createPgPersistence({
      connectionString: process.env.DATABASE_URL,
      store,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    });
    await persistence.load();
  } catch (err) {
    console.error(`[ERRO] Nao foi possivel conectar ao PostgreSQL: ${err?.message || err}`);
    process.exit(1);
  }
} else if (isProduction) {
  console.log('[ALERTA] DATABASE_URL nao definido em producao: os dados ficam somente em memoria e serao perdidos ao reiniciar.');
}

let transport = null;
if (MAIL_MODE === 'resend') {
  if (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM) {
    console.error('[ERRO] MAIL_MODE=resend exige RESEND_API_KEY e MAIL_FROM.');
    process.exit(1);
  }
  transport = createResendTransport({
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.MAIL_FROM,
    replyTo: process.env.MAIL_REPLY_TO || null,
  });
}

let mercadoPago = null;
if (PAYMENT_MODE === 'mercadopago') {
  if (!process.env.MP_ACCESS_TOKEN || !process.env.MP_WEBHOOK_SECRET) {
    console.error('[ERRO] PAYMENT_MODE=mercadopago exige MP_ACCESS_TOKEN e MP_WEBHOOK_SECRET.');
    process.exit(1);
  }
  mercadoPago = createMercadoPagoClient({ accessToken: process.env.MP_ACCESS_TOKEN });
}

const WHATSAPP_MODE = process.env.WHATSAPP_MODE || 'simulated';
if (WHATSAPP_MODE === 'evolution' && (process.env.WHATSAPP_WEBHOOK_TOKEN || '').length < 24) {
  console.error('[ERRO] WHATSAPP_MODE=evolution exige WHATSAPP_WEBHOOK_TOKEN com pelo menos 24 caracteres.');
  process.exit(1);
}
if (WHATSAPP_MODE === 'meta' && !process.env.WHATSAPP_APP_SECRET) {
  console.error('[ERRO] WHATSAPP_MODE=meta exige WHATSAPP_APP_SECRET para validar a assinatura do webhook.');
  process.exit(1);
}
if (isProduction && WHATSAPP_MODE === 'simulated') {
  console.log('[INFO] WHATSAPP_MODE=simulated em producao: webhook WhatsApp desabilitado (403).');
}
if (isProduction && !process.env.TRUST_PROXY_HOPS) {
  console.log('[WARN] TRUST_PROXY_HOPS nao definido: atras de proxy, todos os clientes compartilharao o IP do proxy no rate limit.');
}

const app = createApp({
  store,
  authSecret: process.env.AUTH_SECRET,
  adminSeed,
  mail: { mode: MAIL_MODE, transport },
  payments: {
    mode: PAYMENT_MODE,
    mercadoPago,
    webhookSecret: process.env.MP_WEBHOOK_SECRET || '',
    pix: {
      key: process.env.PIX_KEY || '',
      merchantName: process.env.PIX_MERCHANT_NAME || 'Doce Luz Velas',
      merchantCity: process.env.PIX_MERCHANT_CITY || 'Sao Paulo',
    },
  },
  orderExpiryMinutes: ORDER_EXPIRY_MINUTES,
  persistence,
});

const server = http.createServer(app.handler);
server.listen(PORT, HOST, () => {
  console.log(`[OK] Doce Luz rodando em http://${HOST}:${PORT}`);
  console.log(`[INFO] Dados: ${persistence ? 'PostgreSQL (DATABASE_URL)' : 'memoria (sem DATABASE_URL)'}`);
  console.log(`[INFO] Pagamentos: ${PAYMENT_MODE} | E-mail: ${MAIL_MODE} -> ${app.mailer.notifyEmail}`);
  console.log(`[INFO] Pix estatico: ${process.env.PIX_KEY ? 'habilitado' : 'desabilitado (PIX_KEY ausente)'}`);
  console.log(`[INFO] WhatsApp: ${process.env.WHATSAPP_MODE || 'simulated'}${process.env.WHATSAPP_ALLOWED_GROUP_JID ? ` | Grupo: ${process.env.WHATSAPP_ALLOWED_GROUP_JID}` : ''}`);
});

let expiryTimer = null;
if (isProduction && PAYMENT_MODE !== 'mercadopago') {
  console.log(
    '[WARN] Pagamento online desativado em producao (PAYMENT_MODE != mercadopago): pedidos ficam PENDENTES ate a baixa manual no painel (#pedidos-online).'
  );
}

if (ORDER_EXPIRY_MINUTES > 0) {
  console.log(`[INFO] Pedidos nao pagos serao cancelados apos ${app.config.orderExpiryMinutes} minutos.`);
  expiryTimer = setInterval(() => {
    app.runOrderExpiry().then(
      (expired) => {
        if (expired.length > 0) console.log(`[INFO] ${expired.length} pedido(s) expirado(s) cancelado(s).`);
      },
      (err) => console.error(`[ERRO] Falha na rotina de expiracao: ${err?.message || err}`)
    );
  }, 5 * 60 * 1000);
  expiryTimer.unref();
}

function shutdown(signal) {
  console.log(`[INFO] Recebido ${signal}, encerrando servidor...`);
  if (expiryTimer) clearInterval(expiryTimer);
  server.close(async () => {
    if (persistence) await persistence.close().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
