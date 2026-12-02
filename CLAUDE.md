# Instrucoes Claude Code — Projeto Doce Luz

@AGENTS.md

## Economia de tokens (obrigatório)

### Quando delegar a subagente
- Delegue (tool Agent) quando houver: exploração em muitos arquivos, tarefa multi-arquivo independente ou revisão grande. O subagente devolve só o relatório; você lê o relatório, não os arquivos.
- Edição pequena (1-3 arquivos, local conhecido): faça direto. Subagente recomeça do zero e relê tudo, o que custa mais que a edição.
- Você pode sem delegar: responder sem tocar em arquivo; verificar (testes, typecheck, git diff); editar .claude/tmp/ e .claude/memory/; config de 1-3 linhas; usar git, gh e MCP.

### Todo Agent
- Modelo explícito sempre:
  - Haiku 5.5: pesquisa, resumos, trabalho mecânico.
  - Sonnet 5.5: multi-arquivo, edições, testes, documentação, refatoração, debug, review.
  - Opus 5.5: arquitetura, bug complexo, julgamento.
  - Fable 5.2: só se o usuário pedir. Nunca por padrão.
- Independentes em paralelo (vários Agent numa só mensagem). Em série só se editam o mesmo arquivo ou um depende do outro.
- Contexto completo no prompt (subagente não herda nada): tarefa, paths, restrições e formato do retorno (máx. 15 linhas).
- Um subagente por tarefa, se sempre conversem entre os agents se caso um terminar uma tarefa, veja se o outro não precisava dela para completar ou continuar, se uma está mexendo no mesmo arquivo, espera o agent que esta trabalhando terminar, ele irá avisar e depois pode continuar depois do aval do agent que terminou a tarefa. Planeje antes de executar.

### Planejamento e resposta
- Plano: máx. 10 linhas (passos + arquivos). Não reescreva a cada etapa; só marque o concluído.
- Sem narração entre ferramentas e sem recapitular passos.
- Relatório final curto, mantendo os 7 itens do protocolo (cada um em 1 linha, sem prosa).

## Estrutura Claude Code do Projeto (`.claude/`)
- Subagentes e microagentes: `.claude/agents/` (espelho de `.agents/agents/` no formato nativo do Claude Code).
- Comandos slash: `.claude/commands/` (`/feature`, `/auditar`, `/tokens`, `/handoff`, `/review-cruzado`, `/mapa`).
- Hook deterministico: `.claude/settings.json` executa `node scripts/agent-audit.mjs` ao encerrar tarefas.
- Contratos compartilhados com Antigravity: `docs/ARCHITECTURE.md`, `docs/CODEBASE_MAP.md`, `.agents/templates/feature-spec.md`, `.agents/templates/handoff.md` e `.claude/tmp/handoff.md`.
