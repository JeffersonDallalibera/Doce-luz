/**
 * Pix estatico (BR Code / EMV MPM do Banco Central) sem gateway e sem taxa.
 * Funcoes puras: CRC16, montagem do payload copia-e-cola e validadores.
 * Referencia: Manual de Padroes para Iniciacao do Pix (BCB).
 */

export const PIX_MAX_AMOUNT = 999999.99;

const TXID_PATTERN = /^[A-Za-z0-9]{1,25}$/;
const EMAIL_PATTERN = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const PHONE_PATTERN = /^\+55\d{10,11}$/;
const DIGITS_PATTERN = /^\d+$/;

/** CRC16-CCITT (poly 0x1021, init 0xFFFF) em 4 hex maiusculos. */
export function crc16Ccitt(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** Valida a chave Pix (email, CPF/CNPJ so digitos, telefone +55..., EVP UUID). */
export function validatePixKey(key) {
  const value = String(key ?? '').trim();
  if (!value) return { ok: false, error: 'Chave Pix ausente.' };
  if (value.length > 77) return { ok: false, error: 'Chave Pix excede 77 caracteres.' };
  if (EMAIL_PATTERN.test(value)) return { ok: true, type: 'EMAIL', key: value };
  if (UUID_PATTERN.test(value)) return { ok: true, type: 'EVP', key: value.toLowerCase() };
  if (PHONE_PATTERN.test(value)) return { ok: true, type: 'TELEFONE', key: value };
  if (DIGITS_PATTERN.test(value) && value.length === 11) return { ok: true, type: 'CPF', key: value };
  if (DIGITS_PATTERN.test(value) && value.length === 14) return { ok: true, type: 'CNPJ', key: value };
  return { ok: false, error: 'Chave Pix invalida (use email, CPF/CNPJ, +55DDDNUMERO ou chave aleatoria).' };
}

/** Valor em reais: > 0, <= 999999.99, no maximo 2 casas. Retorna string "10.50". */
export function validatePixAmount(amount) {
  const text = String(amount ?? '').trim().replace(',', '.');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(text)) {
    return { ok: false, error: 'Valor invalido (use ate 2 casas decimais).' };
  }
  const number = Number(text);
  if (!(number > 0) || number > PIX_MAX_AMOUNT) {
    return { ok: false, error: 'Valor deve ser maior que zero e ate 999999.99.' };
  }
  return { ok: true, amount: number.toFixed(2) };
}

export function validatePixTxid(txid) {
  const value = String(txid ?? '').trim();
  if (!TXID_PATTERN.test(value)) {
    return { ok: false, error: 'txid invalido (1 a 25 caracteres alfanumericos).' };
  }
  return { ok: true, txid: value };
}

/** Deriva um txid alfanumerico de ate 25 caracteres (ex.: numero do pedido). */
export function deriveTxid(raw) {
  const clean = String(raw ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 25);
  return clean || '***';
}

function normalizeText(value, maxLen, { upper = true } = {}) {
  let text = String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (upper) text = text.toUpperCase();
  return text.slice(0, maxLen).trim();
}

function field(id, value) {
  const text = String(value);
  if (text.length > 99) throw new RangeError(`Campo Pix ${id} excede 99 caracteres.`);
  return `${id}${String(text.length).padStart(2, '0')}${text}`;
}

/**
 * Monta o payload Pix estatico (copia-e-cola).
 * @param {{ key: string, merchantName: string, merchantCity: string, amount?: number|string, txid?: string, description?: string }} input
 */
export function buildPixPayload({ key, merchantName, merchantCity, amount, txid = '***', description } = {}) {
  const keyCheck = validatePixKey(key);
  if (!keyCheck.ok) throw new RangeError(keyCheck.error);

  const name = normalizeText(merchantName, 25);
  const city = normalizeText(merchantCity, 15);
  if (!name) throw new RangeError('Nome do recebedor Pix ausente.');
  if (!city) throw new RangeError('Cidade do recebedor Pix ausente.');

  let txidValue = '***';
  if (txid !== '***') {
    const txCheck = validatePixTxid(txid);
    if (!txCheck.ok) throw new RangeError(txCheck.error);
    txidValue = txCheck.txid;
  }

  let amountText = null;
  if (amount !== undefined && amount !== null && amount !== '') {
    const amountCheck = validatePixAmount(amount);
    if (!amountCheck.ok) throw new RangeError(amountCheck.error);
    amountText = amountCheck.amount;
  }

  const desc = description ? normalizeText(description, 40, { upper: false }) : '';
  const account =
    field('00', 'br.gov.bcb.pix') + field('01', keyCheck.key) + (desc ? field('02', desc) : '');

  const body =
    field('00', '01') +
    field('26', account) +
    field('52', '0000') +
    field('53', '986') +
    (amountText ? field('54', amountText) : '') +
    field('58', 'BR') +
    field('59', name) +
    field('60', city) +
    field('62', field('05', txidValue)) +
    '6304';

  return body + crc16Ccitt(body);
}

/** Mascara a chave para logs (nunca registrar a chave completa). */
export function maskPixKey(key) {
  const value = String(key ?? '');
  if (value.length <= 6) return '***';
  return `${value.slice(0, 3)}***${value.slice(-2)}`;
}
