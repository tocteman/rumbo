#!/usr/bin/env bash
# Despliega Rumbo en el servidor: corre las pruebas y compila el frontend aquí, copia
# el código a /opt/rumbo, instala dependencias, migra la base y reinicia la app y el
# simulador del GPS. Si las pruebas fallan (npm run check), no sube nada.
# La primera vez también crea el usuario y carga los datos de prueba.
#
#   npm run deploy         (o deploy/deploy.sh; SERVER=root@otra-ip para otro servidor)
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
  --exclude node_modules --exclude '*.db' --exclude '*.db-journal' --exclude .env \
  "$REPO/server" "$REPO/deploy" "$SERVER:/opt/rumbo/"
rsync -az --delete --chown=root:root "$REPO/frontend/dist" "$SERVER:/opt/rumbo/frontend/"

ssh "$SERVER" bash -s <<'REMOTE'
set -euo pipefail
# Node 24 del repositorio de NodeSource: los parches llegan con el apt upgrade de
# siempre, y node queda en /usr/bin/node, la ruta de los servicios.
if ! node --version 2>/dev/null | grep -q '^v24\.'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
id rumbo >/dev/null 2>&1 || useradd --system --home-dir /var/lib/rumbo --shell /usr/sbin/nologin rumbo
install -d -o rumbo -g rumbo -m 750 /var/lib/rumbo

# Migrar no necesita drizzle-kit: el migrador viene en drizzle-orm.
cd /opt/rumbo/server
npm ci --omit=dev

# Nada escribe en la base mientras se migra. La primera vez, los servicios no existen.
systemctl stop rumbo-simulator rumbo 2>/dev/null || true

export RUMBO_DATABASE_PATH=/var/lib/rumbo/rumbo.db

# Solo para el paso de Python a Node; se puede quitar después. La base de Python (la
# que tiene alembic_version) no se migra: se guarda al lado y se empieza de cero.
# Nunca se borra.
if [ -e "$RUMBO_DATABASE_PATH" ] && node --input-type=module -e '
  import { DatabaseSync } from "node:sqlite";
  const db = new DatabaseSync(process.argv[1], { readOnly: true });
  const py = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get("alembic_version");
  process.exit(py ? 0 : 1);
' "$RUMBO_DATABASE_PATH"; then
  saved=/var/lib/rumbo/rumbo-python-$(date +%Y%m%d).db
  [ -e "$saved" ] && saved=/var/lib/rumbo/rumbo-python-$(date +%Y%m%d-%H%M%S).db
  echo "==> La base de Python queda en $saved"
  mv "$RUMBO_DATABASE_PATH" "$saved"
  if [ -e "$RUMBO_DATABASE_PATH-journal" ]; then mv "$RUMBO_DATABASE_PATH-journal" "$saved-journal"; fi
fi

# Sin base, el seed la crea, la migra y la siembra. Con base, solo se migra.
if [ -e "$RUMBO_DATABASE_PATH" ]; then
  runuser -u rumbo -- env RUMBO_DATABASE_PATH="$RUMBO_DATABASE_PATH" node src/db/migrate.ts
else
  runuser -u rumbo -- env RUMBO_DATABASE_PATH="$RUMBO_DATABASE_PATH" node src/seed.ts
fi

# Lo que quedó del backend en Python.
rm -rf /opt/rumbo/backend
rm -f /usr/local/bin/uv /usr/local/bin/uvx

# La clave del GPS se genera en el servidor la primera vez y nunca sale de él.
if [ ! -e /etc/rumbo.env ]; then
  umask 077
  echo "RUMBO_DEVICE_KEY=$(openssl rand -hex 24)" > /etc/rumbo.env
fi

install -m 644 /opt/rumbo/deploy/rumbo.service /etc/systemd/system/rumbo.service
install -m 644 /opt/rumbo/deploy/rumbo-simulator.service /etc/systemd/system/rumbo-simulator.service
systemctl daemon-reload
systemctl enable rumbo rumbo-simulator >/dev/null 2>&1
systemctl start rumbo
systemctl start rumbo-simulator

install -m 644 /opt/rumbo/deploy/Caddyfile /etc/caddy/sites/rumbo.caddy
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl reload caddy
REMOTE

echo "Listo: https://rumbo.167-233-243-251.sslip.io"
