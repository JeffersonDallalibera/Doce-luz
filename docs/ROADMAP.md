# Roadmap — Doce Luz

Analise realizada em 2026-12-02 sobre a branch `main` (commit `74851bb` + alteracoes locais nao commitadas).

## 1. Diagnostico Atual

### O que ja existe (pronto e testado)
- ERP administrativo: login admin (scrypt + HMAC), painel com KPIs e graficos SVG, financeiro (entradas/saidas/classificacoes), clientes, produtos, catalogos, pedidos internos.
- Vitrine publica de catalogos + exportacao HTML/CSV do catalogo.
- Loja online: conta de cliente, carrinho/checkout, pedidos, recuperacao de senha, LGPD (exportar/excluir conta), historico de status, expiracao de pedidos.
- Pagamentos: modo simulado + Mercado Pago (cliente, webhook com HMAC).
- E-mail transacional: modo console + Resend, com fila `notification_outbox`.
- Estoque dinamico (movimentacoes) e integracao WhatsApp para vendedores (simulated / Evolution / Meta) — **ainda nao commitado**.
- Persistencia PostgreSQL write-through (`pg-persistence.mjs`), 9 migrations, deploy Render (`render.yaml`).
- Qualidade: `npm run agent:audit` aprovado; `npm test` com **74 testes, 0 falhas**.

### Riscos e lacunas identificados
| # | Achado | Impacto |
|---|--------|---------|
| R1 | ~1.360 linhas de alteracoes locais nao commitadas (migration 009, WhatsApp, estoque, ops-views) | Perda de trabalho; deploy desatualizado |
| R2 | Uploads de imagem gravados em disco local (`uploads/`); Render free tem disco efemero | Imagens de produtos somem a cada deploy/restart |
| R3 | Persistencia carrega todas as tabelas em memoria no boot e so suporta 1 instancia | Boot lento e consumo de RAM crescente; sem escala horizontal |
| R4 | `pg-persistence.mjs` nao possui teste automatizado (nenhuma suite o importa) | Regressoes de gravacao no banco passam despercebidas |
| R5 | `render.yaml` sem variaveis de WhatsApp/Mercado Pago e com `PAYMENT_MODE=simulated` | Producao nao reflete funcionalidades novas |
| R6 | Plano free do Render hiberna: `setInterval` de expiracao de pedidos e fila de e-mails param | Pedidos nao expiram / e-mails atrasam |
| R7 | Arquivos monoliticos: `store.mjs` (3.447L), `frontend/js/app.mjs` (3.373L), `validation.mjs` (1.518L) | Manutencao cara, alto custo de tokens para agentes |
| R8 | Sem CI (nenhum workflow em `.github/`) | Testes so rodam localmente |
| R9 | Sem estrategia de backup/restore documentada | Risco de perda de dados financeiros |
| R10 | Papeis de admin sao todos equivalentes (ADMIN/OWNER/SUPERADMIN); sem perfil de vendedor/operador | Sem controle de acesso granular |
| R11 | Manifest PWA existe, mas sem service worker | App nao instalavel offline / sem cache |

### Postura de seguranca

Controles ja presentes: scrypt com `timingSafeEqual`, token HMAC-SHA256 com `exp`, cookie `HttpOnly; SameSite=Strict`, CSP + `X-Frame-Options` + `nosniff` + COOP, rate limit em login/reset/pedidos/webhook, validacao de upload por magic bytes e limite de 5MB, assinatura HMAC nos webhooks Mercado Pago e Meta, `AUTH_SECRET >= 32` exigido em producao, erros 500 sem stack para o cliente, `audit_logs` nas acoes de admin, `.env` fora do git, `npm audit` sem vulnerabilidades.

| # | Achado | Severidade | Impacto |
|---|--------|-----------|---------|
| S1 | `POST /api/webhooks/whatsapp` so valida assinatura no modo `meta`; nos modos `evolution`/`simulated` aceita qualquer requisicao, e o servico cria pedidos (`CADASTRO_VENDA`) e entradas de estoque | **Critica** | Qualquer pessoa que conheca o telefone de um vendedor forja vendas e movimentos de estoque |
| S2 | `getClientIp` confia no primeiro valor de `X-Forwarded-For` (controlado pelo cliente) | Alta | Bypass de todo o rate limit (brute force de login, spam de pedidos/reset) |
| S3 | Token admin guardado em `localStorage` alem do cookie; logout nao revoga o token (stateless, TTL 8h); troca de senha nao invalida sessoes | Alta | XSS ou token vazado vale por ate 8h sem como derrubar |
| S4 | Admin sem 2FA e com papeis equivalentes (ADMIN/OWNER/SUPERADMIN) | Alta | Senha do admin vira acesso total ao financeiro e dados de clientes |
| S5 | Rate limiter e estado anti-abuso em memoria (zera a cada restart/hibernacao do Render) | Media | Limites contornaveis provocando restart; nao funciona com 2+ instancias |
| S6 | Sem `Strict-Transport-Security` (HSTS) | Media | Downgrade para HTTP no primeiro acesso |
| S7 | scrypt com `N=16384` (abaixo da recomendacao OWASP atual `N=2^17`) | Baixa | Hashes mais baratos de quebrar se o banco vazar |
| S8 | CSP com `style-src 'unsafe-inline'` | Baixa | Reduz a protecao contra injecao de CSS |
| S9 | Sem politica de retencao LGPD para `whatsapp_messages`, `audit_logs`, IPs e consentimentos; sem DPO/registro de tratamento | Media | Risco regulatorio e dados pessoais guardados indefinidamente |
| S10 | Sem varredura automatica (secret scanning, CodeQL, Dependabot) e sem monitoramento/alerta de eventos de seguranca | Media | Vazamentos e ataques so percebidos tarde |
| S11 | Postgres usado com um unico usuario para migrations e aplicacao; backups sem criptografia definida | Media | Comprometimento do app = DDL total no banco |

