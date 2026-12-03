import { normalizeAdminRole } from './permissions.mjs';

const SINGLE_LINE_CONTROL_CHARS = /[\x00-\x1F\x7F]/g;
const MULTILINE_CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
const DANGEROUS_SCRIPT_PATTERN = /<\s*\/?\s*script\b|javascript\s*:|vbscript\s*:|data\s*:\s*text\/html/i;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_PATTERN = /^[0-9+()\-\s]{8,25}$/;
const DOCUMENT_RAW_PATTERN = /^[0-9.\-/\s]+$/;
const STATE_UF_PATTERN = /^[A-Z]{2}$/;
const SKU_PATTERN = /^[A-Za-z0-9._-]+$/;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const THEME_ACCENT_PATTERN = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z0-9_-]{2,32})$/;
const NUMERIC_STRING_PATTERN = /^[+-]?\d+(?:\.\d+)?$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const PRODUCT_UNITS = new Set(['UN', 'KG', 'KIT', 'CX', 'PCT']);
const ENTRY_TYPES = new Set(['ENTRADA', 'SAIDA']);
const ENTRY_CLASSIFICATIONS = new Set([
  'FATURAMENTO',
  'CUSTO_VARIAVEL',
  'CUSTO_FIXO',
  'DESPESA_OPERACIONAL',
  'APORTE',
  'OUTROS',
]);
const ENTRY_STATUSES = new Set(['PAGO', 'PENDENTE', 'CANCELADO']);
const ORDER_STATUSES = new Set(['PAGO', 'PENDENTE']);
const PAYMENT_METHODS = new Set([
  'PIX',
  'CARTAO_CREDITO',
  'CARTAO_DEBITO',
  'DINHEIRO',
  'BOLETO',
  'TRANSFERENCIA',
]);

const MAX_MONEY_AMOUNT = 9999999999.99;
const MAX_QUANTITY_AMOUNT = 999999999.999;

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Remove caracteres de controle ASCII (0x00-0x1F e 0x7F), aplica trim e limita o tamanho.
 * Quando options.multiline === true, preserva \n e \t.
 * @param {unknown} value
 * @param {number} [maxLen=255]
 * @param {{ multiline?: boolean }} [options]
 * @returns {string}
 */
export function sanitizeText(value, maxLen = 255, options = {}) {
  if (typeof value !== 'string') {
    return '';
  }

  const limit = Number.isInteger(maxLen) && maxLen > 0 ? maxLen : 255;
  const allowMultiline = options?.multiline === true;

  let cleaned = value;
  if (allowMultiline) {
    cleaned = cleaned.replace(/\r\n?/g, '\n').replace(MULTILINE_CONTROL_CHARS, '');
  } else {
    cleaned = cleaned.replace(SINGLE_LINE_CONTROL_CHARS, '');
  }

  cleaned = cleaned.trim();
  if (cleaned.length > limit) {
    cleaned = cleaned.slice(0, limit).trimEnd();
  }

  return cleaned;
}

/**
 * Sanitiza textos multilinha (notes, description) preservando quebras de linha (\n) e tabulacoes (\t).
 * @param {unknown} value
 * @param {number} [maxLen=1000]
 * @returns {string}
 */
export function sanitizeMultilineText(value, maxLen = 1000) {
  return sanitizeText(value, maxLen, { multiline: true });
}

function hasDangerousPayload(rawValue) {
  return typeof rawValue === 'string' && DANGEROUS_SCRIPT_PATTERN.test(rawValue);
}

