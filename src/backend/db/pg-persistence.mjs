/**
 * Persistencia PostgreSQL (write-through) para o repositorio Doce Luz.
 *
 * Estrategia:
 *  - Na inicializacao, carrega todas as tabelas das migrations para o repositorio em memoria.
 *  - Apos cada requisicao de escrita, calcula o diff (linhas novas, alteradas e removidas)
 *    e grava tudo em UMA transacao, respeitando a ordem das chaves estrangeiras.
 *  - As regras de negocio continuam centralizadas em store.mjs (mesmo comportamento testado).
 *
 * Adequado para uma instancia unica do servidor (cenario da Doce Luz). Para varias instancias
 * simultaneas seria necessario um adaptador SQL por consulta.
 */

const TABLE_ORDER = [
  'admin_users',
  'customers',
  'products',
  'catalogs',
  'catalog_items',
  'orders',
  'order_items',
  'financial_entries',
  'customer_accounts',
  'store_orders',
  'payments',
  'notification_outbox',
  'order_status_history',
  'password_reset_tokens',
  'admin_password_reset_tokens',
  'lgpd_consents',
  'payment_webhook_events',
  'stock_movements',
  'whatsapp_sellers',
  'whatsapp_messages',
  'audit_logs',
];

const PG_TYPE = { DATE: 1082, NUMERIC: 1700, TIMESTAMPTZ: 1184, TIMESTAMP: 1114, INT8: 20 };

function quoteIdent(name) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
    throw new Error(`Identificador SQL invalido: ${name}`);
  }
  return `"${name}"`;
}

function rowSignature(row) {
  return JSON.stringify(row);
}

/**
 * @param {{ connectionString: string, store: object, ssl?: boolean|object, logger?: { log: Function, error?: Function }, pgModule?: object }} options
 */
