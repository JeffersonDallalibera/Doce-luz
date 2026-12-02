---
description: Executa revisao cruzada economica focada apenas no git diff atual e nos contratos afetados.
---

Siga `.agents/skills/cross-model-review/SKILL.md`:
1. Rode `npm run ai:tokens` e `git diff --stat`.
2. Leia apenas o `git diff` (sem reler o projeto inteiro).
3. Audite bugs logicos, seguranca, conciliacao financeira, zero emojis/zero `.db` e bloat.
4. Rode `npm run agent:audit` e a suite de testes da camada alterada.
5. Devolva parecer em ate 15 linhas (`[OK] APROVADO` ou `[ERRO] AJUSTES` + `arquivo:linha - severidade - correcao`).
