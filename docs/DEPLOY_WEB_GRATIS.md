# Guia de Publicacao Web 100% Gratuita (Sem CNPJ) — Doce Luz + WhatsApp Evolution API

---

## Opcao 1 (Recomendada — Aceita CPF, 24h/dia sem hibernar): Google Cloud Always Free (`e2-micro`)

O Google Cloud oferece **1 VM gratuita para sempre** (aceita **CPF**) com disco persistente de 30 GB e IP externo gratuito.
Como a `e2-micro` tem 1 GB de RAM, usamos o arquivo ultraleve `docker/prod/docker-compose.light.yml` + **Neon PostgreSQL (gratis)** + **Upstash Redis (gratis)** (~330 MB RAM total na VM).

### Passo 1 — Criar Banco e Redis Gratuitos (sem CNPJ e sem cartao)
1. **Neon PostgreSQL** (`https://neon.tech` — voce ja usa para o Doce Luz): crie um segundo database chamado `evolution` no mesmo projeto (ou use `?schema=evolution` na URL) e copie a `EVOLUTION_DATABASE_URL`.
2. **Upstash Redis** (`https://upstash.com` — plano Free): crie 1 banco Redis gratuito e copie a URL `rediss://...` para `EVOLUTION_REDIS_URL`.

### Passo 2 — Criar a VM Gratuita no Google Cloud (com CPF)
1. Acesse `https://console.cloud.google.com` -> **Compute Engine -> VM Instances -> Create Instance**.
2. Para ficar **100% dentro do Always Free (R$ 0,00)**:
   - **Region**: escolha **us-central1**, **us-west1** ou **us-east1** (obrigatorio para o nivel gratuito).
   - **Machine type**: `e2-micro` (2 vCPU compartilhadas, 1 GB memoria).
   - **Boot disk**: **Ubuntu 24.04 LTS**, tipo **Standard persistent disk**, tamanho **30 GB**.
   - **Firewall**: marque **Allow HTTP traffic** e **Allow HTTPS traffic**.
3. Anote o **External IP** da VM.

### Passo 3 — Dominio Gratuito para HTTPS Automatico
1. Em `https://www.duckdns.org` (gratis), crie 2 subdominios apontando para o **External IP** da VM:
   - `doceluz-loja.duckdns.org` (`APP_DOMAIN`)
   - `doceluz-evo.duckdns.org` (`EVO_DOMAIN`)

### Passo 4 — Subir na VM (SSH direto pelo navegador no console do Google Cloud)
Clique em **SSH** ao lado da VM no Google Cloud e execute:
```bash
# 1. Criar 2 GB de swap para folga de memoria
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# 2. Instalar Docker
sudo apt update && sudo apt install -y docker.io docker-compose-v2 git

# 3. Clonar o projeto e configurar .env
git clone <URL_DO_SEU_REPOSITORIO_GIT> doce-luz
cd doce-luz/docker/prod
cp .env.prod.example .env
nano .env
# Adicione no .env tambem:
# EVOLUTION_DATABASE_URL=postgresql://... (do Neon)
# EVOLUTION_REDIS_URL=rediss://... (do Upstash)

# 4. Subir Doce Luz + Evolution API + HTTPS Caddy
sudo docker compose -f docker-compose.light.yml up -d --build
```

### Passo 5 — Conectar o WhatsApp na Nuvem (1 unica vez)
1. Abra `https://<EVO_DOMAIN>/manager` com sua `EVOLUTION_API_KEY`.
2. Crie a instancia `doceluz` (`Groups Ignore = false`, webhook `http://doceluz-app:3000/api/webhooks/whatsapp`, evento `MESSAGES_UPSERT`).
3. Escaneie o QR Code no WhatsApp. Pronto — funciona **24h/dia com seu PC desligado**!

---

## Opcao 2 (Sem CNPJ e Sem Cartao de Credito): Render Free + Neon + Upstash

Se nao quiser cadastrar cartao nem no Google Cloud:
1. Crie conta gratuita em `https://render.com` (nao pede CNPJ nem cartao).
2. **Servico 1 (Doce Luz)**: New -> Web Service -> conecte seu repositorio Git -> Runtime **Docker** (usa o `Dockerfile` da raiz) -> plano **Free** -> configure `DATABASE_URL`, `AUTH_SECRET`, `WHATSAPP_MODE=evolution`, `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE=doceluz`, `WHATSAPP_ALLOWED_GROUP_JID=120363433889008112@g.us`.
3. **Servico 2 (Evolution API)**: New -> Web Service -> **Deploy an existing image from a registry** -> imagem `evoapicloud/evolution-api:latest` -> plano **Free** -> configure `DATABASE_CONNECTION_URI` (Neon), `CACHE_REDIS_URI` (Upstash), `AUTHENTICATION_API_KEY` e `WEBHOOK_GLOBAL_URL=https://<sua-url-doceluz>.onrender.com/api/webhooks/whatsapp`.
4. **Manter acordado**: crie um monitor gratuito em `https://cron-job.org` fazendo `GET` a cada 10 minutos em `https://<sua-url-doceluz>.onrender.com/api/health` e `https://<sua-url-evo>.onrender.com/`.
   - *Observacao*: no Render Free, fotos enviadas para `/uploads` local resetam em redeploys (as fotos do catalogo em `assets/catalogo/` e todos os dados no PostgreSQL Neon permanecem intactos).

---

## Opcao 3 (Imediata Hoje em 1 Minuto, usando seu PC ligado): Cloudflare Tunnel
```powershell
winget install Cloudflare.cloudflared
cloudflared tunnel --url http://127.0.0.1:3000
```
Gera uma URL `https://*.trycloudflare.com` gratuita apontando para o seu Doce Luz local.
