// Las carreteras por las que viajan los camiones, simplificadas.
//
// Cada carretera une dos ciudades y pasa por una lista corta de puntos con nombre
// (los pueblos y pasos que un despachador reconoce: Molleturo, Girón, Saraguro). Las
// coordenadas son aproximadas: alcanzan para dibujar el mapa, mover los camiones del
// simulador y calcular cuánto falta, no para navegar.
//
// Los km de cada punto salen de la distancia en línea recta entre puntos, estirada
// para que el total sea el de la carretera: las vías de la sierra dan muchas más
// vueltas que la recta.

import { roundHalfEven } from "../round.ts";

export type LatLon = readonly [lat: number, lon: number];

export type Point = {
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly km: number; // desde el inicio del recorrido
};

export type Road = {
  readonly origin: string;
  readonly destination: string;
  readonly km: number;
  readonly hours: number; // lo que tarda un camión cargado, sin contratiempos
  readonly points: readonly Point[];
};

/** Velocidad promedio de un camión cargado en la carretera. */
export function averageKmh(road: Road): number {
  return road.km / road.hours;
}

type Stop = readonly [name: string, lat: number, lon: number];

// (origen, destino, km, horas, puntos intermedios). El sentido inverso se calcula: no
// hace falta declararlo.
const ROADS: readonly (readonly [string, string, number, number, readonly Stop[]])[] = [
  [
    "Cuenca",
    "Guayaquil",
    195,
    4.0,
    [
      ["Sayausí", -2.871, -79.073],
      ["Tres Cruces", -2.79, -79.232],
      ["Molleturo", -2.796, -79.427],
      ["Puerto Inca", -2.54, -79.545],
      ["Virgen de Fátima", -2.345, -79.64],
      ["Durán", -2.17, -79.83],
    ],
  ],
  [
    "Cuenca",
    "Machala",
    185,
    3.5,
    [
      ["Tarqui", -3.0, -79.04],
      ["Girón", -3.159, -79.149],
      ["Santa Isabel", -3.275, -79.315],
      ["Uzhcurrumi", -3.33, -79.6],
      ["Pasaje", -3.327, -79.806],
    ],
  ],
  [
    "Cuenca",
    "Loja",
    205,
    4.5,
    [
      ["Cumbe", -3.09, -79.01],
      ["Nabón", -3.29, -79.07],
      ["Oña", -3.475, -79.163],
      ["Saraguro", -3.621, -79.237],
      ["San Lucas", -3.73, -79.26],
    ],
  ],
  [
    "Cuenca",
    "Azogues",
    33,
    0.8,
    [
      ["Challuabamba", -2.866, -78.93],
      ["El Descanso", -2.822, -78.879],
    ],
  ],
  [
    "Cuenca",
    "Paute",
    42,
    1.0,
    [
      ["Challuabamba", -2.866, -78.93],
      ["El Descanso", -2.822, -78.879],
      ["Bulán", -2.795, -78.81],
    ],
  ],
  [
    "Cuenca",
    "Gualaceo",
    36,
    0.9,
    [
      ["Challuabamba", -2.866, -78.93],
      ["El Descanso", -2.822, -78.879],
      ["Jadán", -2.858, -78.83],
    ],
  ],
  [
    "Guayaquil",
    "Machala",
    185,
    3.0,
    [
      ["Durán", -2.17, -79.83],
      ["Virgen de Fátima", -2.345, -79.64],
      ["Puerto Inca", -2.54, -79.545],
      ["Naranjal", -2.674, -79.618],
      ["Balao", -2.911, -79.813],
      ["El Guabo", -3.239, -79.831],
    ],
  ],
];

// Desde cada sede, cuánto sale cada destino: lo usan los datos de prueba y el simulador.
export const ROUTE_WEIGHTS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  Cuenca: { Guayaquil: 4, Azogues: 3, Machala: 2, Loja: 2, Paute: 2, Gualaceo: 2 },
  Guayaquil: { Machala: 4, Cuenca: 3 },
};

