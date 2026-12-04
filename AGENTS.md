# Contexto e instrucciones para trabajar en Rumbo

## Alcance

Este archivo aplica a este repositorio y sus subdirectorios. Rumbo es una aplicación web de gestión de flota de Transportes Rumbo Austral, con contexto operativo de Ecuador. Incluye vehículos, conductores, asignaciones, kilometraje, mantenimiento, órdenes de trabajo, viajes, carga, incidentes y seguimiento en vivo. Los roles son administrador, jefe de flota y mecánico.

Trabaja dentro de Rumbo; no modifiques proyectos vecinos para resolver tareas de este repositorio. Conserva los cambios existentes del usuario. Lee el código y los scripts actuales antes de actuar: este documento orienta, pero no reemplaza su comprobación.

## Arquitectura actual

- Frontend SPA con React, TypeScript, React Router y Vite. Usa Kumo, Tailwind y componentes compartidos propios.
- Consultas HTTP mediante `frontend/src/api/client.ts`; TanStack Query administra la caché. Reutiliza las claves e invalidaciones existentes.
- Backend monolítico modular en Node.js con Hono y validación Zod. Rutas en `server/src/api/`, esquemas de entrada en `server/src/schemas/` y lógica compartida en `server/src/services/`.
- SQLite mediante `node:sqlite` y Drizzle ORM. Esquema en `server/src/db/schema.ts`; migraciones en `server/drizzle/`.
- Separación flexible por capas: algunas rutas consultan directamente la base. No introduzcas repositorios, microservicios ni abstracciones adicionales sin una necesidad concreta.
- `createApp(db, options)` en `server/src/app.ts` recibe las dependencias y permite probar la aplicación sin escuchar puertos. `server/src/server.ts` abre la base, aplica migraciones e inicia HTTP.
- En producción el servidor sirve también el frontend compilado. El seguimiento en vivo usa Server-Sent Events (SSE). La telemetría utiliza una clave de equipo; las pantallas utilizan sesiones.
- El backend Python/FastAPI ya fue reemplazado por Node. Las referencias a Python en planes históricos no son instrucciones para restaurarlo.

## Mapa del repositorio

| Ubicación | Responsabilidad |
| --- | --- |
| `frontend/src/pages/` | Pantallas y formularios |
| `frontend/src/components/`, `frontend/src/rumbo/` | Componentes y presentación compartida |
| `frontend/src/lib/` | Formatos, consultas y utilidades |
| `server/src/` | Aplicación, API, servicios, datos demo y simulador |
| `server/test/`, `frontend/src/**/*.test.ts` | Pruebas automatizadas |
| `e2e/` | Pruebas de navegador con Playwright |
| `scripts/` | Desarrollo local, puertos y worktrees |
| `deploy/`, `.github/workflows/` | Despliegue e integración continua |
| `docs/curso/` | Material educativo y ejercicios OCR; no es una función integrada del producto |
| `docs/en-vivo/` | Documentación y capturas |
| `plans/` | Planes e inventarios históricos; comprueba si cada fase ya está implementada |
| `.claude/skills/` | Herramientas e instrucciones para asistentes |
| `contexto.html` | Resumen de contexto elaborado durante la revisión local; puede quedar desactualizado |

No elimines un archivo solo porque no aparece en los imports: pruebas, configuraciones, migraciones, recursos públicos y scripts pueden cargarse por convenciones o comandos.

## Entorno y comandos

Requiere **Node.js 24 o superior**. Comprueba `node --version` en la terminal que ejecutará los comandos. Usa npm y respeta los lockfiles; instala con `npm ci`.

Ejecuta desde la raíz de Rumbo:

| Comando | Uso |
| --- | --- |
| `npm run setup` | Instala servidor e interfaz y recrea la base con datos demo; solo para una instalación nueva o un reinicio de datos solicitado |
| `npm run dev` | Inicia API e interfaz, instala dependencias si hace falta y busca puertos libres |
| `npm run simulate` | Inicia el simulador GPS; úsalo cuando la tarea requiera simulación |
| `npm test` | Tests del servidor y del frontend |
| `npm run lint` | TypeScript del servidor, oxlint y comprobación de colores del frontend |
| `npm run check` | Tests y lint; no incluye las pruebas de navegador |
| `npm run build` | Comprueba TypeScript del frontend y genera su compilación |
| `npm start` | Inicia el servidor; necesita el frontend compilado para servir la interfaz |
| `npm ci --prefix e2e` | Instala dependencias de pruebas de navegador |
| `npm run test:e2e` | Ejecuta Playwright; necesita su navegador instalado |
| `npm --prefix server run db:generate` | Genera migraciones después de modificar el esquema |
| `npm --prefix server run migrate` | Aplica migraciones a la base configurada |
| `npm run worktree -- <rama>` | Prepara otra copia de trabajo para una rama |

