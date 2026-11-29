#!/bin/bash
# Publica o Quiz Bíblico na VPS.
#
#   DOMAIN=quiz.exemplo.com deploy/vps/deploy.sh --setup   # primeira vez: .env, nginx e certificado TLS
#   deploy/vps/deploy.sh                                   # atualização: envia o código, reconstrói, reinicia
#
# A imagem é construída na VPS. O domínio fica salvo em /opt/quiz/.env depois do --setup.
# /admin e /host exigem usuário "admin" e as senhas geradas na VPS (ADMIN_PASSWORD e HOST_PASSWORD em /opt/quiz/.env).
set -euo pipefail

VPS="${VPS:-root@46.202.88.184}"
REMOTE=/opt/quiz
PORT=8795
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HERE="$ROOT/deploy/vps"
SETUP=0
[[ "${1:-}" == "--setup" ]] && SETUP=1

info()  { echo "[deploy] $*"; }

if [[ $SETUP == 1 ]]; then
  [[ -n "${DOMAIN:-}" ]] || { echo "Uso: DOMAIN=quiz.exemplo.com $0 --setup" >&2; exit 1; }
  info "Criando $REMOTE/.env (se ainda não existe)..."
  ssh "$VPS" REMOTE="$REMOTE" DOMAIN="$DOMAIN" bash -s <<'REMOTO'
set -euo pipefail
mkdir -p "$REMOTE"
if [[ ! -f "$REMOTE/.env" ]]; then
  umask 077
  printf 'PUBLIC_URL=https://%s\nADMIN_PASSWORD=%s\n' "$DOMAIN" "$(openssl rand -base64 18 | tr -d '/+=')" > "$REMOTE/.env"
  echo "[deploy] senha do /admin gerada em $REMOTE/.env"
fi
REMOTO
fi

# Senha do apresentador (/host), separada da do cadastro: pode ser passada a quem conduz as partidas.
# Criada também em instalações antigas que ainda não a têm.
ssh "$VPS" REMOTE="$REMOTE" bash -s <<'REMOTO'
set -euo pipefail
if [[ -f "$REMOTE/.env" ]] && ! grep -q '^HOST_PASSWORD=' "$REMOTE/.env"; then
  printf 'HOST_PASSWORD=%s\n' "$(openssl rand -base64 12 | tr -d '/+=')" >> "$REMOTE/.env"
  echo "[deploy] senha do /host gerada em $REMOTE/.env"
fi
REMOTO

DOMAIN="$(ssh "$VPS" "sed -n 's|^PUBLIC_URL=https\?://||p' $REMOTE/.env 2>/dev/null")"
[[ -n "$DOMAIN" ]] || { echo "[deploy] $REMOTE/.env não existe na VPS. Rode primeiro: DOMAIN=... $0 --setup" >&2; exit 1; }

info "Enviando código para $VPS:$REMOTE/src..."
ssh "$VPS" "mkdir -p $REMOTE/src"
rsync -az --delete \
  --exclude node_modules --exclude deploy --exclude scripts --exclude .git --exclude '*.tmp' \
  "$ROOT/" "$VPS:$REMOTE/src/"
scp -q "$HERE/docker-compose.yml" "$VPS:$REMOTE/"

info "Construindo a imagem e subindo o contêiner..."
ssh "$VPS" REMOTE="$REMOTE" PORT="$PORT" bash -s <<'REMOTO'
set -euo pipefail
cd "$REMOTE"
docker compose build app
docker compose up -d --force-recreate app
docker image prune -f >/dev/null
for _ in $(seq 1 30); do
  curl -fsS "http://127.0.0.1:$PORT/" >/dev/null 2>&1 && { echo "[deploy] servidor respondendo"; exit 0; }
  sleep 2
done
docker compose logs --tail 50 app
echo "[deploy] ERRO: o servidor não respondeu" >&2
exit 1
REMOTO

if [[ $SETUP == 1 ]]; then
  info "Configurando nginx e certificado..."
  # Só copia o site se ainda não existe: o certbot acrescenta os blocos TLS na cópia do servidor.
  sed "s/__DOMAIN__/$DOMAIN/" "$HERE/nginx-quiz.conf" | ssh "$VPS" "cat > /tmp/nginx-quiz.conf"
  ssh "$VPS" DOMAIN="$DOMAIN" bash -s <<'REMOTO'
set -euo pipefail
if [[ -f "/etc/nginx/sites-available/$DOMAIN" ]]; then
  rm /tmp/nginx-quiz.conf
else
  mv /tmp/nginx-quiz.conf "/etc/nginx/sites-available/$DOMAIN"
fi
ln -sf "/etc/nginx/sites-available/$DOMAIN" "/etc/nginx/sites-enabled/$DOMAIN"
nginx -t && systemctl reload nginx
IP=$(curl -fsS https://api.ipify.org)
# Confere num DNS público: o resolvedor da VPS guarda a resposta negativa de antes do registro.
RESOLVED=$(dig +short @1.1.1.1 A "$DOMAIN" | tail -1)
if [[ "$RESOLVED" != "$IP" ]]; then
  echo "[deploy] AVISO: $DOMAIN aponta para '${RESOLVED:-nada}', esperado $IP." >&2
  echo "[deploy] Crie o registro A e rode de novo com --setup para emitir o certificado." >&2
  exit 0
fi
certbot --nginx --non-interactive --redirect -d "$DOMAIN"
echo "[deploy] nginx e TLS prontos"
REMOTO
fi
info "Senhas (usuário: admin) — /admin: $(ssh "$VPS" "sed -n \"s/^ADMIN_PASSWORD=//p\" $REMOTE/.env | tr -d \"'\"")  /host: $(ssh "$VPS" "sed -n \"s/^HOST_PASSWORD=//p\" $REMOTE/.env | tr -d \"'\"")"

info "Pronto: https://$DOMAIN/host"
