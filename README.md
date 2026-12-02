# Doce Luz — Sistema Web & Mobile-First de Gestao Financeira e Catalogos

Sistema completo desenvolvido em arquitetura modular sobre Node.js (>= 20) para controle de **faturamento, custos, entradas, saidas**, gestao de **clientes**, **produtos com margem e alerta de estoque**, **paineis executivos com graficos SVG** e **catalogos digitais com vitrine publica Mobile-First**.

---

## Como Executar

```powershell
# Iniciar o servidor completo (API REST + Frontend SPA)
npm start
```

- Aplicacao disponivel em: `http://127.0.0.1:3000`
- Vitrine Publica (sem login): `http://127.0.0.1:3000/#vitrine`
- Credenciais Admin padrao de desenvolvimento (configuraveis via `.env`):
  - **E-mail**: `admin@doceluz.com.br`
  - **Senha**: `DoceLuz@2026!Admin`

---

## Execucao Individual dos Testes por Agente/Dominio

Cada dominio possui sua propria suite isolada validada com `node:test`:

```powershell
# 1. DBA (Migrations SQL PostgreSQL 15+, FKs, constraints, views e zero arquivos .db)
npm run test:dba

# 2. Security (Hashing scrypt, tokens HMAC-SHA256, rate limit, headers HTTP, sanitizacao e LGPD)
npm run test:security

# 3. Backend (API REST, conciliacao financeira em centavos, vendas/estoque e vitrine publica)
npm run test:backend

# 4. Frontend (Mobile-First, formatadores BRL, graficos SVG, CSP sem script inline e 7 views SPA)
npm run test:frontend

# Executar todas as 4 suites integradas (63 testes)
npm test
```

---

## Banco de Dados (Somente Migrations)

Conforme diretriz arquitetural do projeto, nenhum banco fisico local (`.db` / `.sqlite`) foi instanciado. Todas as migrations PostgreSQL 15+ estao versionadas em `database/migrations/` (`001` a `008`) com secoes `-- [UP]` (`BEGIN; ... COMMIT;`) e `-- [DOWN]` documentadas.

Consulte `database/README.md` para o dicionario de dados e aplicacao futura via `DATABASE_URL`. Sem `DATABASE_URL`, o servidor opera automaticamente com o repositorio em memoria homologado (`src/backend/store.mjs`).

---

## Agentes e Skills Instalados no Projeto (`.agents/`)

### Agentes Especializados (`.agents/agents/`)
- `dba.md` (`doceluz-dba-agent`) — Modelagem relacional, views analiticas e migrations SQL.
- `security.md` (`doceluz-security-agent`) — AppSec, criptografia `scrypt`, tokens HMAC, headers e validadores.
- `backend.md` (`doceluz-backend-agent`) — API HTTP/REST, conciliacao financeira, estoque e catalogos.
- `frontend.md` (`doceluz-frontend-agent`) — UX Mobile-First + Web Desktop, graficos SVG e vitrine publica.

### Skills de Continuidade (`.agents/skills/`)
- `doceluz-dba` — Procedimento padrao para novas migrations e validacao de schema.
- `doceluz-security` — Checklist de seguranca de fronteira, autenticacao e protecao HTTP.
- `doceluz-backend` — Regras de negocio financeiras (faturamento, custos, entradas, saidas) e contratos REST.
- `doceluz-frontend` — Design system Mobile-First, acessibilidade e modularidade SPA.
- `doceluz-qa-workflow` — Orquestracao multi-agente e gate de testes individuais.
