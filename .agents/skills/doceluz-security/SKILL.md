---
name: doceluz-security
description: >-
  Use esta skill sempre que precisar revisar, evoluir ou testar autenticacao Admin,
  criptografia scrypt, tokens assinados HMAC, headers HTTP, rate limiting ou validacao de entrada em src/backend/security/.
---

# Skill Security — AppSec e Protecao de Fronteira Doce Luz

## Diretrizes de Seguranca
- Utilize exclusivamente `node:crypto` nativo (`scryptSync`, `randomBytes`, `createHmac`, `timingSafeEqual`).
- NUNCA armazene senhas em texto puro ou hashes fracos (MD5/SHA1). Formato obrigatorio: `scrypt$<saltHex>$<hashHex>`.
- NUNCA compare tokens ou hashes com `===`; utilize sempre `timingSafeEqual` em buffers de mesmo comprimento.
- NUNCA utilize emojis em codigo, mensagens de erro ou testes.

## Checklist para Novas Rotas ou Entidades
1. Adicione um validador dedicado em `src/backend/security/validation.mjs` usando `sanitizeText` e validacao estrita de tipos, tamanhos maximos, enumeracoes (`ENTRADA`/`SAIDA`, status, unidades) e limites numericos (`>= 0` ou `> 0`).
2. Aplique `applySecurityHeaders(res)` em todas as respostas HTTP (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`).
3. Proteja rotas administrativas com `requireAdminAuth(req, authSecret)` e endpoints sensiveis de autenticacao com `createRateLimiter`.
4. Leia corpos JSON exclusivamente via `readJsonBody(req, maxBytes)` para mitigar ataques de exaustao de memoria (HTTP 413).

## Validacao Individual Obrigatoria
Execute sempre ao concluir:
```powershell
npm run test:security
```