function parseDecimal(value, decimals, maxLimit) {
  let num;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    num = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || !NUMERIC_STRING_PATTERN.test(trimmed)) {
      return null;
    }
    num = Number(trimmed);
    if (!Number.isFinite(num)) {
      return null;
    }
  } else {
    return null;
  }

  if (Math.abs(num) > maxLimit) {
    return null;
  }

  const factor = 10 ** decimals;
  const rounded = Math.round((num + Math.sign(num || 1) * Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function normalizeMoney(value) {
  return parseDecimal(value, 2, MAX_MONEY_AMOUNT);
}

function normalizeQuantity(value) {
  return parseDecimal(value, 3, MAX_QUANTITY_AMOUNT);
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function validateOptionalText(rawValue, fieldLabel, maxLen, errors, { multiline = false } = {}) {
  if (rawValue === null || rawValue === '') {
    return null;
  }
  if (typeof rawValue !== 'string') {
    errors.push(`O campo '${fieldLabel}' deve ser texto.`);
    return null;
  }
  if (hasDangerousPayload(rawValue)) {
    errors.push(`O campo '${fieldLabel}' contem conteudo nao permitido.`);
    return null;
  }
  const cleaned = multiline
    ? sanitizeMultilineText(rawValue, maxLen)
    : sanitizeText(rawValue, maxLen);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Valida credenciais de login administrativo.
 * @param {unknown} body
 */
export function validateLoginInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  const errors = [];
  const data = {};

  if (typeof body.email !== 'string') {
    errors.push("O campo 'email' e obrigatorio.");
  } else {
    const email = sanitizeText(body.email, 254).toLowerCase();
    if (!email || !EMAIL_PATTERN.test(email)) {
      errors.push("O campo 'email' possui formato invalido.");
    } else {
      data.email = email;
    }
  }

  if (typeof body.password !== 'string' || body.password.length === 0) {
    errors.push("O campo 'password' e obrigatorio.");
  } else if (body.password.length > 256 || body.password.includes('\x00')) {
    errors.push("O campo 'password' possui formato ou tamanho invalido.");
  } else {
    data.password = body.password;
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, data, errors: [] };
}

/**
 * Valida cadastro/atualizacao de clientes.
 * @param {unknown} body
 * @param {{ partial?: boolean }} [options]
 */
export function validateCustomerInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  const errors = [];
  const data = {};

  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string') {
      errors.push("O campo 'name' e obrigatorio.");
    } else if (hasDangerousPayload(body.name)) {
      errors.push("O campo 'name' contem conteudo nao permitido.");
    } else {
      const name = sanitizeText(body.name, 160);
      if (name.length < 2) {
        errors.push("O campo 'name' deve ter pelo menos 2 caracteres.");
      } else {
        data.name = name;
      }
    }
  }

  if (body.email !== undefined) {
    if (body.email === null || body.email === '') {
      data.email = null;
    } else if (typeof body.email !== 'string') {
      errors.push("O campo 'email' deve ser texto.");
    } else {
      const email = sanitizeText(body.email, 254).toLowerCase();
      if (!email) {
        data.email = null;
      } else if (!EMAIL_PATTERN.test(email)) {
        errors.push("O campo 'email' possui formato invalido.");
      } else {
        data.email = email;
      }
    }
  } else if (!partial) {
    data.email = null;
  }

  if (body.document !== undefined) {
    if (body.document === null || body.document === '') {
      data.document = null;
    } else if (typeof body.document !== 'string') {
      errors.push("O campo 'document' deve ser texto.");
    } else {
      const cleanedDoc = sanitizeText(body.document, 32);
      if (!cleanedDoc) {
        data.document = null;
      } else if (!DOCUMENT_RAW_PATTERN.test(cleanedDoc)) {
        errors.push("O campo 'document' deve conter apenas digitos ou pontuacao de CPF/CNPJ.");
      } else {
        const digits = cleanedDoc.replace(/[.\-/\s]/g, '');
        if (digits.length !== 11 && digits.length !== 14) {
          errors.push("O campo 'document' deve ter 11 (CPF) ou 14 (CNPJ) digitos.");
        } else {
          data.document = digits;
        }
      }
    }
  } else if (!partial) {
    data.document = null;
  }

  if (body.phone !== undefined) {
    if (body.phone === null || body.phone === '') {
      data.phone = null;
    } else if (typeof body.phone !== 'string') {
      errors.push("O campo 'phone' deve ser texto.");
    } else {
      const phone = sanitizeText(body.phone, 32);
      if (!phone) {
        data.phone = null;
      } else if (!PHONE_PATTERN.test(phone)) {
        errors.push("O campo 'phone' possui formato invalido.");
      } else {
        data.phone = phone;
      }
    }
  } else if (!partial) {
    data.phone = null;
  }

  if (body.city !== undefined) {
    data.city = validateOptionalText(body.city, 'city', 120, errors);
  } else if (!partial) {
    data.city = null;
  }

  if (body.state !== undefined) {
    if (body.state === null || body.state === '') {
      data.state = null;
    } else if (typeof body.state !== 'string') {
      errors.push("O campo 'state' deve ser texto.");
    } else {
      const state = sanitizeText(body.state, 2).toUpperCase();
      if (!state) {
        data.state = null;
      } else if (!STATE_UF_PATTERN.test(state)) {
        errors.push("O campo 'state' deve conter a sigla UF com 2 letras (ex: SP).");
      } else {
        data.state = state;
      }
    }
  } else if (!partial) {
    data.state = null;
  }

  if (body.address !== undefined) {
    data.address = validateOptionalText(body.address, 'address', 255, errors);
  } else if (!partial) {
    data.address = null;
  }

  if (body.notes !== undefined) {
    data.notes = validateOptionalText(body.notes, 'notes', 1000, errors, { multiline: true });
  } else if (!partial) {
    data.notes = null;
  }

  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') {
      errors.push("O campo 'is_active' deve ser booleano.");
    } else {
      data.is_active = body.is_active;
    }
  } else if (!partial) {
    data.is_active = true;
  }

  if (partial && errors.length === 0 && Object.keys(data).length === 0) {
    errors.push('Nenhum campo valido informado para atualizacao.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, data, errors: [] };
}

/**
 * Valida cadastro/atualizacao de produtos.
 * @param {unknown} body
 * @param {{ partial?: boolean }} [options]
 */
export function validateProductInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  const errors = [];
  const data = {};

  if (!partial || body.sku !== undefined) {
    if (typeof body.sku !== 'string') {
      errors.push("O campo 'sku' e obrigatorio.");
    } else {
      const sku = sanitizeText(body.sku, 64);
      if (!sku || !SKU_PATTERN.test(sku)) {
        errors.push("O campo 'sku' deve conter apenas letras, numeros, ponto, hifen ou sublinhado.");
      } else {
        data.sku = sku;
      }
    }
  }

  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string') {
      errors.push("O campo 'name' e obrigatorio.");
    } else if (hasDangerousPayload(body.name)) {
      errors.push("O campo 'name' contem conteudo nao permitido.");
    } else {
      const name = sanitizeText(body.name, 160);
      if (name.length < 2) {
        errors.push("O campo 'name' deve ter pelo menos 2 caracteres.");
      } else {
        data.name = name;
      }
    }
  }

  if (body.category !== undefined) {
    if (typeof body.category !== 'string') {
      errors.push("O campo 'category' deve ser texto.");
    } else if (hasDangerousPayload(body.category)) {
      errors.push("O campo 'category' contem conteudo nao permitido.");
    } else {
      const category = sanitizeText(body.category, 80);
      if (!category) {
        errors.push("O campo 'category' nao pode ser vazio.");
      } else {
        data.category = category;
      }
    }
  } else if (!partial) {
    data.category = 'GERAL';
  }

  if (body.unit !== undefined) {
    if (typeof body.unit !== 'string') {
      errors.push("O campo 'unit' deve ser texto.");
    } else {
      const unit = sanitizeText(body.unit, 10).toUpperCase();
      if (!PRODUCT_UNITS.has(unit)) {
        errors.push("O campo 'unit' deve ser um de: UN, KG, KIT, CX, PCT.");
      } else {
        data.unit = unit;
      }
    }
  } else if (!partial) {
    data.unit = 'UN';
  }

  if (!partial || body.cost_price !== undefined) {
    const costPrice = normalizeMoney(body.cost_price);
    if (costPrice === null || costPrice < 0) {
      errors.push("O campo 'cost_price' deve ser um numero maior ou igual a zero.");
    } else {
      data.cost_price = costPrice;
    }
  }

  if (!partial || body.sale_price !== undefined) {
    const salePrice = normalizeMoney(body.sale_price);
    if (salePrice === null || salePrice < 0) {
      errors.push("O campo 'sale_price' deve ser um numero maior ou igual a zero.");
    } else {
      data.sale_price = salePrice;
    }
  }

  if (body.stock_qty !== undefined) {
    const stockQty = normalizeQuantity(body.stock_qty);
    if (stockQty === null || stockQty < 0) {
      errors.push("O campo 'stock_qty' deve ser um numero maior ou igual a zero.");
    } else {
      data.stock_qty = stockQty;
    }
  } else if (!partial) {
    data.stock_qty = 0;
  }

  if (body.min_stock_qty !== undefined) {
    const minStockQty = normalizeQuantity(body.min_stock_qty);
    if (minStockQty === null || minStockQty < 0) {
      errors.push("O campo 'min_stock_qty' deve ser um numero maior ou igual a zero.");
    } else {
      data.min_stock_qty = minStockQty;
    }
  } else if (!partial) {
    data.min_stock_qty = 0;
  }

  if (body.description !== undefined) {
    data.description = validateOptionalText(body.description, 'description', 1000, errors, {
      multiline: true,
    });
  } else if (!partial) {
    data.description = null;
  }

  if (body.image_url !== undefined) {
    if (body.image_url === null || body.image_url === '') {
      data.image_url = null;
    } else if (typeof body.image_url !== 'string') {
      errors.push("O campo 'image_url' deve ser texto.");
    } else {
      const imageUrl = sanitizeText(body.image_url, 500);
      if (!imageUrl) {
        data.image_url = null;
      } else if (
        hasDangerousPayload(imageUrl) ||
        /\s/.test(imageUrl) ||
        !/^(https?:\/\/|\/|data:image\/[a-zA-Z0-9.+-]+;base64,)/.test(imageUrl)
      ) {
        errors.push("O campo 'image_url' deve ser uma URL segura (http, https, caminho local ou data:image).");
      } else {
        data.image_url = imageUrl;
      }
    }
  } else if (!partial) {
    data.image_url = null;
  }

  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') {
      errors.push("O campo 'is_active' deve ser booleano.");
    } else {
      data.is_active = body.is_active;
    }
  } else if (!partial) {
    data.is_active = true;
  }

  if (partial && errors.length === 0 && Object.keys(data).length === 0) {
    errors.push('Nenhum campo valido informado para atualizacao.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, data, errors: [] };
}

/**
 * Valida cadastro/atualizacao de catalogos e seus itens.
 * @param {unknown} body
 * @param {{ partial?: boolean }} [options]
 */
export function validateCatalogInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  const errors = [];
  const data = {};

  if (!partial || body.title !== undefined) {
    if (typeof body.title !== 'string') {
      errors.push("O campo 'title' e obrigatorio.");
    } else if (hasDangerousPayload(body.title)) {
      errors.push("O campo 'title' contem conteudo nao permitido.");
    } else {
      const title = sanitizeText(body.title, 160);
      if (title.length < 2) {
        errors.push("O campo 'title' deve ter pelo menos 2 caracteres.");
      } else {
        data.title = title;
      }
    }
  }

  if (!partial || body.slug !== undefined) {
    if (typeof body.slug !== 'string') {
      errors.push("O campo 'slug' e obrigatorio.");
    } else {
      const slug = sanitizeText(body.slug, 120);
      if (slug.length < 2 || !SLUG_PATTERN.test(slug)) {
        errors.push("O campo 'slug' deve estar em kebab-case seguro (apenas [a-z0-9-] sem extremos invalidos).");
      } else {
        data.slug = slug;
      }
    }
  }

  if (body.description !== undefined) {
    data.description = validateOptionalText(body.description, 'description', 1000, errors, {
      multiline: true,
    });
  } else if (!partial) {
    data.description = null;
  }

  if (body.theme_accent !== undefined) {
    if (body.theme_accent === null || body.theme_accent === '') {
      data.theme_accent = null;
    } else if (typeof body.theme_accent !== 'string') {
      errors.push("O campo 'theme_accent' deve ser texto.");
    } else {
      const accent = sanitizeText(body.theme_accent, 32);
      if (!accent) {
        data.theme_accent = null;
      } else if (!THEME_ACCENT_PATTERN.test(accent)) {
        errors.push("O campo 'theme_accent' deve ser uma cor hexadecimal (#RRGGBB) ou identificador seguro.");
      } else {
        data.theme_accent = accent;
      }
    }
  } else if (!partial) {
    data.theme_accent = '#b45309';
  }

  if (body.is_published !== undefined) {
    if (typeof body.is_published !== 'boolean') {
      errors.push("O campo 'is_published' deve ser booleano.");
    } else {
      data.is_published = body.is_published;
    }
  } else if (!partial) {
    data.is_published = false;
  }

  if (body.valid_until !== undefined) {
    if (body.valid_until === null || body.valid_until === '') {
      data.valid_until = null;
    } else if (!isValidIsoDate(body.valid_until)) {
      errors.push("O campo 'valid_until' deve estar no formato YYYY-MM-DD valido.");
    } else {
      data.valid_until = body.valid_until;
    }
  } else if (!partial) {
    data.valid_until = null;
  }

  if (body.items !== undefined) {
    if (!Array.isArray(body.items)) {
      errors.push("O campo 'items' deve ser uma lista.");
    } else if (body.items.length > 500) {
      errors.push("O campo 'items' excede o limite de 500 itens.");
    } else {
      const normalizedItems = [];
      const seenProductIds = new Set();

      body.items.forEach((rawItem, idx) => {
        if (!isPlainObject(rawItem)) {
          errors.push(`Item de catalogo na posicao ${idx} e invalido.`);
          return;
        }

        const productId =
          typeof rawItem.product_id === 'string' ? sanitizeText(rawItem.product_id, 64) : '';
        if (!productId) {
          errors.push(`Item de catalogo na posicao ${idx} requer 'product_id' valido.`);
        } else if (seenProductIds.has(productId)) {
          errors.push(`Produto duplicado '${productId}' nos itens do catalogo.`);
        } else {
          seenProductIds.add(productId);
        }

        let customPrice = null;
        if (
          rawItem.custom_price !== undefined &&
          rawItem.custom_price !== null &&
          rawItem.custom_price !== ''
        ) {
          const parsedPrice = normalizeMoney(rawItem.custom_price);
          if (parsedPrice === null || parsedPrice < 0) {
            errors.push(`Item de catalogo na posicao ${idx} possui 'custom_price' invalido.`);
          } else {
            customPrice = parsedPrice;
          }
        }

        let featured = false;
        if (rawItem.featured !== undefined) {
          if (typeof rawItem.featured !== 'boolean') {
            errors.push(`Item de catalogo na posicao ${idx} possui 'featured' invalido.`);
          } else {
            featured = rawItem.featured;
          }
        }

        let sortOrder = idx;
        if (rawItem.sort_order !== undefined) {
          if (
            typeof rawItem.sort_order !== 'number' ||
            !Number.isInteger(rawItem.sort_order) ||
            rawItem.sort_order < 0
          ) {
            errors.push(`Item de catalogo na posicao ${idx} possui 'sort_order' invalido.`);
          } else {
            sortOrder = rawItem.sort_order;
          }
        }

        normalizedItems.push({
          product_id: productId,
          custom_price: customPrice,
          featured,
          sort_order: sortOrder,
        });
      });

      data.items = normalizedItems;
    }
  } else if (!partial) {
    data.items = [];
  }

  if (partial && errors.length === 0 && Object.keys(data).length === 0) {
    errors.push('Nenhum campo valido informado para atualizacao.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, data, errors: [] };
}

/**
 * Valida lancamentos financeiros (entradas, saidas, faturamento, custos).
 * @param {unknown} body
 * @param {{ partial?: boolean }} [options]
 */
export function validateFinancialEntryInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  const errors = [];
  const data = {};

  if (!partial || body.entry_type !== undefined) {
    if (typeof body.entry_type !== 'string') {
      errors.push("O campo 'entry_type' e obrigatorio.");
    } else {
      const entryType = sanitizeText(body.entry_type, 16).toUpperCase();
      if (!ENTRY_TYPES.has(entryType)) {
        errors.push("O campo 'entry_type' deve ser ENTRADA ou SAIDA.");
      } else {
        data.entry_type = entryType;
      }
    }
  }

  if (!partial || body.classification !== undefined) {
    if (typeof body.classification !== 'string') {
      errors.push("O campo 'classification' e obrigatorio.");
    } else {
      const classification = sanitizeText(body.classification, 32).toUpperCase();
      if (!ENTRY_CLASSIFICATIONS.has(classification)) {
        errors.push(
          "O campo 'classification' deve ser um de: FATURAMENTO, CUSTO_VARIAVEL, CUSTO_FIXO, DESPESA_OPERACIONAL, APORTE, OUTROS."
        );
      } else {
        data.classification = classification;
      }
    }
  }

  if (body.status !== undefined) {
    if (typeof body.status !== 'string') {
      errors.push("O campo 'status' deve ser texto.");
    } else {
      const status = sanitizeText(body.status, 16).toUpperCase();
      if (!ENTRY_STATUSES.has(status)) {
        errors.push("O campo 'status' deve ser PAGO, PENDENTE ou CANCELADO.");
      } else {
        data.status = status;
      }
    }
  } else if (!partial) {
    data.status = 'PAGO';
  }

  if (!partial || body.description !== undefined) {
    if (typeof body.description !== 'string') {
      errors.push("O campo 'description' e obrigatorio.");
    } else if (hasDangerousPayload(body.description)) {
      errors.push("O campo 'description' contem conteudo nao permitido.");
    } else {
      const description = sanitizeText(body.description, 255);
      if (description.length < 2) {
        errors.push("O campo 'description' deve ter pelo menos 2 caracteres.");
      } else {
        data.description = description;
      }
    }
  }

  if (!partial || body.amount !== undefined) {
    const amount = normalizeMoney(body.amount);
    if (amount === null || amount <= 0) {
      errors.push("O campo 'amount' deve ser um numero estritamente maior que zero.");
    } else {
      data.amount = amount;
    }
  }

  if (body.payment_method !== undefined) {
    if (body.payment_method === null || body.payment_method === '') {
      data.payment_method = null;
    } else if (typeof body.payment_method !== 'string') {
      errors.push("O campo 'payment_method' deve ser texto.");
    } else {
      const method = sanitizeText(body.payment_method, 24).toUpperCase();
      if (!PAYMENT_METHODS.has(method)) {
        errors.push(
          "O campo 'payment_method' deve ser um de: PIX, CARTAO_CREDITO, CARTAO_DEBITO, DINHEIRO, BOLETO, TRANSFERENCIA."
        );
      } else {
        data.payment_method = method;
      }
    }
  } else if (!partial) {
    data.payment_method = null;
  }

  if (body.competence_date !== undefined) {
    if (!isValidIsoDate(body.competence_date)) {
      errors.push("O campo 'competence_date' deve estar no formato YYYY-MM-DD valido.");
    } else {
      data.competence_date = body.competence_date;
    }
  } else if (!partial) {
    data.competence_date = todayIsoDate();
  }

  if (body.customer_id !== undefined) {
    data.customer_id = validateOptionalText(body.customer_id, 'customer_id', 64, errors);
  } else if (!partial) {
    data.customer_id = null;
  }

  if (body.order_id !== undefined) {
    data.order_id = validateOptionalText(body.order_id, 'order_id', 64, errors);
  }

  if (body.notes !== undefined) {
    data.notes = validateOptionalText(body.notes, 'notes', 1000, errors, { multiline: true });
  } else if (!partial) {
    data.notes = null;
  }

  if (partial && errors.length === 0 && Object.keys(data).length === 0) {
    errors.push('Nenhum campo valido informado para atualizacao.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, data, errors: [] };
}

/**
 * Valida criacao de pedido / venda rapida.
 * @param {unknown} body
 */
export function validateOrderInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  const errors = [];
  const data = {};

  if (body.customer_id !== undefined) {
    data.customer_id = validateOptionalText(body.customer_id, 'customer_id', 64, errors);
  } else {
    data.customer_id = null;
  }

  if (body.payment_method !== undefined && body.payment_method !== null) {
    if (typeof body.payment_method !== 'string') {
      errors.push("O campo 'payment_method' deve ser texto.");
    } else {
      const method = sanitizeText(body.payment_method, 24).toUpperCase();
      if (!PAYMENT_METHODS.has(method)) {
        errors.push(
          "O campo 'payment_method' deve ser um de: PIX, CARTAO_CREDITO, CARTAO_DEBITO, DINHEIRO, BOLETO, TRANSFERENCIA."
        );
      } else {
        data.payment_method = method;
      }
    }
  } else {
    data.payment_method = 'PIX';
  }

  if (body.discount_amount !== undefined && body.discount_amount !== null) {
    const discount = normalizeMoney(body.discount_amount);
    if (discount === null || discount < 0) {
      errors.push("O campo 'discount_amount' deve ser um numero maior ou igual a zero.");
    } else {
      data.discount_amount = discount;
    }
  } else {
    data.discount_amount = 0;
  }

  if (body.status !== undefined) {
    if (typeof body.status !== 'string') {
      errors.push("O campo 'status' deve ser texto.");
    } else {
      const status = sanitizeText(body.status, 16).toUpperCase();
      if (!ORDER_STATUSES.has(status)) {
        errors.push("O campo 'status' do pedido deve ser PAGO ou PENDENTE.");
      } else {
        data.status = status;
      }
    }
  } else {
    data.status = 'PAGO';
  }

  if (body.competence_date !== undefined) {
    if (!isValidIsoDate(body.competence_date)) {
      errors.push("O campo 'competence_date' deve estar no formato YYYY-MM-DD valido.");
    } else {
      data.competence_date = body.competence_date;
    }
  } else {
    data.competence_date = todayIsoDate();
  }

  if (body.notes !== undefined) {
    data.notes = validateOptionalText(body.notes, 'notes', 1000, errors, { multiline: true });
  } else {
    data.notes = null;
  }

  if (body.recordCmv !== undefined) {
    if (typeof body.recordCmv !== 'boolean') {
      errors.push("O campo 'recordCmv' deve ser booleano.");
    } else {
      data.recordCmv = body.recordCmv;
    }
  } else {
    data.recordCmv = true;
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    errors.push("O campo 'items' deve ser uma lista nao vazia de itens do pedido.");
  } else if (body.items.length > 200) {
    errors.push("O campo 'items' excede o limite de 200 itens por pedido.");
  } else {
    const normalizedItems = [];
    body.items.forEach((rawItem, idx) => {
      if (!isPlainObject(rawItem)) {
        errors.push(`Item do pedido na posicao ${idx} e invalido.`);
        return;
      }

      const productId =
        typeof rawItem.product_id === 'string' ? sanitizeText(rawItem.product_id, 64) : '';
      if (!productId) {
        errors.push(`Item do pedido na posicao ${idx} requer 'product_id' valido.`);
      }

      const quantity = normalizeQuantity(rawItem.quantity);
      if (quantity === null || quantity <= 0) {
        errors.push(`Item do pedido na posicao ${idx} requer 'quantity' maior que zero.`);
      }

      let unitPrice = null;
      if (rawItem.unit_price !== undefined && rawItem.unit_price !== null) {
        const parsedUnitPrice = normalizeMoney(rawItem.unit_price);
        if (parsedUnitPrice === null || parsedUnitPrice < 0) {
          errors.push(`Item do pedido na posicao ${idx} possui 'unit_price' invalido.`);
        } else {
          unitPrice = parsedUnitPrice;
        }
      }

      normalizedItems.push({
        product_id: productId,
        quantity,
        unit_price: unitPrice,
      });
    });

    data.items = normalizedItems;
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, data, errors: [] };
}

const STORE_PAYMENT_METHODS = new Set(['PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'BOLETO']);
const DELIVERY_METHODS = new Set(['RETIRADA', 'ENTREGA']);
const CARD_NUMBER_PATTERN = /^\d{13,19}$/;
const CARD_EXPIRY_PATTERN = /^(0[1-9]|1[0-2])\/(\d{2})$/;
const CARD_CVV_PATTERN = /^\d{3,4}$/;

function passesLuhn(digits) {
  let sum = 0;
  let doubleNext = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i]);
    if (doubleNext) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

function validateStrongPassword(rawPassword, errors) {
  if (typeof rawPassword !== 'string' || rawPassword.length === 0) {
    errors.push("O campo 'password' e obrigatorio.");
    return null;
  }
  if (rawPassword.length < 8 || rawPassword.length > 128 || rawPassword.includes('\x00')) {
    errors.push("O campo 'password' deve ter entre 8 e 128 caracteres.");
    return null;
  }
  if (!/[A-Za-z]/.test(rawPassword) || !/\d/.test(rawPassword)) {
    errors.push("O campo 'password' deve conter letras e numeros.");
    return null;
  }
  return rawPassword;
}

/**
 * Valida cadastro publico de cliente na Loja Online (dados de contato + senha forte).
 * @param {unknown} body
 */
export function validateCustomerSignupInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  const profile = validateCustomerInput(
    {
      name: body.name,
      email: body.email,
      phone: body.phone,
      document: body.document,
      city: body.city,
      state: body.state,
      address: body.address,
    },
    { partial: false }
  );

  const errors = profile.ok ? [] : [...profile.errors];
  const data = profile.ok ? { ...profile.data } : {};

  if (typeof body.email !== 'string' || !body.email.trim()) {
    errors.push("O campo 'email' e obrigatorio para criar a conta.");
  }
  if (typeof body.phone !== 'string' || !body.phone.trim()) {
    errors.push("O campo 'phone' e obrigatorio para contato sobre o pedido.");
  }

  const password = validateStrongPassword(body.password, errors);
  if (password !== null) {
    data.password = password;
  }

  delete data.notes;
  delete data.is_active;

  if (body.accept_terms !== undefined) {
    if (typeof body.accept_terms !== 'boolean') {
      errors.push("O campo 'accept_terms' deve ser booleano.");
    } else if (body.accept_terms !== true) {
      errors.push('E necessario aceitar os Termos de Uso e a Politica de Privacidade.');
    } else {
      data.accept_terms = true;
    }
  }
  if (body.accept_marketing !== undefined) {
    data.accept_marketing = body.accept_marketing === true;
  }

  if (errors.length > 0) {
    return { ok: false, errors: [...new Set(errors)] };
  }
  return { ok: true, data, errors: [] };
}

const RESET_TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const FULFILLMENT_STATUS_SET = new Set(['RECEBIDO', 'EM_PREPARO', 'PRONTO', 'ENVIADO', 'ENTREGUE', 'CANCELADO']);

/**
 * Valida solicitacao de recuperacao de senha (apenas e-mail).
 * @param {unknown} body
 */
export function validatePasswordResetRequestInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    return { ok: false, errors: ["O campo 'email' e invalido."] };
  }
  return { ok: true, data: { email }, errors: [] };
}

