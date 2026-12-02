---
name: session-handoff
description: >-
  Use esta skill quando uma sessao estiver longa, a cota estiver perto do limite ou voce
  quiser passar o trabalho do Antigravity para o Claude Code (ou vice-versa) sem perder contexto.
---

# Skill Session Handoff — Doce Luz

## Objetivo
Gerar um snapshot cirurgico em `.claude/tmp/handoff.md` (maximo 20 linhas) para que a outra IA ou a proxima sessao retome o trabalho imediatamente sem reler o historico.

## Procedimento
1. Colete `git status -s` e `git diff --stat`.
2. Grave `.claude/tmp/handoff.md` seguindo exatamente este formato enxuto:
   ```markdown
   # Handoff Doce Luz
   - Origem: Antigravity | Claude Code
   - Objetivo atual: <1 frase>
   - Concluido: <lista curta de 1-3 itens>
   - Arquivos alterados: <paths>
   - Pendente / Proximo passo exato: <1-2 frases>
   - Bloqueios / Riscos: <nenhum ou 1 linha>
   - Ultima verificacao: <comando + OK/ERRO>
   ```
3. Avise o usuario que ele pode abrir a outra IA e mandar apenas: `Continue a partir de .claude/tmp/handoff.md`.
