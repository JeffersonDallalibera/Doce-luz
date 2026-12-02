import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const SCRYPT_PREFIX = 'scrypt';
const SALT_BYTES = 16;
const KEY_LENGTH = 64;
const SCRYPT_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1 });
const MAX_PASSWORD_LENGTH = 1024;
const MAX_TOKEN_LENGTH = 8192;
const HEX_PATTERN = /^[0-9a-f]+$/i;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * Gera hash seguro de senha no formato scrypt$<saltHex>$<hashHex>.
 * @param {string} plainPassword
 * @returns {string}
 */
export function hashPassword(plainPassword) {
  if (typeof plainPassword !== 'string' || plainPassword.length === 0) {
    throw new TypeError('[ERRO] A senha deve ser uma string nao vazia.');
  }
  if (plainPassword.length > MAX_PASSWORD_LENGTH) {
    throw new RangeError('[ERRO] A senha excede o tamanho maximo permitido.');
  }

  const saltBuf = randomBytes(SALT_BYTES);
  const derivedBuf = scryptSync(plainPassword, saltBuf, KEY_LENGTH, SCRYPT_PARAMS);

  return `${SCRYPT_PREFIX}$${saltBuf.toString('hex')}$${derivedBuf.toString('hex')}`;
}

/**
 * Verifica senha contra hash armazenado usando comparacao em tempo constante.
 * Trata entradas invalidas ou adulteradas sem lancar excecoes nao tratadas.
 * @param {string} plainPassword
 * @param {string} storedHash
 * @returns {boolean}
 */
export function verifyPassword(plainPassword, storedHash) {
  try {
    if (
      typeof plainPassword !== 'string' ||
      plainPassword.length === 0 ||
      plainPassword.length > MAX_PASSWORD_LENGTH ||
      typeof storedHash !== 'string' ||
      storedHash.length === 0
    ) {
      return false;
    }

    const parts = storedHash.split('$');
    if (parts.length !== 3) {
      return false;
    }

    const [algorithm, saltHex, hashHex] = parts;
    if (algorithm !== SCRYPT_PREFIX) {
      return false;
    }

    if (
      !saltHex ||
      !hashHex ||
      saltHex.length % 2 !== 0 ||
      hashHex.length % 2 !== 0 ||
      !HEX_PATTERN.test(saltHex) ||
      !HEX_PATTERN.test(hashHex)
    ) {
      return false;
    }

    const saltBuf = Buffer.from(saltHex, 'hex');
    const expectedBuf = Buffer.from(hashHex, 'hex');

    if (saltBuf.length < 8 || expectedBuf.length < 16) {
      return false;
    }

    const derivedBuf = scryptSync(plainPassword, saltBuf, expectedBuf.length, SCRYPT_PARAMS);
    if (derivedBuf.length !== expectedBuf.length) {
      return false;
    }

    return timingSafeEqual(derivedBuf, expectedBuf);
  } catch {
    return false;
  }
}

/**
 * Assina token compacto HMAC-SHA256 Base64URL (<header>.<body>.<signature>) com iat e exp.
 * @param {Record<string, unknown>} payload
 * @param {string} secret
 * @param {number} [ttlSeconds=28800]
 * @returns {string}
 */
export function signToken(payload, secret, ttlSeconds = 28800) {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new TypeError('[ERRO] O payload do token deve ser um objeto plano.');
  }
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new TypeError('[ERRO] O segredo HMAC deve ser uma string nao vazia.');
  }
  if (typeof ttlSeconds !== 'number' || !Number.isFinite(ttlSeconds)) {
    throw new TypeError('[ERRO] ttlSeconds deve ser um numero finito.');
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const hasExplicitTtl = arguments.length >= 3;
  const computedExp = Number.isInteger(ttlSeconds)
    ? nowSeconds + ttlSeconds
    : Date.now() / 1000 + ttlSeconds;

  const tokenBody = {
    ...payload,
    iat: typeof payload.iat === 'number' && Number.isFinite(payload.iat) ? payload.iat : nowSeconds,
    exp:
      !hasExplicitTtl && typeof payload.exp === 'number' && Number.isFinite(payload.exp)
        ? payload.exp
        : computedExp,
  };

  const headerBase64Url = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
    'utf8'
  ).toString('base64url');
  const bodyBase64Url = Buffer.from(JSON.stringify(tokenBody), 'utf8').toString('base64url');
  const signingInput = `${headerBase64Url}.${bodyBase64Url}`;
  const signatureBase64Url = createHmac('sha256', secret).update(signingInput).digest('base64url');

  return `${signingInput}.${signatureBase64Url}`;
}

/**
 * Verifica formato, assinatura HMAC-SHA256 via timingSafeEqual e expiracao (exp).
 * @param {string} token
 * @param {string} secret
 * @returns {{ valid: true, payload: Record<string, unknown> } | { valid: false, reason: string }}
 */
export function verifyToken(token, secret) {
  try {
    if (typeof secret !== 'string' || secret.length === 0) {
      return { valid: false, reason: 'MISSING_SECRET' };
    }
    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
      return { valid: false, reason: 'INVALID_FORMAT' };
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      return { valid: false, reason: 'INVALID_FORMAT' };
    }

    const [headerPart, bodyPart, signaturePart] = parts;
    if (
      !headerPart ||
      !bodyPart ||
      !signaturePart ||
      !BASE64URL_PATTERN.test(headerPart) ||
      !BASE64URL_PATTERN.test(bodyPart) ||
      !BASE64URL_PATTERN.test(signaturePart)
    ) {
      return { valid: false, reason: 'INVALID_FORMAT' };
    }

    const signingInput = `${headerPart}.${bodyPart}`;
    const expectedSigBuf = createHmac('sha256', secret).update(signingInput).digest();
    const providedSigBuf = Buffer.from(signaturePart, 'base64url');

    if (
      providedSigBuf.length !== expectedSigBuf.length ||
      !timingSafeEqual(providedSigBuf, expectedSigBuf) ||
      expectedSigBuf.toString('base64url') !== signaturePart
    ) {
      return { valid: false, reason: 'INVALID_SIGNATURE' };
    }

    let headerObj;
    try {
      headerObj = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
    } catch {
      return { valid: false, reason: 'INVALID_HEADER' };
    }

    if (
      typeof headerObj !== 'object' ||
      headerObj === null ||
      Array.isArray(headerObj) ||
      headerObj.alg !== 'HS256'
    ) {
      return { valid: false, reason: 'INVALID_HEADER' };
    }

    let payloadObj;
    try {
      payloadObj = JSON.parse(Buffer.from(bodyPart, 'base64url').toString('utf8'));
    } catch {
      return { valid: false, reason: 'INVALID_PAYLOAD' };
    }

    if (typeof payloadObj !== 'object' || payloadObj === null || Array.isArray(payloadObj)) {
      return { valid: false, reason: 'INVALID_PAYLOAD' };
    }

    if (typeof payloadObj.exp !== 'number' || !Number.isFinite(payloadObj.exp)) {
      return { valid: false, reason: 'MISSING_EXP' };
    }

    const nowSeconds = Date.now() / 1000;
    if (payloadObj.exp <= nowSeconds) {
      return { valid: false, reason: 'TOKEN_EXPIRED' };
    }

    return { valid: true, payload: payloadObj };
  } catch {
    return { valid: false, reason: 'VERIFICATION_ERROR' };
  }
}