/**
 * Valida redefinicao de senha com token de uso unico.
 * @param {unknown} body
 */
export function validatePasswordResetConfirmInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }
  const errors = [];
  const token = typeof body.token === 'string' ? body.token.trim().toLowerCase() : '';
  if (!RESET_TOKEN_PATTERN.test(token)) {
    errors.push("O campo 'token' e invalido.");
  }
  const password = validateStrongPassword(body.password, errors);
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, data: { token, password }, errors: [] };
}

/**
 * Valida atualizacao de status de atendimento de pedido da loja (Admin).
 * @param {unknown} body
 */
const MANUAL_PAYMENT_METHODS = new Set(['PIX', 'CARTAO_CREDITO', 'CARTAO_DEBITO', 'BOLETO']);

/**
 * Valida a baixa manual de pagamento de pedido da loja (equipe confere o credito no banco).
 * @param {unknown} body
 */
export function validateManualPaymentInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }
  const errors = [];
  const method = typeof body.method === 'string' ? body.method.trim().toUpperCase() : '';
  if (!MANUAL_PAYMENT_METHODS.has(method)) {
    errors.push("O campo 'method' deve ser um de: PIX, CARTAO_CREDITO, CARTAO_DEBITO, BOLETO.");
  }
  let reference = null;
  if (body.reference !== undefined && body.reference !== null && body.reference !== '') {
    if (typeof body.reference !== 'string' || hasDangerousPayload(body.reference)) {
      errors.push("O campo 'reference' e invalido.");
    } else {
      reference = sanitizeText(body.reference, 80) || null;
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, data: { method, reference }, errors: [] };
}

