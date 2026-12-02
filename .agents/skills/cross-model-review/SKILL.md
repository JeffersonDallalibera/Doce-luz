---
name: cross-model-review
description: >-
  Use esta skill para fazer revisao cruzada economica entre Antigravity Pro e Claude Pro,
  auditando apenas o git diff e os contratos impactados sem reler o repositorio inteiro.
---

# Skill Cross-Model Review — Doce Luz

## Objetivo
Usar um segundo modelo (Antigravity revisando codigo do Claude, ou Claude revisando codigo do Antigravity) com consumo minimo de tokens.

## Procedimento
1. Rode `npm run ai:tokens` e `git diff --stat` para verificar o tamanho do diff.
2. Leia apenas o `git diff` das camadas alteradas (nunca o projeto inteiro).
3. Audite 5 pontos criticos:
   - Bugs logicos e regressao funcional
   - Seguranca (validacao de fronteira, tokens, XSS, path traversal, LGPD)
   - Conciliacao financeira em centavos e estoque
   - Conformidade migrations-only (zero `.db`/`.sqlite`) e zero emojis
   - Bloat / over-engineering (ha forma mais simples?)
4. Rode `npm run agent:audit` e a suite de testes da camada alterada.
5. Devolva um parecer de no maximo 15 linhas: `[OK] APROVADO` ou `[ERRO] AJUSTES` + lista `arquivo:linha - severidade - correcao`.
