import { verifyToken } from './crypto.mjs';

const CSP_POLICY =
  "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";

const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=()';
const AUTH_COOKIE_NAME = 'doceluz_token';
const BEARER_PATTERN = /^Bearer\s+([A-Za-z0-9._\-~+/=]+)$/i;
const TOKEN_SAFE_CHARS = /^[A-Za-z0-9._\-~+/=]+$/;
const ALLOWED_ADMIN_ROLES = new Set(['ADMIN', 'MANAGER', 'OPERATOR', 'SUPERADMIN', 'SUPER_ADMIN', 'OWNER']);
const MAX_TRACKED_BUCKETS = 5000;

/**
 * Aplica cabecalhos HTTP defensivos em todas as respostas.
 * @param {import('node:http').ServerResponse} res
 */
export function applySecurityHeaders(res) {
  if (!res || typeof res.setHeader !== 'function') {
    return res;
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  res.setHeader('Content-Security-Policy', CSP_POLICY);
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');

  return res;
}

/**
 * Cria limitador de requisicoes em memoria por chave (IP/rota/conta).
 * @param {{ windowMs?: number, maxRequests?: number, nowFn?: () => number }} [options]
 */
export function createRateLimiter({
  windowMs = 60000,
  maxRequests = 10,
  nowFn = Date.now,
} = {}) {
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new RangeError('[ERRO] windowMs deve ser um numero positivo.');
  }
  if (!Number.isInteger(maxRequests) || maxRequests <= 0) {
    throw new RangeError('[ERRO] maxRequests deve ser um inteiro positivo.');
  }

  const buckets = new Map();

  function pruneExpired(now) {
    if (buckets.size <= MAX_TRACKED_BUCKETS) {
      return;
    }
    for (const [k, entry] of buckets.entries()) {
      if (now >= entry.resetAt) {
        buckets.delete(k);
      }
    }
  }

  return {
    check(key) {
      const normalizedKey = String(key || 'anonymous');
      const now = nowFn();
      pruneExpired(now);

      const existing = buckets.get(normalizedKey);
      if (!existing || now >= existing.resetAt) {
        const fresh = { count: 1, resetAt: now + windowMs };
        buckets.set(normalizedKey, fresh);
        return {
          allowed: true,
          remaining: maxRequests - 1,
          retryAfterSeconds: 0,
        };
      }

      if (existing.count < maxRequests) {
        existing.count += 1;
        return {
          allowed: true,
          remaining: maxRequests - existing.count,
          retryAfterSeconds: 0,
        };
      }

      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    },

    reset(key) {
      if (key === undefined) {
        buckets.clear();
        return;
      }
      buckets.delete(String(key || 'anonymous'));
    },
  };
}

/**
 * Extrai token assinado do header Authorization: Bearer <token> ou do cookie doceluz_token.
 * @param {import('node:http').IncomingMessage | { headers?: Record<string, unknown> }} req
 * @returns {string | null}
 */
