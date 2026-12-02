---
name: codebase-map
description: >-
  Use esta skill no inicio de uma sessao ou apos criar/mover arquivos para gerar e consultar
  o mapa vivo de 1 pagina do projeto Doce Luz (docs/CODEBASE_MAP.md), economizando chamadas de busca.
---

# Skill Codebase Map — Doce Luz

## Objetivo
Substituir dezenas de buscas e leituras exploratorias por 1 unica leitura de `docs/CODEBASE_MAP.md`.

## Procedimento
1. Para atualizar o mapa apos criar, renomear ou alterar exports/migrations:
   ```powershell
   npm run ai:map
   ```
2. Leia `docs/CODEBASE_MAP.md` antes de decidir quais arquivos abrir.
3. Abra apenas os arquivos estritamente necessarios para a tarefa atual.
