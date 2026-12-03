# Planes

Esta carpeta guarda los planes de los cambios grandes de Rumbo. Están escritos
para quien los implementa sin haber estado en la conversación donde se decidieron,
sea una persona o un agente. Cada plan tiene un `plan.md` con la visión general y
un documento por fase. Lee el `plan.md` entero, luego el documento de tu fase, y
síguelo de arriba abajo. Cada fase termina en una **compuerta**: una lista de
comprobaciones. No empieces la fase siguiente hasta que la compuerta pase.

## Los planes

| Plan | Qué hace | Dónde se trabaja |
|---|---|---|
| [`migracion/`](migracion/plan.md) | Reescribe el backend de Python (FastAPI) a Node (Hono, Drizzle, `node:sqlite`). El frontend no cambia. | Rama nueva `node`, en su propio worktree |
| [`worktrees/`](worktrees/plan.md) | Varias ramas a la vez, cada una en su carpeta, con su base y sus puertos, y unos datos demo que no se quedan atrás del esquema. | Rama nueva `worktrees` para su fase 1; sus fases 2 y 3, en `node` |

`migracion/inventario/` tiene cinco informes, uno por área: el mapa del backend en
Python, con cada ruta, cada mensaje de error palabra por palabra, las reglas, los
tests, los huecos y los errores encontrados. Los dos planes se apoyan en ellos.

Las dos ramas, `node` y `worktrees`, son **nuevas**: no existen todavía. Las dos
salen de `main`, **cuando `main` ya contiene** `plans/`, `scripts/worktree`,
`.worktreeinclude` y `scripts/free_ports.py`. Créalas
(`git switch -c node main`, `git switch -c worktrees main`) cuando empieces la
primera fase de cada plan. La primera fase de cada plan (migración, fase 0;
worktrees, fase 1) empieza comprobándolo.

Donde los planes se cruzan (el `package.json` de la raíz, los tests de la base, el
README, `deploy.sh`), cada uno dice quién llega primero y qué hace el otro.

### El orden

1. **`worktrees`, fase 1**, en la rama `worktrees`. Puede hacerse en cualquier
   momento, en paralelo con los pasos 2 y 3: no depende del backend. Cuando pasa su
   compuerta, se fusiona a `main` («Fusiona worktrees: una rama en su carpeta»).
2. **`migracion`, fases 0, 1, 2 y 3**, en la rama `node`: los tests de Python, el
   esqueleto, el banco de pruebas con la sesión, y el seed.
3. **`migracion`, fase 4**, en `node`: los módulos.
4. **`worktrees`, fases 2 y 3**, también en la rama `node`, cuando pasó la
   compuerta 4 de la migración: necesitan el banco de pruebas, el seed y las rutas
   (la prueba de humo pide `/api/vehicles` y otras). Antes de empezar, el paso 1
   tiene que estar fusionado y `node` lo trae con `git merge main`: estas fases usan
   `npm run worktree` y el `package.json` de la raíz. Pueden ir en paralelo con el
   paso 5.
5. **`migracion`, fase 5**, en `node`: el simulador.
6. **`migracion`, fase 6**: el cambio a Node y el borrado de Python. Empieza cuando
   pasaron todas las compuertas anteriores, de los dos planes. Al final, `node` se
   fusiona a `main` y se despliega (fase 6 dice en qué orden).

## Convenciones de los dos planes

### Idioma

- **Código en inglés:** nombres de variables, funciones, tipos, archivos, tablas,
  columnas, rutas de la API, valores guardados (`"heavy_truck"`, `"in_shop"`) y
  nombres de tests.
- **En español, todo lo que lee una persona:** comentarios, mensajes de error,
  textos de la interfaz, README, planes y commits.
- Los nombres propios y del dominio que no tienen traducción natural van en
  español: `"Cuenca"`, `cedula`.

### Cómo se escribe en español

Estas reglas salen de cómo ya está escrito el repo. Si dudas, busca un caso
parecido en el código o en `git log` y escríbelo igual.

**El español de Rumbo.** Es el español de Ecuador: llanta, cédula, sede, placa,
carro, kilometraje, licencia, derrumbe, llanta ponchada. Nada de formas de España
(«coche», «ordenador», «vosotros», «vale»). Las palabras del negocio son siempre
las mismas, también en código y en pantalla: *vehículo*, *conductor*, *sede*
(Cuenca o Guayaquil), *orden de trabajo*, *plan de mantenimiento*, *viaje*,
*asignación*, *jefe de flota*, *mecánico*, *administrador*, «En vivo».

