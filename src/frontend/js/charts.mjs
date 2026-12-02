/**
 * Geradores puros de graficos SVG responsivos e acessiveis para os paineis Doce Luz.
 * Zero dependencia de DOM/window para permitir testes diretos em Node.js.
 */

import {
  escapeHtml,
  formatClassificationLabel,
  formatCurrency,
  formatMonthShort,
  formatPercent,
} from './formatters.mjs';

const CLASSIFICATION_PALETTE = {
  FATURAMENTO: '#15803D',
  APORTE: '#0F766E',
  CUSTO_VARIAVEL: '#B91C1C',
  CUSTO_FIXO: '#C2410C',
  DESPESA_OPERACIONAL: '#B45309',
  OUTROS: '#57534E',
};

function formatCompactAxisValue(value) {
  const num = Number(value) || 0;
  if (num >= 1000000) {
    return `R$ ${(num / 1000000).toFixed(1).replace('.', ',')}M`;
  }
  if (num >= 1000) {
    return `R$ ${(num / 1000).toFixed(1).replace('.', ',')}k`;
  }
  return `R$ ${Math.round(num)}`;
}

/**
 * Renderiza grafico SVG de barras agrupadas (Entradas vs Saidas por mes).
 * @param {Array<{month: string, entradas?: number, saidas?: number, faturamento?: number, custos?: number, saldo?: number}>} seriesMensal
 * @returns {string} Markup SVG responsivo
 */
export function renderMonthlyComparisonSvg(seriesMensal) {
  const items = Array.isArray(seriesMensal) ? seriesMensal.slice(-8) : [];
  const width = 640;
  const height = 276;

  if (items.length === 0) {
    return [
      `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Grafico comparativo mensal sem movimentacoes no periodo">`,
      `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#FCFBF9" />`,
      `<line x1="48" y1="216" x2="${width - 28}" y2="216" stroke="#E6DFD5" stroke-width="1" />`,
      `<line x1="48" y1="152" x2="${width - 28}" y2="152" stroke="#EFEAE2" stroke-dasharray="4 4" stroke-width="1" />`,
      `<line x1="48" y1="88" x2="${width - 28}" y2="88" stroke="#EFEAE2" stroke-dasharray="4 4" stroke-width="1" />`,
      `<text x="${width / 2}" y="142" text-anchor="middle" fill="#6B6257" font-size="14" font-weight="600">Sem movimentacoes financeiras no periodo filtrado</text>`,
      `<text x="${width / 2}" y="164" text-anchor="middle" fill="#8C8276" font-size="12">Registre uma venda ou lancamento para visualizar a evolucao mensal</text>`,
      `</svg>`,
    ].join('');
  }

  const padLeft = 68;
  const padRight = 24;
  const padTop = 44;
  const padBottom = 46;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;

  let rawMax = 0;
  for (const row of items) {
    const entradas = Math.max(0, Number(row.entradas ?? row.faturamento ?? 0));
    const saidas = Math.max(0, Number(row.saidas ?? row.custos ?? 0));
    if (entradas > rawMax) rawMax = entradas;
    if (saidas > rawMax) rawMax = saidas;
  }

  const maxValue = rawMax > 0 ? rawMax * 1.15 : 100;
  const gridSteps = 4;
  const gridLines = [];

  for (let i = 0; i <= gridSteps; i += 1) {
    const ratio = i / gridSteps;
    const y = Math.round((padTop + plotHeight - ratio * plotHeight) * 10) / 10;
    const tickVal = maxValue * ratio;
    const isBaseline = i === 0;
    gridLines.push(
      `<line x1="${padLeft}" y1="${y}" x2="${width - padRight}" y2="${y}" stroke="${isBaseline ? '#D6CEC2' : '#EFEAE2'}" stroke-width="1" ${isBaseline ? '' : 'stroke-dasharray="4 4"'} />`,
      `<text x="${padLeft - 10}" y="${y + 4}" text-anchor="end" fill="#6B6257" font-size="11">${escapeHtml(formatCompactAxisValue(tickVal))}</text>`,
    );
  }

  const slotWidth = plotWidth / items.length;
  const barWidth = Math.max(10, Math.min(26, Math.floor(slotWidth * 0.3)));
  const barGap = Math.max(4, Math.min(8, Math.floor(slotWidth * 0.06)));
  const barsMarkup = [];

  items.forEach((row, index) => {
    const entradas = Math.max(0, Number(row.entradas ?? row.faturamento ?? 0));
    const saidas = Math.max(0, Number(row.saidas ?? row.custos ?? 0));
    const saldo = Number(row.saldo ?? entradas - saidas);
    const monthLabel = formatMonthShort(row.month || '');

    const centerX = padLeft + slotWidth * index + slotWidth / 2;
    const hEntradas = Math.max(entradas > 0 ? 3 : 0, Math.round((entradas / maxValue) * plotHeight));
    const hSaidas = Math.max(saidas > 0 ? 3 : 0, Math.round((saidas / maxValue) * plotHeight));

    const xEntradas = Math.round(centerX - barWidth - barGap / 2);
    const yEntradas = padTop + plotHeight - hEntradas;

    const xSaidas = Math.round(centerX + barGap / 2);
    const ySaidas = padTop + plotHeight - hSaidas;

    const tooltip = `${monthLabel} - Entradas: ${formatCurrency(entradas)} | Saidas: ${formatCurrency(saidas)} | Saldo: ${formatCurrency(saldo)}`;

    barsMarkup.push(`<g class="chart-bar-group">`);
    barsMarkup.push(`<title>${escapeHtml(tooltip)}</title>`);
    if (hEntradas > 0) {
      barsMarkup.push(
        `<rect x="${xEntradas}" y="${yEntradas}" width="${barWidth}" height="${hEntradas}" rx="4" fill="#15803D" />`,
      );
    } else {
      barsMarkup.push(
        `<rect x="${xEntradas}" y="${padTop + plotHeight - 2}" width="${barWidth}" height="2" fill="#A7F3D0" />`,
      );
    }

    if (hSaidas > 0) {
      barsMarkup.push(
        `<rect x="${xSaidas}" y="${ySaidas}" width="${barWidth}" height="${hSaidas}" rx="4" fill="#B91C1C" />`,
      );
    } else {
      barsMarkup.push(
        `<rect x="${xSaidas}" y="${padTop + plotHeight - 2}" width="${barWidth}" height="2" fill="#FECACA" />`,
      );
    }

    barsMarkup.push(
      `<text x="${Math.round(centerX)}" y="${padTop + plotHeight + 20}" text-anchor="middle" fill="#4A433C" font-size="11" font-weight="600">${escapeHtml(monthLabel)}</text>`,
    );
    barsMarkup.push(`</g>`);
  });

  const legend = [
    `<g transform="translate(${padLeft}, 18)">`,
    `<rect x="0" y="-9" width="12" height="12" rx="3" fill="#15803D" />`,
    `<text x="18" y="1" fill="#1E1B18" font-size="12" font-weight="600">Entradas</text>`,
    `<rect x="96" y="-9" width="12" height="12" rx="3" fill="#B91C1C" />`,
    `<text x="114" y="1" fill="#1E1B18" font-size="12" font-weight="600">Saidas</text>`,
    `</g>`,
  ].join('');

  return [
    `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Grafico comparativo mensal de entradas e saidas">`,
    legend,
    gridLines.join(''),
    barsMarkup.join(''),
    `</svg>`,
  ].join('');
}

