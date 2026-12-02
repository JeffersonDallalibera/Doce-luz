---
name: doceluz-qa-workflow
description: >-
  Use esta skill para orquestrar entregas multi-agente (DBA, Security, Backend, Frontend)
  no projeto Doce Luz e executar os testes individuais e integrados de cada camada.
---

# Skill QA & Orquestracao Multi-Agente — Doce Luz

## Fluxo de Trabalho por Dominio
Quando uma nova funcionalidade atravessar multiplas camadas do sistema Doce Luz:
1. **Contrato (`docs/ARCHITECTURE.md`)**: Atualize payloads, rotas e colunas antes de paralelizar.
2. **Camadas de Base (Paralelo)**:
   - Agente `dba` (`.agents/agents/dba.md`): cria a nova migration SQL em `database/migrations/` e atualiza `tests/dba.test.mjs`.
   - Agente `security` (`.agents/agents/security.md`): cria validadores/middlewares em `src/backend/security/` e atualiza `tests/security.test.mjs`.
3. **Camadas de Aplicacao**:
   - Agente `backend` (`.agents/agents/backend.md`): implementa store/rotas em `src/backend/` e atualiza `tests/backend.test.mjs`.
   - Agente `frontend` (`.agents/agents/frontend.md`): implementa views/componentes Mobile-First em `src/frontend/` e atualiza `tests/frontend.test.mjs`.

## Execucao de Testes Individuais (Gate de Qualidade)
Cada agente deve ter sua suite validada isoladamente antes do aceite final:
```powershell
npm run test:dba
npm run test:security
npm run test:backend
npm run test:frontend
```
Por fim, rode a verificacao integrada e auditoria de zero emojis e zero arquivos `.db`:
```powershell
npm test
```