**A quién se le habla.**
- **Interfaz:** con frases sin persona, siempre que se pueda: «Nuevo vehículo»,
  «Sin conductor asignado», «Ver más pestañas», «Página siguiente». Cuando hay que
  hablarle al usuario, se le trata de **usted**: «No tiene permiso para esta
  acción», «No puede quitar su propio rol de administrador».
- **Mensajes de error de la API:** cortos y concretos. Dicen qué está mal, sin
  disculpas y sin signos de exclamación. Tienen la forma de los que ya hay:
  «Asignación no encontrada», «Año fuera de rango», «El intervalo en km tiene que
  ser mayor que cero», «Correo o contraseña incorrectos». Nombran el campo como lo
  ve el usuario en pantalla («la placa»), no como se llama en el código (`plate`).
  No llevan punto final, salvo que tengan dos oraciones.
- **README, planes y comentarios:** se le habla de **tú** a quien desarrolla:
  «Abre…», «Corre `npm test`», «Si dudas, pregunta».

**Commits.** El título va en tercera persona, en presente y sin punto final:
«Agrega…», «Corrige…», «Mueve…», «Permite…». A veces empieza por el sujeto:
«make dev toma el primer par de puertos libres». Si hace falta, dos puntos para
decir el resultado: «Arregla la app en el teléfono: el menú oculto ocupaba media
pantalla». Las fusiones siguen la forma «Fusiona <rama>: <qué trae>». El cuerpo es
breve y explica por qué, no repite el diff.

**Comentarios en el código.** Explican el porqué o lo que no se ve a simple vista,
no lo que el código ya dice. Una o dos líneas, en oraciones completas, con punto
final. Ejemplo de `frontend/src/lib/format.ts`: «La empresa opera en Ecuador:
todas las fechas se muestran en su hora, sin importar la zona horaria del
navegador.»

**Ortografía y puntuación.**
- Tildes siempre, también en mayúsculas («Órdenes», «Último»), y la ñ.
- Signos de apertura: «¿…?», «¡…!».
- Comillas latinas para nombrar pantallas, botones o textos: «En vivo», «Guardar».
  En código y en comandos, comillas invertidas de Markdown: `npm run dev`.
- La raya «—» marca un valor vacío en pantalla, como ya hace `formatDate`.
- Las mayúsculas, solo al principio y en nombres propios: «Órdenes de trabajo», no
  «Órdenes De Trabajo».

**Números, fechas y dinero en pantalla.** Siempre con `Intl` y `es-EC`, con las
funciones de `frontend/src/lib/format.ts`: fechas `06/03/2026`, horas de 24 horas
(`10:30`), dinero en dólares con `formatMoney`, kilómetros con `formatKm`. Nunca
armes estos formatos a mano.

**Palabras técnicas.** Se dejan en inglés las que el equipo ya usa así: *commit*,
*worktree*, *seed*, *endpoint*, *stream*, *test*, *lint*. Para las acciones de git
y de despliegue se usan verbos en español: *fusionar* (merge), *desplegar*
(deploy), *subir* (push). La primera vez que una palabra técnica aparece en un
documento para alguien que puede no conocerla, se explica en pocas palabras.

**Claridad.** Oraciones cortas. Una idea por oración. Sin relleno («cabe
destacar», «es importante mencionar»). Si una frase se entiende igual sin una
palabra, la palabra sobra.

### Commits

- En español. El título va en tercera persona, en presente y sin punto final, como
  en el resto de la historia: «Agrega…», «Corrige…», «Mueve…». Mide 72 caracteres o
  menos. El cuerpo, si hace falta, explica el porqué, no el qué.
- Un commit por paso con sentido propio. Un módulo portado con sus tests es un
  commit, y no un commit por archivo.
- Los commits hechos con Claude los firma quien conduce la sesión, **Mateo
  Cárdenas**, con el mismo nombre y correo que tiene en la historia:

  ```sh
  git commit --author="$(git log --author='Mateo Cárdenas' -1 --format='%an <%ae>')"
  ```

  Y terminan con la línea:

  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  ```

- Las ramas se fusionan a `main` con un commit de fusión, como hasta ahora:
  «Fusiona node: el backend en Node».

### Antes de cada commit

`make test` (o `npm test`, después de la fase 6 de la migración) pasa entero, y
`make lint` también. Desde la fase 1 de la migración, también
`npm --prefix server test` y `npm --prefix server run lint` (en la rama `node`).
Si un test se rompe por algo que no es tuyo, no lo silencies:
anótalo y avisa.
