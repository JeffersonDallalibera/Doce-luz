import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATABASE_DIR = path.join(ROOT_DIR, 'database');
const MIGRATIONS_DIR = path.join(DATABASE_DIR, 'migrations');
const README_PATH = path.join(DATABASE_DIR, 'README.md');

const EXPECTED_MIGRATIONS = [
  '001_create_users_and_sessions.sql',
  '002_create_customers.sql',
  '003_create_products.sql',
  '004_create_catalogs.sql',
  '005_create_orders_and_financial_entries.sql',
  '006_create_indexes_and_views.sql',
  '007_create_store_accounts_payments_notifications.sql',
  '008_create_store_lifecycle_lgpd_webhooks.sql',
  '009_create_dynamic_stock_and_whatsapp.sql',
  '010_create_admin_access_and_password_reset.sql'
];

const EXPECTED_TABLES = [
  'admin_users',
  'audit_logs',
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
  'lgpd_consents',
  'payment_webhook_events',
  'stock_movements',
  'whatsapp_sellers',
  'whatsapp_messages',
  'admin_password_reset_tokens'
];

const EXPECTED_VIEWS = [
  'vw_financial_summary_monthly',
  'vw_product_profitability'
];

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;
const FORBIDDEN_DB_EXTENSIONS = new Set([
  '.db',
  '.sqlite',
  '.sqlite3',
  '.db-shm',
  '.db-wal'
]);

function walkProjectFiles(dirPath, collected = []) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkProjectFiles(fullPath, collected);
    } else {
      collected.push(fullPath);
    }
  }
  return collected;
}

function stripSqlCommentsAndStrings(sql) {
  let result = '';
  let inSingleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        result += '\n';
      }
      continue;
    }

    if (inSingleQuote) {
      if (ch === "'" && next === "'") {
        i += 1;
        continue;
      }
      if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }

    result += ch;
  }

  return result;
}

function extractUpSection(rawSql) {
  const upIndex = rawSql.indexOf('-- [UP]');
  const downIndex = rawSql.indexOf('-- [DOWN]');
  assert.ok(upIndex !== -1, '[ERRO] Marcador -- [UP] ausente');
  assert.ok(downIndex !== -1, '[ERRO] Marcador -- [DOWN] ausente');
  assert.ok(upIndex < downIndex, '[ERRO] Secao -- [UP] deve preceder -- [DOWN]');
  return {
    upRaw: rawSql.slice(upIndex, downIndex),
    downRaw: rawSql.slice(downIndex)
  };
}