export function validateStoreOrderStatusInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }
  const errors = [];
  const status = typeof body.status === 'string' ? body.status.trim().toUpperCase() : '';
  if (!FULFILLMENT_STATUS_SET.has(status)) {
    errors.push(
      "O campo 'status' deve ser um de: RECEBIDO, EM_PREPARO, PRONTO, ENVIADO, ENTREGUE, CANCELADO."
    );
  }
  let note = null;
  if (body.note !== undefined && body.note !== null && body.note !== '') {
    if (typeof body.note !== 'string' || hasDangerousPayload(body.note)) {
      errors.push("O campo 'note' e invalido.");
    } else {
      note = sanitizeMultilineText(body.note, 255);
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, data: { status, note }, errors: [] };
}

/**
 * Valida confirmacao de exclusao de conta (LGPD): exige a senha atual e a frase EXCLUIR.
 * @param {unknown} body
 */
export function validateAccountDeletionInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }
  const errors = [];
  if (typeof body.password !== 'string' || body.password.length === 0 || body.password.length > 128) {
    errors.push("O campo 'password' e obrigatorio.");
  }
  if (body.confirm !== 'EXCLUIR') {
    errors.push("Digite EXCLUIR no campo 'confirm' para confirmar.");
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, data: { password: body.password }, errors: [] };
}

