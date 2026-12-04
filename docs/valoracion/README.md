# Valoración de la flota

Valoración de mercado de los 40 vehículos de la base demo de Rumbo al 4 de diciembre
de 2026, y el prototipo de cómo guardarla y mostrarla en la app.

## Lo primero: el libro que llegó no es la flota de Rumbo

El libro `Valuacion_Flota_Ecuador_Dic2026.xlsx` trae 30 unidades con placas como
`AAQ-8799` y `ABD-4853`. La base sembrada de Rumbo tiene 40 unidades, 38 operativas,
con otras placas, años y kilometrajes.

Para no mezclar dos inventarios, se rehizo la valoración de las 40 unidades de Rumbo
con la misma metodología y los mismos 47 comparables del libro. El resultado está en
[`Valuacion_Flota_Rumbo_Dic2026.xlsx`](Valuacion_Flota_Rumbo_Dic2026.xlsx) y en
[`valuacion_flota_rumbo.csv`](valuacion_flota_rumbo.csv).

| Concepto | Unidades | Valor |
|---|---:|---:|
| Flota operativa | 38 | USD 1.018.900 |
| Dados de baja | 2 | USD 36.500 |
| **Total** | **40** | **USD 1.055.400** |

Promedio de la flota operativa: **USD 26.813**.

Por categoría operativa: camión pesado 301.300 (6), camión liviano 403.800 (18),
camioneta 181.400 (6), furgoneta 132.400 (8). Por sede: Cuenca 625.800 (23),
Guayaquil 393.100 (15).

La confianza es media en 23 unidades y baja en 15. No hay ninguna alta: el libro base
no tenía comparables directos para todos los modelos y años. Es una valoración de
escritorio, no una tasación formal.

## Qué cambia en la base de datos

**No se agregan columnas a `vehicles`.** El valor es una foto con fecha y puede
cambiar sin que cambie el vehículo. Guardarlo en una sola columna borraría el
historial y haría imposible explicar una cifra vieja.

Se crea una tabla nueva, `vehicle_valuations`:

| Campo | Tipo | Para qué |
|---|---|---|
| `id` | INTEGER PK | Identificador. |
| `vehicle_id` | INTEGER FK | Vehículo; `ON DELETE CASCADE`. |
| `valued_on` | TEXT `YYYY-MM-DD` | Fecha de la valoración. |
| `market_value_cents` | INTEGER | Valor de mercado en céntimos de USD. |
| `odometer_km` | INTEGER | Kilometraje al valorar. |
| `status` | TEXT | Estado al valorar. |
| `method` | TEXT | `market_comparison` o `replacement_cost`. |
| `confidence` | TEXT | `high`, `medium` o `low`. |
| `comparables_count` | INTEGER | Anuncios usados como ancla. |
| `source` | TEXT | Lote o fuente de comparables. |
| `notes` | TEXT | Explicación y límites del ajuste. |
| `created_at` | TEXT UTC ISO | Cuándo se cargó la fila. |

Índices:

- `ix_vehicle_valuations_vehicle_id` para la ficha.
- `ix_vehicle_valuations_valued_on` para reportes por fecha.
- `ux_vehicle_valuations_vehicle_day` único por vehículo y día.

La valoración vigente es la de `valued_on` más reciente; si hay empate, la de `id`
más alto. El kilometraje y el estado se congelan en la fila para que la cifra se
pueda explicar aunque el vehículo cambie después.

La migración es
[`20261204193212_valoracion_mercado`](../../server/drizzle/20261204193212_valoracion_mercado/migration.sql).

La API no agrega una ruta nueva: `GET /api/fleet` y `GET /api/fleet/:id` incluyen
`valuation` con el valor más reciente. La ficha incluye además `valuations` con el
historial. El monto sale como texto USD (`"56000.00"`) y la base lo guarda en
céntimos, igual que los costos de mantenimiento.

## Dónde se muestra

La propuesta implementada tiene cuatro puntos:

1. **Encabezado de «Vehículos»**: «Valor de flota» con la suma operativa.
2. **Tarjetas de la flota**: el valor en el pie de cada tarjeta.
3. **Tabla de la flota**: columna «Valor», alineada a la derecha y ordenable.
4. **Ficha del vehículo, pestaña «Resumen»**: cuarta cifra «Valor de mercado» y
   tarjeta «Cómo se valoró» con método, confianza, comparables, fuente y nota.

No se pone en el formulario de edición. La valoración se carga desde un lote de
comparables, no se digita a mano en cada vehículo.

Prototipos capturados con `agent-browser`:

- [Vehículos en tarjetas](prototipos/agent-browser/vehiculos-tarjetas.png)
- [Vehículos en tabla](prototipos/agent-browser/vehiculos-tabla.png)
- [Ficha del vehículo](prototipos/agent-browser/vehiculo-detalle.png)
- [Ficha en el teléfono](prototipos/agent-browser/vehiculo-movil.png)

## Las preguntas que resuelve la interfaz

| Pregunta | Respuesta implementada |
|---|---|
| ¿Cuánto vale este vehículo? | La última valoración de mercado, en USD. |
| ¿De cuándo es? | Se muestra `valued_on` al lado del monto. |
| ¿Cuánto vale la flota? | Suma de las 38 unidades operativas: USD 1.018.900. Si falta alguna, el total se marca «parcial» y muestra la cobertura. |
| ¿Incluye los dados de baja? | Se guardan y se pueden ver con el filtro, pero no suman al total operativo. |
| ¿Qué pasa si no hay valoración? | Se muestra «—» o «Sin valoración» en la tabla/ficha/tarjeta; nunca USD 0, y el total avisa cuántas faltan. |
| ¿Qué tan confiable es? | Etiqueta Alta/Media/Baja y una nota con el motivo. |
| ¿Se conserva el historial? | Sí. La UI muestra la última; la API de la ficha devuelve todas. |
| ¿Se puede editar? | No en esta fase. Es de solo lectura. |
| ¿En qué moneda? | USD. En pantalla se usa `Intl` con `es-EC`. |
| ¿Cada cuánto se actualiza? | Por lote. La fecha y la fuente quedan guardadas. |

## Decisiones abiertas

- **¿Quién ve el valor?** Hoy lo ve cualquier usuario con sesión, porque `/api/fleet`
  no distingue roles. Si el dato es financiero, conviene mostrarlo solo a
  administradores y jefes de flota, y dejar la columna y la cifra ocultas al mecánico.
- **¿El total incluye los dados de baja?** Hoy el total de «Vehículos» es operativo.
  Los dados de baja se valoran aparte (USD 36.500) y se pueden ver con su filtro.
- **¿La carga será manual o por importación?** Para producción hace falta un import
  de Excel/CSV por placa. El seed solo demuestra la lectura con datos de ejemplo.

## Cómo se probó

- `npm --prefix server test`: 1208 pruebas en verde, 2 omitidas.
- `npm --prefix frontend test`: 39 pruebas en verde.
- `npm --prefix frontend run lint`: 0 avisos, 0 errores.
- `npm --prefix server run lint`: 0 errores; quedan avisos previos de tests.
- `tsc --noEmit` del frontend y `vite build` pasaron.
- La app se levantó con `npm run dev` y los prototipos se capturaron con Edge.

## Archivos

- [Valoración en Excel](Valuacion_Flota_Rumbo_Dic2026.xlsx)
- [Detalle en CSV](valuacion_flota_rumbo.csv)
- [Comparables](comparables.csv)
- [Script de cálculo](calcular.py)
- [Script del libro](generar_libro.py)
- [Datos de demo](../../server/src/data/fleet-valuations.ts)
