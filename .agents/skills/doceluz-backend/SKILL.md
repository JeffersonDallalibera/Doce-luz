---
name: doceluz-backend
description: >-
  Use esta skill sempre que precisar criar ou manter rotas da API REST, regras de faturamento,
  custos, entradas, saidas, pedidos, clientes, produtos ou catalogos em src/backend/.
---

# Skill Backend — API REST e Regras Financeiras Doce Luz

## Arquitetura do Servidor
- `src/backend/store.mjs`: Repositorio desacoplado em memoria espelhando fielmente `database/migrations/` + consultas SQL parametrizadas prontas para conexao PostgreSQL futura via `DATABASE_URL`.
- `src/backend/app.mjs`: Fabrica `createApp({ store, authSecret, adminSeed })` pura e injetavel para testes isolados sem colisao de estado.
- `src/backend/server.mjs`: Inicializador HTTP e leitura segura de variaveis de ambiente.

## Regras de Negocio Financeiras
1. **Arredondamento Monetario**: Toda soma, desconto, margem ou saldo deve ser arredondado para 2 casas decimais exatas (`Math.round((v + Number.EPSILON) * 100) / 100`) evitando drift de ponto flutuante IEEE-754.
2. **Classificacao Conciliada**:
   - `faturamentoBruto`: Soma de lancamentos `ENTRADA` com `classification === 'FATURAMENTO'` e `status !== 'CANCELADO'` (foco em `PAGO` nos realizados e `PENDENTE` em contas a receber).
   - `custosTotais`: Soma de lancamentos `SAIDA` com `classification` em `['CUSTO_VARIAVEL', 'CUSTO_FIXO', 'DESPESA_OPERACIONAL']` (`status === 'PAGO'`).
   - `saldoLiquido`: `totalEntradas (PAGO) - totalSaidas (PAGO)`.
3. **Pedidos / Vendas (`POST /api/orders`)**:
   - Valida existencia e disponibilidade dos produtos, baixa `stock_qty`, cria registro do pedido, gera lancamento `ENTRADA`/`FATURAMENTO` e, quando aplicavel, lancamento `SAIDA`/`CUSTO_VARIAVEL` referente ao CMV dos itens.
4. **Vitrine Publica**:
   - `GET /api/public/catalogs` e `GET /api/public/catalogs/:slug` expoem apenas catalogos com `is_published === true` e produtos ativos, sem vazar `cost_price` (custo interno nunca vai para endpoint publico!).

## Validacao Individual Obrigatoria
Execute sempre ao concluir:
```powershell
npm run test:backend
```
