#!/usr/bin/env bash
# Despliega Rumbo en el servidor: corre las pruebas y compila el frontend aquí, copia
# el código a /opt/rumbo, instala dependencias, migra la base y reinicia la app y el
# simulador del GPS. Si las pruebas fallan (npm run check), no sube nada.
# La primera vez también crea el usuario y carga los datos de prueba.
#
#   make deploy            (o deploy/deploy.sh; SERVER=root@otra-ip para otro servidor)
set -euo pipefail

SERVER=${SERVER:-root@167.233.243.251}
REPO=$(cd "$(dirname "$0")/.." && pwd)

# Se sube lo que hay en esta carpeta, sea cual sea la rama: solo se despliega main,
# sin cambios pendientes e igual a origin/main.
no() { echo "No se despliega: $1" >&2; exit 1; }
git -C "$REPO" fetch -q origin main
[ "$(git -C "$REPO" rev-parse --abbrev-ref HEAD)" = main ] || no "no estás en main."
[ -z "$(git -C "$REPO" status --porcelain)" ] || no "hay cambios sin commit."
[ "$(git -C "$REPO" rev-parse HEAD)" = "$(git -C "$REPO" rev-parse origin/main)" ] \
  || no "main no está igual a origin/main (falta push o pull)."

echo "==> Tests, lint y deriva del esquema"
(cd "$REPO" && npm run check) || no "las pruebas fallan."

(cd "$REPO/frontend" && npm run build)

rsync -az --delete --chown=root:root \
  --exclude .venv --exclude __pycache__ --exclude '*.db' --exclude .env \
  --exclude .pytest_cache --exclude .ruff_cache \
  "$REPO/backend" "$REPO/deploy" "$SERVER:/opt/rumbo/"
rsync -az --delete --chown=root:root "$REPO/frontend/dist" "$SERVER:/opt/rumbo/frontend/"

ssh "$SERVER" bash -s <<'REMOTE'
set -euo pipefail
command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin sh
id rumbo >/dev/null 2>&1 || useradd --system --home-dir /var/lib/rumbo --shell /usr/sbin/nologin rumbo
install -d -o rumbo -g rumbo -m 750 /var/lib/rumbo

cd /opt/rumbo/backend
UV_PYTHON_DOWNLOADS=never uv sync --frozen --no-dev

export RUMBO_DATABASE_PATH=/var/lib/rumbo/rumbo.db
fresh=$([ -e "$RUMBO_DATABASE_PATH" ] && echo no || echo yes)
runuser -u rumbo -- env RUMBO_DATABASE_PATH="$RUMBO_DATABASE_PATH" .venv/bin/alembic upgrade head
if [ "$fresh" = yes ]; then
  runuser -u rumbo -- env RUMBO_DATABASE_PATH="$RUMBO_DATABASE_PATH" .venv/bin/python -m app.seed
fi

# La clave del GPS se genera en el servidor la primera vez y nunca sale de él.
if [ ! -e /etc/rumbo.env ]; then
  umask 077
  echo "RUMBO_DEVICE_KEY=$(openssl rand -hex 24)" > /etc/rumbo.env
fi

install -m 644 /opt/rumbo/deploy/rumbo.service /etc/systemd/system/rumbo.service
install -m 644 /opt/rumbo/deploy/rumbo-simulator.service /etc/systemd/system/rumbo-simulator.service
systemctl daemon-reload
systemctl enable rumbo rumbo-simulator >/dev/null 2>&1
systemctl restart rumbo
systemctl restart rumbo-simulator

install -m 644 /opt/rumbo/deploy/Caddyfile /etc/caddy/sites/rumbo.caddy
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl reload caddy
REMOTE

echo "Listo: https://rumbo.167-233-243-251.sslip.io"
