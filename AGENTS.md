# Guía para agentes

## Proyecto

Rumbo es una aplicación para gestionar la flota de Transportes Rumbo Austral. El backend actual está en Node.js y TypeScript; la interfaz es una SPA React. La base de datos es SQLite.

## Estructura

- `server/src/api/`: rutas HTTP y validación de entrada.
- `server/src/services/`: reglas de negocio y consultas de aplicación.
- `server/src/db/schema.ts`: esquema Drizzle, tablas y tipos compartidos del modelo.
- `server/src/db/migrate.ts` y `server/src/db/migrations/`: migraciones.
- `server/src/schemas/`: esquemas Zod usados para validar solicitudes.
- `frontend/src/pages/`: pantallas; `frontend/src/components/` y `frontend/src/rumbo/`: componentes compartidos.
- `frontend/src/api/` y `frontend/src/lib/`: cliente HTTP, tipos y utilidades del frontend.
- `e2e/`: pruebas de extremo a extremo; `scripts/` y `deploy/`: desarrollo y despliegue.

Las entidades principales incluyen usuarios y sesiones, vehículos, conductores y asignaciones, planes y registros de mantenimiento, lecturas del odómetro, órdenes de trabajo, viajes, posiciones y eventos/incidentes. Revisa el esquema y los servicios relacionados antes de modificar una relación o regla de negocio.

## Comandos

Usa los comandos desde la raíz, salvo que una tarea requiera trabajar en un paquete concreto:

- `npm run setup`: instala dependencias y prepara/siembra la base local.
- `npm run dev`: inicia API y frontend.
- `npm test`: ejecuta las pruebas de servidor y frontend.
- `npm run lint`: ejecuta TypeScript/Oxlint.
- `npm run check`: pruebas y lint, como la CI.
- `npm run test:e2e`: pruebas de navegador.
- `npm run build`: compila el frontend.
- `npm run seed`: rehace y siembra la base local.

No ejecutes `seed` en una base que el usuario necesite conservar: el script rehace los datos.

## Convenciones de cambios

- Mantén TypeScript en servidor y cliente. La API usa Hono, Drizzle y Zod; el frontend usa React, React Router y TanStack Query.
- Sigue el flujo existente: rutas en `api/`, lógica reutilizable en `services/`, validación en `schemas/` y acceso a datos mediante Drizzle.
- Al cambiar el esquema, actualiza la migración correspondiente y comprueba que el esquema y las migraciones sigan coincidiendo.
- Respeta autenticación, roles y permisos en el backend; ocultar una acción en la interfaz no sustituye la autorización del servidor.
- Conserva los formatos y reglas de fechas, zona horaria, dinero y kilometraje definidos por los módulos existentes.
- No añadas dependencias ni cambies datos de producción como parte de una tarea ordinaria.
- Ejecuta verificaciones solo cuando la tarea las pida o cuando sean necesarias para validar un cambio solicitado; informa qué se ejecutó.
