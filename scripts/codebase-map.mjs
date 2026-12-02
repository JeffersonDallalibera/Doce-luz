#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { estimateTokens } from './token-budget.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function walkSorted(dir, collector = []) {
  if (!fs.existsSync(dir)) return collector;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSorted(full, collector);
    } else if (entry.isFile()) {
      collector.push(full);
    }
  }
  return collector;
}

function extractExports(content) {
  const names = new Set();
  const patterns = [
    /export\s+(?:async\s+)?function\s+([A-Za-z0-9_$]+)/g,
    /export\s+(?:const|let|var|class)\s+([A-Za-z0-9_$]+)/g,
  ];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(content)) !== null) {
      names.add(match[1]);
    }
  }
  return [...names];
}

export function generateCodebaseMap(rootDir = ROOT_DIR) {
  const lines = [
    '# Mapa Vivo do Codebase — Doce Luz',
    '',
    'Gerado automaticamente por `npm run ai:map` (`scripts/codebase-map.mjs`). Leia este arquivo antes de explorar multiplas pastas.',
    '',
  ];

  // 1. Codigo fonte (src/)
  lines.push('## 1. Codigo Fonte (`src/`)');
  const srcFiles = walkSorted(path.join(rootDir, 'src'));
  for (const full of srcFiles) {
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    const content = fs.readFileSync(full, 'utf8');
    const lineCount = content.split(/\r?\n/).length;
    const tokens = estimateTokens(content);
    const exportsList = rel.endsWith('.mjs') || rel.endsWith('.js') ? extractExports(content) : [];
    const expStr = exportsList.length > 0 ? ` | exports: \`${exportsList.slice(0, 8).join(', ')}${exportsList.length > 8 ? ', ...' : ''}\`` : '';
    lines.push(`- \`${rel}\` (${lineCount}L, ~${tokens}t)${expStr}`);
  }
  lines.push('');

  // 2. Migrations (database/migrations/)
  lines.push('## 2. Migrations SQL (`database/migrations/`)');
  const migFiles = walkSorted(path.join(rootDir, 'database', 'migrations'));
  for (const full of migFiles) {
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    const content = fs.readFileSync(full, 'utf8');
    const tables = [...content.matchAll(/CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s+([a-z0-9_]+)/gi)].map((m) => m[1]);
    const views = [...content.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+([a-z0-9_]+)/gi)].map((m) => m[1]);
    const meta = [];
    if (tables.length > 0) meta.push(`tables: ${tables.join(', ')}`);
    if (views.length > 0) meta.push(`views: ${views.join(', ')}`);
    lines.push(`- \`${rel}\`${meta.length > 0 ? ` (${meta.join(' | ')})` : ''}`);
  }
  lines.push('');

  // 3. Testes e Scripts
  lines.push('## 3. Suites de Teste (`tests/`) e Scripts (`scripts/`)');
  for (const dir of ['tests', 'scripts']) {
    for (const full of walkSorted(path.join(rootDir, dir))) {
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      const content = fs.readFileSync(full, 'utf8');
      lines.push(`- \`${rel}\` (${content.split(/\r?\n/).length}L, ~${estimateTokens(content)}t)`);
    }
  }
  lines.push('');

  // 4. Comandos npm
  const pkgPath = path.join(rootDir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    lines.push('## 4. Comandos `package.json`');
    for (const [key, cmd] of Object.entries(pkg.scripts || {})) {
      lines.push(`- \`npm run ${key}\`: \`${cmd}\``);
    }
    lines.push('');
  }

  const markdown = lines.join('\n');
  const outPath = path.join(rootDir, 'docs', 'CODEBASE_MAP.md');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, markdown, 'utf8');

  return {
    outPath,
    lines: lines.length,
    tokens: estimateTokens(markdown),
  };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const result = generateCodebaseMap(ROOT_DIR);
  console.log(`[SUCESSO] Mapa gerado em docs/CODEBASE_MAP.md (${result.lines} linhas | ~${result.tokens} tokens).`);
}
