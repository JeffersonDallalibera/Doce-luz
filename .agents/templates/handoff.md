# Contrato de Handoff entre Agentes — Doce Luz

Use este formato enxuto ao delegar uma tarefa do Orquestrador para um Agente de Dominio ou Microagente, e ao devolver o resultado.

## Entrada (Delegacao)
```yaml
task_id: "DL-000"
wave: "Onda 1 | Onda 2 | Onda 3"
from_agent: "doceluz-orchestrator-agent"
to_agent: "doceluz-<dominio>-agent | doceluz-micro-<especialidade>"
objective: "Descricao objetiva em 1-2 frases"
files_in_scope:
  - "caminho/relativo/do/arquivo"
constraints:
  - "Zero emojis (usar marcadores ASCII)"
  - "Sem arquivos .db/.sqlite"
acceptance_command: "npm run test:<dominio> | npm run agent:audit"
```

## Saida (Retorno do Agente)
```yaml
task_id: "DL-000"
agent: "nome-do-agente"
status: "[OK] APROVADO | [ERRO] BLOQUEADO"
files_changed:
  - "caminho/relativo/alterado"
verification:
  command: "comando executado"
  result: "resumo objetivo da saida"
findings_or_risks:
  - "nenhum ou lista objetiva"
next_handoff: "proximo agente sugerido ou nenhum"
```