export const CITY_COORDINATES: Readonly<Record<string, LatLon>> = {
  Azogues: [-2.74, -78.847],
  Cuenca: [-2.897, -79.004],
  Gualaceo: [-2.892, -78.778],
  Guayaquil: [-2.189, -79.889],
  Loja: [-3.993, -79.204],
  Machala: [-3.258, -79.955],
  Paute: [-2.777, -78.759],
};

const EARTH_RADIUS_KM = 6371;

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Distancia en línea recta sobre la Tierra, en km. */
export function haversineKm(a: LatLon, b: LatLon): number {
  const [lat1, lon1, lat2, lon2] = [a[0], a[1], b[0], b[1]].map(radians) as [number, number, number, number];
  const h = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

function coordinatesOf(city: string): LatLon {
  const coordinates = CITY_COORDINATES[city];
  if (!coordinates) throw new Error(`Ciudad sin coordenadas: ${city}`);
  return coordinates;
}

function build(origin: string, destination: string, km: number, hours: number, stops: readonly Stop[]): Road {
  const coords: Stop[] = [[origin, ...coordinatesOf(origin)], ...stops, [destination, ...coordinatesOf(destination)]];
  const straight = [0];
  for (let i = 1; i < coords.length; i++) {
    const [, latA, lonA] = coords[i - 1] as Stop;
    const [, latB, lonB] = coords[i] as Stop;
    straight.push((straight[i - 1] as number) + haversineKm([latA, lonA], [latB, lonB]));
  }
  const stretch = km / (straight.at(-1) as number);
  const points = coords.map(([name, lat, lon], i) => ({
    name,
    lat,
    lon,
    km: roundHalfEven((straight[i] as number) * stretch, 1),
  }));
  return { origin, destination, km, hours, points };
}

// Cada carretera en los dos sentidos, ida y vuelta seguidas, en el orden de ROADS.
// El orden importa: destinationsFrom lo respeta, y el seed sortea sobre él.
const ALL_ROADS: ReadonlyMap<string, Road> = (() => {
  const all = new Map<string, Road>();
  for (const [origin, destination, km, hours, stops] of ROADS) {
    all.set(key(origin, destination), build(origin, destination, km, hours, stops));
    all.set(key(destination, origin), build(destination, origin, km, hours, [...stops].reverse()));
  }
  return all;
})();

function key(origin: string, destination: string): string {
  return `${origin}\u0000${destination}`;
}

/** La carretera de `origin` a `destination`, o `null` si no hay. */
export function road(origin: string, destination: string): Road | null {
  return ALL_ROADS.get(key(origin, destination)) ?? null;
}

/** Cada carretera una vez, en el sentido en que se declaró. */
export function roads(): Road[] {
  return ROADS.map(([origin, destination]) => ALL_ROADS.get(key(origin, destination)) as Road);
}

export function destinationsFrom(city: string): Road[] {
  return [...ALL_ROADS.values()].filter((r) => r.origin === city);
}

/** Latitud y longitud a `km` del inicio del recorrido (se queda en los extremos). */
export function positionAt(r: Road, km: number): LatLon {
  const clamped = Math.min(Math.max(km, 0), r.km);
  for (let i = 1; i < r.points.length; i++) {
    const a = r.points[i - 1] as Point;
    const b = r.points[i] as Point;
    if (clamped <= b.km) {
      const t = b.km === a.km ? 0 : (clamped - a.km) / (b.km - a.km);
      return [roundHalfEven(a.lat + (b.lat - a.lat) * t, 5), roundHalfEven(a.lon + (b.lon - a.lon) * t, 5)];
    }
  }
  const last = r.points.at(-1) as Point;
  return [last.lat, last.lon];
}

/** El punto con nombre más cercano: «cerca de Molleturo». En un empate, el primero. */
export function placeNear(r: Road, km: number): string {
  let best = r.points[0] as Point;
  for (const point of r.points) {
    if (Math.abs(point.km - km) < Math.abs(best.km - km)) best = point;
  }
  return best.name;
}
