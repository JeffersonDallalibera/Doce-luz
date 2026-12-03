import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hashPassword, verifyPassword } from './security/crypto.mjs';

/**
 * Erro de dominio do repositorio com codigo HTTP semantico (400, 404, 409).
 */
export class StoreError extends Error {
  constructor(message, statusCode = 400, code = 'STORE_ERROR') {
    super(message);
    this.name = 'StoreError';
    this.statusCode = statusCode;
    this.status = statusCode;
    this.code = code;
  }
}

export function roundMoney(value) {
  const num = Number(value) || 0;
  const rounded = Math.round((num + Math.sign(num || 1) * Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function roundQty(value) {
  const num = Number(value) || 0;
  const rounded = Math.round((num + Math.sign(num || 1) * Number.EPSILON) * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function cloneRecord(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  return structuredClone(obj);
}

/** Contas da equipe que nao podem ser desativadas, rebaixadas ou excluidas. */
const PERMANENT_ADMIN_EMAILS = new Set(['jeffersonmigueldallalibera@gmail.com']);

const BUSINESS_TIME_ZONE = 'America/Sao_Paulo';

/** Data de hoje (YYYY-MM-DD) no fuso de operacao da loja. */
export function businessTodayIso(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Catalogo vencido: valid_until anterior a hoje (o proprio dia ainda vale). */
export function isCatalogExpired(catalog, today = businessTodayIso()) {
  return Boolean(catalog?.valid_until) && String(catalog.valid_until).slice(0, 10) < today;
}

/** Catalogo visivel na vitrine: ativo e dentro da validade. */
export function isCatalogLive(catalog, today = businessTodayIso()) {
  return catalog?.is_published === true && !isCatalogExpired(catalog, today);
}

function formatOffsetDate(monthsOffset = 0, day = 10) {
  const now = new Date();
  const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + monthsOffset, 1));
  const year = target.getUTCFullYear();
  const month = target.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const safeDay = Math.max(1, Math.min(day, lastDay));
  const mStr = String(month + 1).padStart(2, '0');
  const dStr = String(safeDay).padStart(2, '0');
  return `${year}-${mStr}-${dStr}`;
}

/**
 * Consultas parametrizadas PostgreSQL 15+ homologadas contra database/migrations/.
 * Prontas para injecao de driver pg via DATABASE_URL sem alterar contratos da aplicacao.
 */
export const SQL_QUERIES = Object.freeze({
  findAdminByEmail: `
    SELECT id, name, email, password_hash, role, is_active, last_login_at, created_at, updated_at
    FROM admin_users
    WHERE LOWER(email) = LOWER($1)
    LIMIT 1;
  `,
  touchAdminLastLogin: `
    UPDATE admin_users
    SET last_login_at = NOW(), updated_at = NOW()
    WHERE id = $1;
  `,
  insertAuditLog: `
    INSERT INTO audit_logs (id, admin_user_id, action, entity_type, entity_id, metadata, ip_address)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7);
  `,
  listCustomers: `
    SELECT id, name, document, email, phone, city, state, address, notes, is_active, created_at, updated_at
    FROM customers
    WHERE ($1::text IS NULL OR name ILIKE '%' || $1 || '%' OR email ILIKE '%' || $1 || '%' OR document ILIKE '%' || $1 || '%')
      AND ($2::boolean IS NULL OR is_active = $2)
    ORDER BY name ASC;
  `,
  insertCustomer: `
    INSERT INTO customers (id, name, document, email, phone, city, state, address, notes, is_active)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    RETURNING *;
  `,
  updateCustomer: `
    UPDATE customers
    SET name = $2, document = $3, email = $4, phone = $5, city = $6, state = $7,
        address = $8, notes = $9, is_active = $10, updated_at = NOW()
    WHERE id = $1
    RETURNING *;
  `,
  deleteCustomer: `
    DELETE FROM customers WHERE id = $1 RETURNING id;
  `,
  listProducts: `
    SELECT p.*, vp.unit_margin_amount, vp.unit_margin_pct, vp.is_low_stock, vp.units_sold, vp.gross_revenue
    FROM products p
    LEFT JOIN vw_product_profitability vp ON vp.product_id = p.id
    WHERE ($1::text IS NULL OR p.name ILIKE '%' || $1 || '%' OR p.sku ILIKE '%' || $1 || '%')
      AND ($2::text IS NULL OR UPPER(p.category) = UPPER($2))
      AND ($3::boolean IS NULL OR p.is_active = $3)
    ORDER BY p.name ASC;
  `,
  insertProduct: `
    INSERT INTO products (id, sku, name, description, category, unit, cost_price, sale_price, stock_qty, min_stock_qty, image_url, is_active)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
    RETURNING *;
  `,
  updateProduct: `
    UPDATE products
    SET sku = $2, name = $3, description = $4, category = $5, unit = $6,
        cost_price = $7, sale_price = $8, stock_qty = $9, min_stock_qty = $10,
        image_url = $11, is_active = $12, updated_at = NOW()
    WHERE id = $1
    RETURNING *;
  `,
  deleteProduct: `
    DELETE FROM products WHERE id = $1 RETURNING id;
  `,
  listCatalogs: `
    SELECT c.*, COUNT(ci.id)::int AS item_count
    FROM catalogs c
    LEFT JOIN catalog_items ci ON ci.catalog_id = c.id
    GROUP BY c.id
    ORDER BY c.created_at DESC;
  `,
  listPublicCatalogs: `
    SELECT c.id, c.slug, c.title, c.description, c.theme_accent, c.is_published, c.valid_until,
           c.created_at, c.updated_at,
           COUNT(ci.id) FILTER (WHERE p.is_active = TRUE)::int AS item_count
    FROM catalogs c
    LEFT JOIN catalog_items ci ON ci.catalog_id = c.id
    LEFT JOIN products p ON p.id = ci.product_id
    WHERE c.is_published = TRUE
      AND (c.valid_until IS NULL OR c.valid_until >= (NOW() AT TIME ZONE 'America/Sao_Paulo')::date)
    GROUP BY c.id
    ORDER BY c.created_at DESC;
  `,
  getPublicCatalogItemsBySlug: `
    SELECT ci.id, ci.catalog_id, ci.product_id, ci.custom_price, ci.featured, ci.sort_order,
           p.sku, p.name, p.description, p.category, p.unit, p.sale_price, p.image_url,
           COALESCE(ci.custom_price, p.sale_price)::NUMERIC(12,2) AS final_price
    FROM catalogs c
    JOIN catalog_items ci ON ci.catalog_id = c.id
    JOIN products p ON p.id = ci.product_id
    WHERE c.slug = $1 AND c.is_published = TRUE AND p.is_active = TRUE
      AND (c.valid_until IS NULL OR c.valid_until >= (NOW() AT TIME ZONE 'America/Sao_Paulo')::date)
    ORDER BY ci.sort_order ASC, p.name ASC;
  `,
  listFinancialEntries: `
    SELECT fe.*, c.name AS customer_name, o.order_number
    FROM financial_entries fe
    LEFT JOIN customers c ON c.id = fe.customer_id
    LEFT JOIN orders o ON o.id = fe.order_id
    WHERE ($1::text IS NULL OR fe.entry_type = $1)
      AND ($2::text IS NULL OR fe.classification = $2)
      AND ($3::text IS NULL OR fe.status = $3)
      AND ($4::date IS NULL OR fe.competence_date >= $4)
      AND ($5::date IS NULL OR fe.competence_date <= $5)
      AND ($6::text IS NULL OR fe.description ILIKE '%' || $6 || '%')
    ORDER BY fe.competence_date DESC, fe.created_at DESC;
  `,
  dashboardMonthlySummary: `
    SELECT reference_month AS month,
           faturamento_total AS faturamento,
           custos_totais AS custos,
           entradas_pagas AS entradas,
           saidas_pagas AS saidas,
           saldo_liquido AS saldo,
           entradas_pendentes,
           saidas_pendentes
    FROM vw_financial_summary_monthly
    ORDER BY reference_month ASC;
  `,
  lowStockProducts: `
    SELECT product_id AS id, sku, name, category, unit, cost_price, sale_price,
           stock_qty, min_stock_qty, is_low_stock
    FROM vw_product_profitability
    WHERE is_active = TRUE AND is_low_stock = TRUE
    ORDER BY (stock_qty - min_stock_qty) ASC;
  `,
});

const COST_CLASSIFICATIONS = new Set([
  'CUSTO_VARIAVEL',
  'CUSTO_FIXO',
  'DESPESA_OPERACIONAL',
]);

/**
 * Cria repositorio em memoria homologado contra as migrations PostgreSQL 15+.
 * @param {{ seedDemo?: boolean, adminSeed?: { email?: string, password?: string, name?: string, role?: string } }} [options]
 */
export function createMemoryStore({ seedDemo = true, adminSeed } = {}) {
  const tables = {
    admin_users: new Map(),
    audit_logs: [],
    customers: new Map(),
    products: new Map(),
    catalogs: new Map(),
    catalog_items: new Map(),
    orders: new Map(),
    order_items: new Map(),
    financial_entries: new Map(),
    customer_accounts: new Map(),
    store_orders: new Map(),
    payments: new Map(),
    notification_outbox: [],
    order_status_history: [],
    password_reset_tokens: new Map(),
    admin_password_reset_tokens: new Map(),
    lgpd_consents: [],
    payment_webhook_events: new Map(),
    stock_movements: [],
    whatsapp_sellers: new Map(),
    whatsapp_messages: [],
  };

  let orderSequence = 1000;

  function nextOrderNumber(competenceDate) {
    orderSequence += 1;
    const yearPrefix =
      typeof competenceDate === 'string' && competenceDate.length >= 4
        ? competenceDate.slice(0, 4)
        : String(new Date().getUTCFullYear());
    return `DL-${yearPrefix}-${String(orderSequence).padStart(4, '0')}`;
  }

  function recordAudit({
    adminUserId = null,
    action,
    entityType,
    entityId = null,
    metadata = {},
    ipAddress = null,
  }) {
    const entry = {
      id: randomUUID(),
      admin_user_id: adminUserId,
      action: String(action || 'UNKNOWN'),
      entity_type: String(entityType || 'SYSTEM'),
      entity_id: entityId,
      metadata: cloneRecord(metadata || {}),
      ip_address: ipAddress,
      created_at: new Date().toISOString(),
    };
    tables.audit_logs.push(entry);
    return cloneRecord(entry);
  }

  function sanitizeAdminPublic(adminRecord) {
    if (!adminRecord) return null;
    return {
      id: adminRecord.id,
      name: adminRecord.name,
      email: adminRecord.email,
      role: adminRecord.role,
      is_active: adminRecord.is_active,
      last_login_at: adminRecord.last_login_at,
      password_changed_at: adminRecord.password_changed_at || null,
      created_at: adminRecord.created_at,
      updated_at: adminRecord.updated_at,
    };
  }

  function enrichProduct(product) {
    const marginAmount = roundMoney(product.sale_price - product.cost_price);
    const marginPct =
      product.sale_price > 0
        ? roundMoney(((product.sale_price - product.cost_price) / product.sale_price) * 100)
        : 0;
    const isLowStock = product.stock_qty <= product.min_stock_qty;

    let unitsSold = 0;
    let grossRevenue = 0;
    for (const oi of tables.order_items.values()) {
      if (oi.product_id === product.id) {
        const order = tables.orders.get(oi.order_id);
        if (order && order.status !== 'CANCELADO') {
          unitsSold = roundQty(unitsSold + oi.quantity);
          grossRevenue = roundMoney(grossRevenue + oi.line_total);
        }
      }
    }

    return {
      ...cloneRecord(product),
      unit_margin_amount: marginAmount,
      unit_margin_pct: marginPct,
      is_low_stock: isLowStock,
      units_sold: unitsSold,
      gross_revenue: grossRevenue,
    };
  }

  function enrichFinancialEntry(entry) {
    const customer = entry.customer_id ? tables.customers.get(entry.customer_id) : null;
    const order = entry.order_id ? tables.orders.get(entry.order_id) : null;
    return {
      ...cloneRecord(entry),
      customer_name: customer ? customer.name : null,
      order_number: order ? order.order_number : null,
    };
  }

  function enrichOrder(order) {
    const customer = order.customer_id ? tables.customers.get(order.customer_id) : null;
    const items = [];
    for (const oi of tables.order_items.values()) {
      if (oi.order_id === order.id) {
        const product = tables.products.get(oi.product_id);
        items.push({
          ...cloneRecord(oi),
          product_name: product ? product.name : 'Produto Removido',
          product_sku: product ? product.sku : null,
          unit: product ? product.unit : 'UN',
        });
      }
    }
    const storeMeta = tables.store_orders.get(order.id) || null;
    return {
      ...cloneRecord(order),
      customer_name: customer ? customer.name : null,
      channel: storeMeta ? storeMeta.channel : 'BALCAO',
      delivery_method: storeMeta ? storeMeta.delivery_method : null,
      delivery_address: storeMeta ? storeMeta.delivery_address : null,
      items,
    };
  }

  function buildAdminCatalogDetail(catalog) {
    const items = [];
    for (const ci of tables.catalog_items.values()) {
      if (ci.catalog_id === catalog.id) {
        const product = tables.products.get(ci.product_id);
        if (!product) continue;
        const finalPrice = roundMoney(
          ci.custom_price !== null && ci.custom_price !== undefined
            ? ci.custom_price
            : product.sale_price
        );
        items.push({
          id: ci.id,
          catalog_id: ci.catalog_id,
          product_id: ci.product_id,
          sku: product.sku,
          name: product.name,
          description: product.description,
          category: product.category,
          unit: product.unit,
          image_url: product.image_url,
          is_active: product.is_active,
          cost_price: product.cost_price,
          sale_price: product.sale_price,
          custom_price: ci.custom_price,
          final_price: finalPrice,
          featured: ci.featured,
          sort_order: ci.sort_order,
          created_at: ci.created_at,
        });
      }
    }
    items.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    return {
      ...cloneRecord(catalog),
      is_expired: isCatalogExpired(catalog),
      item_count: items.length,
      items_count: items.length,
      items,
    };
  }

  function buildPublicCatalogSummary(catalog) {
    let activeCount = 0;
    for (const ci of tables.catalog_items.values()) {
      if (ci.catalog_id === catalog.id) {
        const product = tables.products.get(ci.product_id);
        if (product && product.is_active === true) {
          activeCount += 1;
        }
      }
    }
    return {
      id: catalog.id,
      slug: catalog.slug,
      title: catalog.title,
      description: catalog.description,
      theme_accent: catalog.theme_accent,
      is_published: true,
      valid_until: catalog.valid_until,
      item_count: activeCount,
      items_count: activeCount,
      created_at: catalog.created_at,
      updated_at: catalog.updated_at,
    };
  }

  function buildPublicCatalogDetail(catalog) {
    const items = [];
    for (const ci of tables.catalog_items.values()) {
      if (ci.catalog_id === catalog.id) {
        const product = tables.products.get(ci.product_id);
        if (!product || product.is_active !== true) {
          continue;
        }
        const finalPrice = roundMoney(
          ci.custom_price !== null && ci.custom_price !== undefined
            ? ci.custom_price
            : product.sale_price
        );
        // IMPORTANTE: Nunca incluir cost_price nem dados internos sensiveis na vitrine publica
        items.push({
          id: ci.id,
          catalog_id: ci.catalog_id,
          product_id: ci.product_id,
          sku: product.sku,
          name: product.name,
          description: product.description,
          category: product.category,
          unit: product.unit,
          image_url: product.image_url,
          sale_price: product.sale_price,
          custom_price: ci.custom_price,
          final_price: finalPrice,
          in_stock: Number(product.stock_qty || 0) > 0,
          featured: ci.featured,
          sort_order: ci.sort_order,
        });
      }
    }
    items.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
    return {
      id: catalog.id,
      slug: catalog.slug,
      title: catalog.title,
      description: catalog.description,
      theme_accent: catalog.theme_accent,
      is_published: true,
      valid_until: catalog.valid_until,
      item_count: items.length,
      items_count: items.length,
      created_at: catalog.created_at,
      updated_at: catalog.updated_at,
      items,
    };
  }

  /* --- Inicializacao do Admin Padrao --- */
  const resolvedAdminEmail = String(
    adminSeed?.email || process.env.ADMIN_EMAIL || 'admin@doceluz.com.br'
  )
    .trim()
    .toLowerCase();
  const resolvedAdminPassword = String(
    adminSeed?.password || process.env.ADMIN_PASSWORD || 'DoceLuz@2026!Admin'
  );
  const resolvedAdminName = String(
    adminSeed?.name || process.env.ADMIN_NAME || 'Administrador Doce Luz'
  ).trim();
  const resolvedAdminRole = String(adminSeed?.role || 'ADMIN')
    .trim()
    .toUpperCase();

  const initialNow = new Date().toISOString();
  const defaultAdmin = {
    id: randomUUID(),
    name: resolvedAdminName,
    email: resolvedAdminEmail,
    password_hash: hashPassword(resolvedAdminPassword),
    role: resolvedAdminRole,
    is_active: true,
    last_login_at: null,
    created_at: initialNow,
    updated_at: initialNow,
  };
  tables.admin_users.set(defaultAdmin.id, defaultAdmin);

  /* --- Metodos de Autenticacao e Auditoria --- */

  function authenticateAdmin(email, plainPassword, ipAddress = null) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    let found = null;
    for (const user of tables.admin_users.values()) {
      if (user.email.toLowerCase() === normalizedEmail) {
        found = user;
        break;
      }
    }

    if (!found) {
      recordAudit({
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'admin_users',
        metadata: { email: normalizedEmail, reason: 'USER_NOT_FOUND' },
        ipAddress,
      });
      return null;
    }

    if (!found.is_active) {
      recordAudit({
        adminUserId: found.id,
        action: 'AUTH_LOGIN_BLOCKED',
        entityType: 'admin_users',
        entityId: found.id,
        metadata: { reason: 'INACTIVE_ACCOUNT' },
        ipAddress,
      });
      return null;
    }

    const valid = verifyPassword(plainPassword, found.password_hash);
    if (!valid) {
      recordAudit({
        adminUserId: found.id,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'admin_users',
        entityId: found.id,
        metadata: { reason: 'INVALID_PASSWORD' },
        ipAddress,
      });
      return null;
    }

    const nowIso = new Date().toISOString();
    found.last_login_at = nowIso;
    found.updated_at = nowIso;

    recordAudit({
      adminUserId: found.id,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'admin_users',
      entityId: found.id,
      metadata: { email: found.email },
      ipAddress,
    });

    return sanitizeAdminPublic(found);
  }

  function getAdminById(id) {
    if (!id) return null;
    const found = tables.admin_users.get(String(id));
    return sanitizeAdminPublic(found || null);
  }

  /* --- Clientes --- */

  function listCustomers({ search, active } = {}) {
    const term = typeof search === 'string' && search.trim() ? search.trim().toLowerCase() : null;
    let activeFilter = null;
    if (active === true || active === 'true' || active === '1') {
      activeFilter = true;
    } else if (active === false || active === 'false' || active === '0') {
      activeFilter = false;
    }

    const results = [];
    for (const customer of tables.customers.values()) {
      if (activeFilter !== null && customer.is_active !== activeFilter) {
        continue;
      }
      if (term) {
        const haystack = [
          customer.name,
          customer.email,
          customer.document,
          customer.phone,
          customer.city,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(term)) {
          continue;
        }
      }
      results.push(cloneRecord(customer));
    }

    results.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return results;
  }

  function getCustomerById(id) {
    const record = tables.customers.get(String(id));
    return record ? cloneRecord(record) : null;
  }

  function createCustomer(data, actor = {}) {
    const now = new Date().toISOString();
    const record = {
      id: randomUUID(),
      name: data.name,
      document: data.document ?? null,
      email: data.email ?? null,
      phone: data.phone ?? null,
      city: data.city ?? null,
      state: data.state ?? null,
      address: data.address ?? null,
      notes: data.notes ?? null,
      is_active: data.is_active !== undefined ? Boolean(data.is_active) : true,
      created_at: now,
      updated_at: now,
    };
    tables.customers.set(record.id, record);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'CUSTOMER_CREATED',
      entityType: 'customers',
      entityId: record.id,
      metadata: { name: record.name },
      ipAddress: actor.ipAddress || null,
    });
    return cloneRecord(record);
  }

  function updateCustomer(id, data, actor = {}) {
    const existing = tables.customers.get(String(id));
    if (!existing) {
      throw new StoreError('Cliente nao encontrado.', 404, 'CUSTOMER_NOT_FOUND');
    }

    const updated = {
      ...existing,
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.document !== undefined ? { document: data.document } : {}),
      ...(data.email !== undefined ? { email: data.email } : {}),
      ...(data.phone !== undefined ? { phone: data.phone } : {}),
      ...(data.city !== undefined ? { city: data.city } : {}),
      ...(data.state !== undefined ? { state: data.state } : {}),
      ...(data.address !== undefined ? { address: data.address } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      ...(data.is_active !== undefined ? { is_active: Boolean(data.is_active) } : {}),
      updated_at: new Date().toISOString(),
    };

    tables.customers.set(existing.id, updated);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'CUSTOMER_UPDATED',
      entityType: 'customers',
      entityId: existing.id,
      metadata: { name: updated.name },
      ipAddress: actor.ipAddress || null,
    });
    return cloneRecord(updated);
  }

  function deleteCustomer(id, actor = {}) {
    const key = String(id);
    const existing = tables.customers.get(key);
    if (!existing) {
      throw new StoreError('Cliente nao encontrado.', 404, 'CUSTOMER_NOT_FOUND');
    }

    // ON DELETE SET NULL em orders e financial_entries conforme migration 005
    for (const order of tables.orders.values()) {
      if (order.customer_id === key) {
        order.customer_id = null;
      }
    }
    for (const entry of tables.financial_entries.values()) {
      if (entry.customer_id === key) {
        entry.customer_id = null;
      }
    }

    tables.customers.delete(key);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'CUSTOMER_DELETED',
      entityType: 'customers',
      entityId: key,
      metadata: { name: existing.name },
      ipAddress: actor.ipAddress || null,
    });
    return { deleted: true, id: key };
  }

  /* --- Produtos --- */

  function findProductBySku(sku, excludeId = null) {
    const normalized = String(sku || '').trim().toUpperCase();
    for (const p of tables.products.values()) {
      if (excludeId && p.id === excludeId) continue;
      if (p.sku.toUpperCase() === normalized) {
        return p;
      }
    }
    return null;
  }

  function listProducts({ search, category, active } = {}) {
    const term = typeof search === 'string' && search.trim() ? search.trim().toLowerCase() : null;
    const catFilter =
      typeof category === 'string' && category.trim() ? category.trim().toUpperCase() : null;
    let activeFilter = null;
    if (active === true || active === 'true' || active === '1') {
      activeFilter = true;
    } else if (active === false || active === 'false' || active === '0') {
      activeFilter = false;
    }

    const results = [];
    for (const product of tables.products.values()) {
      if (activeFilter !== null && product.is_active !== activeFilter) {
        continue;
      }
      if (catFilter && product.category.toUpperCase() !== catFilter) {
        continue;
      }
      if (term) {
        const haystack = [product.sku, product.name, product.category, product.description]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(term)) {
          continue;
        }
      }
      results.push(enrichProduct(product));
    }

    results.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return results;
  }

  function getProductById(id) {
    const product = tables.products.get(String(id));
    return product ? enrichProduct(product) : null;
  }

  function createProduct(data, actor = {}) {
    if (findProductBySku(data.sku)) {
      throw new StoreError(
        `Ja existe um produto cadastrado com o SKU '${data.sku}'.`,
        409,
        'DUPLICATE_SKU'
      );
    }

    const now = new Date().toISOString();
    const record = {
      id: randomUUID(),
      sku: data.sku,
      name: data.name,
      description: data.description ?? null,
      category: data.category || 'GERAL',
      unit: data.unit || 'UN',
      cost_price: roundMoney(data.cost_price ?? 0),
      sale_price: roundMoney(data.sale_price ?? 0),
      stock_qty: roundQty(data.stock_qty ?? 0),
      min_stock_qty: roundQty(data.min_stock_qty ?? 0),
      image_url: data.image_url ?? null,
      is_active: data.is_active !== undefined ? Boolean(data.is_active) : true,
      created_at: now,
      updated_at: now,
    };

    tables.products.set(record.id, record);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'PRODUCT_CREATED',
      entityType: 'products',
      entityId: record.id,
      metadata: { sku: record.sku, name: record.name },
      ipAddress: actor.ipAddress || null,
    });
    return enrichProduct(record);
  }

  function updateProduct(id, data, actor = {}) {
    const key = String(id);
    const existing = tables.products.get(key);
    if (!existing) {
      throw new StoreError('Produto nao encontrado.', 404, 'PRODUCT_NOT_FOUND');
    }

    if (data.sku !== undefined && findProductBySku(data.sku, key)) {
      throw new StoreError(
        `Ja existe outro produto cadastrado com o SKU '${data.sku}'.`,
        409,
        'DUPLICATE_SKU'
      );
    }

    const updated = {
      ...existing,
      ...(data.sku !== undefined ? { sku: data.sku } : {}),
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.category !== undefined ? { category: data.category } : {}),
      ...(data.unit !== undefined ? { unit: data.unit } : {}),
      ...(data.cost_price !== undefined ? { cost_price: roundMoney(data.cost_price) } : {}),
      ...(data.sale_price !== undefined ? { sale_price: roundMoney(data.sale_price) } : {}),
      ...(data.stock_qty !== undefined ? { stock_qty: roundQty(data.stock_qty) } : {}),
      ...(data.min_stock_qty !== undefined ? { min_stock_qty: roundQty(data.min_stock_qty) } : {}),
      ...(data.image_url !== undefined ? { image_url: data.image_url } : {}),
      ...(data.is_active !== undefined ? { is_active: Boolean(data.is_active) } : {}),
      updated_at: new Date().toISOString(),
    };

    tables.products.set(key, updated);
    if (data.stock_qty !== undefined && roundQty(existing.stock_qty) !== roundQty(updated.stock_qty)) {
      appendStockMovement({
        productId: key,
        movementType: 'AJUSTE_INVENTARIO',
        quantityDelta: roundQty(updated.stock_qty - existing.stock_qty),
        balanceBefore: roundQty(existing.stock_qty),
        balanceAfter: roundQty(updated.stock_qty),
        unitCost: updated.cost_price,
        source: actor.source || 'ADMIN',
        orderId: null,
        reason: 'Ajuste direto na edicao de produto',
        actorLabel: actor.actorLabel || 'Administrador',
        createdBy: actor.adminId || null,
      });
    }
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'PRODUCT_UPDATED',
      entityType: 'products',
      entityId: key,
      metadata: { sku: updated.sku, name: updated.name },
      ipAddress: actor.ipAddress || null,
    });
    return enrichProduct(updated);
  }

  function deleteProduct(id, actor = {}) {
    const key = String(id);
    const existing = tables.products.get(key);
    if (!existing) {
      throw new StoreError('Produto nao encontrado.', 404, 'PRODUCT_NOT_FOUND');
    }

    // ON DELETE RESTRICT em order_items e catalog_items conforme migrations 004 e 005
    for (const oi of tables.order_items.values()) {
      if (oi.product_id === key) {
        throw new StoreError(
          'Nao e possivel excluir produto vinculado a pedidos realizados. Inative o produto para preserva-lo no historico.',
          409,
          'PRODUCT_REFERENCED_IN_ORDERS'
        );
      }
    }

    for (const ci of tables.catalog_items.values()) {
      if (ci.product_id === key) {
        throw new StoreError(
          'Nao e possivel excluir produto vinculado a um catalogo. Remova-o do catalogo ou inative o produto.',
          409,
          'PRODUCT_REFERENCED_IN_CATALOGS'
        );
      }
    }

    tables.products.delete(key);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'PRODUCT_DELETED',
      entityType: 'products',
      entityId: key,
      metadata: { sku: existing.sku, name: existing.name },
      ipAddress: actor.ipAddress || null,
    });
    return { deleted: true, id: key };
  }

  /* --- Catalogos (Admin e Vitrine Publica) --- */

  function findCatalogBySlug(slug, excludeId = null) {
    const normalized = String(slug || '').trim().toLowerCase();
    for (const c of tables.catalogs.values()) {
      if (excludeId && c.id === excludeId) continue;
      if (c.slug.toLowerCase() === normalized) {
        return c;
      }
    }
    return null;
  }

  function validateCatalogItemsExist(items) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!tables.products.has(item.product_id)) {
        throw new StoreError(
          `Produto '${item.product_id}' informado no catalogo nao existe.`,
          400,
          'CATALOG_PRODUCT_NOT_FOUND'
        );
      }
    }
  }

  function replaceCatalogItems(catalogId, items = []) {
    for (const [itemId, ci] of tables.catalog_items.entries()) {
      if (ci.catalog_id === catalogId) {
        tables.catalog_items.delete(itemId);
      }
    }
    const now = new Date().toISOString();
    items.forEach((item, index) => {
      const record = {
        id: randomUUID(),
        catalog_id: catalogId,
        product_id: item.product_id,
        custom_price:
          item.custom_price !== null && item.custom_price !== undefined
            ? roundMoney(item.custom_price)
            : null,
        featured: Boolean(item.featured),
        sort_order: Number.isInteger(item.sort_order) ? item.sort_order : index,
        created_at: now,
      };
      tables.catalog_items.set(record.id, record);
    });
  }

  function listCatalogs() {
    const list = [];
    for (const catalog of tables.catalogs.values()) {
      list.push(buildAdminCatalogDetail(catalog));
    }
    list.sort((a, b) => b.created_at.localeCompare(a.created_at) || (b.item_count || 0) - (a.item_count || 0));
    return list;
  }

  function getCatalogById(id) {
    const catalog = tables.catalogs.get(String(id));
    if (!catalog) return null;
    return buildAdminCatalogDetail(catalog);
  }

  function createCatalog(data, actor = {}) {
    if (findCatalogBySlug(data.slug)) {
      throw new StoreError(
        `Ja existe um catalogo utilizando o slug '${data.slug}'.`,
        409,
        'DUPLICATE_CATALOG_SLUG'
      );
    }

    validateCatalogItemsExist(data.items);

    const now = new Date().toISOString();
    const record = {
      id: randomUUID(),
      slug: data.slug,
      title: data.title,
      description: data.description ?? null,
      theme_accent: data.theme_accent || '#B45309',
      is_published: Boolean(data.is_published),
      valid_until: data.valid_until ?? null,
      created_at: now,
      updated_at: now,
    };

    tables.catalogs.set(record.id, record);
    if (Array.isArray(data.items) && data.items.length > 0) {
      replaceCatalogItems(record.id, data.items);
    }

    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'CATALOG_CREATED',
      entityType: 'catalogs',
      entityId: record.id,
      metadata: { slug: record.slug, is_published: record.is_published },
      ipAddress: actor.ipAddress || null,
    });

    return buildAdminCatalogDetail(record);
  }

  function updateCatalog(id, data, actor = {}) {
    const key = String(id);
    const existing = tables.catalogs.get(key);
    if (!existing) {
      throw new StoreError('Catalogo nao encontrado.', 404, 'CATALOG_NOT_FOUND');
    }

    if (data.slug !== undefined && findCatalogBySlug(data.slug, key)) {
      throw new StoreError(
        `Ja existe outro catalogo utilizando o slug '${data.slug}'.`,
        409,
        'DUPLICATE_CATALOG_SLUG'
      );
    }

    if (data.items !== undefined) {
      validateCatalogItemsExist(data.items);
    }

    const updated = {
      ...existing,
      ...(data.slug !== undefined ? { slug: data.slug } : {}),
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.theme_accent !== undefined ? { theme_accent: data.theme_accent || '#B45309' } : {}),
      ...(data.is_published !== undefined ? { is_published: Boolean(data.is_published) } : {}),
      ...(data.valid_until !== undefined ? { valid_until: data.valid_until } : {}),
      updated_at: new Date().toISOString(),
    };

    tables.catalogs.set(key, updated);
    if (data.items !== undefined) {
      replaceCatalogItems(key, data.items);
    }

    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'CATALOG_UPDATED',
      entityType: 'catalogs',
      entityId: key,
      metadata: { slug: updated.slug, is_published: updated.is_published },
      ipAddress: actor.ipAddress || null,
    });

    return buildAdminCatalogDetail(updated);
  }

  function deleteCatalog(id, actor = {}) {
    const key = String(id);
    const existing = tables.catalogs.get(key);
    if (!existing) {
      throw new StoreError('Catalogo nao encontrado.', 404, 'CATALOG_NOT_FOUND');
    }

    // ON DELETE CASCADE nos itens do catalogo
    replaceCatalogItems(key, []);
    tables.catalogs.delete(key);

    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'CATALOG_DELETED',
      entityType: 'catalogs',
      entityId: key,
      metadata: { slug: existing.slug },
      ipAddress: actor.ipAddress || null,
    });

    return { deleted: true, id: key };
  }

  function getPublicCatalogs() {
    const list = [];
    const today = businessTodayIso();
    for (const catalog of tables.catalogs.values()) {
      if (isCatalogLive(catalog, today)) {
        list.push(buildPublicCatalogSummary(catalog));
      }
    }
    list.sort((a, b) => b.created_at.localeCompare(a.created_at) || (b.item_count || 0) - (a.item_count || 0));
    return list;
  }

  function getPublicCatalogBySlug(slug) {
    const normalized = String(slug || '').trim().toLowerCase();
    for (const catalog of tables.catalogs.values()) {
      if (catalog.slug.toLowerCase() === normalized && isCatalogLive(catalog)) {
        return buildPublicCatalogDetail(catalog);
      }
    }
    return null;
  }

  /**
   * Snapshot em tempo real para exportacao administrativa do catalogo (PDF/CSV/JSON).
   * Sem catalogId: todos os produtos ativos com preco de venda vigente.
   * Com catalogId: itens daquele catalogo com preco final (custom_price ?? sale_price).
   */
  function getCatalogExportData({ catalogId = null } = {}) {
    let catalog = null;
    let rows = [];
    if (catalogId) {
      catalog = tables.catalogs.get(String(catalogId));
      if (!catalog) {
        throw new StoreError('Catalogo nao encontrado.', 404, 'CATALOG_NOT_FOUND');
      }
      const items = [...tables.catalog_items.values()]
        .filter((ci) => ci.catalog_id === catalog.id)
        .sort((a, b) => a.sort_order - b.sort_order);
      for (const ci of items) {
        const p = tables.products.get(ci.product_id);
        if (!p || p.is_active === false) continue;
        rows.push({ product: p, final_price: roundMoney(ci.custom_price ?? p.sale_price), featured: Boolean(ci.featured) });
      }
    } else {
      rows = [...tables.products.values()]
        .filter((p) => p.is_active !== false)
        .map((p) => ({ product: p, final_price: roundMoney(p.sale_price), featured: false }));
    }

    const categoryOrder = [];
    const byCategory = new Map();
    for (const row of rows) {
      const category = row.product.category || 'Outros';
      if (!byCategory.has(category)) {
        byCategory.set(category, []);
        categoryOrder.push(category);
      }
      byCategory.get(category).push({
        product_id: row.product.id,
        sku: row.product.sku,
        name: row.product.name,
        description: row.product.description || '',
        category,
        unit: row.product.unit,
        image_url: row.product.image_url || null,
        sale_price: roundMoney(row.product.sale_price),
        final_price: row.final_price,
        cost_price: roundMoney(row.product.cost_price),
        stock_qty: roundQty(row.product.stock_qty),
        featured: row.featured,
      });
    }

    return {
      generated_at: new Date().toISOString(),
      catalog: catalog
        ? { id: catalog.id, slug: catalog.slug, title: catalog.title, description: catalog.description, is_published: catalog.is_published }
        : null,
      total_products: rows.length,
      categories: categoryOrder.map((name) => ({ name, items: byCategory.get(name) })),
    };
  }

  /* --- Lancamentos Financeiros --- */

  function listFinancialEntries({ type, classification, status, from, to, search } = {}) {
    const typeFilter = typeof type === 'string' && type.trim() ? type.trim().toUpperCase() : null;
    const classFilter =
      typeof classification === 'string' && classification.trim()
        ? classification.trim().toUpperCase()
        : null;
    const statusFilter =
      typeof status === 'string' && status.trim() ? status.trim().toUpperCase() : null;
    const fromDate = typeof from === 'string' && from.trim() ? from.trim() : null;
    const toDate = typeof to === 'string' && to.trim() ? to.trim() : null;
    const term = typeof search === 'string' && search.trim() ? search.trim().toLowerCase() : null;

    const results = [];
    for (const entry of tables.financial_entries.values()) {
      if (typeFilter && entry.entry_type !== typeFilter) continue;
      if (classFilter) {
        // Suporte utilitario para aba CUSTOS agrupada caso solicitado via query
        if (classFilter === 'CUSTOS') {
          if (!COST_CLASSIFICATIONS.has(entry.classification)) continue;
        } else if (entry.classification !== classFilter) {
          continue;
        }
      }
      if (statusFilter && entry.status !== statusFilter) continue;
      if (fromDate && entry.competence_date < fromDate) continue;
      if (toDate && entry.competence_date > toDate) continue;

      const enriched = enrichFinancialEntry(entry);
      if (term) {
        const haystack = [
          enriched.description,
          enriched.notes,
          enriched.customer_name,
          enriched.order_number,
          enriched.classification,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(term)) continue;
      }

      results.push(enriched);
    }

    results.sort(
      (a, b) =>
        b.competence_date.localeCompare(a.competence_date) ||
        b.created_at.localeCompare(a.created_at)
    );
    return results;
  }

  function getFinancialEntryById(id) {
    const entry = tables.financial_entries.get(String(id));
    return entry ? enrichFinancialEntry(entry) : null;
  }

  function createFinancialEntry(data, actor = {}) {
    if (data.customer_id && !tables.customers.has(data.customer_id)) {
      throw new StoreError('Cliente informado no lancamento nao existe.', 400, 'CUSTOMER_NOT_FOUND');
    }
    if (data.order_id && !tables.orders.has(data.order_id)) {
      throw new StoreError('Pedido informado no lancamento nao existe.', 400, 'ORDER_NOT_FOUND');
    }

    const now = new Date().toISOString();
    const status = data.status || 'PAGO';
    const record = {
      id: randomUUID(),
      entry_type: data.entry_type,
      classification: data.classification,
      status,
      description: data.description,
      amount: roundMoney(data.amount),
      payment_method: data.payment_method ?? null,
      competence_date: data.competence_date,
      paid_at: status === 'PAGO' ? data.paid_at || now : null,
      customer_id: data.customer_id ?? null,
      order_id: data.order_id ?? null,
      notes: data.notes ?? null,
      created_by: actor.adminId && tables.admin_users.has(actor.adminId) ? actor.adminId : null,
      created_at: now,
      updated_at: now,
    };

    tables.financial_entries.set(record.id, record);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'FINANCIAL_ENTRY_CREATED',
      entityType: 'financial_entries',
      entityId: record.id,
      metadata: {
        entry_type: record.entry_type,
        classification: record.classification,
        amount: record.amount,
      },
      ipAddress: actor.ipAddress || null,
    });

    return enrichFinancialEntry(record);
  }

  function updateFinancialEntry(id, data, actor = {}) {
    const key = String(id);
    const existing = tables.financial_entries.get(key);
    if (!existing) {
      throw new StoreError('Lancamento financeiro nao encontrado.', 404, 'ENTRY_NOT_FOUND');
    }

    if (data.customer_id !== undefined && data.customer_id !== null) {
      if (!tables.customers.has(data.customer_id)) {
        throw new StoreError(
          'Cliente informado no lancamento nao existe.',
          400,
          'CUSTOMER_NOT_FOUND'
        );
      }
    }

    const now = new Date().toISOString();
    const nextStatus = data.status !== undefined ? data.status : existing.status;
    let nextPaidAt = existing.paid_at;
    if (nextStatus === 'PAGO' && !existing.paid_at) {
      nextPaidAt = now;
    } else if (nextStatus !== 'PAGO') {
      nextPaidAt = null;
    }

    const updated = {
      ...existing,
      ...(data.entry_type !== undefined ? { entry_type: data.entry_type } : {}),
      ...(data.classification !== undefined ? { classification: data.classification } : {}),
      ...(data.status !== undefined ? { status: nextStatus } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.amount !== undefined ? { amount: roundMoney(data.amount) } : {}),
      ...(data.payment_method !== undefined ? { payment_method: data.payment_method } : {}),
      ...(data.competence_date !== undefined ? { competence_date: data.competence_date } : {}),
      ...(data.customer_id !== undefined ? { customer_id: data.customer_id } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      paid_at: nextPaidAt,
      updated_at: now,
    };

    tables.financial_entries.set(key, updated);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'FINANCIAL_ENTRY_UPDATED',
      entityType: 'financial_entries',
      entityId: key,
      metadata: {
        status: updated.status,
        amount: updated.amount,
      },
      ipAddress: actor.ipAddress || null,
    });

    return enrichFinancialEntry(updated);
  }

  function deleteFinancialEntry(id, actor = {}) {
    const key = String(id);
    const existing = tables.financial_entries.get(key);
    if (!existing) {
      throw new StoreError('Lancamento financeiro nao encontrado.', 404, 'ENTRY_NOT_FOUND');
    }

    tables.financial_entries.delete(key);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'FINANCIAL_ENTRY_DELETED',
      entityType: 'financial_entries',
      entityId: key,
      metadata: { description: existing.description, amount: existing.amount },
      ipAddress: actor.ipAddress || null,
    });

    return { deleted: true, id: key };
  }

  /* --- Pedidos / Vendas Rapidas (Operacao Atomica) --- */

  function listOrders({ status, customer_id: customerId, from, to } = {}) {
    const statusFilter =
      typeof status === 'string' && status.trim() ? status.trim().toUpperCase() : null;
    const custFilter =
      typeof customerId === 'string' && customerId.trim() ? customerId.trim() : null;
    const fromDate = typeof from === 'string' && from.trim() ? from.trim() : null;
    const toDate = typeof to === 'string' && to.trim() ? to.trim() : null;

    const results = [];
    for (const order of tables.orders.values()) {
      if (statusFilter && order.status !== statusFilter) continue;
      if (custFilter && order.customer_id !== custFilter) continue;
      const orderDate = order.competence_date || order.occurred_at.slice(0, 10);
      if (fromDate && orderDate < fromDate) continue;
      if (toDate && orderDate > toDate) continue;
      results.push(enrichOrder(order));
    }

    results.sort(
      (a, b) =>
        b.occurred_at.localeCompare(a.occurred_at) || b.created_at.localeCompare(a.created_at)
    );
    return results;
  }

  function createOrder(data, actor = {}) {
    if (data.customer_id) {
      const customer = tables.customers.get(data.customer_id);
      if (!customer) {
        throw new StoreError('Cliente informado no pedido nao existe.', 404, 'CUSTOMER_NOT_FOUND');
      }
    }

    // 1. Validacao atomica de existencia, ativacao e estoque acumulado por produto
    const requestedQtyByProduct = new Map();
    for (const item of data.items) {
      const product = tables.products.get(item.product_id);
      if (!product) {
        throw new StoreError(
          `Produto '${item.product_id}' nao encontrado.`,
          404,
          'PRODUCT_NOT_FOUND'
        );
      }
      if (!product.is_active) {
        throw new StoreError(
          `O produto '${product.name}' encontra-se inativo para venda.`,
          409,
          'PRODUCT_INACTIVE'
        );
      }
      const prevQty = requestedQtyByProduct.get(product.id) || 0;
      requestedQtyByProduct.set(product.id, roundQty(prevQty + item.quantity));
    }

    for (const [productId, totalQty] of requestedQtyByProduct.entries()) {
      const product = tables.products.get(productId);
      if (totalQty > product.stock_qty) {
        throw new StoreError(
          `Estoque insuficiente para '${product.name}' (disponivel: ${product.stock_qty}, solicitado: ${totalQty}).`,
          409,
          'INSUFFICIENT_STOCK'
        );
      }
    }

    // 2. Calculo de valores em centavos exatos
    let subtotalAmount = 0;
    let totalCost = 0;
    const preparedOrderItems = data.items.map((item) => {
      const product = tables.products.get(item.product_id);
      const quantity = roundQty(item.quantity);
      const unitPrice = roundMoney(
        item.unit_price !== null && item.unit_price !== undefined
          ? item.unit_price
          : product.sale_price
      );
      const unitCost = roundMoney(product.cost_price);
      const lineTotal = roundMoney(quantity * unitPrice);
      const lineCost = roundMoney(quantity * unitCost);

      subtotalAmount = roundMoney(subtotalAmount + lineTotal);
      totalCost = roundMoney(totalCost + lineCost);

      return {
        id: randomUUID(),
        product_id: product.id,
        quantity,
        unit_cost: unitCost,
        unit_price: unitPrice,
        line_total: lineTotal,
      };
    });

    const discountAmount = roundMoney(data.discount_amount ?? 0);
    if (discountAmount > subtotalAmount) {
      throw new StoreError(
        'O valor de desconto nao pode ser superior ao subtotal do pedido.',
        400,
        'DISCOUNT_EXCEEDS_SUBTOTAL'
      );
    }

    const totalAmount = roundMoney(subtotalAmount - discountAmount);
    if (totalAmount <= 0) {
      throw new StoreError(
        'O valor liquido total do pedido deve ser maior que zero.',
        400,
        'INVALID_ORDER_TOTAL'
      );
    }

    // 3. Efetivacao atomica: baixa de estoque, criacao do pedido, itens e lancamentos conciliados
    const now = new Date().toISOString();
    const competenceDate = data.competence_date || now.slice(0, 10);
    const occurredAt = data.occurred_at || `${competenceDate}T12:00:00.000Z`;
    const orderNumber = nextOrderNumber(competenceDate);
    const orderId = randomUUID();

    for (const [productId, totalQty] of requestedQtyByProduct.entries()) {
      const product = tables.products.get(productId);
      const before = roundQty(product.stock_qty);
      const after = roundQty(before - totalQty);
      product.stock_qty = after;
      product.updated_at = now;
      appendStockMovement({
        productId,
        movementType: 'SAIDA_VENDA',
        quantityDelta: roundQty(-totalQty),
        balanceBefore: before,
        balanceAfter: after,
        unitCost: product.cost_price,
        source: actor.source || 'ADMIN',
        orderId,
        reason: `Venda ${orderNumber}`,
        actorLabel: actor.actorLabel || (actor.source === 'LOJA_ONLINE' ? 'Loja Online' : 'Administrador'),
        createdBy: actor.adminId || null,
      });
    }

    const orderRecord = {
      id: orderId,
      customer_id: data.customer_id ?? null,
      order_number: orderNumber,
      status: data.status || 'PAGO',
      subtotal_amount: subtotalAmount,
      discount_amount: discountAmount,
      total_amount: totalAmount,
      total_cost: totalCost,
      payment_method: data.payment_method || 'PIX',
      notes: data.notes ?? null,
      competence_date: competenceDate,
      occurred_at: occurredAt,
      created_at: now,
      updated_at: now,
    };
    tables.orders.set(orderId, orderRecord);

    for (const oi of preparedOrderItems) {
      tables.order_items.set(oi.id, {
        ...oi,
        order_id: orderId,
      });
    }

    const generatedEntries = [];
    const customer = data.customer_id ? tables.customers.get(data.customer_id) : null;
    const customerSuffix = customer ? ` - ${customer.name}` : '';

    // Lancamento de Faturamento (ENTRADA)
    const revenueEntry = createFinancialEntry(
      {
        entry_type: 'ENTRADA',
        classification: 'FATURAMENTO',
        status: orderRecord.status,
        description: `Venda Pedido ${orderNumber}${customerSuffix}`,
        amount: totalAmount,
        payment_method: orderRecord.payment_method,
        competence_date: competenceDate,
        paid_at: orderRecord.status === 'PAGO' ? occurredAt : null,
        customer_id: orderRecord.customer_id,
        order_id: orderId,
        notes: orderRecord.notes,
      },
      actor
    );
    generatedEntries.push(revenueEntry);

    // Lancamento automatico de CMV (SAIDA / CUSTO_VARIAVEL) quando recordCmv !== false e total_cost > 0
    if (data.recordCmv !== false && totalCost > 0) {
      const cmvEntry = createFinancialEntry(
        {
          entry_type: 'SAIDA',
          classification: 'CUSTO_VARIAVEL',
          status: orderRecord.status,
          description: `CMV Pedido ${orderNumber} (Custo dos Produtos Vendidos)`,
          amount: totalCost,
          payment_method: orderRecord.payment_method,
          competence_date: competenceDate,
          paid_at: orderRecord.status === 'PAGO' ? occurredAt : null,
          customer_id: orderRecord.customer_id,
          order_id: orderId,
          notes: `Apuracao automatica de custo unitario sobre itens do pedido ${orderNumber}.`,
        },
        actor
      );
      generatedEntries.push(cmvEntry);
    }

    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'ORDER_CREATED',
      entityType: 'orders',
      entityId: orderId,
      metadata: {
        order_number: orderNumber,
        total_amount: totalAmount,
        total_cost: totalCost,
      },
      ipAddress: actor.ipAddress || null,
    });

    return {
      order: enrichOrder(orderRecord),
      entries: generatedEntries,
    };
  }

  /* --- Loja Online: contas de clientes, pedidos pelo site e pagamento simulado --- */

  function findAccountByEmail(email) {
    const normalized = String(email || '').trim().toLowerCase();
    for (const account of tables.customer_accounts.values()) {
      if (account.email === normalized) return account;
    }
    return null;
  }

  function buildCustomerSession(account) {
    const customer = tables.customers.get(account.customer_id);
    if (!customer) return null;
    return {
      id: customer.id,
      accountId: account.id,
      name: customer.name,
      email: account.email,
      phone: customer.phone,
      document: customer.document,
      city: customer.city,
      state: customer.state,
      address: customer.address,
      created_at: account.created_at,
    };
  }

  function registerCustomerAccount(data, meta = {}) {
    if (findAccountByEmail(data.email)) {
      throw new StoreError('Ja existe uma conta com este e-mail.', 409, 'ACCOUNT_EXISTS');
    }

    // Reaproveita o cadastro existente feito pelo Admin quando o e-mail coincide e ainda nao tem conta
    let customer = null;
    for (const c of tables.customers.values()) {
      if (c.email && c.email.toLowerCase() === data.email) {
        customer = c;
        break;
      }
    }

    if (customer) {
      customer = updateCustomer(
        customer.id,
        {
          name: data.name,
          phone: data.phone ?? customer.phone,
          ...(data.document ? { document: data.document } : {}),
          ...(data.city ? { city: data.city } : {}),
          ...(data.state ? { state: data.state } : {}),
          ...(data.address ? { address: data.address } : {}),
          is_active: true,
        },
        { ipAddress: meta.ipAddress }
      );
    } else {
      customer = createCustomer(
        {
          name: data.name,
          email: data.email,
          phone: data.phone ?? null,
          document: data.document ?? null,
          city: data.city ?? null,
          state: data.state ?? null,
          address: data.address ?? null,
          notes: 'Cadastro realizado pela Loja Online.',
          is_active: true,
        },
        { ipAddress: meta.ipAddress }
      );
    }

    const now = new Date().toISOString();
    const account = {
      id: randomUUID(),
      customer_id: customer.id,
      email: data.email,
      password_hash: hashPassword(data.password),
      is_active: true,
      last_login_at: now,
      created_at: now,
      updated_at: now,
    };
    tables.customer_accounts.set(account.id, account);
    recordAudit({
      action: 'STORE_ACCOUNT_CREATED',
      entityType: 'customer_accounts',
      entityId: account.id,
      metadata: { email: account.email },
      ipAddress: meta.ipAddress || null,
    });
    return buildCustomerSession(account);
  }

  function authenticateCustomer(email, plainPassword, ipAddress = null) {
    const account = findAccountByEmail(email);
    if (!account || !account.is_active || !verifyPassword(plainPassword, account.password_hash)) {
      recordAudit({
        action: 'STORE_LOGIN_FAILED',
        entityType: 'customer_accounts',
        entityId: account ? account.id : null,
        metadata: { email: String(email || '').toLowerCase() },
        ipAddress,
      });
      return null;
    }
    const customer = tables.customers.get(account.customer_id);
    if (!customer || customer.is_active === false) {
      return null;
    }
    account.last_login_at = new Date().toISOString();
    account.updated_at = account.last_login_at;
    return buildCustomerSession(account);
  }

  function getCustomerAccount(accountId) {
    const account = tables.customer_accounts.get(String(accountId || ''));
    if (!account || !account.is_active) return null;
    return buildCustomerSession(account);
  }

  function enrichStoreOrder(order) {
    const enriched = enrichOrder(order);
    const payments = [];
    for (const p of tables.payments.values()) {
      if (p.order_id === order.id) payments.push(cloneRecord(p));
    }
    payments.sort((a, b) => a.created_at.localeCompare(b.created_at));
    const meta = tables.store_orders.get(order.id);
    // Visao do cliente: nunca expor custo interno (CMV)
    delete enriched.total_cost;
    for (const item of enriched.items) {
      delete item.unit_cost;
    }
    return {
      ...enriched,
      customer_notes: meta ? meta.customer_notes : null,
      payment_status:
        order.status === 'PAGO' ? 'APROVADO' : order.status === 'CANCELADO' ? 'CANCELADO' : 'PENDENTE',
      payments,
      fulfillment_status: currentFulfillmentStatus(order),
      tracking: getStatusHistory(order.id).map((h) => ({
        fulfillment_status: h.fulfillment_status,
        note: h.note,
        created_at: h.created_at,
      })),
    };
  }

  function createStoreOrder(data, session, meta = {}) {
    const account = tables.customer_accounts.get(String(session?.accountId || ''));
    if (!account || !account.is_active) {
      throw new StoreError('Conta de cliente invalida ou desativada.', 401, 'ACCOUNT_INVALID');
    }

    let catalog = null;
    for (const c of tables.catalogs.values()) {
      if (c.slug === data.catalog_slug && c.is_published === true) {
        catalog = c;
        break;
      }
    }
    if (!catalog) {
      throw new StoreError('Catalogo nao encontrado ou indisponivel.', 404, 'CATALOG_NOT_FOUND');
    }
    if (isCatalogExpired(catalog)) {
      throw new StoreError('Este catalogo expirou e nao aceita novos pedidos.', 409, 'CATALOG_EXPIRED');
    }

    // Preco sempre definido pelo servidor a partir do catalogo publicado (custom_price ?? sale_price)
    const priceByProduct = new Map();
    for (const ci of tables.catalog_items.values()) {
      if (ci.catalog_id !== catalog.id) continue;
      const product = tables.products.get(ci.product_id);
      if (!product || product.is_active !== true) continue;
      priceByProduct.set(
        product.id,
        roundMoney(ci.custom_price !== null && ci.custom_price !== undefined ? ci.custom_price : product.sale_price)
      );
    }

    const items = data.items.map((item) => {
      if (!priceByProduct.has(item.product_id)) {
        throw new StoreError(
          'Um dos produtos do carrinho nao esta disponivel neste catalogo.',
          409,
          'PRODUCT_NOT_IN_CATALOG'
        );
      }
      return {
        product_id: item.product_id,
        quantity: item.quantity,
        unit_price: priceByProduct.get(item.product_id),
      };
    });

    const deliveryLabel =
      data.delivery_method === 'ENTREGA' ? `Entrega: ${data.delivery_address}` : 'Retirada no atelie';
    const { order } = createOrder(
      {
        customer_id: account.customer_id,
        payment_method: data.payment_method,
        discount_amount: 0,
        status: 'PENDENTE',
        notes: `[LOJA ONLINE] ${deliveryLabel}${data.notes ? ` | Obs: ${data.notes}` : ''}`,
        items,
      },
      { ipAddress: meta.ipAddress, source: 'LOJA_ONLINE', actorLabel: session?.name || 'Loja Online' }
    );

    tables.store_orders.set(order.id, {
      id: randomUUID(),
      order_id: order.id,
      customer_account_id: account.id,
      catalog_id: catalog.id,
      channel: 'LOJA_ONLINE',
      delivery_method: data.delivery_method,
      delivery_address: data.delivery_address,
      customer_notes: data.notes ?? null,
      created_at: new Date().toISOString(),
    });

    const payment = {
      id: randomUUID(),
      order_id: order.id,
      method: data.payment_method,
      status: 'PENDENTE',
      amount: order.total_amount,
      provider: 'SIMULADO',
      provider_ref: null,
      failure_reason: null,
      paid_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    tables.payments.set(payment.id, payment);

    return enrichStoreOrder(tables.orders.get(order.id));
  }

  function listStoreOrdersForAccount(accountId) {
    const results = [];
    for (const meta of tables.store_orders.values()) {
      if (meta.customer_account_id !== accountId) continue;
      const order = tables.orders.get(meta.order_id);
      if (order) results.push(enrichStoreOrder(order));
    }
    results.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return results;
  }

  function getStoreOrderForAccount(orderId, accountId) {
    const meta = tables.store_orders.get(String(orderId || ''));
    if (!meta || meta.customer_account_id !== accountId) return null;
    const order = tables.orders.get(meta.order_id);
    return order ? enrichStoreOrder(order) : null;
  }

  /* --- Ciclo de vida dos pedidos da loja (migration 008) --- */

  const FULFILLMENT_STATUSES = ['RECEBIDO', 'EM_PREPARO', 'PRONTO', 'ENVIADO', 'ENTREGUE', 'CANCELADO'];

  function addStatusHistory(orderId, status, note = null, adminUserId = null) {
    const record = {
      id: randomUUID(),
      order_id: orderId,
      fulfillment_status: status,
      note: note ? String(note).slice(0, 255) : null,
      changed_by: adminUserId || null,
      created_at: new Date().toISOString(),
    };
    tables.order_status_history.push(record);
    return cloneRecord(record);
  }

  function getStatusHistory(orderId) {
    return tables.order_status_history
      .filter((h) => h.order_id === orderId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map(cloneRecord);
  }

  function currentFulfillmentStatus(order) {
    if (order.status === 'CANCELADO') return 'CANCELADO';
    const history = getStatusHistory(order.id);
    return history.length ? history[history.length - 1].fulfillment_status : 'RECEBIDO';
  }

  function markOrderPaid(order, method, meta = {}) {
    const now = new Date().toISOString();
    order.status = 'PAGO';
    if (method) order.payment_method = method;
    order.updated_at = now;
    for (const entry of tables.financial_entries.values()) {
      if (entry.order_id === order.id && entry.status === 'PENDENTE') {
        updateFinancialEntry(
          entry.id,
          { status: 'PAGO', ...(method ? { payment_method: method } : {}) },
          { ipAddress: meta.ipAddress || null }
        );
      }
    }
    return order;
  }

  function cancelOrder(orderId, { reason = null, actor = {} } = {}) {
    const order = tables.orders.get(String(orderId || ''));
    if (!order) {
      throw new StoreError('Pedido nao encontrado.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.status === 'CANCELADO') {
      throw new StoreError('Este pedido ja esta cancelado.', 409, 'ORDER_ALREADY_CANCELLED');
    }
    const now = new Date().toISOString();

    // Devolve ao estoque as quantidades baixadas na criacao do pedido
    for (const oi of tables.order_items.values()) {
      if (oi.order_id !== order.id) continue;
      const product = tables.products.get(oi.product_id);
      if (product) {
        const before = roundQty(product.stock_qty);
        const after = roundQty(before + oi.quantity);
        product.stock_qty = after;
        product.updated_at = now;
        appendStockMovement({
          productId: product.id,
          movementType: 'ESTORNO_CANCELAMENTO',
          quantityDelta: roundQty(oi.quantity),
          balanceBefore: before,
          balanceAfter: after,
          unitCost: product.cost_price,
          source: actor.source || 'ADMIN',
          orderId: order.id,
          reason: reason ? `Estorno ${order.order_number}: ${reason}` : `Estorno cancelamento ${order.order_number}`,
          actorLabel: actor.actorLabel || 'Sistema',
          createdBy: actor.adminId || null,
        });
      }
    }

    for (const entry of tables.financial_entries.values()) {
      if (entry.order_id === order.id && entry.status !== 'CANCELADO') {
        updateFinancialEntry(entry.id, { status: 'CANCELADO' }, actor);
      }
    }

    for (const p of tables.payments.values()) {
      if (p.order_id === order.id && p.status === 'PENDENTE') {
        p.status = 'CANCELADO';
        p.updated_at = now;
      }
    }

    order.status = 'CANCELADO';
    order.updated_at = now;
    addStatusHistory(order.id, 'CANCELADO', reason, actor.adminId || null);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'ORDER_CANCELLED',
      entityType: 'orders',
      entityId: order.id,
      metadata: { order_number: order.order_number, reason: reason || null },
      ipAddress: actor.ipAddress || null,
    });
    return enrichOrder(order);
  }

  function buildAdminStoreOrder(meta) {
    const order = tables.orders.get(meta.order_id);
    if (!order) return null;
    const enriched = enrichStoreOrder(order);
    const account = tables.customer_accounts.get(meta.customer_account_id);
    const customer = account ? tables.customers.get(account.customer_id) : null;
    return {
      ...enriched,
      customer_email: account ? account.email : null,
      customer_phone: customer ? customer.phone : null,
      fulfillment_status: currentFulfillmentStatus(order),
      history: getStatusHistory(order.id),
    };
  }

  function listStoreOrdersAdmin({ status, fulfillment } = {}) {
    const results = [];
    for (const meta of tables.store_orders.values()) {
      const item = buildAdminStoreOrder(meta);
      if (!item) continue;
      if (status && item.status !== status) continue;
      if (fulfillment && item.fulfillment_status !== fulfillment) continue;
      results.push(item);
    }
    results.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return results;
  }

  function getStoreOrderAdmin(orderId) {
    const meta = tables.store_orders.get(String(orderId || ''));
    return meta ? buildAdminStoreOrder(meta) : null;
  }

  function getStoreOrderContact(orderId) {
    const meta = tables.store_orders.get(String(orderId || ''));
    if (!meta) return null;
    const account = tables.customer_accounts.get(meta.customer_account_id);
    return account ? buildCustomerSession(account) : null;
  }

  function updateStoreOrderStatus(orderId, status, note = null, actor = {}) {
    const meta = tables.store_orders.get(String(orderId || ''));
    if (!meta) {
      throw new StoreError('Pedido da loja nao encontrado.', 404, 'ORDER_NOT_FOUND');
    }
    if (!FULFILLMENT_STATUSES.includes(status)) {
      throw new StoreError('Status de atendimento invalido.', 400, 'INVALID_STATUS');
    }
    if (status === 'CANCELADO') {
      cancelOrder(orderId, { reason: note, actor });
      return buildAdminStoreOrder(meta);
    }
    const order = tables.orders.get(meta.order_id);
    if (order.status === 'CANCELADO') {
      throw new StoreError('Pedido cancelado nao pode mudar de status.', 409, 'ORDER_CANCELLED');
    }
    addStatusHistory(order.id, status, note, actor.adminId || null);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'STORE_ORDER_STATUS_UPDATED',
      entityType: 'orders',
      entityId: order.id,
      metadata: { status },
      ipAddress: actor.ipAddress || null,
    });
    return buildAdminStoreOrder(meta);
  }

  /**
   * Cancela pedidos da loja ainda PENDENTES criados ha mais de maxAgeMinutes,
   * devolvendo o estoque reservado. Retorna os pedidos cancelados.
   */
  function expireUnpaidOrders(maxAgeMinutes, now = new Date()) {
    const limit = new Date(now.getTime() - Number(maxAgeMinutes) * 60 * 1000).toISOString();
    const expired = [];
    for (const meta of tables.store_orders.values()) {
      const order = tables.orders.get(meta.order_id);
      if (!order || order.status !== 'PENDENTE') continue;
      if (order.created_at > limit) continue;
      cancelOrder(order.id, { reason: 'Cancelado automaticamente: pagamento nao confirmado no prazo.' });
      expired.push(buildAdminStoreOrder(meta));
    }
    return expired;
  }

  /* --- Recuperacao de senha --- */

  function hashToken(raw) {
    return createHash('sha256').update(String(raw)).digest('hex');
  }

  function createPasswordResetToken(email, { ttlMinutes = 60, ipAddress = null } = {}) {
    const account = findAccountByEmail(email);
    if (!account || !account.is_active) return null;
    const now = new Date();
    for (const t of tables.password_reset_tokens.values()) {
      if (t.customer_account_id === account.id && !t.used_at) t.used_at = now.toISOString();
    }
    const raw = randomBytes(32).toString('hex');
    const record = {
      id: randomUUID(),
      customer_account_id: account.id,
      token_hash: hashToken(raw),
      expires_at: new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString(),
      used_at: null,
      created_at: now.toISOString(),
    };
    tables.password_reset_tokens.set(record.token_hash, record);
    recordAudit({
      action: 'STORE_PASSWORD_RESET_REQUESTED',
      entityType: 'customer_accounts',
      entityId: account.id,
      metadata: {},
      ipAddress,
    });
    return { token: raw, expires_at: record.expires_at, session: buildCustomerSession(account) };
  }

  function resetPasswordWithToken(rawToken, newPassword, { ipAddress = null } = {}) {
    const record = tables.password_reset_tokens.get(hashToken(rawToken));
    const nowIso = new Date().toISOString();
    if (!record || record.used_at || record.expires_at < nowIso) {
      throw new StoreError('Link de redefinicao invalido ou expirado.', 400, 'RESET_TOKEN_INVALID');
    }
    const account = tables.customer_accounts.get(record.customer_account_id);
    if (!account || !account.is_active) {
      throw new StoreError('Link de redefinicao invalido ou expirado.', 400, 'RESET_TOKEN_INVALID');
    }
    account.password_hash = hashPassword(newPassword);
    account.updated_at = nowIso;
    record.used_at = nowIso;
    recordAudit({
      action: 'STORE_PASSWORD_RESET_COMPLETED',
      entityType: 'customer_accounts',
      entityId: account.id,
      metadata: {},
      ipAddress,
    });
    return buildCustomerSession(account);
  }

  /* --- LGPD: consentimento, portabilidade e exclusao --- */

  function recordConsent(accountId, { purpose, granted = true, policyVersion = '1.0', ipAddress = null }) {
    const record = {
      id: randomUUID(),
      customer_account_id: accountId || null,
      purpose,
      granted: Boolean(granted),
      policy_version: String(policyVersion).slice(0, 20),
      ip_address: ipAddress,
      created_at: new Date().toISOString(),
    };
    tables.lgpd_consents.push(record);
    return cloneRecord(record);
  }

  function exportCustomerData(accountId) {
    const account = tables.customer_accounts.get(String(accountId || ''));
    if (!account || !account.is_active) {
      throw new StoreError('Conta nao encontrada.', 404, 'ACCOUNT_NOT_FOUND');
    }
    const customer = tables.customers.get(account.customer_id);
    return {
      generated_at: new Date().toISOString(),
      account: {
        id: account.id,
        email: account.email,
        created_at: account.created_at,
        last_login_at: account.last_login_at,
      },
      customer: customer
        ? {
            name: customer.name,
            email: customer.email,
            phone: customer.phone,
            document: customer.document,
            address: customer.address,
            city: customer.city,
            state: customer.state,
          }
        : null,
      orders: listStoreOrdersForAccount(account.id),
      consents: tables.lgpd_consents
        .filter((c) => c.customer_account_id === account.id)
        .map(cloneRecord),
    };
  }

  function deleteCustomerAccount(accountId, { ipAddress = null } = {}) {
    const account = tables.customer_accounts.get(String(accountId || ''));
    if (!account || !account.is_active) {
      throw new StoreError('Conta nao encontrada.', 404, 'ACCOUNT_NOT_FOUND');
    }
    // Pedidos pendentes sao cancelados; historico pago e mantido por obrigacao fiscal, mas anonimizado
    for (const meta of tables.store_orders.values()) {
      if (meta.customer_account_id !== account.id) continue;
      const order = tables.orders.get(meta.order_id);
      if (order && order.status === 'PENDENTE') {
        cancelOrder(order.id, { reason: 'Conta excluida pelo titular (LGPD).' });
      }
      meta.delivery_address = meta.delivery_method === 'ENTREGA' ? 'Endereco removido (LGPD)' : null;
      meta.customer_notes = null;
    }
    const customer = tables.customers.get(account.customer_id);
    const now = new Date().toISOString();
    if (customer) {
      Object.assign(customer, {
        name: 'Cliente removido (LGPD)',
        email: null,
        phone: null,
        document: null,
        address: null,
        city: null,
        state: null,
        notes: 'Dados pessoais anonimizados a pedido do titular.',
        is_active: false,
        updated_at: now,
      });
    }
    account.email = `removido-${account.id}@anonimizado.invalid`;
    account.password_hash = hashPassword(randomBytes(24).toString('hex'));
    account.is_active = false;
    account.updated_at = now;
    recordConsent(account.id, { purpose: 'EXCLUSAO_DE_DADOS', granted: true, ipAddress });
    recordAudit({
      action: 'STORE_ACCOUNT_DELETED',
      entityType: 'customer_accounts',
      entityId: account.id,
      metadata: {},
      ipAddress,
    });
    return { deleted: true };
  }

  /* --- Pagamentos via provedor externo (webhook Mercado Pago) --- */

  /**
   * Registra evento de pagamento do provedor de forma idempotente.
   * status: APROVADO | RECUSADO | PENDENTE | CANCELADO
   */
  function recordProviderPayment({
    provider,
    externalEventId,
    eventType = 'payment',
    orderId,
    providerRef = null,
    status,
    method = null,
    amount = null,
    payload = null,
  }) {
    const key = `${provider}:${externalEventId}`;
    if (tables.payment_webhook_events.has(key)) {
      return { duplicate: true, order: null, payment: null };
    }
    const meta = tables.store_orders.get(String(orderId || ''));
    const order = meta ? tables.orders.get(meta.order_id) : null;
    const now = new Date().toISOString();
    let payment = null;
    const existingPayment = order && providerRef
      ? [...tables.payments.values()].find((p) => p.provider === provider && p.provider_ref === providerRef)
      : null;
    if (existingPayment) {
      // Mesmo pagamento no provedor (ex.: pending -> approved): atualiza o registro
      existingPayment.status = status;
      existingPayment.method = method || existingPayment.method;
      existingPayment.failure_reason = status === 'RECUSADO' ? 'Pagamento recusado pelo provedor.' : null;
      existingPayment.paid_at = status === 'APROVADO' ? existingPayment.paid_at || now : existingPayment.paid_at;
      existingPayment.updated_at = now;
      payment = existingPayment;
      if (status === 'APROVADO' && order.status === 'PENDENTE') {
        markOrderPaid(order, payment.method);
      }
    } else if (order) {
      payment = {
        id: randomUUID(),
        order_id: order.id,
        method: method || order.payment_method,
        status,
        amount: amount !== null ? roundMoney(amount) : order.total_amount,
        provider,
        provider_ref: providerRef,
        failure_reason: status === 'RECUSADO' ? 'Pagamento recusado pelo provedor.' : null,
        paid_at: status === 'APROVADO' ? now : null,
        created_at: now,
        updated_at: now,
      };
      tables.payments.set(payment.id, payment);
      if (status === 'APROVADO' && order.status === 'PENDENTE') {
        markOrderPaid(order, payment.method);
      }
    }
    tables.payment_webhook_events.set(key, {
      id: randomUUID(),
      provider,
      external_event_id: String(externalEventId),
      event_type: eventType,
      payment_id: payment ? payment.id : null,
      payload: payload || {},
      processed_at: now,
      created_at: now,
    });
    return {
      duplicate: false,
      payment: payment ? cloneRecord(payment) : null,
      order: order ? enrichStoreOrder(order) : null,
    };
  }

  /**
   * Processa pagamento no gateway SIMULADO (ambiente de desenvolvimento).
   * Regra de teste: cartao com final 0002 e recusado; demais metodos sao aprovados.
   */
  function payStoreOrder(orderId, accountId, paymentData, meta = {}) {
    const metaRecord = tables.store_orders.get(String(orderId || ''));
    if (!metaRecord || metaRecord.customer_account_id !== accountId) {
      throw new StoreError('Pedido nao encontrado.', 404, 'ORDER_NOT_FOUND');
    }
    const order = tables.orders.get(metaRecord.order_id);
    if (order.status === 'PAGO') {
      throw new StoreError('Este pedido ja foi pago.', 409, 'ORDER_ALREADY_PAID');
    }
    if (order.status === 'CANCELADO') {
      throw new StoreError('Este pedido foi cancelado.', 409, 'ORDER_CANCELLED');
    }

    const now = new Date().toISOString();
    const declined = paymentData.card_last4 === '0002';
    const payment = {
      id: randomUUID(),
      order_id: order.id,
      method: paymentData.method,
      status: declined ? 'RECUSADO' : 'APROVADO',
      amount: order.total_amount,
      provider: 'SIMULADO',
      provider_ref: `SIM-${randomUUID().slice(0, 8).toUpperCase()}`,
      failure_reason: declined ? 'Pagamento recusado pela operadora (simulacao).' : null,
      paid_at: declined ? null : now,
      created_at: now,
      updated_at: now,
    };

    for (const p of tables.payments.values()) {
      if (p.order_id === order.id && p.status === 'PENDENTE') {
        p.status = 'CANCELADO';
        p.updated_at = now;
      }
    }
    tables.payments.set(payment.id, payment);

    if (!declined) {
      markOrderPaid(order, paymentData.method, meta);
    }

    recordAudit({
      action: declined ? 'STORE_PAYMENT_DECLINED' : 'STORE_PAYMENT_APPROVED',
      entityType: 'payments',
      entityId: payment.id,
      metadata: { order_number: order.order_number, method: payment.method, amount: payment.amount },
      ipAddress: meta.ipAddress || null,
    });

    return { payment: cloneRecord(payment), order: enrichStoreOrder(order) };
  }

  /**
   * Baixa manual: a equipe confirma o pagamento de um pedido da loja apos conferir o credito
   * (ex.: Pix recebido na conta). Registra o pagamento com provider MANUAL e auditoria.
   */
  function confirmStorePaymentManually(orderId, { method, reference = null }, actor = {}) {
    const metaRecord = tables.store_orders.get(String(orderId || ''));
    if (!metaRecord) {
      throw new StoreError('Pedido da loja nao encontrado.', 404, 'ORDER_NOT_FOUND');
    }
    const order = tables.orders.get(metaRecord.order_id);
    if (!order) {
      throw new StoreError('Pedido da loja nao encontrado.', 404, 'ORDER_NOT_FOUND');
    }
    if (order.status === 'PAGO') {
      throw new StoreError('Este pedido ja foi pago.', 409, 'ORDER_ALREADY_PAID');
    }
    if (order.status === 'CANCELADO') {
      throw new StoreError('Este pedido foi cancelado.', 409, 'ORDER_CANCELLED');
    }
    if (reference) {
      // Mesmo credito (ex.: ID da transacao Pix) nao pode quitar dois pedidos (uq_payments_provider_ref).
      for (const p of tables.payments.values()) {
        if (p.provider === 'MANUAL' && p.provider_ref === reference) {
          throw new StoreError('Esta referencia de pagamento ja foi usada em outro pedido.', 409, 'DUPLICATE_PAYMENT_REFERENCE');
        }
      }
    }
    const now = new Date().toISOString();
    for (const p of tables.payments.values()) {
      if (p.order_id === order.id && p.status === 'PENDENTE') {
        p.status = 'CANCELADO';
        p.updated_at = now;
      }
    }
    const payment = {
      id: randomUUID(),
      order_id: order.id,
      method,
      status: 'APROVADO',
      amount: order.total_amount,
      provider: 'MANUAL',
      provider_ref: reference || `MANUAL-${randomUUID().slice(0, 8).toUpperCase()}`,
      failure_reason: null,
      paid_at: now,
      created_at: now,
      updated_at: now,
    };
    tables.payments.set(payment.id, payment);
    markOrderPaid(order, method, actor);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'STORE_PAYMENT_CONFIRMED_MANUALLY',
      entityType: 'payments',
      entityId: payment.id,
      metadata: { order_number: order.order_number, method, amount: payment.amount, reference: reference || null },
      ipAddress: actor.ipAddress || null,
    });
    return { payment: cloneRecord(payment), order: buildAdminStoreOrder(metaRecord) };
  }

  function enqueueNotification({ recipient, subject, body, eventType, orderId = null }) {
    const record = {
      id: randomUUID(),
      channel: 'EMAIL',
      recipient: String(recipient),
      subject: String(subject).slice(0, 255),
      body: String(body),
      status: 'PENDENTE',
      event_type: String(eventType),
      order_id: orderId,
      attempts: 0,
      last_error: null,
      sent_at: null,
      created_at: new Date().toISOString(),
    };
    tables.notification_outbox.push(record);
    return cloneRecord(record);
  }

  function markNotification(id, { status, error = null }) {
    const record = tables.notification_outbox.find((n) => n.id === id);
    if (!record) return null;
    record.status = status;
    record.attempts += 1;
    record.last_error = error ? String(error).slice(0, 255) : null;
    record.sent_at = status === 'ENVIADO' ? new Date().toISOString() : record.sent_at;
    return cloneRecord(record);
  }

  function listNotifications({ status, orderId } = {}) {
    return tables.notification_outbox
      .filter((n) => (!status || n.status === status) && (!orderId || n.order_id === orderId))
      .map(cloneRecord)
      .reverse();
  }

  /* --- Tela Hoje (pendencias do dia) --- */

  function localDateString(d = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function addDaysToDate(dateStr, days) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
  }

  function getTodayOverview({ today } = {}) {
    const todayStr = typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : localDateString();
    const limit = addDaysToDate(todayStr, 7);

    const summarizeOrder = (o) => ({
      id: o.id,
      numero: o.order_number,
      cliente: o.customer_name || null,
      total: o.total_amount,
      delivery_method: o.delivery_method || null,
      fulfillment_status: o.fulfillment_status,
      payment_status: o.payment_status,
      created_at: o.created_at,
    });

    const activeFulfillment = ['RECEBIDO', 'EM_PREPARO', 'PRONTO'];
    const storeOrders = listStoreOrdersAdmin();
    const ativos = storeOrders.filter(
      (o) => activeFulfillment.includes(o.fulfillment_status) && o.payment_status !== 'CANCELADO'
    );
    const porStatus = { RECEBIDO: 0, EM_PREPARO: 0, PRONTO: 0 };
    for (const o of ativos) porStatus[o.fulfillment_status] += 1;
    const pendentesPgto = storeOrders.filter(
      (o) => o.payment_status === 'PENDENTE' && o.fulfillment_status !== 'CANCELADO'
    );

    const collectEntries = (type) => {
      const list = [];
      let total = 0;
      for (const e of tables.financial_entries.values()) {
        if (e.entry_type !== type || e.status !== 'PENDENTE') continue;
        if (e.competence_date > limit) continue;
        total = roundMoney(total + e.amount);
        list.push({
          id: e.id,
          descricao: e.description || null,
          valor: e.amount,
          data: e.competence_date,
          vencida: e.competence_date < todayStr,
        });
      }
      list.sort((a, b) => a.data.localeCompare(b.data));
      return { quantidade: list.length, total, itens: list.slice(0, 20) };
    };

    const estoqueItens = [];
    for (const p of tables.products.values()) {
      if (p.is_active === false) continue;
      if (Number(p.stock_qty) <= Number(p.min_stock_qty)) {
        estoqueItens.push({ id: p.id, name: p.name, stock_qty: p.stock_qty, min_stock_qty: p.min_stock_qty });
      }
    }
    estoqueItens.sort((a, b) => a.stock_qty - b.stock_qty);

    let vendasQtd = 0;
    let vendasTotal = 0;
    for (const o of tables.orders.values()) {
      if (o.status === 'CANCELADO') continue;
      const isStore = tables.store_orders.has(o.id);
      if (isStore && o.status !== 'PAGO') continue;
      if (String(o.competence_date || o.occurred_at || o.created_at || '').slice(0, 10) !== todayStr) continue;
      vendasQtd += 1;
      vendasTotal = roundMoney(vendasTotal + o.total_amount);
    }

    return {
      hoje: todayStr,
      pedidosLoja: {
        quantidade: ativos.length,
        por_status: porStatus,
        itens: ativos.slice(0, 20).map(summarizeOrder),
      },
      pagamentosPendentes: {
        quantidade: pendentesPgto.length,
        total: roundMoney(pendentesPgto.reduce((s, o) => s + o.total_amount, 0)),
        itens: pendentesPgto.slice(0, 20).map(summarizeOrder),
      },
      contasVencendo: collectEntries('SAIDA'),
      aReceber: collectEntries('ENTRADA'),
      estoqueBaixo: { quantidade: estoqueItens.length, itens: estoqueItens.slice(0, 20) },
      vendasHoje: { quantidade: vendasQtd, total: vendasTotal },
      geradoEm: new Date().toISOString(),
    };
  }

  /* --- Painel Executivo (Dashboard Consolidado) --- */

  function getDashboard({ from, to } = {}) {
    const fromDate = typeof from === 'string' && from.trim() ? from.trim() : null;
    const toDate = typeof to === 'string' && to.trim() ? to.trim() : null;

    let faturamentoBruto = 0;
    let custosTotais = 0;
    let totalEntradas = 0;
    let totalSaidas = 0;
    let entradasPendentes = 0;
    let saidasPendentes = 0;

    const monthlyMap = new Map();
    const classificationMap = new Map();
    const filteredEntries = [];

    for (const entry of tables.financial_entries.values()) {
      if (fromDate && entry.competence_date < fromDate) continue;
      if (toDate && entry.competence_date > toDate) continue;

      filteredEntries.push(entry);

      const monthKey = entry.competence_date.slice(0, 7);
      if (!monthlyMap.has(monthKey)) {
        monthlyMap.set(monthKey, {
          month: monthKey,
          entradas: 0,
          saidas: 0,
          faturamento: 0,
          custos: 0,
          saldo: 0,
        });
      }
      const mBucket = monthlyMap.get(monthKey);

      if (entry.status !== 'CANCELADO') {
        const prevClassTotal = classificationMap.get(entry.classification) || 0;
        classificationMap.set(entry.classification, roundMoney(prevClassTotal + entry.amount));
      }

      if (
        entry.entry_type === 'ENTRADA' &&
        entry.classification === 'FATURAMENTO' &&
        entry.status !== 'CANCELADO'
      ) {
        faturamentoBruto = roundMoney(faturamentoBruto + entry.amount);
        mBucket.faturamento = roundMoney(mBucket.faturamento + entry.amount);
      }

      if (
        entry.entry_type === 'SAIDA' &&
        COST_CLASSIFICATIONS.has(entry.classification) &&
        entry.status === 'PAGO'
      ) {
        custosTotais = roundMoney(custosTotais + entry.amount);
        mBucket.custos = roundMoney(mBucket.custos + entry.amount);
      }

      if (entry.entry_type === 'ENTRADA') {
        if (entry.status === 'PAGO') {
          totalEntradas = roundMoney(totalEntradas + entry.amount);
          mBucket.entradas = roundMoney(mBucket.entradas + entry.amount);
        } else if (entry.status === 'PENDENTE') {
          entradasPendentes = roundMoney(entradasPendentes + entry.amount);
        }
      } else if (entry.entry_type === 'SAIDA') {
        if (entry.status === 'PAGO') {
          totalSaidas = roundMoney(totalSaidas + entry.amount);
          mBucket.saidas = roundMoney(mBucket.saidas + entry.amount);
        } else if (entry.status === 'PENDENTE') {
          saidasPendentes = roundMoney(saidasPendentes + entry.amount);
        }
      }
    }

    const saldoLiquido = roundMoney(totalEntradas - totalSaidas);
    const baseReceita = faturamentoBruto > 0 ? faturamentoBruto : totalEntradas;
    const margemLiquidaPct =
      baseReceita > 0 ? roundMoney((saldoLiquido / baseReceita) * 100) : 0;

    // Ticket Medio sobre pedidos nao cancelados no periodo
    let sumOrdersTotal = 0;
    let validOrdersCount = 0;
    for (const order of tables.orders.values()) {
      if (order.status === 'CANCELADO') continue;
      const orderDate = order.competence_date || order.occurred_at.slice(0, 10);
      if (fromDate && orderDate < fromDate) continue;
      if (toDate && orderDate > toDate) continue;
      sumOrdersTotal = roundMoney(sumOrdersTotal + order.total_amount);
      validOrdersCount += 1;
    }
    const ticketMedio = validOrdersCount > 0 ? roundMoney(sumOrdersTotal / validOrdersCount) : 0;

    // Clientes ativos
    let clientesAtivos = 0;
    for (const customer of tables.customers.values()) {
      if (customer.is_active) {
        clientesAtivos += 1;
      }
    }

    // Produtos em estoque baixo
    const estoqueBaixo = [];
    for (const product of tables.products.values()) {
      if (product.is_active && product.stock_qty <= product.min_stock_qty) {
        estoqueBaixo.push(enrichProduct(product));
      }
    }
    estoqueBaixo.sort(
      (a, b) => a.stock_qty - a.min_stock_qty - (b.stock_qty - b.min_stock_qty)
    );

    const seriesMensal = Array.from(monthlyMap.values())
      .map((item) => ({
        ...item,
        saldo: roundMoney(item.entradas - item.saidas),
      }))
      .sort((a, b) => a.month.localeCompare(b.month));

    const porClassificacao = Array.from(classificationMap.entries())
      .map(([classification, total]) => ({ classification, total }))
      .filter((item) => item.total > 0)
      .sort((a, b) => b.total - a.total);

    const ultimosLancamentos = filteredEntries
      .sort(
        (a, b) =>
          b.competence_date.localeCompare(a.competence_date) ||
          b.created_at.localeCompare(a.created_at)
      )
      .slice(0, 10)
      .map(enrichFinancialEntry);

    return {
      kpis: {
        faturamentoBruto,
        custosTotais,
        totalEntradas,
        totalSaidas,
        saldoLiquido,
        entradasPendentes,
        saidasPendentes,
        margemLiquidaPct,
        ticketMedio,
        clientesAtivos,
        produtosEstoqueBaixo: estoqueBaixo.length,
      },
      seriesMensal,
      porClassificacao,
      estoqueBaixo,
      ultimosLancamentos,
    };
  }

  /* --- Seed Inicial Realista da Confeitaria e Velas Artesanais Doce Luz --- */
  if (seedDemo) {
    const c1 = createCustomer({
      name: 'Mariana Albuquerque Eventos',
      document: '12345678909',
      email: 'mariana@albuquerqueeventos.com.br',
      phone: '(11) 99812-3401',
      city: 'Sao Paulo',
      state: 'SP',
      address: 'Rua Oscar Freire, 812 - Jardins',
      notes: 'Cliente recorrente de kits corporativos e lembrancas finas.',
      is_active: true,
    });

    const c2 = createCustomer({
      name: 'Cafeteria Grao Dourado Ltda',
      document: '45891234000188',
      email: 'compras@graodourado.com.br',
      phone: '(11) 98744-1120',
      city: 'Sao Paulo',
      state: 'SP',
      address: 'Av. Paulista, 1450 - Bela Vista',
      notes: 'Reposicao quinzenal de brigadeiros belgas e bolos artesanais.',
      is_active: true,
    });

    const c3 = createCustomer({
      name: 'Helena Vasconcelos',
      document: '98765432100',
      email: 'helena.vasconcelos@email.com.br',
      phone: '(19) 99123-7788',
      city: 'Campinas',
      state: 'SP',
      address: 'Alameda das Magnolias, 210 - Cambui',
      notes: 'Preferencia por embalagens presenteaveis com fita de cetim.',
      is_active: true,
    });

    const c4 = createCustomer({
      name: 'Atelie Casa Serena Presentes',
      document: '31222444000155',
      email: 'contato@casaserena.com.br',
      phone: '(21) 99450-6070',
      city: 'Rio de Janeiro',
      state: 'RJ',
      address: 'Rua Visconde de Piraja, 330 - Ipanema',
      notes: 'Revenda parceira de kits sazonais Doce Luz.',
      is_active: true,
    });

    const realCatalogProducts = [
      // 1. Lembrancinhas Artesanais
      createProduct({
        sku: 'DL-LEM-URS-01',
        name: 'Ursinhos',
        description: 'Vela artesanal delicada, ideal para maternidade e cha de bebe.',
        category: 'Lembrancinhas Artesanais',
        unit: 'UN',
        cost_price: 2.8,
        sale_price: 8.0,
        stock_qty: 60,
        min_stock_qty: 15,
        image_url: '/assets/catalogo/ursinhos.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-LEM-ANJ-01',
        name: 'Anjinhos - Modelo 1',
        description: 'Vela perfeita para batizados, primeira eucaristia e celebracoes.',
        category: 'Lembrancinhas Artesanais',
        unit: 'UN',
        cost_price: 3.5,
        sale_price: 10.0,
        stock_qty: 50,
        min_stock_qty: 12,
        image_url: '/assets/catalogo/anjinhos-modelo-1.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-LEM-SAG-01',
        name: 'Sagrada Familia',
        description: 'Peca artesanal simbolizando protecao, fe e acolhimento.',
        category: 'Lembrancinhas Artesanais',
        unit: 'UN',
        cost_price: 7.2,
        sale_price: 20.0,
        stock_qty: 35,
        min_stock_qty: 8,
        image_url: '/assets/catalogo/sagrada-familia.jpg',
        is_active: true,
      }),
      // 2. Flores e Formas
      createProduct({
        sku: 'DL-FLR-ROS-01',
        name: 'Rosas',
        description: 'Petalas esculpidas com representatividade.',
        category: 'Flores e Formas',
        unit: 'UN',
        cost_price: 3.4,
        sale_price: 10.0,
        stock_qty: 45,
        min_stock_qty: 10,
        image_url: '/assets/catalogo/rosas.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-FLR-PEO-01',
        name: 'Peonias',
        description: 'Vela volumosa e sofisticada para decoracao.',
        category: 'Flores e Formas',
        unit: 'UN',
        cost_price: 4.2,
        sale_price: 12.0,
        stock_qty: 40,
        min_stock_qty: 10,
        image_url: '/assets/catalogo/peonias.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-FLR-LOT-01',
        name: 'Flor de Lotus',
        description: 'Simbolo de paz e harmonia em camadas.',
        category: 'Flores e Formas',
        unit: 'UN',
        cost_price: 3.5,
        sale_price: 10.0,
        stock_qty: 40,
        min_stock_qty: 10,
        image_url: '/assets/catalogo/flor-de-lotus.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-FLR-CAC-01',
        name: 'Cactos',
        description: 'Design moderno e charmoso para ambientes.',
        category: 'Flores e Formas',
        unit: 'UN',
        cost_price: 3.4,
        sale_price: 10.0,
        stock_qty: 36,
        min_stock_qty: 8,
        image_url: '/assets/catalogo/cactos.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-FLR-SUC-01',
        name: 'Suculentas',
        description: 'Detalhes naturais delicados para presentear.',
        category: 'Flores e Formas',
        unit: 'UN',
        cost_price: 3.4,
        sale_price: 10.0,
        stock_qty: 38,
        min_stock_qty: 8,
        image_url: '/assets/catalogo/suculentas.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-FLR-MRO-01',
        name: 'Mini Rosa',
        description: 'Mesma elegancia e representatividade, ideal para brindes.',
        category: 'Flores e Formas',
        unit: 'UN',
        cost_price: 2.1,
        sale_price: 6.0,
        stock_qty: 80,
        min_stock_qty: 20,
        image_url: '/assets/catalogo/mini-rosa.jpg',
        is_active: true,
      }),
      // 3. Colecao Especial de Natal
      createProduct({
        sku: 'DL-NAT-PNO-01',
        name: 'Papai Noel',
        description: 'Vela natalina artesanal com acabamento delicado.',
        category: 'Colecao Especial de Natal',
        unit: 'UN',
        cost_price: 3.6,
        sale_price: 10.0,
        stock_qty: 42,
        min_stock_qty: 10,
        image_url: '/assets/catalogo/papai-noel.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-NAT-PNP-01',
        name: 'Papai Noel + Pinheirinho',
        description: 'Dupla encantadora para decorar a mesa ou presentear.',
        category: 'Colecao Especial de Natal',
        unit: 'KIT',
        cost_price: 7.4,
        sale_price: 20.0,
        stock_qty: 30,
        min_stock_qty: 8,
        image_url: '/assets/catalogo/papai-noel-pinheirinho.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-NAT-PNS-01',
        name: 'Pinheirinho + Sagrada Familia',
        description: 'Combinacao especial unindo tradicao, fe e luz.',
        category: 'Colecao Especial de Natal',
        unit: 'KIT',
        cost_price: 11.2,
        sale_price: 30.0,
        stock_qty: 25,
        min_stock_qty: 6,
        image_url: '/assets/catalogo/pinheirinho-sagrada-familia.jpg',
        is_active: true,
      }),
      // 4. Velinhas Presenteaveis
      createProduct({
        sku: 'DL-VEL-MAR-01',
        name: 'Margaridas',
        description: 'Delicadas como a simplicidade, simbolizam pureza, alegria e novos comecos. Obs.: Valor a partir de 25 unidades.',
        category: 'Velinhas Presenteaveis',
        unit: 'UN',
        cost_price: 1.0,
        sale_price: 3.0,
        stock_qty: 150,
        min_stock_qty: 50,
        image_url: '/assets/catalogo/margaridas.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-VEL-TRI-01',
        name: 'Trio Delicado',
        description: 'Um mimo delicado, cheio de charme e carinho. Obs.: Valor a partir de 25 unidades.',
        category: 'Velinhas Presenteaveis',
        unit: 'UN',
        cost_price: 1.05,
        sale_price: 3.0,
        stock_qty: 140,
        min_stock_qty: 50,
        image_url: '/assets/catalogo/trio-delicado.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-VEL-FNA-01',
        name: 'Flor de Natal',
        description: 'Um toque de encanto e espirito natalino em cada detalhe. Obs.: Valor a partir de 25 unidades.',
        category: 'Velinhas Presenteaveis',
        unit: 'UN',
        cost_price: 0.9,
        sale_price: 2.5,
        stock_qty: 160,
        min_stock_qty: 50,
        image_url: '/assets/catalogo/flor-de-natal.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-VEL-MPE-01',
        name: 'Mini Peonia',
        description: 'Pequena no tamanho, gigante na delicadeza, perfeita para presentear. Obs.: Valor a partir de 25 unidades.',
        category: 'Velinhas Presenteaveis',
        unit: 'UN',
        cost_price: 1.4,
        sale_price: 4.0,
        stock_qty: 120,
        min_stock_qty: 40,
        image_url: '/assets/catalogo/mini-peonia.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-VEL-CFP-01',
        name: 'Circulo Florido (Tamanho P)',
        description: 'Transforma simplicidade em encanto, levando beleza e carinho para qualquer cantinho. Obs.: Valor a partir de 25 unidades.',
        category: 'Velinhas Presenteaveis',
        unit: 'UN',
        cost_price: 2.2,
        sale_price: 6.0,
        stock_qty: 90,
        min_stock_qty: 30,
        image_url: '/assets/catalogo/circulo-florido.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-VEL-CFG-01',
        name: 'Circulo Florido (Tamanho G)',
        description: 'Versao grande do circulo florido artesanal. Obs.: Valor a partir de 25 unidades.',
        category: 'Velinhas Presenteaveis',
        unit: 'UN',
        cost_price: 3.2,
        sale_price: 9.0,
        stock_qty: 75,
        min_stock_qty: 25,
        image_url: '/assets/catalogo/circulo-florido.jpg',
        is_active: true,
      }),
      // 5. Velas de Pote e Vasinhos
      createProduct({
        sku: 'DL-POT-VEL-01',
        name: 'Velas de Potinho',
        description: 'Ideais para lembrancinhas e kits aromaticos.',
        category: 'Velas de Pote e Vasinhos',
        unit: 'UN',
        cost_price: 12.5,
        sale_price: 35.0,
        stock_qty: 32,
        min_stock_qty: 8,
        image_url: '/assets/catalogo/velas-de-potinho.jpg',
        is_active: true,
      }),
      createProduct({
        sku: 'DL-POT-VAS-01',
        name: 'Vela de Vasinho',
        description: 'Recipiente artesanal decorativo reutilizavel.',
        category: 'Velas de Pote e Vasinhos',
        unit: 'UN',
        cost_price: 7.5,
        sale_price: 20.0,
        stock_qty: 34,
        min_stock_qty: 8,
        image_url: '/assets/catalogo/vela-de-vasinho.jpg',
        is_active: true,
      }),
    ];

    // Produto exclusivo de rascunho corporativo (tambem demonstra alerta de estoque baixo no Painel)
    const pCorporate = createProduct({
      sku: 'DL-CORP-KIT-01',
      name: 'Kit Corporativo Personalizado (Sob Encomenda)',
      description: 'Linha exclusiva para brindes empresariais com cartao personalizado. Consulte disponibilidade.',
      category: 'Corporativo',
      unit: 'KIT',
      cost_price: 18.0,
      sale_price: 48.0,
      stock_qty: 6,
      min_stock_qty: 10,
      image_url: '/assets/catalogo/velas-de-potinho.jpg',
      is_active: true,
    });

    const pUrsinho = realCatalogProducts[0];
    const pSagrada = realCatalogProducts[2];
    const pPeonias = realCatalogProducts[4];
    const pNatalCombo = realCatalogProducts[11];
    const pPotinho = realCatalogProducts[18];
    const pVasinho = realCatalogProducts[19];

    // Catalogo 1 (Rascunho interno corporativo - nao aparece na vitrine publica)
    createCatalog({
      slug: 'linha-corporativa-eventos',
      title: 'Linha Corporativa & Eventos (Rascunho)',
      description: 'Tabela interna para pedidos empresariais e kits personalizados acima de 10 unidades.',
      theme_accent: '#78350F',
      is_published: false,
      valid_until: null,
      items: [
        { product_id: pCorporate.id, custom_price: 42.0, featured: true, sort_order: 0 },
        { product_id: pPotinho.id, custom_price: 31.0, featured: false, sort_order: 1 },
      ],
    });

    // Catalogo 2 (Publicado: Colecao Especial de Natal)
    createCatalog({
      slug: 'colecao-especial-de-natal',
      title: 'Colecao Especial de Natal',
      description: 'Pecas artesanais para iluminar as festas de fim de ano.',
      theme_accent: '#9F1239',
      is_published: true,
      valid_until: formatOffsetDate(2, 25),
      items: [
        { product_id: realCatalogProducts[9].id, custom_price: null, featured: true, sort_order: 0 },
        { product_id: realCatalogProducts[10].id, custom_price: null, featured: true, sort_order: 1 },
        { product_id: realCatalogProducts[11].id, custom_price: null, featured: true, sort_order: 2 },
        { product_id: realCatalogProducts[14].id, custom_price: null, featured: false, sort_order: 3 },
      ],
    });

    // Catalogo 3 (Principal publicado na Vitrine Publica - todos os produtos do PDF oficial)
    createCatalog({
      slug: 'catalogo-oficial-doce-luz',
      title: 'Catalogo Oficial Doce Luz - Velas Aromaticas',
      description:
        'Velas decorativas e aromaticas artesanais. Personalize modelos e cores para sua ocasiao. Pedidos acima de 10 unidades iguais tem valor especial.',
      theme_accent: '#B45309',
      is_published: true,
      valid_until: formatOffsetDate(6, 28),
      items: realCatalogProducts.map((prod, idx) => ({
        product_id: prod.id,
        custom_price: null,
        featured: idx === 2 || idx === 4 || idx === 11 || idx === 18,
        sort_order: idx,
      })),
    });

    // Historico financeiro e pedidos distribuidos nos ultimos 3 meses + mes atual
    const dateM2 = formatOffsetDate(-2, 12);
    const dateM2Cost = formatOffsetDate(-2, 5);
    const dateM1 = formatOffsetDate(-1, 14);
    const dateM1Cost = formatOffsetDate(-1, 6);
    const dateM0Early = formatOffsetDate(0, 3);
    const dateM0Mid = formatOffsetDate(0, 8);

    // Mes -2: Custos fixos + Pedido 1
    createFinancialEntry({
      entry_type: 'SAIDA',
      classification: 'CUSTO_FIXO',
      status: 'PAGO',
      description: 'Aluguel e Condominio Atelie Doce Luz',
      amount: 950.0,
      payment_method: 'PIX',
      competence_date: dateM2Cost,
      notes: 'Despesa fixa mensal do atelie de producao artesanal.',
    });

    createOrder({
      customer_id: c1.id,
      payment_method: 'PIX',
      discount_amount: 20.0,
      status: 'PAGO',
      competence_date: dateM2,
      notes: 'Encomenda lembrancinhas de maternidade e batizado.',
      items: [
        { product_id: pUrsinho.id, quantity: 20, unit_price: 8.0 },
        { product_id: pSagrada.id, quantity: 10, unit_price: 20.0 },
      ],
    });

    // Mes -1: Custos fixos + Despesa operacional + Pedido 2
    createFinancialEntry({
      entry_type: 'SAIDA',
      classification: 'CUSTO_FIXO',
      status: 'PAGO',
      description: 'Aluguel e Condominio Atelie Doce Luz',
      amount: 950.0,
      payment_method: 'PIX',
      competence_date: dateM1Cost,
    });

    createFinancialEntry({
      entry_type: 'SAIDA',
      classification: 'DESPESA_OPERACIONAL',
      status: 'PAGO',
      description: 'Cera Vegetal, Essencias, Pavios e Embalagens',
      amount: 340.0,
      payment_method: 'CARTAO_CREDITO',
      competence_date: dateM1,
    });

    createOrder({
      customer_id: c2.id,
      payment_method: 'BOLETO',
      discount_amount: 0,
      status: 'PAGO',
      competence_date: dateM1,
      notes: 'Reposicao kits aromaticos para revenda parceira.',
      items: [
        { product_id: pPotinho.id, quantity: 10, unit_price: 35.0 },
        { product_id: pVasinho.id, quantity: 12, unit_price: 20.0 },
        { product_id: pPeonias.id, quantity: 10, unit_price: 12.0 },
      ],
    });

    // Mes atual (0): Custos fixos + Pedido pago + Pedido pendente + Despesa pendente
    createFinancialEntry({
      entry_type: 'SAIDA',
      classification: 'CUSTO_FIXO',
      status: 'PAGO',
      description: 'Aluguel, Energia Eletrica e Insumos do Atelie',
      amount: 1080.0,
      payment_method: 'TRANSFERENCIA',
      competence_date: dateM0Early,
    });

    createOrder({
      customer_id: c3.id,
      payment_method: 'CARTAO_CREDITO',
      discount_amount: 15.0,
      status: 'PAGO',
      competence_date: dateM0Early,
      notes: 'Presentes de fim de ano personalizados.',
      items: [
        { product_id: pPotinho.id, quantity: 6, unit_price: 35.0 },
        { product_id: pNatalCombo.id, quantity: 5, unit_price: 30.0 },
      ],
    });

    createOrder({
      customer_id: c4.id,
      payment_method: 'BOLETO',
      discount_amount: 0,
      status: 'PENDENTE',
      competence_date: dateM0Mid,
      notes: 'Pedido revenda faturado para 15 dias.',
      items: [
        { product_id: pVasinho.id, quantity: 8, unit_price: 20.0 },
        { product_id: pPeonias.id, quantity: 10, unit_price: 12.0 },
      ],
    });

    createFinancialEntry({
      entry_type: 'SAIDA',
      classification: 'DESPESA_OPERACIONAL',
      status: 'PENDENTE',
      description: 'Reposicao de Moldes de Silicone e Cartoes Personalizados',
      amount: 210.0,
      payment_method: 'BOLETO',
      competence_date: dateM0Mid,
    });
  }

  /* --- Estoque Dinamico (Movimentacoes, Reservas e Kardex) --- */

  function appendStockMovement({
    productId,
    movementType,
    quantityDelta,
    balanceBefore,
    balanceAfter,
    unitCost = null,
    source = 'ADMIN',
    orderId = null,
    reason = null,
    actorLabel = null,
    createdBy = null,
  }) {
    const entry = {
      id: randomUUID(),
      product_id: productId,
      movement_type: movementType,
      quantity_delta: roundQty(quantityDelta),
      balance_before: roundQty(balanceBefore),
      balance_after: roundQty(balanceAfter),
      unit_cost: unitCost !== null && unitCost !== undefined ? roundMoney(unitCost) : null,
      source: source || 'ADMIN',
      order_id: orderId || null,
      reason: reason || null,
      actor_label: actorLabel || null,
      created_by: createdBy || null,
      created_at: new Date().toISOString(),
    };
    tables.stock_movements.push(entry);
    return cloneRecord(entry);
  }

  function recordStockMovement(data, actor = {}) {
    const product = tables.products.get(String(data.product_id || ''));
    if (!product) {
      throw new StoreError('Produto nao encontrado para movimentacao de estoque.', 404, 'PRODUCT_NOT_FOUND');
    }
    const before = roundQty(product.stock_qty);
    let delta = 0;
    let after = before;
    const type = String(data.movement_type || '').toUpperCase();

    if (type === 'AJUSTE_INVENTARIO' && data.new_balance !== undefined && data.new_balance !== null) {
      after = roundQty(data.new_balance);
      delta = roundQty(after - before);
      if (delta === 0) {
        throw new StoreError('O novo saldo informado ja e igual ao saldo atual.', 400, 'NO_STOCK_CHANGE');
      }
    } else if (type === 'SAIDA_VENDA' || type === 'SAIDA_PERDA') {
      const qty = roundQty(data.quantity);
      if (qty > before) {
        throw new StoreError(
          `Estoque insuficiente para '${product.name}' (disponivel: ${before}, solicitado: ${qty}).`,
          409,
          'INSUFFICIENT_STOCK'
        );
      }
      delta = roundQty(-qty);
      after = roundQty(before - qty);
    } else {
      const qty = roundQty(data.quantity);
      delta = qty;
      after = roundQty(before + qty);
    }

    const now = new Date().toISOString();
    product.stock_qty = after;
    product.updated_at = now;

    const movement = appendStockMovement({
      productId: product.id,
      movementType: type,
      quantityDelta: delta,
      balanceBefore: before,
      balanceAfter: after,
      unitCost: data.unit_cost ?? product.cost_price,
      source: data.source || actor.source || 'ADMIN',
      orderId: data.order_id || null,
      reason: data.reason || null,
      actorLabel: data.actor_label || actor.actorLabel || 'Administrador',
      createdBy: actor.adminId || null,
    });

    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'STOCK_MOVEMENT_RECORDED',
      entityType: 'stock_movements',
      entityId: movement.id,
      metadata: {
        product_id: product.id,
        sku: product.sku,
        movement_type: type,
        quantity_delta: delta,
        balance_after: after,
        source: movement.source,
      },
      ipAddress: actor.ipAddress || null,
    });

    return {
      movement: {
        ...movement,
        product_name: product.name,
        product_sku: product.sku,
        product_unit: product.unit,
      },
      product: enrichProduct(product),
    };
  }

  function listStockMovements({ product_id, type, source, from, to, limit = 100 } = {}) {
    const typeFilter = type ? String(type).toUpperCase() : null;
    const sourceFilter = source ? String(source).toUpperCase() : null;
    const list = [];
    for (const m of tables.stock_movements) {
      if (product_id && m.product_id !== String(product_id)) continue;
      if (typeFilter && m.movement_type !== typeFilter) continue;
      if (sourceFilter && m.source !== sourceFilter) continue;
      const day = String(m.created_at || '').slice(0, 10);
      if (from && day < from) continue;
      if (to && day > to) continue;
      const prod = tables.products.get(m.product_id);
      list.push({
        ...cloneRecord(m),
        product_name: prod ? prod.name : 'Produto removido',
        product_sku: prod ? prod.sku : '',
        product_unit: prod ? prod.unit : 'UN',
      });
    }
    list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return list.slice(0, Math.max(1, Math.min(Number(limit) || 100, 500)));
  }

  function getStockOverview({ search, status, category } = {}) {
    const reservedByProduct = new Map();
    for (const order of tables.orders.values()) {
      if (order.status !== 'PENDENTE') continue;
      for (const oi of tables.order_items.values()) {
        if (oi.order_id !== order.id) continue;
        reservedByProduct.set(oi.product_id, roundQty((reservedByProduct.get(oi.product_id) || 0) + oi.quantity));
      }
    }

    const cutoffIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const entries30d = new Map();
    const exits30d = new Map();
    let movements30dCount = 0;
    for (const m of tables.stock_movements) {
      if (m.created_at < cutoffIso) continue;
      movements30dCount += 1;
      if (m.quantity_delta > 0) {
        entries30d.set(m.product_id, roundQty((entries30d.get(m.product_id) || 0) + m.quantity_delta));
      } else {
        exits30d.set(m.product_id, roundQty((exits30d.get(m.product_id) || 0) + Math.abs(m.quantity_delta)));
      }
    }

    const term = typeof search === 'string' && search.trim() ? search.trim().toLowerCase() : null;
    const statusFilter = status ? String(status).toUpperCase() : null;
    const catFilter = category ? String(category).toLowerCase() : null;

    let totalUnits = 0;
    let totalCostValue = 0;
    let totalSaleValue = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    const items = [];

    for (const p of tables.products.values()) {
      if (p.is_active === false) continue;
      const stockQty = roundQty(p.stock_qty);
      const reservedQty = roundQty(reservedByProduct.get(p.id) || 0);
      const availableQty = stockQty;
      const stockStatus = stockQty <= 0 ? 'ESGOTADO' : stockQty <= p.min_stock_qty ? 'ESTOQUE_BAIXO' : 'OK';

      totalUnits = roundQty(totalUnits + stockQty);
      totalCostValue = roundMoney(totalCostValue + stockQty * p.cost_price);
      totalSaleValue = roundMoney(totalSaleValue + stockQty * p.sale_price);
      if (stockStatus === 'ESGOTADO') outOfStockCount += 1;
      else if (stockStatus === 'ESTOQUE_BAIXO') lowStockCount += 1;

      if (statusFilter && stockStatus !== statusFilter) continue;
      if (catFilter && String(p.category || '').toLowerCase() !== catFilter) continue;
      if (term) {
        const hay = `${p.name} ${p.sku} ${p.category || ''}`.toLowerCase();
        if (!hay.includes(term)) continue;
      }

      items.push({
        product_id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        unit: p.unit,
        cost_price: p.cost_price,
        sale_price: p.sale_price,
        stock_qty: stockQty,
        min_stock_qty: roundQty(p.min_stock_qty),
        reserved_qty: reservedQty,
        available_qty: availableQty,
        entries_30d: entries30d.get(p.id) || 0,
        exits_30d: exits30d.get(p.id) || 0,
        stock_status: stockStatus,
        image_url: p.image_url || null,
      });
    }

    const orderRank = { ESGOTADO: 0, ESTOQUE_BAIXO: 1, OK: 2 };
    items.sort((a, b) => orderRank[a.stock_status] - orderRank[b.stock_status] || a.name.localeCompare(b.name));

    return {
      kpis: {
        totalUnits,
        totalCostValue,
        totalSaleValue,
        lowStockCount,
        outOfStockCount,
        movements30dCount,
        activeProductsCount: items.length,
      },
      items,
    };
  }

  /* --- WhatsApp: Vendedores Autorizados e Historico de Mensagens --- */

  function phoneVariants(digits) {
    const clean = String(digits || '').replace(/\D/g, '');
    if (!clean) return [];
    const set = new Set([clean]);
    if (clean.startsWith('55') && clean.length === 13 && clean[4] === '9') {
      set.add(clean.slice(0, 4) + clean.slice(5));
    } else if (clean.startsWith('55') && clean.length === 12) {
      set.add(clean.slice(0, 4) + '9' + clean.slice(4));
    }
    return [...set];
  }

  function listWhatsAppSellers() {
    return [...tables.whatsapp_sellers.values()]
      .map(cloneRecord)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function getWhatsAppSellerById(id) {
    const rec = tables.whatsapp_sellers.get(String(id));
    return rec ? cloneRecord(rec) : null;
  }

  function findWhatsAppSellerByPhone(rawPhone) {
    const variants = new Set(phoneVariants(rawPhone));
    if (variants.size === 0) return null;
    for (const s of tables.whatsapp_sellers.values()) {
      for (const v of phoneVariants(s.phone)) {
        if (variants.has(v)) return cloneRecord(s);
      }
    }
    return null;
  }

  function createWhatsAppSeller(data, actor = {}) {
    if (findWhatsAppSellerByPhone(data.phone)) {
      throw new StoreError('Ja existe um vendedor cadastrado com este numero WhatsApp.', 409, 'DUPLICATE_SELLER_PHONE');
    }
    const now = new Date().toISOString();
    const record = {
      id: randomUUID(),
      name: data.name,
      phone: data.phone,
      can_check_stock: data.can_check_stock !== false,
      can_register_sale: data.can_register_sale !== false,
      can_adjust_stock: Boolean(data.can_adjust_stock),
      is_active: data.is_active !== false,
      created_at: now,
      updated_at: now,
    };
    tables.whatsapp_sellers.set(record.id, record);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'WHATSAPP_SELLER_CREATED',
      entityType: 'whatsapp_sellers',
      entityId: record.id,
      metadata: { name: record.name, phone: record.phone },
      ipAddress: actor.ipAddress || null,
    });
    return cloneRecord(record);
  }

  function updateWhatsAppSeller(id, data, actor = {}) {
    const key = String(id);
    const existing = tables.whatsapp_sellers.get(key);
    if (!existing) {
      throw new StoreError('Vendedor WhatsApp nao encontrado.', 404, 'SELLER_NOT_FOUND');
    }
    if (data.phone !== undefined) {
      const dup = findWhatsAppSellerByPhone(data.phone);
      if (dup && dup.id !== key) {
        throw new StoreError('Outro vendedor ja utiliza este numero WhatsApp.', 409, 'DUPLICATE_SELLER_PHONE');
      }
    }
    const updated = {
      ...existing,
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.phone !== undefined ? { phone: data.phone } : {}),
      ...(data.can_check_stock !== undefined ? { can_check_stock: Boolean(data.can_check_stock) } : {}),
      ...(data.can_register_sale !== undefined ? { can_register_sale: Boolean(data.can_register_sale) } : {}),
      ...(data.can_adjust_stock !== undefined ? { can_adjust_stock: Boolean(data.can_adjust_stock) } : {}),
      ...(data.is_active !== undefined ? { is_active: Boolean(data.is_active) } : {}),
      updated_at: new Date().toISOString(),
    };
    tables.whatsapp_sellers.set(key, updated);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'WHATSAPP_SELLER_UPDATED',
      entityType: 'whatsapp_sellers',
      entityId: key,
      metadata: { name: updated.name, is_active: updated.is_active },
      ipAddress: actor.ipAddress || null,
    });
    return cloneRecord(updated);
  }

  function deleteWhatsAppSeller(id, actor = {}) {
    const key = String(id);
    const existing = tables.whatsapp_sellers.get(key);
    if (!existing) {
      throw new StoreError('Vendedor WhatsApp nao encontrado.', 404, 'SELLER_NOT_FOUND');
    }
    tables.whatsapp_sellers.delete(key);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'WHATSAPP_SELLER_DELETED',
      entityType: 'whatsapp_sellers',
      entityId: key,
      metadata: { name: existing.name, phone: existing.phone },
      ipAddress: actor.ipAddress || null,
    });
    return { deleted: true, id: key };
  }

  function hasWhatsAppExternalMessage(externalMessageId) {
    if (!externalMessageId) return false;
    return tables.whatsapp_messages.some((m) => m.external_message_id === String(externalMessageId));
  }

  function recordWhatsAppMessage(entry) {
    const record = {
      id: randomUUID(),
      external_message_id: entry.external_message_id || null,
      seller_id: entry.seller_id || null,
      sender_phone: String(entry.sender_phone || ''),
      group_jid: entry.group_jid || null,
      direction: entry.direction || 'INBOUND',
      message_text: String(entry.message_text || ''),
      parsed_intent: entry.parsed_intent || null,
      order_id: entry.order_id || null,
      reply_text: entry.reply_text || null,
      status: entry.status || 'PROCESSADA',
      created_at: new Date().toISOString(),
    };
    tables.whatsapp_messages.push(record);
    return cloneRecord(record);
  }

  function listWhatsAppMessages({ limit = 80, seller_id } = {}) {
    const list = [];
    for (const m of tables.whatsapp_messages) {
      if (seller_id && m.seller_id !== String(seller_id)) continue;
      const seller = m.seller_id ? tables.whatsapp_sellers.get(m.seller_id) : null;
      const order = m.order_id ? tables.orders.get(m.order_id) : null;
      list.push({
        ...cloneRecord(m),
        seller_name: seller ? seller.name : null,
        order_number: order ? order.order_number : null,
      });
    }
    list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return list.slice(0, Math.max(1, Math.min(Number(limit) || 80, 300)));
  }

  function listAdminUsers() {
    return [...tables.admin_users.values()]
      .map(sanitizeAdminPublic)
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  }

  function findAdminByEmailNormalized(email, excludeId = null) {
    const target = String(email || '').trim().toLowerCase();
    for (const a of tables.admin_users.values()) {
      if (excludeId && a.id === excludeId) continue;
      if (a.email.toLowerCase() === target) return a;
    }
    return null;
  }

  /** Conta administradores ativos com perfil ADMIN (garante que a equipe nunca fique sem gestor). */
  function countActiveAdmins(excludeId = null) {
    let count = 0;
    for (const a of tables.admin_users.values()) {
      if (excludeId && a.id === excludeId) continue;
      if (a.is_active !== false && (a.role || 'ADMIN') === 'ADMIN') count += 1;
    }
    return count;
  }

  function isPermanentAdmin(record) {
    return PERMANENT_ADMIN_EMAILS.has(String(record?.email || '').toLowerCase());
  }

  function createAdminUser(data, actor = {}) {
    if (findAdminByEmailNormalized(data.email)) {
      throw new StoreError('Ja existe um administrador cadastrado com este e-mail.', 409, 'DUPLICATE_ADMIN_EMAIL');
    }
    const now = new Date().toISOString();
    const record = {
      id: randomUUID(),
      name: data.name,
      email: data.email.toLowerCase(),
      password_hash: hashPassword(data.password),
      role: data.role || 'OPERATOR',
      is_active: data.is_active !== false,
      last_login_at: null,
      password_changed_at: now,
      created_at: now,
      updated_at: now,
    };
    tables.admin_users.set(record.id, record);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'ADMIN_USER_CREATED',
      entityType: 'admin_users',
      entityId: record.id,
      metadata: { email: record.email, role: record.role },
      ipAddress: actor.ipAddress || null,
    });
    return sanitizeAdminPublic(record);
  }

  function updateAdminUser(id, data, actor = {}) {
    const key = String(id);
    const existing = tables.admin_users.get(key);
    if (!existing) {
      throw new StoreError('Administrador nao encontrado.', 404, 'ADMIN_NOT_FOUND');
    }
    if (data.email !== undefined && findAdminByEmailNormalized(data.email, key)) {
      throw new StoreError('Outro administrador ja utiliza este e-mail.', 409, 'DUPLICATE_ADMIN_EMAIL');
    }
    if (isPermanentAdmin(existing)) {
      if (data.is_active === false) {
        throw new StoreError('Este administrador e permanente e nao pode ser desativado.', 409, 'PERMANENT_ADMIN_PROTECTED');
      }
      if (data.role !== undefined && data.role !== 'ADMIN') {
        throw new StoreError('Este administrador e permanente e deve manter o perfil ADMIN.', 409, 'PERMANENT_ADMIN_PROTECTED');
      }
      if (data.email !== undefined && data.email.toLowerCase() !== existing.email.toLowerCase()) {
        throw new StoreError('O e-mail do administrador permanente nao pode ser alterado.', 409, 'PERMANENT_ADMIN_PROTECTED');
      }
    }
    if (data.is_active === false) {
      if (actor.adminId && actor.adminId === key) {
        throw new StoreError('Voce nao pode desativar a propria conta administrativa.', 409, 'CANNOT_DEACTIVATE_SELF');
      }
      if (countActiveAdmins(key) === 0) {
        throw new StoreError('O sistema precisa manter pelo menos um administrador ativo.', 409, 'LAST_ACTIVE_ADMIN');
      }
    }
    const demotesAdmin = data.role !== undefined && data.role !== 'ADMIN' && (existing.role || 'ADMIN') === 'ADMIN';
    if (demotesAdmin) {
      if (actor.adminId && actor.adminId === key) {
        throw new StoreError('Voce nao pode remover o proprio perfil ADMIN.', 409, 'CANNOT_DEMOTE_SELF');
      }
      if (countActiveAdmins(key) === 0) {
        throw new StoreError('O sistema precisa manter pelo menos um administrador ativo.', 409, 'LAST_ACTIVE_ADMIN');
      }
    }
    const nowIso = new Date().toISOString();
    const updated = {
      ...existing,
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.email !== undefined ? { email: data.email.toLowerCase() } : {}),
      ...(data.role !== undefined ? { role: data.role } : {}),
      ...(data.is_active !== undefined ? { is_active: Boolean(data.is_active) } : {}),
      ...(data.password ? { password_hash: hashPassword(data.password), password_changed_at: nowIso } : {}),
      updated_at: nowIso,
    };
    tables.admin_users.set(key, updated);
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'ADMIN_USER_UPDATED',
      entityType: 'admin_users',
      entityId: key,
      metadata: {
        email: updated.email,
        role: updated.role,
        is_active: updated.is_active,
        password_changed: Boolean(data.password),
      },
      ipAddress: actor.ipAddress || null,
    });
    return sanitizeAdminPublic(updated);
  }

  function deleteAdminUser(id, actor = {}) {
    const key = String(id);
    const existing = tables.admin_users.get(key);
    if (!existing) {
      throw new StoreError('Administrador nao encontrado.', 404, 'ADMIN_NOT_FOUND');
    }
    if (isPermanentAdmin(existing)) {
      throw new StoreError('Este administrador e permanente e nao pode ser excluido.', 409, 'PERMANENT_ADMIN_PROTECTED');
    }
    if (actor.adminId && actor.adminId === key) {
      throw new StoreError('Voce nao pode excluir a propria conta administrativa.', 409, 'CANNOT_DELETE_SELF');
    }
    if (countActiveAdmins(key) === 0) {
      throw new StoreError('O sistema precisa manter pelo menos um administrador ativo.', 409, 'LAST_ACTIVE_ADMIN');
    }
    tables.admin_users.delete(key);
    for (const [hash, t] of tables.admin_password_reset_tokens) {
      if (t.admin_user_id === key) tables.admin_password_reset_tokens.delete(hash);
    }
    recordAudit({
      adminUserId: actor.adminId || null,
      action: 'ADMIN_USER_DELETED',
      entityType: 'admin_users',
      entityId: key,
      metadata: { email: existing.email },
      ipAddress: actor.ipAddress || null,
    });
    return { deleted: true, id: key };
  }

  /* --- Snapshot para persistencia PostgreSQL (src/backend/db/pg-persistence.mjs) --- */

  /* --- Recuperacao de senha da equipe (admin_password_reset_tokens, migration 010) --- */

  function createAdminPasswordResetToken(email, { ttlMinutes = 30, ipAddress = null } = {}) {
    const admin = findAdminByEmailNormalized(email);
    if (!admin || admin.is_active === false) return null;
    const now = new Date();
    for (const t of tables.admin_password_reset_tokens.values()) {
      if (t.admin_user_id === admin.id && !t.used_at) t.used_at = now.toISOString();
    }
    const raw = randomBytes(32).toString('hex');
    const record = {
      id: randomUUID(),
      admin_user_id: admin.id,
      token_hash: hashToken(raw),
      expires_at: new Date(now.getTime() + ttlMinutes * 60 * 1000).toISOString(),
      used_at: null,
      created_at: now.toISOString(),
    };
    tables.admin_password_reset_tokens.set(record.token_hash, record);
    recordAudit({
      adminUserId: admin.id,
      action: 'ADMIN_PASSWORD_RESET_REQUESTED',
      entityType: 'admin_users',
      entityId: admin.id,
      metadata: {},
      ipAddress,
    });
    return { token: raw, expires_at: record.expires_at, admin: sanitizeAdminPublic(admin) };
  }

  function resetAdminPasswordWithToken(rawToken, newPassword, { ipAddress = null } = {}) {
    const record = tables.admin_password_reset_tokens.get(hashToken(rawToken));
    const nowIso = new Date().toISOString();
    if (!record || record.used_at || record.expires_at < nowIso) {
      throw new StoreError('Link de redefinicao invalido ou expirado.', 400, 'RESET_TOKEN_INVALID');
    }
    const admin = tables.admin_users.get(record.admin_user_id);
    if (!admin || admin.is_active === false) {
      throw new StoreError('Link de redefinicao invalido ou expirado.', 400, 'RESET_TOKEN_INVALID');
    }
    admin.password_hash = hashPassword(newPassword);
    admin.password_changed_at = nowIso;
    admin.updated_at = nowIso;
    record.used_at = nowIso;
    recordAudit({
      adminUserId: admin.id,
      action: 'ADMIN_PASSWORD_RESET_COMPLETED',
      entityType: 'admin_users',
      entityId: admin.id,
      metadata: {},
      ipAddress,
    });
    return sanitizeAdminPublic(admin);
  }

  function getDreReport({ from, to } = {}) {
    const entries = listFinancialEntries({ from, to }).filter((e) => e.status !== 'CANCELADO');
    const paidEntries = entries.filter((e) => e.status === 'PAGO');
    const ordersInRange = listOrders({ from, to }).filter((o) => o.status !== 'CANCELADO');

    let receitaBruta = 0;
    let descontos = 0;
    let cmv = 0;
    let custosFixos = 0;
    let despesasOperacionais = 0;
    let outrasEntradas = 0;
    let outrasSaidas = 0;
    let pendenteReceber = 0;
    let pendentePagar = 0;

    for (const o of ordersInRange) {
      descontos = roundMoney(descontos + Number(o.discount_amount || 0));
    }

    for (const e of entries) {
      const amt = Number(e.amount || 0);
      if (e.status === 'PENDENTE') {
        if (e.entry_type === 'ENTRADA') pendenteReceber = roundMoney(pendenteReceber + amt);
        else pendentePagar = roundMoney(pendentePagar + amt);
        continue;
      }
      if (e.entry_type === 'ENTRADA') {
        if (e.classification === 'FATURAMENTO') receitaBruta = roundMoney(receitaBruta + amt);
        else outrasEntradas = roundMoney(outrasEntradas + amt);
      } else {
        if (e.classification === 'CUSTO_VARIAVEL') cmv = roundMoney(cmv + amt);
        else if (e.classification === 'CUSTO_FIXO') custosFixos = roundMoney(custosFixos + amt);
        else if (e.classification === 'DESPESA_OPERACIONAL') despesasOperacionais = roundMoney(despesasOperacionais + amt);
        else outrasSaidas = roundMoney(outrasSaidas + amt);
      }
    }

    const receitaLiquida = roundMoney(receitaBruta);
    const lucroBruto = roundMoney(receitaLiquida - cmv);
    const totalDespesasFixas = roundMoney(custosFixos + despesasOperacionais + outrasSaidas);
    const resultadoLiquido = roundMoney(lucroBruto + outrasEntradas - totalDespesasFixas);
    const margemBrutaPct = receitaLiquida > 0 ? roundMoney((lucroBruto / receitaLiquida) * 100) : 0;
    const margemLiquidaPct = receitaLiquida > 0 ? roundMoney((resultadoLiquido / receitaLiquida) * 100) : 0;

    // Ranking de produtos no periodo
    const orderIdSet = new Set(ordersInRange.map((o) => o.id));
    const statsByProduct = new Map();
    for (const oi of tables.order_items.values()) {
      if (!orderIdSet.has(oi.order_id)) continue;
      const cur = statsByProduct.get(oi.product_id) || {
        product_id: oi.product_id,
        name: oi.product_name || 'Produto',
        qty: 0,
        revenue: 0,
        cost: 0,
      };
      cur.qty = roundQty(cur.qty + Number(oi.quantity || 0));
      cur.revenue = roundMoney(cur.revenue + Number(oi.line_total || 0));
      cur.cost = roundMoney(cur.cost + Number(oi.unit_cost || 0) * Number(oi.quantity || 0));
      statsByProduct.set(oi.product_id, cur);
    }

    const productRanking = [...statsByProduct.values()].map((p) => ({
      ...p,
      profit: roundMoney(p.revenue - p.cost),
      margin_pct: p.revenue > 0 ? roundMoney(((p.revenue - p.cost) / p.revenue) * 100) : 0,
    }));

    const topByRevenue = [...productRanking].sort((a, b) => b.revenue - a.revenue).slice(0, 8);
    const topByProfit = [...productRanking].sort((a, b) => b.profit - a.profit).slice(0, 8);
    const staleProducts = [...tables.products.values()]
      .filter((p) => p.is_active !== false && !statsByProduct.has(p.id))
      .map((p) => ({
        product_id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        stock_qty: roundQty(p.stock_qty),
        sale_price: roundMoney(p.sale_price),
      }))
      .slice(0, 12);

    return {
      period: { from: from || null, to: to || null },
      dre: {
        receitaBruta,
        descontos,
        receitaLiquida,
        cmv,
        lucroBruto,
        margemBrutaPct,
        custosFixos,
        despesasOperacionais,
        outrasEntradas,
        outrasSaidas,
        resultadoLiquido,
        margemLiquidaPct,
        pendenteReceber,
        pendentePagar,
        totalLancamentosPagos: paidEntries.length,
        totalPedidos: ordersInRange.length,
      },
      ranking: {
        topByRevenue,
        topByProfit,
        staleProducts,
      },
    };
  }

  function getCustomerSummary(customerId) {
    const key = String(customerId || '');
    const customer = tables.customers.get(key);
    if (!customer) {
      throw new StoreError('Cliente nao encontrado.', 404, 'CUSTOMER_NOT_FOUND');
    }
    const orders = listOrders({ customer_id: key });
    const validOrders = orders.filter((o) => o.status !== 'CANCELADO');
    let totalSpent = 0;
    let pendingAmount = 0;
    for (const o of validOrders) {
      if (o.status === 'PAGO') totalSpent = roundMoney(totalSpent + Number(o.total_amount || 0));
      else if (o.status === 'PENDENTE') pendingAmount = roundMoney(pendingAmount + Number(o.total_amount || 0));
    }
    const paidCount = validOrders.filter((o) => o.status === 'PAGO').length;
    return {
      customer: cloneRecord(customer),
      stats: {
        orderCount: validOrders.length,
        paidCount,
        totalSpent,
        avgTicket: paidCount > 0 ? roundMoney(totalSpent / paidCount) : 0,
        pendingAmount,
        lastOrderAt: validOrders[0]?.occurred_at || validOrders[0]?.created_at || null,
      },
      orders,
    };
  }

  const SNAPSHOT_KEYS = {
    password_reset_tokens: (r) => r.token_hash,
    admin_password_reset_tokens: (r) => r.token_hash,
    payment_webhook_events: (r) => `${r.provider}:${r.external_event_id}`,
    store_orders: (r) => r.order_id,
  };

  function exportSnapshot() {
    const snapshot = {};
    for (const [name, table] of Object.entries(tables)) {
      snapshot[name] = Array.isArray(table) ? table.map(cloneRecord) : [...table.values()].map(cloneRecord);
    }
    return snapshot;
  }

  /**
   * Substitui o conteudo das tabelas informadas (tabelas ausentes permanecem intactas).
   */
  function importSnapshot(snapshot) {
    for (const [name, rows] of Object.entries(snapshot || {})) {
      if (!(name in tables) || !Array.isArray(rows)) continue;
      if (Array.isArray(tables[name])) {
        tables[name] = rows.map(cloneRecord);
      } else {
        const keyOf = SNAPSHOT_KEYS[name] || ((r) => r.id);
        tables[name] = new Map(rows.map((r) => [keyOf(r), cloneRecord(r)]));
      }
    }
    let maxSeq = orderSequence;
    for (const order of tables.orders.values()) {
      const match = /-(\d+)$/.exec(String(order.order_number || ''));
      if (match) maxSeq = Math.max(maxSeq, Number(match[1]));
    }
    orderSequence = maxSeq;
  }

  return {
    mode: 'migrations-only-memory-adapter',
    exportSnapshot,
    importSnapshot,
    sqlQueries: SQL_QUERIES,
    authenticateAdmin,
    getAdminById,
    listAdminUsers,
    createAdminUser,
    updateAdminUser,
    deleteAdminUser,
    listCustomers,
    getCustomerById,
    createCustomer,
    updateCustomer,
    deleteCustomer,
    listProducts,
    getProductById,
    createProduct,
    updateProduct,
    deleteProduct,
    listCatalogs,
    getCatalogById,
    createCatalog,
    updateCatalog,
    deleteCatalog,
    getPublicCatalogs,
    getPublicCatalogBySlug,
    getCatalogExportData,
    listFinancialEntries,
    getFinancialEntryById,
    createFinancialEntry,
    updateFinancialEntry,
    deleteFinancialEntry,
    listOrders,
    createOrder,
    getDashboard,
    getDreReport,
    getCustomerSummary,
    getTodayOverview,
    registerCustomerAccount,
    authenticateCustomer,
    getCustomerAccount,
    createStoreOrder,
    listStoreOrdersForAccount,
    getStoreOrderForAccount,
    payStoreOrder,
    confirmStorePaymentManually,
    cancelOrder,
    listStoreOrdersAdmin,
    getStoreOrderAdmin,
    getStoreOrderContact,
    updateStoreOrderStatus,
    expireUnpaidOrders,
    createPasswordResetToken,
    resetPasswordWithToken,
    createAdminPasswordResetToken,
    resetAdminPasswordWithToken,
    recordConsent,
    exportCustomerData,
    deleteCustomerAccount,
    recordProviderPayment,
    enqueueNotification,
    markNotification,
    listNotifications,
    recordStockMovement,
    listStockMovements,
    getStockOverview,
    listWhatsAppSellers,
    getWhatsAppSellerById,
    findWhatsAppSellerByPhone,
    createWhatsAppSeller,
    updateWhatsAppSeller,
    deleteWhatsAppSeller,
    hasWhatsAppExternalMessage,
    recordWhatsAppMessage,
    listWhatsAppMessages,
    getAuditLogs: () => cloneRecord(tables.audit_logs),
  };
}
