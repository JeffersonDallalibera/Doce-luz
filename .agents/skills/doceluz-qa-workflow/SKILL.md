---
name: doceluz-qa-workflow
description: >-
  Use esta skill para orquestrar entregas multi-agente (DBA, Security, Backend, Frontend)
  no projeto Doce Luz e executar os testes individuais e integrados de cada camada.
---

# Skill QA & Orquestracao Multi-Agente — Doce Luz

## Fluxo de Trabalho por Dominio (Orquestrador -> Dominio -> Microagentes)
Quando uma nova funcionalidade atravessar multiplas camadas do sistema Doce Luz:
1. **Onda 0 — Especificacao e Contrato (`orchestrator`)**:
   - Estruture a entrega com `.agents/templates/feature-spec.md`.
   - Atualize payloads, rotas e colunas em `docs/ARCHITECTURE.md` antes de paralelizar.
   - Delegue cada tarefa usando `.agents/templates/handoff.md`.
2. **Onda 1 — Camadas de Base (Paralelo)**:
   - Agente `dba` (`.agents/agents/dba.md`): cria a nova migration SQL em `database/migrations/` e atualiza `tests/dba.test.mjs`.
   - Agente `security` (`.agents/agents/security.md`): cria validadores/middlewares em `src/backend/security/` e atualiza `tests/security.test.mjs`.
3. **Onda 2 — Camadas de Aplicacao**:
   - Agente `backend` (`.agents/agents/backend.md`): implementa store/rotas em `src/backend/` e atualiza `tests/backend.test.mjs`.
   - Agente `frontend` (`.agents/agents/frontend.md`): implementa views/componentes Mobile-First em `src/frontend/` e atualiza `tests/frontend.test.mjs`.
4. **Onda 3 — Auditoria por Microagentes (Paralelo, Somente Leitura)**:
   - `micro-emoji-guard`: valida zero emojis, zero `.db`/`.sqlite` e integridade de `.agents/` e `.claude/`.
   - `micro-sql-reviewer`, `micro-security-checker`, `micro-financial-auditor`: acionados conforme as camadas alteradas.
   - `micro-test-gate`: executa o gate final abaixo.

## Execucao de Auditoria e Testes Individuais (Gate de Qualidade)
Cada camada deve ter sua suite validada isoladamente antes do aceite final:
```powershell
npm run agent:audit
npm run test:dba
npm run test:security
npm run test:backend
npm run test:frontend
npm run test:agents
```
Por fim, rode a verificacao integrada completa:
```powershell
npm test
```
