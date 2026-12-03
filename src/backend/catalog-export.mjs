/**
 * Geradores de exportacao do catalogo Doce Luz (uso exclusivo da area administrativa).
 * - CSV: planilha compativel com Excel pt-BR (separador ';' e BOM UTF-8).
 * - HTML: documento editorial A4 pronto para "Salvar como PDF" no navegador,
 *   com capa, secoes por colecao, fotos, precos e contracapa institucional.
 */

export const BRAND = Object.freeze({
  name: 'Doce Luz',
  tagline: 'Velas decorativas e aromáticas artesanais',
  quote: 'Que a luz desta vela aqueça seu coração, ilumine seus caminhos e traga paz aos seus dias.',
  instagram: '@doce_luzvelas',
  whatsapp: '49 99984-4071',
  logoPath: '/assets/brand/logo-doce-luz.png',
  policies: [
    'Cada vela é produzida artesanalmente com carinho, selecionando aromas e detalhes que transformam momentos simples em memórias inesquecíveis.',
    'As velas podem ser personalizadas de acordo com a ocasião: modelos e cores ficam abertos para se adequar ao seu objetivo.',
    'Contamos com a opção de cartões personalizados para acompanhar a sua vela em momentos especiais. Consulte disponibilidade.',
    'Para pedidos em grande quantidade, solicitamos prazo de produção. Consulte disponibilidade.',
    'Pedidos acima de 10 unidades iguais têm valor especial.',
  ],
});

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBRL(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value) || 0);
}

function formatDateTimeBR(iso) {
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(iso));
}

/** Evita injecao de formulas em planilhas (=, +, -, @, tab, CR). */
function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[";\n\r]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function csvMoney(value) {
  return (Number(value) || 0).toFixed(2).replace('.', ',');
}

export function buildCatalogCsv(data) {
  const header = ['Coleção', 'SKU', 'Produto', 'Descrição', 'Unidade', 'Preço Venda', 'Preço Catálogo', 'Custo', 'Estoque', 'Imagem'];
  const lines = [header.join(';')];
  for (const category of data.categories) {
    for (const item of category.items) {
      lines.push(
        [
          csvCell(category.name),
          csvCell(item.sku),
          csvCell(item.name),
          csvCell(item.description),
          csvCell(item.unit),
          csvMoney(item.sale_price),
          csvMoney(item.final_price),
          csvMoney(item.cost_price),
          String(item.stock_qty).replace('.', ','),
          csvCell(item.image_url || ''),
        ].join(';')
      );
    }
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function absoluteUrl(baseUrl, url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url) || url.startsWith('data:image/')) return url;
  return `${baseUrl.replace(/\/+$/, '')}${url.startsWith('/') ? '' : '/'}${url}`;
}

const PLACEHOLDER_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="#B08D57" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2c1.5 2 2.5 3.5 2.5 5a2.5 2.5 0 0 1-5 0c0-1.5 1-3 2.5-5Z"/><rect x="7" y="11" width="10" height="11" rx="1.5"/></svg>';

