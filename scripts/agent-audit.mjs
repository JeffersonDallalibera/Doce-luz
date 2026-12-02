#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;
const FORBIDDEN_DB_EXTENSIONS = new Set(['.db', '.sqlite', '.sqlite3']);
const IGNORED_DIRS = new Set(['.git', 'node_modules']);
const TEXT_TARGETS = [
  'AGENTS.md',
  'CLAUDE.md',
  'README.md',
  '.agents',
  '.claude',
  'src',
  'tests',
  'database',
  'scripts',
  'docs',
];
const TEXT_EXTENSIONS = new Set([
  '.md',
  '.mjs',
  '.js',
  '.json',
  '.sql',
  '.html',
  '.css',
  '.txt',
  '.yml',
  '.yaml',
]);

function walkFiles(targetPath, collector = []) {
  if (!fs.existsSync(targetPath)) return collector;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    collector.push(targetPath);
    return collector;
  }
  if (!stat.isDirectory()) return collector;

  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, collector);
    } else if (entry.isFile()) {
      collector.push(fullPath);
    }
  }
  return collector;
}

function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const block = match[1];
  const hasName = /^name:\s*\S+/m.test(block);
  const hasDescription = /^description:\s*\S+/m.test(block);
  return { hasName, hasDescription, raw: block };
}

export function runAgentAudit(rootDir = ROOT_DIR) {
  const errors = [];
  const stats = {
    scannedTextFiles: 0,
    agentsFound: 0,
    microagentsFound: 0,
    claudeAgentsFound: 0,
    claudeMicroagentsFound: 0,
    skillsFound: 0,
  };

  // 1. Verificar ausencia absoluta de arquivos .db / .sqlite / .sqlite3
  const allRepoFiles = walkFiles(rootDir);
  for (const filePath of allRepoFiles) {
    const ext = path.extname(filePath).toLowerCase();
    if (FORBIDDEN_DB_EXTENSIONS.has(ext)) {
      errors.push(`[ERRO] Arquivo de banco local proibido encontrado: ${path.relative(rootDir, filePath)}`);
    }
  }

  // 2. Verificar zero emojis nos diretorios e arquivos de codigo/documentacao
  for (const relTarget of TEXT_TARGETS) {
    const fullTarget = path.join(rootDir, relTarget);
    const files = walkFiles(fullTarget);
    for (const filePath of files) {
      const ext = path.extname(filePath).toLowerCase();
      if (!TEXT_EXTENSIONS.has(ext)) continue;
      stats.scannedTextFiles += 1;
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = content.split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (EMOJI_REGEX.test(line)) {
          errors.push(
            `[ERRO] Emoji proibido detectado em ${path.relative(rootDir, filePath)}:${idx + 1}`
          );
        }
      });
    }
  }

  // 3. Validar integridade dos agentes e microagentes em .agents/agents/
  const agentsDir = path.join(rootDir, '.agents', 'agents');
  if (!fs.existsSync(agentsDir)) {
    errors.push('[ERRO] Diretorio .agents/agents/ nao encontrado.');
  } else {
    const agentFiles = fs
      .readdirSync(agentsDir)
      .filter((name) => name.endsWith('.md'))
      .sort();

    for (const fileName of agentFiles) {
      const fullPath = path.join(agentsDir, fileName);
      const content = fs.readFileSync(fullPath, 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm || !fm.hasName || !fm.hasDescription) {
        errors.push(`[ERRO] Frontmatter invalido (name/description obrigatorios) em .agents/agents/${fileName}`);
      }
      if (fileName.startsWith('micro-')) {
        stats.microagentsFound += 1;
        // Microagentes devem seguir principio do menor privilegio (somente leitura)
        if (fm && /\b(write_file|edit_file)\b/.test(fm.raw)) {
          errors.push(
            `[ERRO] Microagente deve ser somente leitura (sem write_file/edit_file): .agents/agents/${fileName}`
          );
        }
      } else {
        stats.agentsFound += 1;
      }
    }
  }

  // 4. Validar integridade das skills em .agents/skills/*/SKILL.md
  const skillsDir = path.join(rootDir, '.agents', 'skills');
  if (!fs.existsSync(skillsDir)) {
    errors.push('[ERRO] Diretorio .agents/skills/ nao encontrado.');
  } else {
    const skillDirs = fs
      .readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    for (const skillName of skillDirs) {
      const skillFile = path.join(skillsDir, skillName, 'SKILL.md');
      if (!fs.existsSync(skillFile)) {
        errors.push(`[ERRO] Skill sem SKILL.md obrigatorio: .agents/skills/${skillName}`);
        continue;
      }
      const content = fs.readFileSync(skillFile, 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm || !fm.hasName || !fm.hasDescription) {
        errors.push(`[ERRO] Frontmatter invalido em .agents/skills/${skillName}/SKILL.md`);
      }
      stats.skillsFound += 1;
    }
  }

  // 5. Validar integridade dos agentes e microagentes Claude Code em .claude/agents/
  const claudeAgentsDir = path.join(rootDir, '.claude', 'agents');
  if (fs.existsSync(claudeAgentsDir)) {
    const claudeFiles = fs
      .readdirSync(claudeAgentsDir)
      .filter((name) => name.endsWith('.md'))
      .sort();

    for (const fileName of claudeFiles) {
      const fullPath = path.join(claudeAgentsDir, fileName);
      const content = fs.readFileSync(fullPath, 'utf8');
      const fm = parseFrontmatter(content);
      if (!fm || !fm.hasName || !fm.hasDescription) {
        errors.push(`[ERRO] Frontmatter invalido (name/description obrigatorios) em .claude/agents/${fileName}`);
      }
      if (fileName.startsWith('micro-')) {
        stats.claudeMicroagentsFound += 1;
        if (fm && /\b(Edit|Write)\b/.test(fm.raw)) {
          errors.push(
            `[ERRO] Microagente Claude deve ser somente leitura (sem Edit/Write): .claude/agents/${fileName}`
          );
        }
      } else {
        stats.claudeAgentsFound += 1;
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    stats,
  };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  const result = runAgentAudit(ROOT_DIR);
  console.log(
    `[INFO] Auditoria Doce Luz: ${result.stats.scannedTextFiles} arquivos | Antigravity: ${result.stats.agentsFound} agentes, ${result.stats.microagentsFound} microagentes, ${result.stats.skillsFound} skills | Claude: ${result.stats.claudeAgentsFound} agentes, ${result.stats.claudeMicroagentsFound} microagentes`
  );
  if (!result.ok) {
    for (const err of result.errors) {
      console.error(err);
    }
    process.exit(1);
  }
  console.log('[SUCESSO] Auditoria de agentes, microagentes e regras de ferro aprovada.');
}