/**
 * Valida pedido publico da Loja Online. Precos, descontos e status NUNCA sao aceitos do cliente.
 * @param {unknown} body
 */
export function validateStoreOrderInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  const errors = [];
  const data = {};

  const slug = typeof body.catalog_slug === 'string' ? sanitizeText(body.catalog_slug, 120) : '';
  if (!slug || !SLUG_PATTERN.test(slug)) {
    errors.push("O campo 'catalog_slug' e obrigatorio e deve ser um slug valido.");
  } else {
    data.catalog_slug = slug;
  }

  const method =
    typeof body.payment_method === 'string'
      ? sanitizeText(body.payment_method, 24).toUpperCase()
      : 'PIX';
  if (!STORE_PAYMENT_METHODS.has(method)) {
    errors.push("O campo 'payment_method' deve ser um de: PIX, CARTAO_CREDITO, CARTAO_DEBITO, BOLETO.");
  } else {
    data.payment_method = method;
  }

  const delivery =
    typeof body.delivery_method === 'string'
      ? sanitizeText(body.delivery_method, 16).toUpperCase()
      : 'RETIRADA';
  if (!DELIVERY_METHODS.has(delivery)) {
    errors.push("O campo 'delivery_method' deve ser RETIRADA ou ENTREGA.");
  } else {
    data.delivery_method = delivery;
  }

  const address =
    body.delivery_address !== undefined
      ? validateOptionalText(body.delivery_address, 'delivery_address', 255, errors)
      : null;
  if (data.delivery_method === 'ENTREGA' && !address) {
    errors.push("O campo 'delivery_address' e obrigatorio para entrega.");
  }
  data.delivery_address = data.delivery_method === 'ENTREGA' ? address : null;

  data.notes =
    body.notes !== undefined
      ? validateOptionalText(body.notes, 'notes', 1000, errors, { multiline: true })
      : null;

  if (!Array.isArray(body.items) || body.items.length === 0) {
    errors.push("O campo 'items' deve ser uma lista nao vazia de itens do pedido.");
  } else if (body.items.length > 50) {
    errors.push("O campo 'items' excede o limite de 50 itens por pedido online.");
  } else {
    const merged = new Map();
    body.items.forEach((rawItem, idx) => {
      if (!isPlainObject(rawItem)) {
        errors.push(`Item do pedido na posicao ${idx} e invalido.`);
        return;
      }
      const productId =
        typeof rawItem.product_id === 'string' ? sanitizeText(rawItem.product_id, 64) : '';
      if (!productId) {
        errors.push(`Item do pedido na posicao ${idx} requer 'product_id' valido.`);
        return;
      }
      const quantity = normalizeQuantity(rawItem.quantity);
      if (quantity === null || quantity <= 0 || quantity > 1000) {
        errors.push(`Item do pedido na posicao ${idx} requer 'quantity' entre 0 e 1000.`);
        return;
      }
      merged.set(productId, (merged.get(productId) || 0) + quantity);
    });
    data.items = [...merged.entries()].map(([product_id, quantity]) => ({ product_id, quantity }));
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, data, errors: [] };
}

