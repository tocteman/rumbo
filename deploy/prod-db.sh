#!/usr/bin/env bash
# Trae una copia de la base de producción a esta copia del repo (backend/rumbo.db)
# y la migra a la rama actual. La base que había queda al lado, como
# backend/rumbo-antes-<fecha>.db.
#
#   make prod-db           (o deploy/prod-db.sh; SERVER=root@otra-ip para otro servidor)
#
# El acceso es el de make deploy: tu llave SSH al servidor. Sin ella, falla.
# Los datos solo bajan: nada aquí escribe en el servidor, salvo un temporal.
set -euo pipefail

SERVER=${SERVER:-root@167.233.243.251}
REPO=$(cd "$(dirname "$0")/.." && pwd)
DB="$REPO/backend/rumbo.db"

# En el servidor: la API de respaldo de SQLite copia una foto coherente aunque el
# servicio esté escribiendo. Corre como el usuario rumbo y en solo lectura, para
# no dejar en /var/lib/rumbo archivos de root que el servicio no pueda abrir.
REMOTE=$(cat <<'EOF'
set -euo pipefail
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
chown rumbo "$tmp"
runuser -u rumbo -- /opt/rumbo/backend/.venv/bin/python -c '
import sqlite3, sys
src = sqlite3.connect("file:/var/lib/rumbo/rumbo.db?mode=ro", uri=True)
dst = sqlite3.connect(sys.argv[1])
src.backup(dst)
dst.close()
' "$tmp"
cat "$tmp"
EOF
)

echo "==> Copiando la base de $SERVER"
ssh "$SERVER" "$REMOTE" > "$DB.descargando" || { rm -f "$DB.descargando"; exit 1; }
if [ "$(head -c 15 "$DB.descargando")" != "SQLite format 3" ]; then
  rm -f "$DB.descargando"
  echo "Lo que llegó no es una base SQLite." >&2; exit 1
fi

if [ -e "$DB" ]; then
  OLD="$REPO/backend/rumbo-antes-$(date +%Y%m%d-%H%M%S).db"
  echo "==> La base que había queda en ${OLD#"$REPO/"}"
  mv "$DB" "$OLD"
fi
mv "$DB.descargando" "$DB"

echo "==> Migrando a esta rama"
(cd "$REPO/backend" && uv run alembic upgrade head)

echo "==> Listo: datos de producción en ${DB#"$REPO/"}. Ingresa con tu usuario de producción."
