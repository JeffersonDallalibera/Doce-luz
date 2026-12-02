/**
 * Executa as migrations SQL de database/migrations/ em ordem, uma unica vez cada.
 * Uso: DATABASE_URL=postgres://... npm run db:migrate
 *      npm run db:migrate -- --status   (apenas lista o que ja foi aplicado)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'database', 'migrations');
const ENV_PATH = path.join(ROOT_DIR, '.env');

if (fs.existsSync(ENV_PATH) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(ENV_PATH);
}

/** Retorna apenas a secao [UP] da migration (a secao [DOWN] e comentada). */
export function extractUpSection(sql) {
  const downIndex = sql.indexOf('-- [DOWN]');
  return downIndex >= 0 ? sql.slice(0, downIndex) : sql;
}

export function listMigrationFiles(dir = MIGRATIONS_DIR) {
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f))
    .sort();
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('[ERRO] Defina DATABASE_URL (ex.: postgres://usuario:senha@host:5432/doceluz).');
    process.exit(1);
  }
  const statusOnly = process.argv.includes('--status');
  const { default: pg } = await import('pg');
  const client = new pg.Client({
    connectionString,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  });
  await client.connect();

  try {
    await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename VARCHAR(160) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const { rows } = await client.query('SELECT filename FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.filename));
    const files = listMigrationFiles();

    if (statusOnly) {
      for (const file of files) {
        console.log(`${applied.has(file) ? '[OK]  ' : '[PEND]'} ${file}`);
      }
      return;
    }

    let count = 0;
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = extractUpSection(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
      console.log(`[INFO] Aplicando ${file}...`);
      // Cada migration ja contem BEGIN/COMMIT; o registro e feito logo apos o COMMIT
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
      count += 1;
    }
    console.log(count > 0 ? `[SUCESSO] ${count} migration(s) aplicada(s).` : '[OK] Banco ja esta atualizado.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(`[ERRO] Falha ao aplicar migrations: ${err?.message || err}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
