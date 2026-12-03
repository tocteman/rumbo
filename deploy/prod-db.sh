#!/usr/bin/env bash
# Trae una copia de la base de producción a esta copia del repo (server/rumbo.db)
# y la migra a la rama actual. La base que había queda al lado, como
# server/rumbo-antes-<fecha>.db.
#
#   npm run prod-db        (o deploy/prod-db.sh; SERVER=root@otra-ip para otro servidor)
#
# El acceso es el de npm run deploy: tu llave SSH al servidor. Sin ella, falla.
# Los datos solo bajan: nada aquí escribe en el servidor, salvo un temporal.
set -euo pipefail

SERVER=${SERVER:-root@167.233.243.251}
REPO=$(cd "$(dirname "$0")/.." && pwd)
DB="$REPO/server/rumbo.db"

# En el servidor: el respaldo de SQLite (backup de node:sqlite) copia una foto
# coherente aunque el servicio esté escribiendo. Corre como el usuario rumbo y en
# solo lectura, para no dejar en /var/lib/rumbo archivos de root que el servicio no
# pueda abrir.
REMOTE=$(cat <<'EOF'
set -euo pipefail
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
chown rumbo "$tmp"
runuser -u rumbo -- node --input-type=module -e '
  import { DatabaseSync, backup } from "node:sqlite";
  const src = new DatabaseSync("/var/lib/rumbo/rumbo.db", { readOnly: true });
  await backup(src, process.argv[1]);
  src.close();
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
  OLD="$REPO/server/rumbo-antes-$(date +%Y%m%d-%H%M%S).db"
  echo "==> La base que había queda en ${OLD#"$REPO/"}"
  mv "$DB" "$OLD"
fi
mv "$DB.descargando" "$DB"

echo "==> Migrando a esta rama"
node "$REPO/server/src/db/migrate.ts" "$DB"

echo "==> Listo: datos de producción en ${DB#"$REPO/"}. Ingresa con tu usuario de producción."
