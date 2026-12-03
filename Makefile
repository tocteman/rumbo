API_PORT ?= 8000
WEB_PORT ?= 5173
SPEED ?= 1
export RUMBO_API_PORT = $(API_PORT)
export RUMBO_WEB_PORT = $(WEB_PORT)

.PHONY: setup api web dev test lint seed simulate build start deploy prod-db worktree

setup:
	cd backend && uv sync && uv run alembic upgrade head && uv run python -m app.seed
	cd frontend && npm ci

api:
	cd backend && uv run uvicorn app.main:app --reload --host 127.0.0.1 --port $(API_PORT)

web:
	cd frontend && npm run dev

# Antes de arrancar, pone la carpeta al día: instala el frontend si cambió su
# lockfile y aplica las migraciones pendientes. Nunca vuelve a sembrar: los datos
# de prueba se quedan como los dejaste (make seed los rehace). El backend no
# necesita la comprobación del lockfile: uv run sincroniza con uv.lock solo.
# Toma el primer par libre desde 8000 y 5173: otra copia del repo (un clon o un
# worktree) puede estar corriendo ya en esos puertos.
dev:
	@if [ ! -e frontend/node_modules/.package-lock.json ]; then \
	  echo "==> Instalando el frontend: falta frontend/node_modules"; \
	  cd frontend && npm ci; \
	elif [ frontend/package-lock.json -nt frontend/node_modules/.package-lock.json ]; then \
	  echo "==> Instalando el frontend: cambió frontend/package-lock.json"; \
	  cd frontend && npm ci; \
	fi
	@cd backend && uv run alembic upgrade head
	@set -- $$(uv run --no-project python scripts/free_ports.py $(API_PORT) $(WEB_PORT)) || exit 1; \
	echo "==> Rumbo en http://$(notdir $(CURDIR)).localhost:$$2 (API en el puerto $$1)"; \
	trap 'kill 0' INT TERM EXIT; \
	$(MAKE) --no-print-directory api API_PORT=$$1 WEB_PORT=$$2 & \
	$(MAKE) --no-print-directory web API_PORT=$$1 WEB_PORT=$$2 & \
	wait

test:
	cd backend && uv run pytest
	cd frontend && npm test

lint:
	cd backend && uv run ruff check .
	cd frontend && npm run lint

seed:
	cd backend && uv run python -m app.seed

# El GPS de los camiones, simulado, contra la API local. SPEED=30 acelera el tiempo.
simulate:
	cd backend && uv run python -m app.simulator --speed $(SPEED) --url http://127.0.0.1:$(API_PORT)

build:
	cd frontend && npm run build

# Un solo proceso: la API sirve también el frontend compilado (make build antes).
start:
	cd backend && uv run uvicorn app.main:app --host 127.0.0.1 --port $(API_PORT)

# Al servidor (167.233.243.251): https://rumbo.167-233-243-251.sslip.io
deploy:
	deploy/deploy.sh

# Copia la base de producción a esta copia del repo (requiere acceso SSH al servidor).
prod-db:
	deploy/prod-db.sh

# Una rama en su propia carpeta, al lado de la principal: ../rumbo-<rama>, lista
# para make dev (su propia base y, al correr, sus propios puertos). Con prod=1,
# con una copia de la base de producción en vez de los datos de prueba.
#   make worktree name=viajes [prod=1]
# Al fusionar la rama, se borra con git worktree remove y git branch -d.
worktree:
	@test -n "$(name)" || { echo "Uso: make worktree name=<rama> [prod=1]" >&2; exit 1; }
	@main=$$(dirname "$$(git rev-parse --path-format=absolute --git-common-dir)"); \
	dir="$$main-$(name)"; \
	if git show-ref --verify --quiet refs/heads/$(name); then \
	  git worktree add "$$dir" $(name); \
	else \
	  git worktree add "$$dir" -b $(name) main; \
	fi && \
	$(MAKE) --no-print-directory -C "$$dir" setup && \
	{ [ -z "$(prod)" ] || $(MAKE) --no-print-directory -C "$$dir" prod-db; } && \
	echo "==> Listo: cd $$dir && make dev"
