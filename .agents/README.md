# Arquitetura de Desenvolvimento com IA — Doce Luz

Estrutura em 3 camadas (Orquestrador, Agentes de Dominio e Microagentes) com principio do menor privilegio e contratos explicitos de handoff.

## 1. Hierarquia das 3 Camadas

```text
Demanda do Usuario
       |
       v
[Camada 1: Orquestrador]
  doceluz-orchestrator-agent (.agents/agents/orchestrator.md)
  - Quebra a demanda usando .agents/templates/feature-spec.md
  - Atualiza contrato em docs/ARCHITECTURE.md
  - Delega em ondas usando .agents/templates/handoff.md
       |
       +---> [Camada 2: Agentes de Dominio (Leitura + Escrita + Testes)]
       |       - doceluz-dba-agent       -> database/migrations/ + tests/dba.test.mjs
       |       - doceluz-security-agent  -> src/backend/security/ + tests/security.test.mjs
       |       - doceluz-backend-agent   -> src/backend/ + tests/backend.test.mjs
       |       - doceluz-frontend-agent  -> src/frontend/ + tests/frontend.test.mjs
       |
       +---> [Camada 3: Microagentes (Somente Leitura + Auditoria)]
               - doceluz-micro-emoji-guard       -> Zero emojis, zero .db, frontmatter valido
               - doceluz-micro-sql-reviewer      -> Revisao PostgreSQL 15+ e rollback
               - doceluz-micro-security-checker  -> AppSec, scrypt, HMAC, CSP, LGPD
               - doceluz-micro-financial-auditor -> Conciliacao em centavos, estoque, vitrine
               - doceluz-micro-test-gate         -> Gate final de auditoria e suites
```

## 2. Matriz de Permissoes (Menor Privilegio)

| Camada | Papel | Leitura | Escrita | Comandos | Subagentes |
| :--- | :--- | :---: | :---: | :---: | :---: |
| Camada 1 | `doceluz-orchestrator-agent` | Sim | Contratos/Docs | Sim | Sim |
| Camada 2 | Agentes de Dominio (`dba`, `security`, `backend`, `frontend`) | Sim | Apenas seu dominio | Testes do dominio | Nao |
| Camada 3 | Microagentes (`micro-*`) | Sim | Nao (Proibido) | Apenas leitura/testes/audit | Nao |

## 3. Como Usar no Dia a Dia

1. **Demanda pequena em 1 camada** (ex.: ajuste de CSS ou nova validacao):
   Acione diretamente o Agente de Dominio correspondente e finalize com `npm run agent:audit` + suite do dominio.
2. **Demanda completa (multi-camada)**:
   Acione o `doceluz-orchestrator-agent` com a skill `doceluz-qa-workflow`:
   - Onda 0: Preenche spec e atualiza `docs/ARCHITECTURE.md`.
   - Onda 1: `dba` e `security` em paralelo.
   - Onda 2: `backend` e `frontend`.
   - Onda 3: Microagentes aplicaveis + `doceluz-micro-test-gate`.

## 4. Comandos de Governanca

```powershell
# Auditoria deterministica (zero emojis, zero .db, integridade de .agents/)
npm run agent:audit

# Suite de testes da estrutura de agentes e microagentes
npm run test:agents

# Gate completo (todas as camadas)
npm test
```
