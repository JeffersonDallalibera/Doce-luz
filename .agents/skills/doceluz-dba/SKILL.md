---
name: doceluz-dba
description: >-
  Use esta skill sempre que precisar criar, alterar, auditar ou validar migrations SQL,
  indices, constraints ou views analiticas financeiras do sistema Doce Luz em database/migrations/.
---

# Skill DBA — Migrations e Modelagem Doce Luz

## Escopo e Regra Fundamental
- O banco de dados do projeto opera em regime **migrations-only** no repositorio (`database/migrations/`).
- NUNCA instancie arquivos `.db` / `.sqlite` locais nem execute comandos destrutivos sem autorizacao explicita.
- NUNCA utilize emojis em arquivos `.sql`, comentarios ou logs.

## Procedimento para Novas Migrations
1. Verifique o ultimo numero sequencial em `database/migrations/` (ex.: `006_create_indexes_and_views.sql`) e nomeie a proxima migration como `NNN_descricao_snake_case.sql`.
2. Estruture obrigatoriamente o arquivo com os blocos `-- [UP]` (envolvido em `BEGIN; ... COMMIT;`) e `-- [DOWN]` (comandos de rollback comentados no final do arquivo).
3. Padroes de tipos PostgreSQL 15+:
   - Chaves primarias: `UUID PRIMARY KEY DEFAULT gen_random_uuid()`
   - Valores monetarios (faturamento, custos, precos, descontos): `NUMERIC(12,2) NOT NULL`
   - Quantidades de estoque/itens: `NUMERIC(12,3) NOT NULL`
   - Datas e auditoria: `TIMESTAMPTZ NOT NULL DEFAULT NOW()` e `DATE` para competencia financeira.
4. Atualize `database/README.md` documentando novas tabelas, colunas ou views.
5. Sincronize o contrato em `src/backend/store.mjs` caso novas colunas impactem a API.

## Validacao Individual Obrigatoria
Execute sempre ao concluir:
```powershell
npm run test:dba
```
Verifique que todos os testes em `tests/dba.test.mjs` retornam `[OK]` / pass.
