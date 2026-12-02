/**
 * Parser puro de comandos WhatsApp para vendedores Doce Luz.
 * Zero I/O, tolerante a acentos, maiusculas e linguagem natural simples.
 */

export function normalizeForSearch(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s.,;:|/+?-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PAYMENT_PATTERNS = [
  { regex: /\b(cartao\s+de\s+debito|cartao\s+debito|debito)\b/i, method: 'CARTAO_DEBITO' },
  { regex: /\b(cartao\s+de\s+credito|cartao\s+credito|credito|cartao)\b/i, method: 'CARTAO_CREDITO' },
  { regex: /\b(dinheiro|especie)\b/i, method: 'DINHEIRO' },
  { regex: /\b(boleto)\b/i, method: 'BOLETO' },
  { regex: /\b(transferencia|ted|doc)\b/i, method: 'TRANSFERENCIA' },
  { regex: /\b(pix)\b/i, method: 'PIX' },
];

function extractPaymentMethod(text) {
  let cleaned = text;
  let method = 'PIX';
  for (const rule of PAYMENT_PATTERNS) {
    if (rule.regex.test(cleaned)) {
      method = rule.method;
      cleaned = cleaned.replace(rule.regex, ' ');
      break;
    }
  }
  return { method, cleaned: cleaned.replace(/\s+/g, ' ').trim() };
}

function parseItemToken(rawChunk) {
  const chunk = String(rawChunk || '').trim();
  if (!chunk) return null;
  const match = /^(\d+(?:[.,]\d+)?)\s*(?:x|un|und|unid|unidades?)?\s+(.+)$/i.exec(chunk);
  if (!match) return null;
  const quantity = Number(match[1].replace(',', '.'));
  const query = match[2]
    .replace(/\b(de|da|do|das|dos|no|na|para|pro|pra)\s*$/i, '')
    .trim();
  if (!Number.isFinite(quantity) || quantity <= 0 || !query) return null;
  return { quantity, query };
}

/**
 * Interpreta o texto enviado por um vendedor via WhatsApp.
 * @param {string} rawText
 */
export function parseWhatsAppCommand(rawText) {
  const original = String(rawText || '').trim();
  const norm = normalizeForSearch(original);
  if (!norm) return { intent: 'DESCONHECIDO', raw: original };

  if (/^(ajuda|help|comandos|menu|\?)\b/.test(norm)) {
    return { intent: 'AJUDA', raw: original };
  }

  // 1. Consulta de estoque: "estoque", "estoque baixo", "tem 10 ursinhos?", "disponivel rosas"
  const stockMatch = /^(?:estoque|saldo|tem|disponivel|consultar(?:\s+estoque)?|consulta(?:\s+estoque)?)\b(.*)$/.exec(norm);
  if (stockMatch) {
    const rest = stockMatch[1].replace(/[?!.,]+$/g, '').trim();
    if (!rest || /^(baixo|critico|alerta|acabando|zerado|esgotado)$/.test(rest)) {
      return {
        intent: 'CONSULTA_ESTOQUE',
        lowOnly: Boolean(rest),
        query: '',
        requestedQty: null,
        raw: original,
      };
    }
    const qtyMatch = /^(\d+(?:[.,]\d+)?)\s*(?:x|un|und|unid|unidades?)?\s+(?:de\s+)?(.+)$/.exec(rest);
    if (qtyMatch) {
      return {
        intent: 'CONSULTA_ESTOQUE',
        lowOnly: false,
        requestedQty: Number(qtyMatch[1].replace(',', '.')),
        query: qtyMatch[2].trim(),
        raw: original,
      };
    }
    const cleanedQuery = rest.replace(/^(?:de|do|da|em\s+estoque|no\s+estoque)\s+/i, '').trim();
    return {
      intent: 'CONSULTA_ESTOQUE',
      lowOnly: false,
      requestedQty: null,
      query: cleanedQuery,
      raw: original,
    };
  }

  // 2. Entrada de producao / reposicao: "entrada 20 ursinhos producao", "repor 10 rosas"
  const entryMatch = /^(?:entrada|repor|produzi|producao)\s+(?:de\s+)?(.+)$/.exec(norm);
  if (entryMatch) {
    let rest = entryMatch[1].trim();
    let reason = 'Entrada registrada via WhatsApp';
    const reasonMatch = /\b(?:motivo|obs)\s*:?\s*(.+)$/i.exec(rest);
    if (reasonMatch) {
      reason = reasonMatch[1].trim();
      rest = rest.slice(0, reasonMatch.index).trim();
    } else if (/\bproducao\b/.test(rest)) {
      reason = 'Producao artesanal';
      rest = rest.replace(/\bproducao\b/g, ' ').replace(/\s+/g, ' ').trim();
    }
    const parsedItem = parseItemToken(rest);
    if (!parsedItem) {
      return { intent: 'ENTRADA_ESTOQUE', error: 'Formato esperado: entrada <quantidade> <produto>', raw: original };
    }
    return {
      intent: 'ENTRADA_ESTOQUE',
      quantity: parsedItem.quantity,
      query: parsedItem.query,
      reason,
      raw: original,
    };
  }

  // 3. Cadastro de venda: "venda 5 ursinhos pix", "venda 2 potinhos, 3 rosas | cliente: Maria | cartao"
  const saleMatch = /^(?:venda|vender|vendi|pedido)\s+(.+)$/.exec(norm);
  if (saleMatch) {
    let rest = saleMatch[1].trim();
    let status = 'PAGO';
    if (/\b(pendente|fiado|a receber)\b/.test(rest)) {
      status = 'PENDENTE';
      rest = rest.replace(/\b(pendente|fiado|a receber)\b/g, ' ');
    }

    let notes = null;
    const obsMatch = /(?:\|\s*)?(?:obs|observacao)\s*:\s*([^|]+)$/i.exec(rest);
    if (obsMatch) {
      notes = obsMatch[1].trim();
      rest = rest.slice(0, obsMatch.index).trim();
    }

    let customerName = null;
    const clientMatch = /(?:\|\s*)?cliente\s*:?\s*([^|]+?)(?=\s*(?:\||$|\b(?:pix|cartao|credito|debito|dinheiro|boleto|transferencia|pendente)\b))/i.exec(rest);
    if (clientMatch) {
      customerName = clientMatch[1].trim();
      rest = (rest.slice(0, clientMatch.index) + ' ' + rest.slice(clientMatch.index + clientMatch[0].length)).trim();
    }

    const pay = extractPaymentMethod(rest);
    rest = pay.cleaned.replace(/\|/g, ',').replace(/\s+e\s+(?=\d)/g, ',');

    const chunks = rest.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
    const items = [];
    for (const chunk of chunks) {
      const parsed = parseItemToken(chunk);
      if (parsed) items.push(parsed);
    }

    if (items.length === 0) {
      return {
        intent: 'CADASTRO_VENDA',
        error: 'Nao entendi os itens da venda. Exemplo: venda 5 ursinhos pix',
        raw: original,
      };
    }

    return {
      intent: 'CADASTRO_VENDA',
      items,
      payment_method: pay.method,
      status,
      customer_name: customerName || null,
      notes,
      raw: original,
    };
  }

  return { intent: 'DESCONHECIDO', raw: original };
}

/**
 * Localiza produto por SKU ou nome parcial normalizado (sem acentos).
 * @param {Array<{ id?: string, product_id?: string, sku: string, name: string, category?: string }>} products
 * @param {string} rawQuery
 */
export function matchCatalogProduct(products, rawQuery) {
  const q = normalizeForSearch(rawQuery);
  if (!q) return { notFound: true, matches: [] };

  const exactSku = products.find((p) => normalizeForSearch(p.sku) === q);
  if (exactSku) return { product: exactSku, matches: [exactSku] };

  const exactName = products.find((p) => normalizeForSearch(p.name) === q);
  if (exactName) return { product: exactName, matches: [exactName] };

  // Busca por substring normalizada (tambem tenta singular removendo 's' final)
  const qSingular = q.length > 3 && q.endsWith('s') ? q.slice(0, -1) : q;
  const contains = products.filter((p) => {
    const nameNorm = normalizeForSearch(p.name);
    return nameNorm.includes(q) || nameNorm.includes(qSingular);
  });
  if (contains.length === 1) return { product: contains[0], matches: contains };
  if (contains.length > 1) return { ambiguous: true, matches: contains };

  // Busca por sobreposicao de palavras-chave
  const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length > 0) {
    const tokenMatches = products.filter((p) => {
      const hay = normalizeForSearch(`${p.name} ${p.sku} ${p.category || ''}`);
      return tokens.every((tok) => hay.includes(tok) || (tok.length > 3 && tok.endsWith('s') && hay.includes(tok.slice(0, -1))));
    });
    if (tokenMatches.length === 1) return { product: tokenMatches[0], matches: tokenMatches };
    if (tokenMatches.length > 1) return { ambiguous: true, matches: tokenMatches };
  }

  return { notFound: true, matches: [] };
}