describe('[DBA] Suite de Validacao Estrutural das Migrations PostgreSQL 15+', () => {
  it('[OK] deve manter regime estrito migrations-only sem arquivos .db ou .sqlite', () => {
    assert.ok(fs.existsSync(MIGRATIONS_DIR), '[ERRO] Diretorio database/migrations nao encontrado');
    assert.ok(fs.existsSync(README_PATH), '[ERRO] Arquivo database/README.md nao encontrado');

    const allFiles = walkProjectFiles(ROOT_DIR);
    const forbiddenFiles = allFiles.filter((filePath) =>
      FORBIDDEN_DB_EXTENSIONS.has(path.extname(filePath).toLowerCase())
    );

    assert.deepEqual(
      forbiddenFiles,
      [],
      `[ERRO] Arquivos de banco fisico proibidos encontrados: ${forbiddenFiles.join(', ')}`
    );
  });

  it('[OK] deve possuir exatamente as 8 migrations numeradas sequencialmente de 001 a 008', () => {
    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((name) => name.endsWith('.sql'))
      .sort();

    assert.deepEqual(files, EXPECTED_MIGRATIONS);

    files.forEach((filename, idx) => {
      const expectedPrefix = String(idx + 1).padStart(3, '0') + '_';
      assert.ok(
        filename.startsWith(expectedPrefix),
        `[ERRO] Numeracao fora de sequencia em ${filename}`
      );
    });
  });

  it('[OK] deve conter cabecalho, -- [UP], BEGIN;, COMMIT; e -- [DOWN] comentado em cada migration', () => {
    for (const filename of EXPECTED_MIGRATIONS) {
      const content = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
      assert.match(content, /^--\s*={10,}/, `[ERRO] Cabecalho ausente em ${filename}`);
      assert.match(content, /--\s*Migration:\s*\d{3}_/, `[ERRO] Metadado Migration ausente em ${filename}`);

      const { upRaw, downRaw } = extractUpSection(content);
      const cleanUp = stripSqlCommentsAndStrings(upRaw).trim();

      assert.match(cleanUp, /^BEGIN\s*;/, `[ERRO] Secao UP de ${filename} deve iniciar com BEGIN;`);
      assert.match(cleanUp, /COMMIT\s*;\s*$/, `[ERRO] Secao UP de ${filename} deve encerrar com COMMIT;`);
      assert.match(
        downRaw,
        /--\s*DROP\s+(TABLE|VIEW|INDEX)\s+IF\s+EXISTS/i,
        `[ERRO] Secao DOWN de ${filename} deve documentar comandos -- DROP ... IF EXISTS`
      );

      const uncommentedDown = stripSqlCommentsAndStrings(downRaw).trim();
      assert.equal(
        uncommentedDown,
        '',
        `[ERRO] Secao DOWN de ${filename} deve estar 100% comentada`
      );
    }
  });

  it('[OK] deve possuir parenteses balanceados e instrucoes DDL terminadas por ponto-e-virgula', () => {
    for (const filename of EXPECTED_MIGRATIONS) {
      const content = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
      const { upRaw } = extractUpSection(content);
      const cleanUp = stripSqlCommentsAndStrings(upRaw);

      let depth = 0;
      for (const ch of cleanUp) {
        if (ch === '(') depth += 1;
        if (ch === ')') depth -= 1;
        assert.ok(depth >= 0, `[ERRO] Parentese fechado sem abertura em ${filename}`);
      }
      assert.equal(depth, 0, `[ERRO] Parenteses desbalanceados em ${filename}`);

      const statements = cleanUp
        .split(';')
        .map((stmt) => stmt.trim())
        .filter((stmt) => stmt.length > 0);

      assert.ok(statements.length >= 3, `[ERRO] Quantidade insuficiente de instrucoes SQL em ${filename}`);
      assert.equal(statements[0].toUpperCase(), 'BEGIN');
      assert.equal(statements[statements.length - 1].toUpperCase(), 'COMMIT');

      for (const stmt of statements.slice(1, -1)) {
        assert.match(
          stmt,
          /^(CREATE\s+(TABLE|INDEX|UNIQUE\s+INDEX|OR\s+REPLACE\s+VIEW)\b|ALTER\s+TABLE\s+[a-z_]+\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\b)/i,
          `[ERRO] Instrucao DDL inesperada ou sem ponto-e-virgula em ${filename}: ${stmt}`
        );
      }
    }
  });

  it('[OK] deve declarar todas as tabelas, FKs, UNIQUE e CHECK constraints do modelo Doce Luz', () => {
    const combinedSql = EXPECTED_MIGRATIONS.map((filename) =>
      fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8')
    ).join('\n');

    for (const tableName of EXPECTED_TABLES) {
      const tableRegex = new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${tableName}\\s*\\(`, 'i');
      assert.match(combinedSql, tableRegex, `[ERRO] Tabela obrigatoria ausente: ${tableName}`);
    }

    // Validacao de FKs essenciais
    assert.match(combinedSql, /REFERENCES\s+admin_users\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i);
    assert.match(combinedSql, /REFERENCES\s+catalogs\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    assert.match(combinedSql, /REFERENCES\s+products\(id\)\s+ON\s+DELETE\s+RESTRICT/i);
    assert.match(combinedSql, /REFERENCES\s+customers\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i);
    assert.match(combinedSql, /REFERENCES\s+orders\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    assert.match(combinedSql, /REFERENCES\s+orders\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i);

    // Validacao de unicidade em catalog_items e produtos
    assert.match(combinedSql, /sku\s+VARCHAR\(\d+\)\s+NOT\s+NULL\s+UNIQUE/i);
    assert.match(combinedSql, /UNIQUE\s*\(\s*catalog_id\s*,\s*product_id\s*\)/i);

    // Validacao de tipos monetarios e checks >= 0 / > 0
    assert.match(combinedSql, /cost_price\s+NUMERIC\(12,2\)[^,\n]*CHECK\s*\(\s*cost_price\s*>=\s*0\s*\)/i);
    assert.match(combinedSql, /sale_price\s+NUMERIC\(12,2\)[^,\n]*CHECK\s*\(\s*sale_price\s*>=\s*0\s*\)/i);
    assert.match(combinedSql, /stock_qty\s+NUMERIC\(12,3\)[^,\n]*CHECK\s*\(\s*stock_qty\s*>=\s*0\s*\)/i);
    assert.match(combinedSql, /min_stock_qty\s+NUMERIC\(12,3\)[^,\n]*CHECK\s*\(\s*min_stock_qty\s*>=\s*0\s*\)/i);
    assert.match(combinedSql, /amount\s+NUMERIC\(12,2\)\s+NOT\s+NULL\s+CHECK\s*\(\s*amount\s*>\s*0\s*\)/i);

    // Validacao dos dominios financeiros obrigatorios
    for (const token of [
      'ENTRADA',
      'SAIDA',
      'FATURAMENTO',
      'CUSTO_VARIAVEL',
      'CUSTO_FIXO',
      'DESPESA_OPERACIONAL',
      'APORTE',
      'OUTROS',
      'PAGO',
      'PENDENTE',
      'CANCELADO'
    ]) {
      assert.ok(
        combinedSql.includes(`'${token}'`),
        `[ERRO] Dominio financeiro obrigatorio ausente nas constraints: ${token}`
      );
    }
  });

  it('[OK] deve declarar os indices de performance e as views analiticas obrigatorias', () => {
    const sql006 = fs.readFileSync(
      path.join(MIGRATIONS_DIR, '006_create_indexes_and_views.sql'),
      'utf8'
    );

    for (const viewName of EXPECTED_VIEWS) {
      const viewRegex = new RegExp(`CREATE\\s+OR\\s+REPLACE\\s+VIEW\\s+${viewName}\\s+AS`, 'i');
      assert.match(sql006, viewRegex, `[ERRO] View analitica ausente: ${viewName}`);
    }

    for (const indexName of [
      'idx_financial_entries_competence',
      'idx_financial_entries_type_status',
      'idx_products_category_active',
      'idx_customers_name',
      'idx_catalogs_slug_published'
    ]) {
      assert.ok(sql006.includes(indexName), `[ERRO] Indice esperado ausente: ${indexName}`);
    }

    for (const metricCol of [
      'faturamento_total',
      'custos_totais',
      'entradas_pagas',
      'saidas_pagas',
      'saldo_liquido',
      'entradas_pendentes',
      'saidas_pendentes',
      'unit_margin_amount',
      'unit_margin_pct',
      'is_low_stock'
    ]) {
      assert.ok(sql006.includes(metricCol), `[ERRO] Coluna analitica esperada ausente: ${metricCol}`);
    }
  });

  it('[OK] deve modelar a Loja Online com contas de clientes, pagamentos e fila de e-mails', () => {
    const sql007 = fs.readFileSync(
      path.join(MIGRATIONS_DIR, '007_create_store_accounts_payments_notifications.sql'),
      'utf8'
    );

    assert.match(sql007, /customer_id\s+UUID\s+NOT\s+NULL\s+UNIQUE\s+REFERENCES\s+customers\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    assert.match(sql007, /email\s+VARCHAR\(\d+\)\s+NOT\s+NULL\s+UNIQUE/i);
    assert.match(sql007, /password_hash\s+VARCHAR\(\d+\)\s+NOT\s+NULL/i);
    assert.match(sql007, /order_id\s+UUID\s+NOT\s+NULL\s+UNIQUE\s+REFERENCES\s+orders\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    assert.match(sql007, /REFERENCES\s+customer_accounts\(id\)\s+ON\s+DELETE\s+SET\s+NULL/i);
    for (const token of ['APROVADO', 'RECUSADO', 'SIMULADO', 'LOJA_ONLINE', 'RETIRADA', 'ENTREGA', 'ENVIADO']) {
      assert.ok(sql007.includes(`'${token}'`), `[ERRO] Dominio da loja ausente: ${token}`);
    }
    for (const indexName of [
      'idx_store_orders_account',
      'idx_payments_order_status',
      'uq_payments_provider_ref',
      'idx_notification_outbox_status'
    ]) {
      assert.ok(sql007.includes(indexName), `[ERRO] Indice esperado ausente: ${indexName}`);
    }
  });

  it('[OK] deve modelar historico de status, reset de senha, consentimento LGPD e webhooks', () => {
    const sql008 = fs.readFileSync(
      path.join(MIGRATIONS_DIR, '008_create_store_lifecycle_lgpd_webhooks.sql'),
      'utf8'
    );
    assert.match(sql008, /token_hash\s+CHAR\(64\)\s+NOT\s+NULL\s+UNIQUE/i);
    assert.match(sql008, /UNIQUE\(provider,\s*external_event_id\)/i);
    for (const token of ['RECEBIDO', 'EM_PREPARO', 'ENTREGUE', 'TERMOS_E_PRIVACIDADE', 'EXCLUSAO_DE_DADOS']) {
      assert.ok(sql008.includes(`'${token}'`), `[ERRO] Dominio ausente na 008: ${token}`);
    }
  });

  it('[OK] deve modelar estoque dinamico (stock_movements, vw_stock_dynamic_status) e WhatsApp vendedores', () => {
    const sql009 = fs.readFileSync(
      path.join(MIGRATIONS_DIR, '009_create_dynamic_stock_and_whatsapp.sql'),
      'utf8'
    );
    assert.match(sql009, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+stock_movements\b/i);
    assert.match(sql009, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+whatsapp_sellers\b/i);
    assert.match(sql009, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+whatsapp_messages\b/i);
    assert.match(sql009, /CREATE\s+OR\s+REPLACE\s+VIEW\s+vw_stock_dynamic_status\s+AS/i);
    for (const token of ['ENTRADA_PRODUCAO', 'SAIDA_VENDA', 'WHATSAPP', 'ESTORNO_CANCELAMENTO']) {
      assert.ok(sql009.includes(`'${token}'`), `[ERRO] Dominio 009 ausente: ${token}`);
    }
  });

  it('[OK] nao deve conter emojis em nenhum artefato do dominio DBA', () => {    const dbaFiles = [
      ...EXPECTED_MIGRATIONS.map((f) => path.join(MIGRATIONS_DIR, f)),
      README_PATH,
      __filename
    ];

    for (const filePath of dbaFiles) {
      const text = fs.readFileSync(filePath, 'utf8');
      assert.equal(
        EMOJI_REGEX.test(text),
        false,
        `[ERRO] Emoji proibido detectado no arquivo ${path.relative(ROOT_DIR, filePath)}`
      );
    }
  });
});

describe('[DBA] Migration 010 - controle de acesso e recuperacao de senha administrativa', () => {
  it('[OK] cria admin_password_reset_tokens com hash unico, FK em cascata e password_changed_at', () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, '010_create_admin_access_and_password_reset.sql'), 'utf8');
    assert.match(sql, /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+password_changed_at\s+TIMESTAMPTZ/i);
    assert.match(sql, /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+admin_password_reset_tokens/i);
    assert.match(sql, /admin_user_id\s+UUID\s+NOT\s+NULL\s+REFERENCES\s+admin_users\(id\)\s+ON\s+DELETE\s+CASCADE/i);
    assert.match(sql, /token_hash\s+CHAR\(64\)\s+NOT\s+NULL\s+UNIQUE/i);
    assert.match(sql, /-- DROP TABLE IF EXISTS admin_password_reset_tokens;/);
  });
});