export function extractBearerOrCookieToken(req) {
  const headers = req?.headers;
  if (!headers || typeof headers !== 'object') {
    return null;
  }

  const authHeader = headers.authorization ?? headers.Authorization;
  if (typeof authHeader === 'string') {
    const match = BEARER_PATTERN.exec(authHeader.trim());
    if (match && match[1]) {
      return match[1];
    }
  }

  const cookieHeader = headers.cookie ?? headers.Cookie;
  if (typeof cookieHeader === 'string' && cookieHeader.length > 0) {
    const pairs = cookieHeader.split(';');
    for (const pair of pairs) {
      const eqIdx = pair.indexOf('=');
      if (eqIdx <= 0) {
        continue;
      }
      const name = pair.slice(0, eqIdx).trim();
      if (name !== AUTH_COOKIE_NAME) {
        continue;
      }
      const rawVal = pair.slice(eqIdx + 1).trim();
      if (!rawVal) {
        return null;
      }
      try {
        const decoded = decodeURIComponent(rawVal);
        if (decoded && TOKEN_SAFE_CHARS.test(decoded)) {
          return decoded;
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

/**
 * Valida autenticacao e autorizacao administrativa na requisicao HTTP.
 * @param {import('node:http').IncomingMessage | { headers?: Record<string, unknown> }} req
 * @param {string} secret
 * @returns {{ authenticated: true, admin: { id: string | null, name: string, email: string | null, role: string } } | { authenticated: false, status: 401 | 403, error: string }}
 */
export function requireAdminAuth(req, secret) {
  const token = extractBearerOrCookieToken(req);
  if (!token) {
    return {
      authenticated: false,
      status: 401,
      error: 'Autenticacao administrativa obrigatoria.',
    };
  }

  const verification = verifyToken(token, secret);
  if (!verification.valid) {
    return {
      authenticated: false,
      status: 401,
      error: 'Token de autenticacao invalido ou expirado.',
    };
  }

  const payload = verification.payload;
  if (payload.type === 'customer' || payload.customer !== undefined) {
    return {
      authenticated: false,
      status: 403,
      error: 'Permissao insuficiente para este recurso.',
    };
  }
  const candidate =
    typeof payload.admin === 'object' && payload.admin !== null && !Array.isArray(payload.admin)
      ? payload.admin
      : payload;

  if (candidate.is_active === false || payload.is_active === false) {
    return {
      authenticated: false,
      status: 403,
      error: 'Conta administrativa desativada.',
    };
  }

  const role = candidate.role ?? payload.role ?? 'ADMIN';
  if (typeof role !== 'string' || !ALLOWED_ADMIN_ROLES.has(role.toUpperCase())) {
    return {
      authenticated: false,
      status: 403,
      error: 'Permissao insuficiente para este recurso.',
    };
  }

  const id = candidate.id ?? candidate.sub ?? candidate.userId ?? null;
  const email = typeof candidate.email === 'string' ? candidate.email : null;
  const name = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name : 'Admin';

  if (!id && !email) {
    return {
      authenticated: false,
      status: 401,
      error: 'Credenciais administrativas incompletas no token.',
    };
  }

  return {
    authenticated: true,
    admin: {
      id: id !== null ? String(id) : null,
      name,
      email,
      role,
    },
    issuedAt: typeof payload.iat === 'number' ? payload.iat : null,
  };
}

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKeys(value) {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some(hasForbiddenKeys);
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_JSON_KEYS.has(key) || hasForbiddenKeys(value[key])) {
      return true;
    }
  }
  return false;
}

function createBodyError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.status = statusCode;
  return err;
}

/**
 * Le e faz parse seguro do corpo JSON de uma requisicao HTTP com limite estrito de bytes.
 * Resolve {} quando o corpo for vazio e rejeita com { statusCode: 413 | 400, message }.
 * @param {import('node:http').IncomingMessage} req
 * @param {number} [maxBytes=1048576]
 * @returns {Promise<Record<string, unknown>>}
 */
export function readJsonBody(req, maxBytes = 1048576) {
  return new Promise((resolve, reject) => {
    if (!req || typeof req.on !== 'function') {
      reject(createBodyError(400, 'Requisicao HTTP invalida para leitura de corpo.'));
      return;
    }

    const limit = Number.isInteger(maxBytes) && maxBytes > 0 ? maxBytes : 1048576;
    const declaredLengthRaw = req.headers?.['content-length'] ?? req.headers?.['Content-Length'];
    if (declaredLengthRaw !== undefined) {
      const declaredLength = Number(declaredLengthRaw);
      if (Number.isFinite(declaredLength) && declaredLength > limit) {
        if (typeof req.resume === 'function') {
          req.resume();
        }
        reject(createBodyError(413, 'Payload excede o limite maximo de bytes permitido.'));
        return;
      }
    }

    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    function finishWithError(statusCode, message) {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(createBodyError(statusCode, message));
    }

    function onData(chunk) {
      if (settled) {
        return;
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      totalBytes += buf.length;

      if (totalBytes > limit) {
        if (typeof req.destroy === 'function') {
          req.destroy();
        }
        finishWithError(413, 'Payload excede o limite maximo de bytes permitido.');
        return;
      }

      chunks.push(buf);
    }

    function onEnd() {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();

      if (totalBytes === 0) {
        resolve({});
        return;
      }

      const rawText = Buffer.concat(chunks, totalBytes).toString('utf8').trim();
      if (rawText.length === 0) {
        resolve({});
        return;
      }

      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        reject(createBodyError(400, 'Corpo da requisicao contem JSON malformado.'));
        return;
      }

      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        reject(createBodyError(400, 'Corpo JSON deve representar um objeto na raiz.'));
        return;
      }

      if (hasForbiddenKeys(parsed)) {
        reject(createBodyError(400, 'Corpo JSON contem chaves reservadas proibidas.'));
        return;
      }

      resolve(parsed);
    }

    function onError() {
      finishWithError(400, 'Falha na leitura do stream da requisicao.');
    }

    function cleanup() {
      if (typeof req.off === 'function') {
        req.off('data', onData);
        req.off('end', onEnd);
        req.off('error', onError);
      } else if (typeof req.removeListener === 'function') {
        req.removeListener('data', onData);
        req.removeListener('end', onEnd);
        req.removeListener('error', onError);
      }
    }

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}

const MAX_TRUST_PROXY_HOPS = 10;

/**
 * Normaliza a quantidade de proxies reversos confiaveis (TRUST_PROXY_HOPS).
 * Valores invalidos, negativos ou ausentes resultam em 0 (nao confia em X-Forwarded-For).
 * @param {unknown} value
 * @returns {number}
 */
export function parseTrustProxyHops(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return 0;
  return Math.min(n, MAX_TRUST_PROXY_HOPS);
}

/**
 * Extrai IP do cliente de forma segura para rate limiting e auditoria.
 *
 * O cabecalho X-Forwarded-For e controlado pelo cliente: cada proxy apenas ACRESCENTA
 * o IP de quem o contatou ao final da lista. Por isso a leitura e feita da direita para a
 * esquerda, pulando exatamente `trustProxyHops` proxies confiaveis. Com 0 (padrao),
 * o cabecalho e ignorado e vale o IP da conexao TCP.
 *
 * Exemplo com 1 proxy confiavel (Render): XFF "1.1.1.1, 203.0.113.9" + socket do proxy
 * -> cadeia [1.1.1.1, 203.0.113.9, proxy] -> retorna 203.0.113.9 (o valor forjado e ignorado).
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {number} [trustProxyHops=0]
 * @returns {string}
 */
export function getClientIp(req, trustProxyHops = 0) {
  const socketIp = normalizeIp(req?.socket?.remoteAddress) || '127.0.0.1';
  const hops = parseTrustProxyHops(trustProxyHops);
  if (hops === 0) return socketIp;

  const header = req?.headers?.['x-forwarded-for'];
  const raw = Array.isArray(header) ? header.join(',') : typeof header === 'string' ? header : '';
  const forwarded = raw
    .split(',')
    .map((part) => normalizeIp(part))
    .filter(Boolean);
  const chain = [...forwarded, socketIp];
  const index = Math.max(0, chain.length - 1 - hops);
  return chain[index];
}

/**
 * Normaliza um IP textual (remove espacos e prefixo IPv4-mapeado "::ffff:").
 * Retorna string vazia para valores que nao parecem IP.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeIp(value) {
  if (typeof value !== 'string') return '';
  let ip = value.trim();
  if (ip.toLowerCase().startsWith('::ffff:') && ip.includes('.')) ip = ip.slice(7);
  if (!ip || ip.length > 45 || !/^[0-9a-fA-F:.]+$/.test(ip)) return '';
  return ip;
}

/**
 * Monta string Set-Cookie HttpOnly + SameSite=Strict para autenticacao Admin.
 * @param {string} token
 * @param {number} [maxAgeSeconds=28800]
 * @returns {string}
 */
export function buildAuthCookie(token, maxAgeSeconds = 28800) {
  const maxAge = Math.max(0, Math.floor(maxAgeSeconds));
  return `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}

/**
 * Monta string Set-Cookie para limpeza imediata da sessao no logout.
 * @returns {string}
 */
export function buildLogoutCookie() {
  return `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

/**
 * Valida autenticacao de cliente da Loja Online (token com type === 'customer').
 * Tokens administrativos NAO sao aceitos aqui e tokens de cliente NAO passam em requireAdminAuth.
 * @param {import('node:http').IncomingMessage | { headers?: Record<string, unknown> }} req
 * @param {string} secret
 * @returns {{ authenticated: true, customer: { id: string, accountId: string, name: string, email: string } } | { authenticated: false, status: 401 | 403, error: string }}
 */
export function requireCustomerAuth(req, secret) {
  const headers = req?.headers;
  const authHeader = headers?.authorization ?? headers?.Authorization;
  const match = typeof authHeader === 'string' ? BEARER_PATTERN.exec(authHeader.trim()) : null;
  if (!match || !match[1]) {
    return { authenticated: false, status: 401, error: 'Faca login na sua conta da loja.' };
  }

  const verification = verifyToken(match[1], secret);
  if (!verification.valid) {
    return { authenticated: false, status: 401, error: 'Sessao expirada. Faca login novamente.' };
  }

  const payload = verification.payload;
  const candidate = payload.customer;
  if (
    payload.type !== 'customer' ||
    typeof candidate !== 'object' ||
    candidate === null ||
    typeof candidate.id !== 'string' ||
    typeof candidate.accountId !== 'string'
  ) {
    return { authenticated: false, status: 403, error: 'Token nao pertence a uma conta de cliente.' };
  }

  return {
    authenticated: true,
    customer: {
      id: candidate.id,
      accountId: candidate.accountId,
      name: typeof candidate.name === 'string' ? candidate.name : 'Cliente',
      email: typeof candidate.email === 'string' ? candidate.email : '',
    },
  };
}

/**
 * Le o corpo binario bruto (ex.: upload de imagem) com limite estrito de bytes.
 * Rejeita com { statusCode: 413 } quando exceder o limite e { statusCode: 400 } quando vazio.
 * @param {import('node:http').IncomingMessage} req
 * @param {number} [maxBytes=5242880]
 * @returns {Promise<Buffer>}
 */
export function readBinaryBody(req, maxBytes = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (!req || typeof req.on !== 'function') {
      reject(createBodyError(400, 'Requisicao HTTP invalida para leitura de corpo.'));
      return;
    }
    const limit = Number.isInteger(maxBytes) && maxBytes > 0 ? maxBytes : 5 * 1024 * 1024;
    const declared = Number(req.headers?.['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      if (typeof req.resume === 'function') req.resume();
      reject(createBodyError(413, 'Arquivo excede o tamanho maximo permitido.'));
      return;
    }

    const chunks = [];
    let total = 0;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      fn(value);
    };
    function onData(chunk) {
      if (settled) return;
      total += chunk.length;
      if (total > limit) {
        if (typeof req.resume === 'function') req.resume();
        finish(reject, createBodyError(413, 'Arquivo excede o tamanho maximo permitido.'));
        return;
      }
      chunks.push(chunk);
    }
    function onEnd() {
      if (total === 0) {
        finish(reject, createBodyError(400, 'Nenhum arquivo foi enviado.'));
        return;
      }
      finish(resolve, Buffer.concat(chunks, total));
    }
    function onError() {
      finish(reject, createBodyError(400, 'Falha ao receber o arquivo enviado.'));
    }
    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  });
}
