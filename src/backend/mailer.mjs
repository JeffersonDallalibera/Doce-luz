/**
 * Servico de e-mail transacional da Loja Online Doce Luz.
 * Modos (MAIL_MODE):
 *  - "console" (padrao dev): registra o e-mail na fila notification_outbox e imprime resumo no console.
 *  - "outbox": apenas registra na fila (usado em testes; um worker/provedor real fara o envio).
 * A integracao com provedor real (SMTP/Resend/SES) sera plugada via opcao `transport`.
 */

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function money(value) {
  return BRL.format(Number(value) || 0);
}

const PAYMENT_LABELS = {
  PIX: 'PIX',
  CARTAO_CREDITO: 'Cartão de Crédito',
  CARTAO_DEBITO: 'Cartão de Débito',
  BOLETO: 'Boleto',
};

function formatItems(order) {
  return order.items
    .map(
      (item) =>
        `- ${item.quantity} x ${item.product_name} (${item.unit}) | ${money(item.unit_price)} un | ${money(item.line_total)}`
    )
    .join('\n');
}

export function buildNewOrderEmailForBusiness(order, customer, { publicBaseUrl } = {}) {
  const delivery =
    order.delivery_method === 'ENTREGA' ? `Entrega em: ${order.delivery_address}` : 'Retirada no ateliê';
  const body = [
    `[INFO] Novo pedido recebido pela Loja Online: ${order.order_number}`,
    '',
    'Cliente',
    `Nome: ${customer.name}`,
    `E-mail: ${customer.email}`,
    `Telefone: ${customer.phone || '-'}`,
    '',
    'Itens e quantidades',
    formatItems(order),
    '',
    `Total do pedido: ${money(order.total_amount)}`,
    `Forma de pagamento: ${PAYMENT_LABELS[order.payment_method] || order.payment_method}`,
    `Status do pagamento: ${order.payment_status}`,
    delivery,
    order.customer_notes ? `Observações do cliente: ${order.customer_notes}` : null,
    '',
    publicBaseUrl ? `Painel: ${publicBaseUrl}/#financeiro` : null,
  ]
    .filter((line) => line !== null)
    .join('\n');

  return {
    subject: `[Doce Luz] Novo pedido ${order.order_number} - ${money(order.total_amount)}`,
    body,
  };
}

export function buildOrderConfirmationEmailForCustomer(order, customer, { publicBaseUrl } = {}) {
  const body = [
    `Olá, ${customer.name}!`,
    '',
    `Recebemos o seu pedido ${order.order_number}. Confira o resumo:`,
    '',
    formatItems(order),
    '',
    `Total: ${money(order.total_amount)}`,
    `Pagamento: ${PAYMENT_LABELS[order.payment_method] || order.payment_method} (${order.payment_status})`,
    '',
    publicBaseUrl ? `Acompanhe seus pedidos em ${publicBaseUrl}/#meus-pedidos` : null,
    '',
    'Obrigado por escolher a Doce Luz Velas.',
  ]
    .filter((line) => line !== null)
    .join('\n');

  return {
    subject: `[Doce Luz] Recebemos seu pedido ${order.order_number}`,
    body,
  };
}

export function buildPaymentApprovedEmailForBusiness(order, payment) {
  return {
    subject: `[Doce Luz] Pagamento aprovado - ${order.order_number}`,
    body: [
      `[SUCESSO] Pagamento aprovado para o pedido ${order.order_number}.`,
      `Valor: ${money(payment.amount)}`,
      `Método: ${PAYMENT_LABELS[payment.method] || payment.method}`,
      `Referência: ${payment.provider_ref} (${payment.provider})`,
      '',
      'Itens para separar',
      formatItems(order),
    ].join('\n'),
  };
}

const FULFILLMENT_LABELS = {
  RECEBIDO: 'Recebido',
  EM_PREPARO: 'Em preparo',
  PRONTO: 'Pronto para retirada/envio',
  ENVIADO: 'Enviado',
  ENTREGUE: 'Entregue',
  CANCELADO: 'Cancelado',
};

