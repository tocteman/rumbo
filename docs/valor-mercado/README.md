# Valor de mercado

Capturas de la valoración de la flota, con datos de prueba. El valor vigente es el
último avalúo de cada vehículo; los anteriores quedan en el historial.

| | |
|---|---|
| ![«Hoy»: valor de flota y desglose por sede](hoy-valor-flota.jpeg) | ![Lista de vehículos: avalúo en la segunda línea](vehiculos-tabla.jpeg) |
| ![Tarjetas de vehículo con el avalúo al pie](vehiculos-tarjetas.jpeg) | ![Ficha: KPI de valor de mercado](ficha-kpi.jpeg) |

El panel de la ficha, con el historial y el formulario para registrar un avalúo:

![Panel de avalúo](ficha-avaluo.jpeg)

Los avalúos reales se cargan por placa desde `server/data/valuations-2026-12.json`:

```sh
npm --prefix server run import-valuations -- data/valuations-2026-12.json
```
