#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.claude/tmp']);
const HEAVY_FILE_TOKEN_WARN = 3000;
const STARTUP_BUDGET_WARN = 4000;

export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 4);
}

function walkFiles(dir, collector = []) {
  if (!fs.existsSync(dir)) return collector;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT_DIR, full).replace(/\\/g, '/');
    if (IGNORED_DIRS.has(entry.name) || IGNORED_DIRS.has(rel)) continue;
    if (entry.isDirectory()) {
      walkFiles(full, collector);
    } else if (entry.isFile()) {
      collector.push(full);
    }
  }
  return collector;
}

function readSafe(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function getGitDiffTokens(rootDir) {
  try {
    const unstaged = execSync('git diff', { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const staged = execSync('git diff --cached', { cwd: rootDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return {
      unstagedTokens: estimateTokens(unstaged),
      stagedTokens: estimateTokens(staged),
      totalDiffTokens: estimateTokens(unstaged) + estimateTokens(staged),
    };
  } catch {
    return { unstagedTokens: 0, stagedTokens: 0, totalDiffTokens: 0 };
  }
}

export function analyzeTokenBudget(rootDir = ROOT_DIR, customPaths = []) {
  if (customPaths.length > 0) {
    const items = customPaths.map((rel) => {
      const full = path.resolve(rootDir, rel);
      const exists = fs.existsSync(full) && fs.statSync(full).isFile();
      const content = exists ? readSafe(full) : '';
      return {
        path: rel.replace(/\\/g, '/'),
        exists,
        lines: exists ? content.split(/\r?\n/).length : 0,
        tokens: exists ? estimateTokens(content) : 0,
      };
    });
    const totalTokens = items.reduce((acc, item) => acc + item.tokens, 0);
    return { mode: 'custom', items, totalTokens };
  }

  const startupFiles = ['AGENTS.md', 'CLAUDE.md', 'docs/CODEBASE_MAP.md'];
  const startup = startupFiles
    .map((rel) => {
      const full = path.join(rootDir, rel);
      if (!fs.existsSync(full)) return null;
      const content = readSafe(full);
      return {
        path: rel,
        lines: content.split(/\r?\n/).length,
        tokens: estimateTokens(content),
      };
    })
    .filter(Boolean);

  const startupTotal = startup.reduce((acc, f) => acc + f.tokens, 0);

  const codeDirs = ['src', 'tests', 'database', 'scripts', 'docs'];
  const allCodeFiles = [];
  for (const d of codeDirs) {
    for (const full of walkFiles(path.join(rootDir, d))) {
      const content = readSafe(full);
      allCodeFiles.push({
        path: path.relative(rootDir, full).replace(/\\/g, '/'),
        lines: content.split(/\r?\n/).length,
        tokens: estimateTokens(content),
      });
    }
  }

  allCodeFiles.sort((a, b) => b.tokens - a.tokens);
  const topHeavy = allCodeFiles.slice(0, 8);
  const warnings = [];

  if (startupTotal > STARTUP_BUDGET_WARN) {
    warnings.push(`[WARN] Contexto inicial (${startupTotal} tokens) acima de ${STARTUP_BUDGET_WARN}. Enxugue AGENTS.md/CLAUDE.md.`);
  }
  for (const f of topHeavy) {
    if (f.tokens >= HEAVY_FILE_TOKEN_WARN) {
      warnings.push(`[WARN] Arquivo pesado (${f.tokens} tokens): ${f.path} -> prefira leitura por intervalo de linhas.`);
    }
  }

  const diff = getGitDiffTokens(rootDir);

  return {
    mode: 'summary',
    startup,
    startupTotal,
    totalRepoCodeFiles: allCodeFiles.length,
    totalRepoCodeTokens: allCodeFiles.reduce((acc, f) => acc + f.tokens, 0),
    topHeavy,
    diff,
    warnings,
  };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const args = process.argv.slice(2);
  const report = analyzeTokenBudget(ROOT_DIR, args);

  if (report.mode === 'custom') {
    console.log('[INFO] Estimativa de tokens (arquivos informados):');
    for (const item of report.items) {
      if (!item.exists) {
        console.log(`  [ERRO] Nao encontrado: ${item.path}`);
      } else {
        console.log(`  - ${item.path}: ${item.lines} linhas | ~${item.tokens} tokens`);
      }
    }
    console.log(`[OK] Total estimado: ~${report.totalTokens} tokens`);
    process.exit(0);
  }

  console.log('[INFO] Orcamento de Tokens — Doce Luz (estimativa ~4 bytes/token)');
  console.log('');
  console.log('1. Contexto Inicial (Startup):');
  for (const f of report.startup) {
    console.log(`   - ${f.path}: ${f.lines} linhas | ~${f.tokens} tokens`);
  }
  console.log(`   Total startup: ~${report.startupTotal} tokens`);
  console.log('');
  console.log(`2. Codebase (${report.totalRepoCodeFiles} arquivos | ~${report.totalRepoCodeTokens} tokens totais):`);
  console.log('   Maiores arquivos (evite ler inteiro sem necessidade):');
  for (const f of report.topHeavy) {
    console.log(`   - ${f.path}: ${f.lines} linhas | ~${f.tokens} tokens`);
  }
  console.log('');
  console.log(
    `3. Git Diff atual: ~${report.diff.totalDiffTokens} tokens (staged: ~${report.diff.stagedTokens} | unstaged: ~${report.diff.unstagedTokens})`
  );
  if (report.warnings.length > 0) {
    console.log('');
    console.log('4. Alertas de Economia:');
    for (const w of report.warnings) {
      console.log(`   ${w}`);
    }
  }
  console.log('');
  console.log('[SUCESSO] Analise de orcamento de tokens concluida.');
}
