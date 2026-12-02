---
description: Executa auditoria completa de higiene, seguranca, regras de negocio e suites de teste do Doce Luz.
---

Execute o gate de auditoria do projeto Doce Luz:

1. Rode `npm run agent:audit` e `npm test`.
2. Inspecione `git diff --stat` para identificar quais camadas foram alteradas.
3. Acione em paralelo (somente leitura) apenas os microagentes relevantes em `.claude/agents/`:
   - `micro-emoji-guard` (sempre)
   - `micro-sql-reviewer` (se houve mudanca em `database/`)
   - `micro-security-checker` (se houve mudanca em `src/backend/security/` ou rotas)
   - `micro-financial-auditor` (se houve mudanca em `store.mjs`, pedidos ou pagamentos)
   - `micro-test-gate` (sempre)
4. Devolva relatorio final curto com status `[OK]` ou `[ERRO]` por microagente.
