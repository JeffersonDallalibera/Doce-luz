# Especificacao de Funcionalidade — Doce Luz

- **ID / Titulo**: `<ex: DL-012 - Cupom de desconto na vitrine>`
- **Solicitante**: `<nome ou papel>`
- **Camadas Impactadas**: `[ ] DBA` | `[ ] Security` | `[ ] Backend` | `[ ] Frontend`

## 1. Objetivo de Negocio
Descreva em 2-4 linhas qual problema real esta entrega resolve.

## 2. Contrato de Dados e API
- **Tabelas / Colunas novas (PostgreSQL 15+)**:
- **Endpoints afetados (Metodo + Rota + Auth)**:
- **Payload de Entrada**:
- **Payload de Saida / Codigos HTTP**:

## 3. Regras de Negocio e Restricoes
- Calculos monetarios em centavos / `NUMERIC(12,2)`:
- Regras de autorizacao (Admin vs Cliente da Loja vs Publico):
- Impacto em LGPD / Auditoria:

## 4. Criterios de Aceite
- [ ] Criterio funcional 1
- [ ] Criterio funcional 2
- [ ] Zero emojis e zero arquivos `.db`/`.sqlite`
- [ ] Suites isoladas e `npm test` aprovados
