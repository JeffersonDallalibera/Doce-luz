---
name: doceluz-frontend
description: >-
  Use esta skill sempre que precisar criar ou evoluir telas, estilos Mobile-First,
  graficos SVG, formularios, paineis ou a vitrine publica de catalogos em src/frontend/.
---

# Skill Frontend — Web & Mobile-First Doce Luz

## Principios de Interface e UX
1. **Zero Emojis**: Utilize apenas icones `<svg>` inline com `stroke="currentColor"` e indicadores textuais limpos.
2. **Mobile-First Estrito**:
   - CSS base (`src/frontend/css/styles.css`) estiliza viewports moveis (`360px`+), com barra de navegacao inferior fixa (`.bottom-nav`), cards empilhados, inputs com `font-size: 16px` (evita auto-zoom indesejado no iOS/Android) e botoes com altura minima de `44px`.
   - Breakpoints progressivos (`@media (min-width: 768px)` e `@media (min-width: 1100px)`) ativam a `.sidebar` desktop, ocultam `.bottom-nav` e expandem grids de KPIs e tabelas de dados.
3. **Modularidade Testavel**:
   - `src/frontend/js/formatters.mjs`: funcoes puras de moeda (`R$`), datas, margem de lucro e filtros.
   - `src/frontend/js/charts.mjs`: geradores puros de strings `<svg>` acessiveis (`role="img"`, `aria-label`) para comparativo mensal e composicao financeira.
   - `src/frontend/js/api.mjs`: cliente HTTP com injecao automatica do token de sessao Admin.
   - `src/frontend/js/app.mjs`: gerenciamento de estado, eventos, modais e roteamento hash (`#painel`, `#financeiro`, `#clientes`, `#produtos`, `#catalogos`, `#vitrine/<slug>`).

## Validacao Individual Obrigatoria
Execute sempre ao concluir:
```powershell
npm run test:frontend
```