## 2. Roadmap por Fases

### Fase 0 — Estabilizacao (imediato, 1 semana)
- [ ] Commitar as alteracoes locais em commits tematicos (estoque + migration 009, WhatsApp, frontend ops-views, testes). (R1)
- [ ] Rodar `micro-sql-reviewer` na migration 009 antes do commit.
- [ ] Atualizar `docs/ARCHITECTURE.md` com contratos de loja, pagamentos, estoque e WhatsApp (hoje documenta apenas ate a migration 006).
- [ ] CI no GitHub Actions: `npm run agent:audit` + `npm test` em cada push/PR (Node 20). (R8)
- [ ] Completar `render.yaml` com variaveis `WHATSAPP_*`, `EVOLUTION_*`, `MP_*` (todas `sync: false`). (R5)
- [x] **Seguranca urgente:** autenticar o webhook WhatsApp em todos os modos (token secreto no header/URL da Evolution validado com `timingSafeEqual`; recusar `simulated` quando `NODE_ENV=production`). (S1)
- [x] **Seguranca urgente:** `getClientIp` com configuracao `TRUST_PROXY_HOPS` (usar o IP adicionado pelo proxy do Render, nao o primeiro da lista). (S2)
- [ ] Adicionar header HSTS quando em producao/HTTPS. (S6)

### Fase 1 — Producao confiavel (2-3 semanas)
- [ ] Armazenamento de imagens externo (Cloudflare R2 / S3-compativel ou bytea no Postgres) atras de interface `storage` injetavel. (R2)
- [ ] Teste de integracao do `pg-persistence` usando Postgres em CI (service container), sem exigir banco local. (R4)
- [ ] Mover tarefas periodicas (expiracao de pedidos, envio da `notification_outbox`) para execucao idempotente disparada tambem por cron externo (Render Cron Job ou endpoint protegido). (R6)
- [ ] Backup diario do Postgres (Neon branching/PITR ou `pg_dump` agendado) + procedimento de restore documentado. (R9)
- [ ] Ativar Mercado Pago em producao (credenciais de producao, teste ponta-a-ponta com sandbox antes).
- [ ] Logs estruturados (JSON) com `requestId` e endpoint `/api/health` checando o banco.

### Fase 2 — Qualidade de codigo e escala (3-4 semanas)
- [ ] Quebrar `store.mjs` por dominio (`store/financial.mjs`, `store/catalog.mjs`, `store/shop.mjs`, `store/stock.mjs`, `store/whatsapp.mjs`) mantendo a API publica de `createMemoryStore`. (R7)
- [ ] Quebrar `frontend/js/app.mjs` em views por modulo (financeiro, clientes, produtos, catalogos) seguindo o padrao de `store-views.mjs` / `ops-views.mjs`. (R7)
- [ ] Separar `validation.mjs` por dominio.
- [ ] Evoluir persistencia para adaptador SQL por consulta nas tabelas de maior volume (`financial_entries`, `stock_movements`, `whatsapp_messages`, `audit_logs`), com paginacao. (R3)
- [ ] Service worker para cache do shell e da vitrine (PWA instalavel). (R11)

### Fase 3 — Funcionalidades de negocio (continuo)
- [ ] Perfis de acesso: OWNER, ADMIN, VENDEDOR, FINANCEIRO, com permissoes por rota e trilha em `audit_logs`. (R10)
- [ ] Frete e entrega: calculo por CEP/faixa, retirada no local, taxa no checkout.
- [ ] Cupons de desconto e promocoes por catalogo.
- [ ] Contas a pagar/receber com vencimento, recorrencia (custos fixos) e alertas.
- [ ] Relatorios: DRE mensal, fluxo de caixa projetado, curva ABC de produtos, exportacao CSV/PDF.
- [ ] Ficha tecnica / custo de producao (insumos -> produto) com baixa automatica de insumos.
- [ ] Notificacoes ao cliente por WhatsApp (status do pedido) reaproveitando o provider existente.
- [ ] Emissao de NF-e/NFC-e via integrador (avaliar necessidade fiscal).