export async function createPgPersistence({ connectionString, store, ssl, logger = console, pgModule }) {
  if (!connectionString) {
    throw new Error('DATABASE_URL nao informado.');
  }
  if (typeof store.exportSnapshot !== 'function' || typeof store.importSnapshot !== 'function') {
    throw new Error('O repositorio informado nao suporta snapshot.');
  }

  const pg = pgModule || (await import('pg')).default;
  const parsers = {
    [PG_TYPE.DATE]: (v) => v,
    [PG_TYPE.NUMERIC]: (v) => (v === null ? null : Number(v)),
    [PG_TYPE.INT8]: (v) => (v === null ? null : Number(v)),
    [PG_TYPE.TIMESTAMPTZ]: (v) => (v === null ? null : new Date(v).toISOString()),
    [PG_TYPE.TIMESTAMP]: (v) => (v === null ? null : new Date(`${v}Z`).toISOString()),
  };
  const pool = new pg.Pool({
    connectionString,
    ssl,
    max: 5,
    types: {
      getTypeParser(oid, format) {
        return parsers[oid] || pg.types.getTypeParser(oid, format);
      },
    },
  });
  pool.on('connect', (client) => {
    client.query('SET search_path TO public').catch(() => {});
  });

  const columnsByTable = new Map();
  const jsonColumns = new Map();
  const { rows: columnRows } = await pool.query(
    `SELECT table_name, column_name, data_type
       FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = ANY($1)
      ORDER BY ordinal_position`,
    [TABLE_ORDER]
  );
  for (const c of columnRows) {
    if (!columnsByTable.has(c.table_name)) {
      columnsByTable.set(c.table_name, []);
      jsonColumns.set(c.table_name, new Set());
    }
    columnsByTable.get(c.table_name).push(c.column_name);
    if (c.data_type === 'jsonb' || c.data_type === 'json') {
      jsonColumns.get(c.table_name).add(c.column_name);
    }
  }
  const missing = TABLE_ORDER.filter((t) => !columnsByTable.has(t));
  if (missing.length > 0) {
    await pool.end();
    throw new Error(
      `Tabelas ausentes no banco: ${missing.join(', ')}. Execute "npm run db:migrate" antes de iniciar.`
    );
  }

  /** @type {Map<string, Map<string, string>>} */
  let persisted = new Map();

  function pickColumns(table, row) {
    const out = {};
    for (const col of columnsByTable.get(table)) {
      if (row[col] !== undefined) out[col] = row[col];
    }
    return out;
  }

  function buildState(snapshot) {
    const state = new Map();
    for (const table of TABLE_ORDER) {
      const rows = new Map();
      for (const row of snapshot[table] || []) {
        const picked = pickColumns(table, row);
        rows.set(picked.id, { row: picked, sig: rowSignature(picked) });
      }
      state.set(table, rows);
    }
    return state;
  }

  async function load() {
    const { rows } = await pool.query('SELECT COUNT(*)::int AS total FROM admin_users');
    if (rows[0].total === 0) {
      logger.log('[INFO] Banco vazio: gravando dados iniciais do repositorio.');
      persisted = new Map(TABLE_ORDER.map((t) => [t, new Map()]));
      await flush();
      return { loaded: false };
    }
    const snapshot = {};
    for (const table of TABLE_ORDER) {
      const result = await pool.query(`SELECT * FROM ${quoteIdent(table)}`);
      snapshot[table] = result.rows.map((r) => {
        if (table === 'orders' && !r.competence_date && r.occurred_at) {
          return { ...r, competence_date: String(r.occurred_at).slice(0, 10) };
        }
        return r;
      });
    }
    store.importSnapshot(snapshot);
    persisted = new Map(
      [...buildState(store.exportSnapshot()).entries()].map(([t, rowsMap]) => [
        t,
        new Map([...rowsMap.entries()].map(([id, v]) => [id, v.sig])),
      ])
    );
    const total = TABLE_ORDER.reduce((acc, t) => acc + snapshot[t].length, 0);
    logger.log(`[OK] PostgreSQL carregado: ${total} registros em ${TABLE_ORDER.length} tabelas.`);
    return { loaded: true, total };
  }

  async function writeDiff() {
    const current = buildState(store.exportSnapshot());
    const upserts = [];
    const deletes = [];
    for (const table of TABLE_ORDER) {
      const before = persisted.get(table) || new Map();
      const now = current.get(table);
      for (const [id, { row, sig }] of now.entries()) {
        if (before.get(id) !== sig) upserts.push({ table, row });
      }
      for (const id of before.keys()) {
        if (!now.has(id)) deletes.push({ table, id });
      }
    }
    if (upserts.length === 0 && deletes.length === 0) return 0;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const { table, row } of upserts) {
        const cols = Object.keys(row);
        const json = jsonColumns.get(table);
        const values = cols.map((c) =>
          json.has(c) && row[c] !== null && typeof row[c] === 'object' ? JSON.stringify(row[c]) : row[c]
        );
        const updates = cols.filter((c) => c !== 'id').map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`);
        await client.query(
          `INSERT INTO ${quoteIdent(table)} (${cols.map(quoteIdent).join(', ')})
           VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})
           ON CONFLICT (id) DO ${updates.length ? `UPDATE SET ${updates.join(', ')}` : 'NOTHING'}`,
          values
        );
      }
      for (const { table, id } of deletes.reverse()) {
        await client.query(`DELETE FROM ${quoteIdent(table)} WHERE id = $1`, [id]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    persisted = new Map(
      [...current.entries()].map(([t, rowsMap]) => [
        t,
        new Map([...rowsMap.entries()].map(([id, v]) => [id, v.sig])),
      ])
    );
    return upserts.length + deletes.length;
  }

  let chain = Promise.resolve();
  function flush() {
    const next = chain.then(writeDiff);
    chain = next.catch((err) => {
      (logger.error || logger.log)(`[ERRO] Falha ao gravar no PostgreSQL (nova tentativa na proxima escrita): ${err?.message || err}`);
    });
    return next;
  }

  async function ping() {
    await pool.query('SELECT 1');
    return true;
  }

  async function close() {
    await chain;
    await pool.end();
  }

  return { load, flush, ping, close, tables: TABLE_ORDER };
}
