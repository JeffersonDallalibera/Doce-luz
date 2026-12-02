---
name: token-budget
description: >-
  Use esta skill antes de explorar arquivos grandes ou enviar um diff para revisao,
  para medir o orcamento de tokens do projeto Doce Luz e evitar desperdicio de cota
  no Antigravity Pro e no Claude Pro.
---

# Skill Token Budget — Doce Luz

## Objetivo
Medir o custo estimado de contexto antes de abrir arquivos pesados ou acionar subagentes.

## Procedimento
1. Rode o auditor de orcamento:
   ```powershell
   npm run ai:tokens
   ```
2. Para medir arquivos especificos antes de ler:
   ```powershell
   node scripts/token-budget.mjs src/backend/app.mjs src/backend/store.mjs
   ```
3. Regras de economia:
   - Se um arquivo ultrapassar `~3000` tokens, leia apenas o intervalo de linhas necessario (`StartLine` / `EndLine`) ou consulte `docs/CODEBASE_MAP.md`.
   - Nunca leia `package-lock.json` ou diretorios inteiros sem necessidade.
   - Se o `git diff` passar de `~4000` tokens, quebre a revisao cruzada por dominio (`database/`, `src/backend/`, `src/frontend/`).
