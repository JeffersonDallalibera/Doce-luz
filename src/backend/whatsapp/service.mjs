/**
 * Servico de orquestracao WhatsApp para Vendedores Doce Luz.
 * Processa consultas de estoque, cadastro de vendas e entradas de producao,
 * garantindo whitelist de vendedores, filtro seguro de grupos e idempotencia.
 */

import { matchCatalogProduct, normalizeForSearch, parseWhatsAppCommand } from './parser.mjs';

function formatBRL(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value) || 0);
}

function normalizeGroupJid(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  return cleaned.includes('@') ? cleaned : `${cleaned}@g.us`;
}

const HELP_TEXT = [
  '[DOCE LUZ - COMANDOS WHATSAPP]',
  '1) Consultar estoque:',
  '   estoque',
  '   estoque baixo',
  '   tem 10 ursinhos',
  '2) Cadastrar venda:',
  '   venda 5 ursinhos pix',
  '   venda 2 velas de potinho, 3 rosas | cliente: Maria | cartao',
  '   venda 10 margaridas dinheiro pendente',
  '3) Lancar producao (se autorizado):',
  '   entrada 20 ursinhos producao',
].join('\n');

export function createWhatsAppService({
  store,
  provider,
  allowedGroupJid = '',
  allowAnyGroupMember = false,
} = {}) {
  const configuredGroup = normalizeGroupJid(allowedGroupJid);

  async function processInboundMessage({
    externalMessageId = null,
    senderPhone,
    replyTarget = null,
    groupJid = null,
    isGroup = false,
    text,
    sendReply = true,
  }) {
    // 1. Idempotencia: evita processar retries de webhook em duplicidade
    if (externalMessageId && store.hasWhatsAppExternalMessage(externalMessageId)) {
      return { duplicate: true, status: 'IGNORADA', replyText: null };
    }

    const normalizedGroup = normalizeGroupJid(groupJid);
    const parsed = parseWhatsAppCommand(text);

    // 2. Em grupos: valida se e o grupo autorizado e ignora conversas comuns que nao sao comandos
    if (isGroup || normalizedGroup) {
      if (configuredGroup && normalizedGroup !== configuredGroup) {
        return { ignored: true, status: 'IGNORADA', replyText: null };
      }
      if (parsed.intent === 'DESCONHECIDO') {
        return { ignored: true, status: 'IGNORADA', replyText: null };
      }
    }

    // 3. Autenticacao do vendedor por telefone
    let seller = store.findWhatsAppSellerByPhone(senderPhone);
    if (seller && seller.is_active === false) {
      seller = null;
    }

    if (!seller && !(allowAnyGroupMember && configuredGroup && normalizedGroup === configuredGroup)) {
      const replyText = '[ALERTA] Numero nao autorizado para operar o sistema Doce Luz. Solicite cadastro ao administrador.';
      const logged = store.recordWhatsAppMessage({
        external_message_id: externalMessageId,
        seller_id: null,
        sender_phone: senderPhone,
        group_jid: normalizedGroup || null,
        direction: 'INBOUND',
        message_text: text,
        parsed_intent: 'NAO_AUTORIZADO',
        reply_text: replyText,
        status: 'NAO_AUTORIZADA',
      });
      if (sendReply && provider && !(isGroup || normalizedGroup)) {
        await provider.sendText({ to: replyTarget || senderPhone, text: replyText }).catch(() => {});
      }
      return { status: 'NAO_AUTORIZADA', intent: 'NAO_AUTORIZADO', replyText, log: logged };
    }

    const actorLabel = seller ? `WhatsApp: ${seller.name}` : `WhatsApp Grupo (${senderPhone})`;
    let replyText = '';
    let orderId = null;
    let status = 'PROCESSADA';

    try {
      if (parsed.intent === 'AJUDA') {
        replyText = HELP_TEXT;
      } else if (parsed.intent === 'CONSULTA_ESTOQUE') {
        if (seller && seller.can_check_stock === false) {
          replyText = '[ALERTA] Seu cadastro nao possui permissao para consultar estoque.';
          status = 'NAO_AUTORIZADA';
        } else {
          const overview = store.getStockOverview();
          if (!parsed.query) {
            const list = parsed.lowOnly
              ? overview.items.filter((i) => i.stock_status !== 'OK')
              : overview.items.slice(0, 12);
            if (list.length === 0) {
              replyText = parsed.lowOnly
                ? '[OK] Nenhum produto com estoque baixo ou esgotado no momento.'
                : '[INFO] Nenhum produto ativo encontrado no estoque.';
            } else {
              const header = parsed.lowOnly
                ? `[ESTOQUE BAIXO DOCE LUZ] (${list.length} item(ns))`
                : `[ESTOQUE DOCE LUZ] (${overview.kpis.totalUnits} un totais | ${overview.kpis.lowStockCount + overview.kpis.outOfStockCount} em alerta)`;
              const lines = list.map(
                (i) => `- ${i.name}: ${i.available_qty} ${i.unit} [${i.stock_status}] (${formatBRL(i.sale_price)})`
              );
              replyText = [header, ...lines].join('\n');
            }
          } else {
            const found = matchCatalogProduct(overview.items, parsed.query);
            if (found.notFound) {
              replyText = `[INFO] Produto '${parsed.query}' nao encontrado no estoque.`;
            } else if (found.ambiguous) {
              const opts = found.matches
                .slice(0, 6)
                .map((m) => `- ${m.name} (${m.available_qty} ${m.unit} | ${formatBRL(m.sale_price)})`)
                .join('\n');
              replyText = `[INFO] Encontrei mais de um produto para '${parsed.query}':\n${opts}`;
            } else {
              const item = found.product;
              const checkLine =
                parsed.requestedQty !== null
                  ? item.available_qty >= parsed.requestedQty
                    ? `[OK] Atende o pedido de ${parsed.requestedQty} ${item.unit}!`
                    : `[ALERTA] Estoque insuficiente para ${parsed.requestedQty} ${item.unit} (faltam ${parsed.requestedQty - item.available_qty}).`
                  : `Status: [${item.stock_status}]`;
              replyText = [
                `[ESTOQUE] ${item.name} (${item.sku})`,
                `Disponivel: ${item.available_qty} ${item.unit} | Reservado: ${item.reserved_qty} | Minimo: ${item.min_stock_qty}`,
                `Preco: ${formatBRL(item.sale_price)} / ${item.unit}`,
                checkLine,
              ].join('\n');
            }
          }
        }
      } else if (parsed.intent === 'CADASTRO_VENDA') {
        if (seller && seller.can_register_sale === false) {
          replyText = '[ALERTA] Seu cadastro nao possui permissao para registrar vendas.';
          status = 'NAO_AUTORIZADA';
        } else if (parsed.error) {
          replyText = `[ERRO] ${parsed.error}`;
          status = 'ERRO';
        } else {
          const allProducts = store.listProducts({ active: 'true' });
          const resolvedItems = [];
          const issues = [];

          for (const reqItem of parsed.items) {
            const found = matchCatalogProduct(allProducts, reqItem.query);
            if (found.notFound) {
              issues.push(`Produto nao encontrado: '${reqItem.query}'`);
            } else if (found.ambiguous) {
              const names = found.matches.slice(0, 4).map((m) => m.name).join(', ');
              issues.push(`Produto ambiguo '${reqItem.query}' (opcoes: ${names})`);
            } else {
              resolvedItems.push({
                product: found.product,
                quantity: reqItem.quantity,
              });
            }
          }

          if (issues.length > 0) {
            replyText = `[ALERTA] Venda nao registrada:\n- ${issues.join('\n- ')}`;
            status = 'ERRO';
          } else {
            // Tenta vincular cliente existente pelo nome se informado
            let customerId = null;
            if (parsed.customer_name) {
              const custNorm = normalizeForSearch(parsed.customer_name);
              const existingCust = store
                .listCustomers({})
                .find((c) => normalizeForSearch(c.name).includes(custNorm));
              if (existingCust) customerId = existingCust.id;
            }

            const notesParts = [`[WHATSAPP - ${seller ? seller.name : senderPhone}]`];
            if (parsed.customer_name && !customerId) notesParts.push(`Cliente: ${parsed.customer_name}`);
            if (parsed.notes) notesParts.push(`Obs: ${parsed.notes}`);

            const created = store.createOrder(
              {
                customer_id: customerId,
                payment_method: parsed.payment_method,
                discount_amount: 0,
                status: parsed.status,
                notes: notesParts.join(' | '),
                items: resolvedItems.map((ri) => ({
                  product_id: ri.product.id,
                  quantity: ri.quantity,
                  unit_price: ri.product.sale_price,
                })),
              },
              { source: 'WHATSAPP', actorLabel }
            );

            orderId = created.order.id;
            const summaryLines = resolvedItems.map((ri) => {
              const updatedProd = store.getProductById(ri.product.id);
              const remaining = updatedProd ? updatedProd.stock_qty : 0;
              return `- ${ri.quantity}x ${ri.product.name} (${formatBRL(ri.product.sale_price)}) | Saldo: ${remaining}`;
            });
            replyText = [
              `[OK] Venda registrada! Pedido ${created.order.order_number}`,
              ...summaryLines,
              `Total: ${formatBRL(created.order.total_amount)} | ${created.order.payment_method} (${created.order.status})`,
              `Vendedor: ${seller ? seller.name : senderPhone}`,
            ].join('\n');
          }
        }
      } else if (parsed.intent === 'ENTRADA_ESTOQUE') {
        if (seller && seller.can_adjust_stock !== true) {
          replyText = '[ALERTA] Seu cadastro nao possui permissao para lancar entrada de estoque.';
          status = 'NAO_AUTORIZADA';
        } else if (parsed.error) {
          replyText = `[ERRO] ${parsed.error}`;
          status = 'ERRO';
        } else {
          const allProducts = store.listProducts({ active: 'true' });
          const found = matchCatalogProduct(allProducts, parsed.query);
          if (found.notFound) {
            replyText = `[ERRO] Produto '${parsed.query}' nao encontrado para entrada de estoque.`;
            status = 'ERRO';
          } else if (found.ambiguous) {
            const names = found.matches.slice(0, 4).map((m) => m.name).join(', ');
            replyText = `[ALERTA] Produto ambiguo '${parsed.query}'. Especifique: ${names}`;
            status = 'ERRO';
          } else {
            const res = store.recordStockMovement(
              {
                product_id: found.product.id,
                movement_type: 'ENTRADA_PRODUCAO',
                quantity: parsed.quantity,
                reason: parsed.reason,
                source: 'WHATSAPP',
                actor_label: actorLabel,
              },
              { source: 'WHATSAPP', actorLabel }
            );
            replyText = `[OK] Entrada de +${parsed.quantity} ${res.product.unit} em ${res.product.name}. Novo saldo: ${res.product.stock_qty} ${res.product.unit}.`;
          }
        }
      } else {
        replyText = `Comando nao reconhecido.\n\n${HELP_TEXT}`;
      }
    } catch (err) {
      status = 'ERRO';
      replyText = `[ERRO] ${err?.message || 'Nao foi possivel processar sua mensagem.'}`;
    }

    const log = store.recordWhatsAppMessage({
      external_message_id: externalMessageId,
      seller_id: seller ? seller.id : null,
      sender_phone: senderPhone,
      group_jid: normalizedGroup || null,
      direction: 'INBOUND',
      message_text: text,
      parsed_intent: parsed.intent,
      order_id: orderId,
      reply_text: replyText,
      status,
    });

    if (sendReply && provider && replyText) {
      await provider.sendText({ to: replyTarget || senderPhone, text: replyText }).catch(() => {});
    }

    return {
      status,
      intent: parsed.intent,
      orderId,
      replyText,
      log,
    };
  }

  return {
    processInboundMessage,
    allowedGroupJid: configuredGroup,
  };
}