### Trilha de Seguranca (transversal, acompanha as fases)

**Camada 1 — Borda e transporte (Fase 0/1)**
- [ ] S1, S2 e S6 acima (Fase 0).
- [ ] Rate limit persistente no Postgres (tabela `rate_limit_buckets`, migration 010) ou Redis, com bloqueio progressivo por conta alem de por IP. (S5)
- [ ] Limite global por IP para rotas publicas e tamanho maximo de corpo por rota revisado.
- [ ] Evolution API: porta ligada apenas a `127.0.0.1` ou rede privada, `AUTHENTICATION_API_KEY` forte, nunca exposta publicamente.

**Camada 2 — Identidade e sessao (Fase 1)**
- [ ] Sessao somente por cookie `HttpOnly; Secure; SameSite=Strict`; remover token do `localStorage`. (S3)
- [ ] Revogacao: `jti` + tabela `auth_sessions` (ou `token_version` por usuario) checada a cada requisicao; logout, troca de senha e "sair de todos os dispositivos" invalidam tokens. (S3)
- [ ] Token de acesso curto (15-30 min) + renovacao deslizante.
- [ ] 2FA TOTP para admins (RFC 6238 com `node:crypto`, sem dependencia externa) + codigos de recuperacao. (S4)
- [ ] Politica de senha (tamanho minimo, bloqueio de senhas vazadas comuns) e aviso por e-mail de novo login/troca de senha.
- [ ] Recusar no boot de producao `ADMIN_PASSWORD` igual ao valor do `.env.example`.
- [ ] Rehash transparente no login para scrypt `N=2^17` (formato do hash ja guarda o algoritmo). (S7)

**Camada 3 — Autorizacao e dados (Fase 2/3)**
- [ ] RBAC: OWNER, ADMIN, FINANCEIRO, VENDEDOR com matriz de permissoes por rota e testes de acesso negado por papel. (S4/R10)
- [ ] Usuarios Postgres separados: `doceluz_migrator` (DDL) e `doceluz_app` (somente DML nas tabelas necessarias). (S11)
- [ ] Criptografia em repouso de campos sensiveis (CPF/CNPJ, telefone) com AES-256-GCM via `node:crypto` e chave em variavel de ambiente rotacionavel.
- [ ] Backups criptografados e teste de restore trimestral. (S11/R9)
- [ ] CSP sem `'unsafe-inline'` (mover estilos inline para classes ou usar nonce). (S8)
- [ ] Remover metadados EXIF das imagens enviadas.

**Camada 4 — LGPD e governanca (Fase 2)**
- [ ] Politica de retencao com job de expurgo: `whatsapp_messages`, `password_reset_tokens`, `payment_webhook_events`, IPs em `audit_logs`. (S9)
- [ ] Pagina publica de Politica de Privacidade e Termos versionados ligados a `lgpd_consents`.
- [ ] Registro das operacoes de tratamento e canal do titular (ja ha exportar/excluir conta; incluir correcao e revogacao de consentimento).

**Camada 5 — Deteccao e resposta (Fase 1/2)**
- [ ] GitHub: secret scanning, Dependabot e CodeQL; `npm audit --omit=dev` no CI. (S10)
- [ ] Log estruturado de eventos de seguranca (login falho, bloqueio por rate limit, webhook com assinatura invalida, acesso negado) com alerta por e-mail acima de um limiar. (S10)
- [ ] Tela de auditoria no admin consultando `audit_logs` (quem, o que, quando, IP).
- [ ] Runbook de incidente: rotacao de `AUTH_SECRET`, `MP_*`, `RESEND_API_KEY`, `EVOLUTION_API_KEY`; derrubar sessoes; comunicacao ANPD/titulares.
- [ ] Revisao AppSec periodica com `micro-security-checker` e `/security-review` a cada feature.

## 3. Ordem Recomendada
1. Fase 0 completa, **com S1 e S2 primeiro** (falhas exploraveis hoje), depois commit e CI.
2. R2 (imagens) e R9 (backup) da Fase 1 — sao os riscos de perda de dados — junto com a Camada 2 de seguranca (sessao/revogacao/2FA).
3. Restante da Fase 1, depois Fase 2 (refatoracao com testes ja cobrindo).
4. Fase 3 priorizada com o negocio (sugestao: perfis de acesso -> frete -> contas a pagar/receber).

## 4. Execucao com Agentes
- Cada item multi-camada: `/feature` (orquestrador em ondas, `feature-spec.md`).
- DBA para novas migrations (010+), Backend/Frontend/Security nos respectivos dominios.
- Gate final: `micro-test-gate` + `/review-cruzado` sobre o diff.
