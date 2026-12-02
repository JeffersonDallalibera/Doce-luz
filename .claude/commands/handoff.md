---
description: Gera snapshot enxuto em .claude/tmp/handoff.md para passar a tarefa entre Claude Code e Antigravity sem perder contexto.
---

Siga `.agents/skills/session-handoff/SKILL.md`:
1. Rode `git status -s` e `git diff --stat`.
2. Crie/atualize `.claude/tmp/handoff.md` com no maximo 20 linhas (Origem, Objetivo atual, Concluido, Arquivos alterados, Pendente/Proximo passo exato, Bloqueios, Ultima verificacao).
3. Responda em ate 3 linhas confirmando que `.claude/tmp/handoff.md` esta pronto para o Antigravity ou proxima sessao.
