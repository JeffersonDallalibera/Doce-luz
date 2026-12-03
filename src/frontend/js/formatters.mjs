/**
 * Formatadores e utilitarios puros do Frontend Doce Luz.
 * Zero dependencia de window/document para execucao direta em Node.js e Browser.
 */

const BRL_FORMATTER = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const PERCENT_FORMATTER = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const MONTH_NAMES_PT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

const CLASSIFICATION_LABELS = {
  FATURAMENTO: 'Faturamento',
  CUSTO_VARIAVEL: 'Custo Variavel',
  CUSTO_FIXO: 'Custo Fixo',
  DESPESA_OPERACIONAL: 'Despesa Operacional',
  APORTE: 'Aporte',
  OUTROS: 'Outros',
};

const PAYMENT_METHOD_LABELS = {
  PIX: 'PIX',
  CARTAO_CREDITO: 'Cartão de Crédito',
  CARTAO_DEBITO: 'Cartão de Débito',
  DINHEIRO: 'Dinheiro',
  BOLETO: 'Boleto',
  TRANSFERENCIA: 'Transferência',
};

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

/**
 * Formata numero para moeda BRL padronizada com espaco simples: "R$ 1.234,56"
 */
export function formatCurrency(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 'R$ 0,00';
  }
  const normalized = Object.is(numeric, -0) ? 0 : numeric;
  return BRL_FORMATTER.format(normalized).replace(/\u00A0/g, ' ');
}

/**
 * Formata valor percentual (ex: 12.5 -> "12,5%")
 */
export function formatPercent(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return '0,0%';
  }
  const normalized = Object.is(numeric, -0) ? 0 : numeric;
  return `${PERCENT_FORMATTER.format(normalized)}%`;
}

/**
 * Converte string ISO ("YYYY-MM-DD" ou "YYYY-MM-DDTHH:mm:ssZ") para "DD/MM/AAAA"
 */
export function formatDateBR(isoDate) {
  if (!isoDate || typeof isoDate !== 'string') {
    return '-';
  }
  const trimmed = isoDate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (match) {
    const [, year, month, day] = match;
    return `${day}/${month}/${year}`;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return '-';
  }
  const day = String(parsed.getUTCDate()).padStart(2, '0');
  const month = String(parsed.getUTCMonth() + 1).padStart(2, '0');
  const year = String(parsed.getUTCFullYear());
  return `${day}/${month}/${year}`;
}

/**
 * Formata competencia "YYYY-MM" em rotulo curto "Dez/26"
 */
export function formatMonthShort(yearMonth) {
  if (!yearMonth || typeof yearMonth !== 'string') {
    return '-';
  }
  const match = /^(\d{4})-(\d{2})/.exec(yearMonth.trim());
  if (!match) {
    return yearMonth;
  }
  const yearShort = match[1].slice(-2);
  const monthIdx = Number(match[2]) - 1;
  const monthLabel = MONTH_NAMES_PT[monthIdx] || match[2];
  return `${monthLabel}/${yearShort}`;
}

/**
 * Calcula lucro unitario em R$ e margem sobre preco de venda em %
 */
export function calcProfitMargin(costPrice, salePrice) {
  const cost = Number(costPrice);
  const sale = Number(salePrice);
  const safeCost = Number.isFinite(cost) ? cost : 0;
  const safeSale = Number.isFinite(sale) ? sale : 0;
  const profitAmount = round2(safeSale - safeCost);
  const marginPct = safeSale > 0 ? round2(((safeSale - safeCost) / safeSale) * 100) : 0;
  return { profitAmount, marginPct };
}

/**
 * Converte titulo em slug kebab-case sem acentos e seguro para URLs
 */
export function slugifyCatalog(text) {
  if (text === null || text === undefined) {
    return '';
  }
  return String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Escapa caracteres especiais HTML para prevencao estrita contra XSS
 */
export function escapeHtml(str) {
  if (str === null || str === undefined) {
    return '';
  }
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatClassificationLabel(code) {
  if (!code) return 'Outros';
  return CLASSIFICATION_LABELS[code] || String(code);
}

export function formatPaymentMethodLabel(code) {
  if (!code) return '-';
  return PAYMENT_METHOD_LABELS[code] || String(code);
}

export function todayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function startOfRangeISO(monthsBack = 5) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - monthsBack, 1);
  const y = start.getFullYear();
  const m = String(start.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}