/**
 * Renderiza grafico horizontal proporcional por classificacao financeira.
 * @param {Array<{classification: string, total: number}>} porClassificacao
 * @returns {string} Markup SVG responsivo
 */
export function renderClassificationBreakdownSvg(porClassificacao) {
  const validRows = (Array.isArray(porClassificacao) ? porClassificacao : [])
    .map((item) => ({
      classification: String(item?.classification || 'OUTROS'),
      total: Math.max(0, Number(item?.total || 0)),
    }))
    .filter((item) => item.total > 0)
    .sort((a, b) => b.total - a.total);

  const width = 560;

  if (validRows.length === 0) {
    const emptyHeight = 220;
    return [
      `<svg class="chart-svg" viewBox="0 0 ${width} ${emptyHeight}" role="img" aria-label="Distribuicao por classificacao sem valores registrados">`,
      `<rect x="0" y="0" width="${width}" height="${emptyHeight}" rx="12" fill="#FCFBF9" />`,
      `<text x="${width / 2}" y="104" text-anchor="middle" fill="#6B6257" font-size="14" font-weight="600">Nenhuma classificacao movimentada no periodo</text>`,
      `<text x="${width / 2}" y="126" text-anchor="middle" fill="#8C8276" font-size="12">Os totais de Faturamento, Custos e Despesas aparecerao aqui</text>`,
      `</svg>`,
    ].join('');
  }

  const grandTotal = validRows.reduce((acc, item) => acc + item.total, 0) || 1;
  const rowHeight = 46;
  const topOffset = 18;
  const height = Math.max(180, topOffset + validRows.length * rowHeight + 14);
  const barLeft = 18;
  const barMaxWidth = width - 36;

  const rowsSvg = validRows.map((row, idx) => {
    const yBase = topOffset + idx * rowHeight;
    const pct = (row.total / grandTotal) * 100;
    const fillWidth = Math.max(6, Math.round((row.total / grandTotal) * barMaxWidth));
    const color = CLASSIFICATION_PALETTE[row.classification] || '#B45309';
    const label = formatClassificationLabel(row.classification);
    const valueText = `${formatCurrency(row.total)} (${formatPercent(pct)})`;

    return [
      `<g class="chart-breakdown-row">`,
      `<title>${escapeHtml(`${label}: ${valueText}`)}</title>`,
      `<text x="${barLeft}" y="${yBase + 14}" fill="#1E1B18" font-size="12" font-weight="600">${escapeHtml(label)}</text>`,
      `<text x="${width - 18}" y="${yBase + 14}" text-anchor="end" fill="#4A433C" font-size="12" font-weight="600">${escapeHtml(valueText)}</text>`,
      `<rect x="${barLeft}" y="${yBase + 21}" width="${barMaxWidth}" height="12" rx="6" fill="#EFEAE2" />`,
      `<rect x="${barLeft}" y="${yBase + 21}" width="${fillWidth}" height="12" rx="6" fill="${color}" />`,
      `</g>`,
    ].join('');
  });

  return [
    `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Distribuicao financeira proporcional por classificacao">`,
    rowsSvg.join(''),
    `</svg>`,
  ].join('');
}
