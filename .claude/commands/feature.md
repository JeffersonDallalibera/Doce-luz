---
description: Inicia uma nova funcionalidade multi-camada no Doce Luz usando o Orquestrador em ondas, contratos e microagentes.
---

Execute o fluxo completo de entrega para a demanda informada: `$ARGUMENTS`

1. Leia `CLAUDE.md`, `AGENTS.md` e `docs/ARCHITECTURE.md`.
2. Monte um plano curto (max. 10 linhas: passos + arquivos) seguindo `.agents/templates/feature-spec.md`.
3. Se a alteracao tocar 1-3 arquivos conhecidos, faca direto (conforme regra de economia de tokens). Se for multi-camada, delegue em ondas usando `.claude/agents/` (DBA + Security em paralelo -> Backend -> Frontend) com contexto completo e retorno de ate 15 linhas.
4. Na onda final, acione apenas os microagentes pertinentes (`micro-emoji-guard`, `micro-sql-reviewer`, `micro-security-checker`, `micro-financial-auditor`, `micro-test-gate`).
5. Valide `npm run agent:audit` e `npm test` antes do relatorio final curto.