/**
 * Transporte HTTP para o provedor Resend (https://resend.com), sem dependencias externas.
 * @param {{ apiKey: string, from: string, fetchImpl?: typeof fetch, replyTo?: string }} options
 */
export function createResendTransport({ apiKey, from, replyTo = null, fetchImpl = globalThis.fetch }) {
  if (!apiKey || !from) {
    throw new Error('RESEND_API_KEY e MAIL_FROM sao obrigatorios para o transporte Resend.');
  }
  return async function resendTransport({ to, subject, text, template = null }) {
    const payload = template
      ? {
          from,
          to: [to],
          template,
          ...(replyTo ? { reply_to: replyTo } : {}),
        }
      : {
          from,
          to: [to],
          subject,
          text,
          ...(replyTo ? { reply_to: replyTo } : {}),
        };
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      let detail = '';
      try {
        detail = await response.text();
      } catch {
        detail = '';
      }
      throw new Error(`Resend respondeu HTTP ${response.status} ${detail.slice(0, 200)}`);
    }
  };
}

/**
 * @param {{ store: object, mode?: string, notifyEmail?: string, publicBaseUrl?: string, transport?: (msg: object) => Promise<void>, logger?: { log: Function } }} options
 */
export function createMailer({
  store,
  mode = 'console',
  notifyEmail = 'pedidos@doceluzvelas.com.br',
  publicBaseUrl = '',
  transport = null,
  logger = console,
} = {}) {
  const REDACTED_LINK = '[link de uso unico omitido do registro por seguranca]';

  /**
   * secretLink: link com credencial de uso unico (reset de senha). Nunca e gravado na fila
   * notification_outbox (legivel por GET /api/notifications); vai somente ao provedor de envio.
   * Em MAIL_MODE=console (desenvolvimento, sem provedor) e impresso apenas no console do servidor.
   */
  async function send({ to, subject, body, eventType, orderId, secretLink = null, template = null }) {
    const storedBody = secretLink ? body.split(secretLink).join(REDACTED_LINK) : body;
    const record = store.enqueueNotification({ recipient: to, subject, body: storedBody, eventType, orderId });
    try {
      if (typeof transport === 'function') {
        await transport({ to, subject, text: body, template });
        return store.markNotification(record.id, { status: 'ENVIADO' });
      }
      if (mode === 'console') {
        logger.log(`[INFO] [MAIL:${eventType}] Para: ${to} | Assunto: ${subject}`);
        if (secretLink) {
          logger.log(`[INFO] [MAIL:${eventType}] Link (somente console de desenvolvimento): ${secretLink}`);
        }
      }
      return record;
    } catch (err) {
      logger.log(`[ERRO] Falha ao enviar e-mail para ${to}: ${err?.message || err}`);
      return store.markNotification(record.id, { status: 'FALHOU', error: err?.message || 'erro' });
    }
  }

  return {
    notifyEmail,
    async notifyNewOrder(order, customer) {
      const business = buildNewOrderEmailForBusiness(order, customer, { publicBaseUrl });
      const confirmation = buildOrderConfirmationEmailForCustomer(order, customer, { publicBaseUrl });
      const base = publicBaseUrl || 'https://doceluzvelas.com.br';
      const deliveryInfo =
        order.delivery_method === 'ENTREGA'
          ? `Entrega em: ${order.delivery_address || '-'}`
          : 'Retirada no ateliê';
      await send({
        to: notifyEmail,
        ...business,
        eventType: 'NOVO_PEDIDO',
        orderId: order.id,
        template: {
          id: 'doceluz-novo-pedido-atelie',
          variables: {
            ORDER_NUMBER: order.order_number,
            CUSTOMER_NAME: customer.name || 'Cliente',
            CUSTOMER_EMAIL: customer.email || '-',
            CUSTOMER_PHONE: customer.phone || '-',
            ITEMS_TEXT: formatItems(order),
            TOTAL_AMOUNT: money(order.total_amount),
            DELIVERY_INFO: deliveryInfo,
            NOTES: order.customer_notes || 'Sem observações',
            ADMIN_URL: `${base}/#pedidos-online`,
          },
        },
      });
      await send({
        to: customer.email,
        ...confirmation,
        eventType: 'CONFIRMACAO_PEDIDO',
        orderId: order.id,
        template: {
          id: 'doceluz-confirmacao-pedido',
          variables: {
            CUSTOMER_NAME: customer.name || 'Cliente',
            ORDER_NUMBER: order.order_number,
            ITEMS_TEXT: formatItems(order),
            TOTAL_AMOUNT: money(order.total_amount),
            PAYMENT_INFO: `${PAYMENT_LABELS[order.payment_method] || order.payment_method} (${order.payment_status})`,
            ORDERS_URL: `${base}/#meus-pedidos`,
          },
        },
      });
    },
    async notifyPaymentApproved(order, payment, customer) {
      const msg = buildPaymentApprovedEmailForBusiness(order, payment);
      const base = publicBaseUrl || 'https://doceluzvelas.com.br';
      await send({ to: notifyEmail, ...msg, eventType: 'PAGAMENTO_APROVADO', orderId: order.id });
      if (customer?.email) {
        const deliveryType = order.delivery_method === 'ENTREGA' ? 'entrega' : 'retirada';
        await send({
          to: customer.email,
          subject: `[Doce Luz] Pagamento confirmado - ${order.order_number}`,
          body: `Olá, ${customer.name}! O pagamento do pedido ${order.order_number} (${money(payment.amount)}) foi confirmado. Em breve entraremos em contato sobre a ${deliveryType}.`,
          eventType: 'PAGAMENTO_CONFIRMADO',
          orderId: order.id,
          template: {
            id: 'doceluz-pagamento-confirmado',
            variables: {
              CUSTOMER_NAME: customer.name || 'Cliente',
              ORDER_NUMBER: order.order_number,
              AMOUNT: money(payment.amount),
              DELIVERY_TYPE: deliveryType,
              ORDER_URL: `${base}/#pedido/${order.id}`,
            },
          },
        });
      }
    },
    async notifyPasswordReset(customer, token, { ttlMinutes = 60 } = {}) {
      const base = publicBaseUrl || 'https://doceluzvelas.com.br';
      const link = `${publicBaseUrl || ''}/#conta?reset=${token}`;
      const fullLink = `${base}/#conta?reset=${token}`;
      await send({
        to: customer.email,
        subject: '[Doce Luz] Redefinição de senha',
        body: [
          `Olá, ${customer.name}!`,
          '',
          'Recebemos um pedido para redefinir a senha da sua conta na Loja Doce Luz.',
          `Use o link abaixo em até ${ttlMinutes} minutos:`,
          link,
          '',
          'Se você não fez este pedido, ignore este e-mail. Sua senha atual continua válida.',
        ].join('\n'),
        eventType: 'RECUPERACAO_SENHA',
        orderId: null,
        secretLink: link,
        template: {
          id: 'doceluz-redefinicao-senha',
          variables: {
            USER_NAME: customer.name || 'Cliente',
            RESET_LINK: fullLink,
            TTL_MINUTES: String(ttlMinutes),
          },
        },
      });
    },
    async notifyAdminPasswordReset(admin, token, { ttlMinutes = 30 } = {}) {
      const base = publicBaseUrl || 'https://doceluzvelas.com.br';
      const link = `${publicBaseUrl || ''}/#redefinir-senha?token=${token}`;
      const fullLink = `${base}/#redefinir-senha?token=${token}`;
      await send({
        to: admin.email,
        subject: '[Doce Luz] Redefinição de senha do painel administrativo',
        body: [
          `Olá, ${admin.name}!`,
          '',
          'Recebemos um pedido para redefinir a sua senha de acesso ao painel administrativo Doce Luz.',
          `Use o link abaixo em até ${ttlMinutes} minutos (uso único):`,
          link,
          '',
          'Ao concluir, todas as sessões abertas com a senha antiga serão encerradas.',
          'Se você não fez este pedido, ignore este e-mail e avise o administrador do sistema.',
        ].join('\n'),
        eventType: 'RECUPERACAO_SENHA_ADMIN',
        orderId: null,
        secretLink: link,
        template: {
          id: 'doceluz-redefinicao-senha',
          variables: {
            USER_NAME: admin.name || 'Administrador',
            RESET_LINK: fullLink,
            TTL_MINUTES: String(ttlMinutes),
          },
        },
      });
    },
    async notifyOrderStatus(order, customer, status, note = null) {
      if (!customer?.email) return;
      const base = publicBaseUrl || 'https://doceluzvelas.com.br';
      const statusLabel = FULFILLMENT_LABELS[status] || status;
      await send({
        to: customer.email,
        subject: `[Doce Luz] Pedido ${order.order_number}: ${statusLabel}`,
        body: [
          `Olá, ${customer.name}!`,
          '',
          `O status do seu pedido ${order.order_number} foi atualizado para: ${statusLabel}.`,
          note ? `Mensagem da loja: ${note}` : null,
          '',
          publicBaseUrl ? `Acompanhe em ${publicBaseUrl}/#pedido/${order.id}` : null,
        ]
          .filter((line) => line !== null)
          .join('\n'),
        eventType: 'STATUS_PEDIDO',
        orderId: order.id,
        template: {
          id: 'doceluz-status-pedido',
          variables: {
            CUSTOMER_NAME: customer.name || 'Cliente',
            ORDER_NUMBER: order.order_number,
            STATUS_LABEL: statusLabel,
            STORE_NOTE: note || 'Seu pedido está em andamento no ateliê Doce Luz.',
            ORDER_URL: `${base}/#pedido/${order.id}`,
          },
        },
      });
    },
    async notifyOrderCancelled(order, customer, reason = null) {
      const base = publicBaseUrl || 'https://doceluzvelas.com.br';
      await send({
        to: notifyEmail,
        subject: `[Doce Luz] Pedido cancelado - ${order.order_number}`,
        body: [
          `[ALERTA] O pedido ${order.order_number} foi cancelado e o estoque foi devolvido.`,
          reason ? `Motivo: ${reason}` : null,
        ]
          .filter((line) => line !== null)
          .join('\n'),
        eventType: 'PEDIDO_CANCELADO',
        orderId: order.id,
      });
      if (customer?.email) {
        await send({
          to: customer.email,
          subject: `[Doce Luz] Pedido ${order.order_number} cancelado`,
          body: [
            `Olá, ${customer.name}!`,
            '',
            `O pedido ${order.order_number} foi cancelado.`,
            reason ? `Motivo: ${reason}` : null,
            'Se precisar, faça um novo pedido pela loja ou fale conosco.',
          ]
            .filter((line) => line !== null)
            .join('\n'),
          eventType: 'PEDIDO_CANCELADO_CLIENTE',
          orderId: order.id,
          template: {
            id: 'doceluz-pedido-cancelado',
            variables: {
              CUSTOMER_NAME: customer.name || 'Cliente',
              ORDER_NUMBER: order.order_number,
              REASON: reason || 'Cancelado conforme solicitação.',
              STORE_URL: `${base}/#vitrine`,
            },
          },
        });
      }
    },
    async notifyContactInquiry(inquiry) {
      const subjectLabels = {
        DUVIDA: 'Dúvida sobre produtos',
        ENCOMENDA_EVENTO: 'Encomenda para evento / lembrancinhas',
        ATACADO: 'Orçamento atacado / corporativo',
        PEDIDO: 'Acompanhamento de pedido',
        OUTRO: 'Contato pelo site',
      };
      const label = subjectLabels[inquiry.subject] || 'Contato pelo site';
      await send({
        to: notifyEmail,
        subject: `[Doce Luz] Contato do site - ${label} - ${inquiry.name}`,
        body: [
          `[INFO] Novo contato recebido pela loja online Doce Luz`,
          '',
          `Assunto: ${label}`,
          `Nome: ${inquiry.name}`,
          `E-mail: ${inquiry.email}`,
          `WhatsApp/Telefone: ${inquiry.phone || 'Não informado'}`,
          '',
          'Mensagem:',
          inquiry.message,
        ].join('\n'),
        eventType: 'CONTATO_SITE',
        orderId: null,
      });
    },
  };
}