/**
 * Valida dados do pagamento online simulado. Dados de cartao sao verificados e descartados
 * (apenas os 4 ultimos digitos e a bandeira mascarada sao devolvidos).
 * @param {unknown} body
 * @param {string} orderPaymentMethod
 */
export function validateStorePaymentInput(body, orderPaymentMethod) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  const errors = [];
  const method =
    typeof body.method === 'string'
      ? sanitizeText(body.method, 24).toUpperCase()
      : String(orderPaymentMethod || 'PIX');
  if (!STORE_PAYMENT_METHODS.has(method)) {
    errors.push("O campo 'method' deve ser um de: PIX, CARTAO_CREDITO, CARTAO_DEBITO, BOLETO.");
    return { ok: false, errors };
  }

  const data = { method, card_last4: null };

  if (method === 'CARTAO_CREDITO' || method === 'CARTAO_DEBITO') {
    const holder = typeof body.card_holder === 'string' ? sanitizeText(body.card_holder, 80) : '';
    if (holder.length < 3 || hasDangerousPayload(body.card_holder)) {
      errors.push("O campo 'card_holder' e obrigatorio.");
    }
    const number = typeof body.card_number === 'string' ? body.card_number.replace(/[\s-]/g, '') : '';
    if (!CARD_NUMBER_PATTERN.test(number) || !passesLuhn(number)) {
      errors.push("O campo 'card_number' e invalido.");
    } else {
      data.card_last4 = number.slice(-4);
    }
    const expiry = typeof body.card_expiry === 'string' ? body.card_expiry.trim() : '';
    const match = CARD_EXPIRY_PATTERN.exec(expiry);
    if (!match) {
      errors.push("O campo 'card_expiry' deve estar no formato MM/AA.");
    } else {
      const now = new Date();
      const year = 2000 + Number(match[2]);
      const month = Number(match[1]);
      if (year < now.getUTCFullYear() || (year === now.getUTCFullYear() && month < now.getUTCMonth() + 1)) {
        errors.push('O cartao informado esta vencido.');
      }
    }
    const cvv = typeof body.card_cvv === 'string' ? body.card_cvv.trim() : '';
    if (!CARD_CVV_PATTERN.test(cvv)) {
      errors.push("O campo 'card_cvv' e invalido.");
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, data, errors: [] };
}