El frontend normalmente está en `http://rumbo.localhost:5173` y la API en el puerto `8000`. Los puertos pueden cambiar si están ocupados: usa la URL impresa por `npm run dev`. El host depende del nombre de la carpeta para separar cookies entre copias.

La configuración se define en `server/src/config.ts`, lee `server/.env` y da prioridad a las variables de entorno. La base predeterminada es `server/rumbo.db`. No imprimas secretos ni versiones completas de archivos `.env`.

## Datos y cambios de comportamiento

- `npm run seed` y `npm run setup` recrean datos. No los ejecutes sobre una base existente como paso rutinario para arrancar o corregir errores.
- No ejecutes `npm run deploy` ni `npm run prod-db` como verificación local: operan sobre infraestructura externa. Úsalos dentro de una tarea que autorice esa operación.
- Mantén la coherencia entre viajes, lecturas del odómetro, asignaciones, incidentes y órdenes de trabajo. Revisa los servicios y tests relacionados antes de cambiar una regla.
- Valida las entradas y los permisos en el servidor; ocultar un botón no sustituye la autorización.
- Reutiliza transacciones para operaciones que deban guardarse juntas y consultas parametrizadas con Drizzle.
- Si cambia el esquema, genera y revisa la migración correspondiente. No reescribas migraciones ya aplicadas para introducir cambios nuevos.
- No subas bases de datos, secretos, `node_modules/` ni archivos compilados al repositorio.

## Convenciones

- Código y nombres técnicos en inglés; comentarios, mensajes de error, interfaz y documentación en español.
- Usa el vocabulario ecuatoriano del proyecto: vehículo, conductor, placa, llanta, cédula, kilometraje, sede y orden de trabajo.
- Interfaz preferentemente impersonal; cuando se dirija a una persona, utiliza «usted».
- Reutiliza `frontend/src/lib/format.ts` para fechas, dinero y kilometraje. Respeta la zona horaria operativa y los ayudantes de reloj existentes; evita incorporar `Date.now()` donde impida pruebas deterministas.
- Reutiliza componentes, colores y estilos existentes antes de crear variantes nuevas. Conserva etiquetas de formularios, navegación con teclado y mensajes comprensibles.
- Mantén los cambios acotados al pedido y evita refactorizaciones incidentales o nuevas dependencias innecesarias.
- Si se solicita un commit, usa un título breve en español, en tercera persona del presente: «Agrega…», «Corrige…». Respeta la identidad Git configurada; no copies autores o atribuciones de planes antiguos.

## Verificación y entrega

- Ejecuta las pruebas pertinentes al cambio. Para cambios de código listos para integrar, ejecuta `npm run check`; si afecta al frontend, también `npm run build`.
- Para cambios de flujos de usuario, utiliza los tests de Playwright pertinentes y verifica la pantalla cuando sea posible. No apuntes pruebas que escriben datos a una instancia compartida o de producción.
- Para cambios únicamente documentales, comprueba exactitud de comandos, referencias y enlaces; no hace falta ejecutar toda la suite.
- No ocultes fallos preexistentes: distingue lo que causó tu cambio de lo que ya fallaba y reporta los bloqueos.
- Al entregar, indica qué cambió, qué comprobaciones ejecutaste y cuáles quedaron pendientes. No presentes una revisión estática como una prueba de funcionamiento.

## Contexto de la revisión inicial

Se revisó el historial hasta `463d43b` (4 de diciembre de 2026): 245 commits y 310 archivos versionados antes de agregar los documentos de contexto. El análisis estático no encontró archivos de código claramente huérfanos ni imports locales inexistentes; esto no demuestra que cada exportación se use.

La instalación local con Node 24 se completó, se cargaron datos demo y respondieron tanto el frontend como `/api/health`. Esa comprobación no equivale a ejecutar la suite de tests, validar producción o probar dispositivos GPS físicos. Estos datos son una referencia histórica, no un estado garantizado para futuras sesiones.
