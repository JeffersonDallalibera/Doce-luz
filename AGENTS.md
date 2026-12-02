# Diretrizes Globais do Projeto Doce Luz

## Regra de Ferro: Proibicao Estrita de Emojis
- NUNCA utilize emojis em codigo-fonte, HTML, CSS, JS, SQL, logs, testes, documentacoes ou mensagens.
- Para icones visuais na interface web/mobile, utilize exclusivamente elementos `<svg>` vetoriais limpos ou indicadores textuais ASCII.
- Em logs de console e scripts de teste, utilize marcadores ASCII: `[OK]`, `[INFO]`, `[ERRO]`, `[WARN]`, `[ALERTA]`, `[SUCESSO]`.

## Arquitetura e Filosofia de Engenharia
- Stack enxuta e nativa sobre Node.js >= 20 (`type: "module"`, ES Modules `.mjs`), zero dependencias externas desnecessarias (`node:http`, `node:crypto`, `node:test`, `node:assert/strict`, `node:fs`, `node:path`).
- **Banco de Dados**: Regra estrita de manter **somente as migrations SQL** versionadas em `database/migrations/` (dialeto PostgreSQL 15+). Nao criar arquivos `.db` / `.sqlite` nem exigir instancia local ativa para desenvolvimento/testes; o backend opera sobre interface de repositorio desacoplada com store em memoria homologado contra o mesmo modelo relacional das migrations e query builder/mapeamento pronto para `DATABASE_URL`.
- **Web + Mobile-First**: Layout desenhado de celular para desktop (`min-width` media queries), barra inferior de navegacao ergonomica no mobile, sidebar fixa no desktop, alvos de toque minimos de `44px` e vitrine publica responsiva para catalogos.

## Organizacao de Agentes, Microagentes e Skills do Projeto
- Documentacao da arquitetura em 3 camadas: `.agents/README.md` (espelhada para Claude Code em `CLAUDE.md` e `.claude/`).
- **Camada 1 — Orquestrador** em `.agents/agents/`:
  - `orchestrator`: Planejamento de ondas, contratos em `docs/ARCHITECTURE.md`, delegacao via `.agents/templates/handoff.md` e gate final.
- **Camada 2 — Agentes de Dominio** em `.agents/agents/`:
  - `dba`: Modelagem relacional e migrations SQL em `database/migrations/` + testes em `tests/dba.test.mjs`.
  - `security`: Criptografia `scrypt`, tokens assinados HMAC-SHA256, headers HTTP, rate limiting, sanitizacao/validacao em `src/backend/security/` + testes em `tests/security.test.mjs`.
  - `backend`: Servidor HTTP/REST, regras financeiras (faturamento, custos, entradas, saidas), CRUDs de clientes/produtos/catalogos em `src/backend/` + testes em `tests/backend.test.mjs`.
  - `frontend`: SPA Web + Mobile-First, paineis com graficos SVG, formularios, vitrine publica de catalogos em `src/frontend/` + testes em `tests/frontend.test.mjs`.
- **Camada 3 — Microagentes (Somente Leitura / Auditoria)** em `.agents/agents/`:
  - `micro-emoji-guard`: Auditoria deterministica de zero emojis, zero arquivos `.db`/`.sqlite` e integridade de `.agents/` e `.claude/`.
  - `micro-sql-reviewer`: Revisao de migrations PostgreSQL 15+, `NUMERIC(12,2)`, constraints e rollback `-- [DOWN]`.
  - `micro-security-checker`: Auditoria AppSec de fronteira, `node:crypto`, tokens, headers, CSP e LGPD.
  - `micro-financial-auditor`: Auditoria de conciliacao em centavos, baixa/estorno de estoque e isolamento da vitrine.
  - `micro-test-gate`: Execucao do gate final (`agent:audit` + suites isoladas + `npm test`).
- **Templates de Contrato** em `.agents/templates/`: `feature-spec.md` e `handoff.md`.
- **Skills de Continuidade** em `.agents/skills/`:
  - `doceluz-dba`, `doceluz-security`, `doceluz-backend`, `doceluz-frontend`, `doceluz-qa-workflow`.

## Comandos de Execucao, Auditoria e Testes Individuais
- `npm start` — Inicia o servidor completo (API + Frontend) na porta configurada (`3000` por padrao).
- `npm run agent:audit` — Executa auditoria deterministica de zero emojis, zero `.db` e integridade de agentes/microagentes/skills.
- `npm run test:dba` — Executa exclusivamente a bateria de testes de migrations e integridade de schema do DBA.
- `npm run test:security` — Executa exclusivamente a bateria de testes de seguranca, criptografia, autenticacao e validacao.
- `npm run test:backend` — Executa exclusivamente a bateria de testes de rotas e regras de negocio do Backend.
- `npm run test:frontend` — Executa exclusivamente a bateria de testes estruturais, responsividade mobile-first e integridade de modulos do Frontend.
- `npm run test:agents` — Executa exclusivamente a suite de validacao da estrutura de agentes, microagentes e templates.
- `npm test` — Executa todas as suites em sequencia.