export const IMAGE_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/**
 * Detecta o tipo real da imagem pela assinatura binaria (magic bytes).
 * Retorna 'image/jpeg' | 'image/png' | 'image/webp' ou null (SVG, HTML, executaveis, etc.).
 * @param {Buffer} buffer
 */
export function detectImageMimeType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/**
 * Valida upload de imagem de produto: tipo declarado compativel com a assinatura real e limite de 5 MB.
 * @param {{ mimeType?: string, buffer: Buffer }} input
 * @returns {{ ok: boolean, data?: { mimeType: string, ext: string }, errors: string[] }}
 */
export function validateImageUploadPayload({ mimeType, buffer } = {}) {
  const errors = [];
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { ok: false, errors: ['Nenhum arquivo de imagem foi enviado.'] };
  }
  if (buffer.length > IMAGE_UPLOAD_MAX_BYTES) {
    errors.push('A imagem excede o tamanho maximo de 5 MB.');
  }
  const declared = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (!IMAGE_MIME_TO_EXT[declared]) {
    errors.push('Formato nao permitido. Envie imagens JPG, PNG ou WebP.');
  }
  const detected = detectImageMimeType(buffer);
  if (!detected) {
    errors.push('O conteudo enviado nao e uma imagem JPG, PNG ou WebP valida.');
  } else if (IMAGE_MIME_TO_EXT[declared] && detected !== declared) {
    errors.push('O tipo declarado do arquivo nao corresponde ao conteudo da imagem.');
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data: { mimeType: detected, ext: IMAGE_MIME_TO_EXT[detected] }, errors: [] };
}

/* --- Estoque Dinamico e Integracao WhatsApp --- */

export const STOCK_MOVEMENT_TYPES = new Set([
  'ENTRADA_PRODUCAO',
  'ENTRADA_COMPRA',
  'SAIDA_VENDA',
  'SAIDA_PERDA',
  'AJUSTE_INVENTARIO',
  'ESTORNO_CANCELAMENTO',
]);

export const STOCK_MOVEMENT_SOURCES = new Set(['ADMIN', 'LOJA_ONLINE', 'WHATSAPP', 'SISTEMA']);

/**
 * Normaliza numero de telefone WhatsApp para digitos E.164 (ex.: 49 99984-4071 -> 5549999844071).
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeWhatsAppPhone(raw) {
  let digits = String(raw ?? '')
    .replace(/@.*$/, '')
    .replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10 || digits.length === 11) {
    digits = `55${digits}`;
  }
  return digits;
}

/**
 * Valida movimentacao manual de estoque dinamico.
 * Para ENTRADA_* / SAIDA_* exige quantity > 0.
 * Para AJUSTE_INVENTARIO aceita new_balance >= 0 (ou quantity_delta != 0).
 * @param {unknown} body
 */
export function validateStockMovementInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }
  const errors = [];
  const data = {};

  const productId = typeof body.product_id === 'string' ? sanitizeText(body.product_id, 64) : '';
  if (!productId) {
    errors.push("O campo 'product_id' e obrigatorio.");
  } else {
    data.product_id = productId;
  }

  const movementType =
    typeof body.movement_type === 'string' ? sanitizeText(body.movement_type, 32).toUpperCase() : '';
  if (!STOCK_MOVEMENT_TYPES.has(movementType)) {
    errors.push("O campo 'movement_type' e invalido.");
  } else {
    data.movement_type = movementType;
  }

  if (movementType === 'AJUSTE_INVENTARIO' && body.new_balance !== undefined && body.new_balance !== null && body.new_balance !== '') {
    const newBal = normalizeQuantity(body.new_balance);
    if (newBal === null || newBal < 0) {
      errors.push("O campo 'new_balance' deve ser um numero maior ou igual a zero.");
    } else {
      data.new_balance = newBal;
    }
  } else {
    const qty = normalizeQuantity(body.quantity);
    if (qty === null || qty <= 0) {
      errors.push("O campo 'quantity' deve ser um numero maior que zero.");
    } else {
      data.quantity = qty;
    }
  }

  if (body.unit_cost !== undefined && body.unit_cost !== null && body.unit_cost !== '') {
    const cost = normalizeMoney(body.unit_cost);
    if (cost === null || cost < 0) {
      errors.push("O campo 'unit_cost' deve ser maior ou igual a zero.");
    } else {
      data.unit_cost = cost;
    }
  } else {
    data.unit_cost = null;
  }

  data.reason =
    body.reason !== undefined
      ? validateOptionalText(body.reason, 'reason', 255, errors)
      : null;

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data, errors: [] };
}

/**
 * Valida cadastro ou atualizacao de vendedor autorizado no WhatsApp.
 * @param {unknown} body
 * @param {{ partial?: boolean }} [options]
 */
