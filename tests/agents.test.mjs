import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAgentAudit } from '../scripts/agent-audit.mjs';
import { analyzeTokenBudget } from '../scripts/token-budget.mjs';
import { generateCodebaseMap } from '../scripts/codebase-map.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

test('[AGENTS] Estrutura completa de Orquestrador, Agentes de Dominio, Microagentes e Templates', async (t) => {
  await t.test('[OK] auditoria automatizada passa sem violacoes de emoji, .db ou frontmatter', () => {
    const result = runAgentAudit(ROOT_DIR);
    assert.equal(result.ok, true, `Erros encontrados:\n${result.errors.join('\n')}`);
    assert.ok(result.stats.agentsFound >= 5, 'Deve possuir ao menos 1 orquestrador e 4 agentes de dominio em .agents/');
    assert.ok(result.stats.microagentsFound >= 5, 'Deve possuir ao menos 5 microagentes em .agents/');
    assert.ok(result.stats.claudeAgentsFound >= 5, 'Deve possuir ao menos 5 agentes em .claude/');
    assert.ok(result.stats.claudeMicroagentsFound >= 5, 'Deve possuir ao menos 5 microagentes em .claude/');
    assert.ok(result.stats.skillsFound >= 5, 'Deve possuir ao menos 5 skills');
  });

  await t.test('[OK] arquivos obrigatorios Antigravity (.agents/) e Claude Code (.claude/ + CLAUDE.md) existem', () => {
    const requiredFiles = [
      'AGENTS.md',
      'CLAUDE.md',
      '.agents/README.md',
      '.agents/agents/orchestrator.md',
      '.agents/agents/dba.md',
      '.agents/agents/security.md',
      '.agents/agents/backend.md',
      '.agents/agents/frontend.md',
      '.agents/agents/micro-emoji-guard.md',
      '.agents/agents/micro-sql-reviewer.md',
      '.agents/agents/micro-financial-auditor.md',
      '.agents/agents/micro-security-checker.md',
      '.agents/agents/micro-test-gate.md',
      '.agents/templates/feature-spec.md',
      '.agents/templates/handoff.md',
      '.claude/settings.json',
      '.claude/commands/feature.md',
      '.claude/commands/auditar.md',
      '.claude/commands/tokens.md',
      '.claude/commands/handoff.md',
      '.claude/commands/review-cruzado.md',
      '.claude/commands/mapa.md',
      '.agents/skills/token-budget/SKILL.md',
      '.agents/skills/session-handoff/SKILL.md',
      '.agents/skills/cross-model-review/SKILL.md',
      '.agents/skills/codebase-map/SKILL.md',
      'scripts/token-budget.mjs',
      'scripts/codebase-map.mjs',
      '.claude/agents/orchestrator.md',
      '.claude/agents/dba.md',
      '.claude/agents/security.md',
      '.claude/agents/backend.md',
      '.claude/agents/frontend.md',
      '.claude/agents/micro-emoji-guard.md',
      '.claude/agents/micro-sql-reviewer.md',
      '.claude/agents/micro-financial-auditor.md',
      '.claude/agents/micro-security-checker.md',
      '.claude/agents/micro-test-gate.md',
    ];

    for (const relPath of requiredFiles) {
      assert.equal(
        fs.existsSync(path.join(ROOT_DIR, relPath)),
        true,
        `Arquivo obrigatorio ausente: ${relPath}`
      );
    }

    const claudeMd = fs.readFileSync(path.join(ROOT_DIR, 'CLAUDE.md'), 'utf8');
    assert.ok(claudeMd.includes('@AGENTS.md'), 'CLAUDE.md deve importar @AGENTS.md');
    assert.ok(claudeMd.includes('## Economia de tokens (obrigatório)'), 'CLAUDE.md deve conter diretriz de economia de tokens');
  });

  await t.test('[OK] scripts ai:map e ai:tokens executam corretamente e geram metricas validas', () => {
    const mapResult = generateCodebaseMap(ROOT_DIR);
    assert.ok(fs.existsSync(mapResult.outPath), 'docs/CODEBASE_MAP.md deve existir');
    assert.ok(mapResult.lines > 20, 'Mapa do codebase deve listar arquivos do projeto');

    const tokenResult = analyzeTokenBudget(ROOT_DIR);
    assert.equal(tokenResult.mode, 'summary');
    assert.ok(tokenResult.startupTotal > 0, 'Deve calcular tokens de startup');
    assert.ok(tokenResult.totalRepoCodeFiles > 10, 'Deve contabilizar arquivos do codebase');
  });
});