export function buildCatalogHtml(data, { baseUrl = '' } = {}) {
  const title = data.catalog ? data.catalog.title : 'Catálogo Completo Doce Luz';
  const subtitle = data.catalog?.description || BRAND.tagline;
  const generated = formatDateTimeBR(data.generated_at);

  const sections = data.categories
    .map(
      (category) => `
      <section class="section">
        <header class="section-head">
          <h2>${escapeHtml(category.name)}</h2>
          <span>${category.items.length} produto(s)</span>
        </header>
        <div class="grid">
          ${category.items
            .map(
              (item) => `
            <article class="card">
              <div class="photo">${
                item.image_url
                  ? `<img src="${escapeHtml(absoluteUrl(baseUrl, item.image_url))}" alt="${escapeHtml(item.name)}">`
                  : PLACEHOLDER_SVG
              }</div>
              <div class="info">
                <h3>${escapeHtml(item.name)}</h3>
                ${item.description ? `<p>${escapeHtml(item.description)}</p>` : ''}
                <div class="price">${escapeHtml(formatBRL(item.final_price))}<small> / ${escapeHtml(item.unit)}</small></div>
              </div>
            </article>`
            )
            .join('')}
        </div>
      </section>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} - Doce Luz</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Georgia, 'Times New Roman', serif; color: #3B2F25; background: #FAF7F2; }
  .sheet { max-width: 190mm; margin: 0 auto; padding: 8mm 0; }
  .cover, .back { min-height: 260mm; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 6mm; page-break-after: always; break-after: page; }
  .back { page-break-after: auto; break-after: auto; page-break-before: always; break-before: page; }
  .cover img { width: 58mm; height: auto; object-fit: contain; filter: drop-shadow(0 4px 14px rgba(120, 90, 50, 0.16)); }
  h1 { font-size: 30pt; margin: 0; color: #7A5A2F; letter-spacing: 0.5px; }
  .tag { text-transform: uppercase; letter-spacing: 3px; font-size: 9pt; color: #9A7B4F; }
  .quote { font-style: italic; max-width: 130mm; font-size: 12pt; color: #5C4A38; }
  .meta { font-family: Arial, sans-serif; font-size: 8.5pt; color: #8A7660; }
  .section { margin-bottom: 8mm; }
  .section + .section { page-break-before: always; break-before: page; }
  .section-head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1.5px solid #C9A86A; padding-bottom: 2mm; margin-bottom: 5mm; }
  .section-head h2 { margin: 0; font-size: 18pt; color: #7A5A2F; }
  .section-head span { font-family: Arial, sans-serif; font-size: 8.5pt; color: #8A7660; }
  .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 5mm; }
  .card { background: #FFFFFF; border: 1px solid #E8DCC6; border-radius: 4mm; overflow: hidden; page-break-inside: avoid; break-inside: avoid; display: flex; flex-direction: column; }
  .photo { aspect-ratio: 4 / 3; background: #F3ECDF; display: flex; align-items: center; justify-content: center; }
  .photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .photo svg { width: 28%; }
  .info { padding: 3mm 4mm 4mm; }
  .info h3 { margin: 0 0 1.5mm; font-size: 12.5pt; color: #4A3A2A; }
  .info p { margin: 0 0 2.5mm; font-family: Arial, sans-serif; font-size: 8.8pt; line-height: 1.4; color: #6B5A48; }
  .price { font-family: Arial, sans-serif; font-weight: 700; font-size: 12pt; color: #8C5A1E; }
  .price small { font-weight: 400; font-size: 8pt; color: #8A7660; }
  .back ul { text-align: left; max-width: 140mm; font-family: Arial, sans-serif; font-size: 10pt; line-height: 1.6; color: #5C4A38; padding-left: 5mm; }
  .contacts { font-family: Arial, sans-serif; font-size: 11pt; font-weight: 700; color: #7A5A2F; }
  .toolbar { position: sticky; top: 0; z-index: 5; display: flex; justify-content: center; gap: 8px; padding: 10px; background: #3B2F25; color: #FAF7F2; font-family: Arial, sans-serif; font-size: 13px; }
  @media print { body { background: #FFFFFF; } .toolbar { display: none; } .sheet { padding: 0; } }
</style>
</head>
<body>
  <div class="toolbar">[INFO] Use Ctrl+P (ou Compartilhar &gt; Imprimir no celular) e escolha "Salvar como PDF".</div>
  <div class="sheet">
    <section class="cover">
      <img src="${escapeHtml(absoluteUrl(baseUrl, BRAND.logoPath))}" alt="Logotipo Doce Luz">
      <div class="tag">${escapeHtml(BRAND.tagline)}</div>
      <h1>${escapeHtml(title)}</h1>
      <p class="quote">"${escapeHtml(BRAND.quote)}"</p>
      <p class="quote" style="font-style:normal;font-size:10.5pt;">${escapeHtml(subtitle)}</p>
      <div class="contacts">Instagram ${escapeHtml(BRAND.instagram)} | WhatsApp ${escapeHtml(BRAND.whatsapp)}</div>
      <div class="meta">${data.total_products} ${data.total_products === 1 ? 'produto' : 'produtos'} | Preços atualizados em ${escapeHtml(generated)}</div>
    </section>
    ${sections || '<p class="meta">Nenhum produto ativo para exportar.</p>'}
    <section class="back">
      <h1>${escapeHtml(BRAND.name)}</h1>
      <div class="tag">${escapeHtml(BRAND.tagline)}</div>
      <p class="quote">"${escapeHtml(BRAND.quote)}"</p>
      <ul>${BRAND.policies.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>
      <div class="contacts">Instagram: ${escapeHtml(BRAND.instagram)}<br>WhatsApp: ${escapeHtml(BRAND.whatsapp)}</div>
      <div class="meta">Documento gerado em tempo real pelo sistema Doce Luz em ${escapeHtml(generated)}.</div>
    </section>
  </div>
</body>
</html>`;
}