export function validateWhatsAppSellerInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }
  const errors = [];
  const data = {};

  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string' || hasDangerousPayload(body.name)) {
      errors.push("O campo 'name' deve ser texto valido.");
    } else {
      const name = sanitizeText(body.name, 120);
      if (name.length < 2) {
        errors.push("O campo 'name' deve ter pelo menos 2 caracteres.");
      } else {
        data.name = name;
      }
    }
  }

  if (!partial || body.phone !== undefined) {
    const phone = normalizeWhatsAppPhone(body.phone);
    if (phone.length < 10 || phone.length > 15) {
      errors.push("O campo 'phone' deve conter um numero WhatsApp valido (com DDD).");
    } else {
      data.phone = phone;
    }
  }

  for (const field of ['can_check_stock', 'can_register_sale', 'can_adjust_stock', 'is_active']) {
    if (body[field] !== undefined) {
      if (typeof body[field] !== 'boolean') {
        errors.push(`O campo '${field}' deve ser booleano.`);
      } else {
        data[field] = body[field];
      }
    } else if (!partial) {
      data[field] = field === 'can_adjust_stock' ? false : true;
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data, errors: [] };
}

/**
 * Valida payload do simulador de mensagem WhatsApp (Admin).
 * @param {unknown} body
 */
export function validateWhatsAppSimulateInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }
  const errors = [];
  const phone = normalizeWhatsAppPhone(body.phone);
  if (phone.length < 10 || phone.length > 15) {
    errors.push("Informe um telefone valido para simular o vendedor.");
  }
  const message = typeof body.message === 'string' ? sanitizeMultilineText(body.message, 1000) : '';
  if (!message) {
    errors.push("O campo 'message' e obrigatorio.");
  }
  const group_jid =
    typeof body.group_jid === 'string' && body.group_jid.trim()
      ? sanitizeText(body.group_jid, 120)
      : null;

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, data: { phone, message, group_jid }, errors: [] };
}


/**
 * Valida cadastro ou edicao de usuario administrador.
 * @param {unknown} body
 * @param {{ partial?: boolean }} [options]
 */
export function validateAdminUserInput(body, { partial = false } = {}) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }
  const errors = [];
  const data = {};

  if (!partial || body.name !== undefined) {
    if (typeof body.name !== 'string' || hasDangerousPayload(body.name)) {
      errors.push("O campo 'name' deve ser texto valido.");
    } else {
      const name = sanitizeText(body.name, 120);
      if (name.length < 2) {
        errors.push("O campo 'name' deve ter pelo menos 2 caracteres.");
      } else {
        data.name = name;
      }
    }
  }

  if (!partial || body.email !== undefined) {
    const email = typeof body.email === 'string' ? sanitizeText(body.email, 160).toLowerCase() : '';
    if (!email || !EMAIL_PATTERN.test(email)) {
      errors.push("O campo 'email' deve ser um endereco de e-mail valido.");
    } else {
      data.email = email;
    }
  }

  const hasPassword = body.password !== undefined && body.password !== null && body.password !== '';
  if (!partial || hasPassword) {
    const pw = validateStrongPassword(body.password, errors);
    if (pw !== null) {
      data.password = pw;
    }
  }

  if (body.role !== undefined) {
    const role = normalizeAdminRole(typeof body.role === 'string' ? sanitizeText(body.role, 24) : '');
    if (!role) {
      errors.push("O campo 'role' deve ser ADMIN, MANAGER ou OPERATOR.");
    } else {
      data.role = role;
    }
  } else if (!partial) {
    // Menor privilegio por padrao
    data.role = 'OPERATOR';
  }

  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') {
      errors.push("O campo 'is_active' deve ser booleano.");
    } else {
      data.is_active = body.is_active;
    }
  } else if (!partial) {
    data.is_active = true;
  }

  if (errors.length > 0) return { ok: false, errors: [...new Set(errors)] };
  return { ok: true, data, errors: [] };
}

const CONTACT_SUBJECTS = new Set(['DUVIDA', 'ENCOMENDA_EVENTO', 'ATACADO', 'PEDIDO', 'OUTRO']);

/**
 * Valida formulario publico de contato / orcamento da loja online.
 * @param {unknown} body
 */
export function validatePublicContactInput(body) {
  if (!isPlainObject(body)) {
    return { ok: false, errors: ['Payload JSON invalido: esperado um objeto.'] };
  }

  // Honeypot anti-spam: bots que preenchem campo oculto 'website' sao descartados silenciosamente
  const honeypot = typeof body.website === 'string' ? body.website.trim() : '';
  if (honeypot.length > 0) {
    return { ok: true, data: null, errors: [], spam: true };
  }

  const errors = [];
  const data = {};

  const name = typeof body.name === 'string' ? sanitizeText(body.name, 120) : '';
  if (typeof body.name === 'string' && hasDangerousPayload(body.name)) {
    errors.push("O campo 'name' contem conteudo nao permitido.");
  } else if (name.length < 2) {
    errors.push("O campo 'name' deve ter pelo menos 2 caracteres.");
  } else {
    data.name = name;
  }

  const email = typeof body.email === 'string' ? sanitizeText(body.email, 160).toLowerCase() : '';
  if (!email || !EMAIL_PATTERN.test(email)) {
    errors.push("O campo 'email' deve ser um endereco de e-mail valido.");
  } else {
    data.email = email;
  }

  if (body.phone !== undefined && body.phone !== null && String(body.phone).trim() !== '') {
    const phone = sanitizeText(String(body.phone), 30);
    if (!/^[0-9+()\-\s]{8,30}$/.test(phone)) {
      errors.push("O campo 'phone' deve ter de 8 a 30 caracteres (digitos, espaco, +, -, parenteses).");
    } else {
      data.phone = phone;
    }
  } else {
    data.phone = null;
  }

  if (body.subject !== undefined && body.subject !== null && String(body.subject).trim() !== '') {
    const subj = sanitizeText(String(body.subject), 32).toUpperCase();
    if (CONTACT_SUBJECTS.has(subj)) {
      data.subject = subj;
    } else {
      errors.push("O campo 'subject' e invalido.");
    }
  } else {
    data.subject = 'OUTRO';
  }

  const message = typeof body.message === 'string' ? sanitizeMultilineText(body.message, 2000) : '';
  if (typeof body.message === 'string' && hasDangerousPayload(body.message)) {
    errors.push("O campo 'message' contem conteudo nao permitido.");
  } else if (message.length < 10) {
    errors.push("O campo 'message' deve ter pelo menos 10 caracteres.");
  } else {
    data.message = message;
  }

  if (errors.length > 0) return { ok: false, errors: [...new Set(errors)], spam: false };
  return { ok: true, data, errors: [], spam: false };
}
