// Cuándo llega un camión.
//
// Lo que falta por recorrer, a la velocidad que el camión trae de verdad en los
// últimos minutos, más lo que demoran los incidentes abiertos. Con la velocidad
// observada (km por tiempo real transcurrido) la hora de llegada sale bien aunque el
// simulador corra acelerado.
//
// Si no hay con qué medir (menos de dos posiciones recientes, o el camión casi no se
// ha movido porque está detenido), se usa el promedio de la carretera.

import { roundHalfEven } from "../round.ts";

// Cuánto hacia atrás se mira para medir la velocidad.
export const WINDOW_MS = 10 * 60 * 1000;
// Menos que esto en la ventana es estar detenido: no sirve para medir.
export const MIN_PROGRESS_KM = 0.3;
// Una velocidad observada muy baja (cuesta arriba, tras un control) no se toma tal
// cual: nunca menos que esta fracción del promedio de la carretera.
export const MIN_SPEED_FRACTION = 0.4;

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** Una posición: cuándo y cuántos km lleva recorridos. */
export type Sample = readonly [at: Date, km: number];

/**
 * km/h entre la posición más antigua y la más reciente dentro de la ventana. Las
 * posiciones pueden venir en cualquier orden.
 */
export function observedSpeedKmh(positions: readonly Sample[]): number | null {
  if (positions.length < 2) return null;
  // Como sorted() de Python con tuplas: por hora, y a igual hora, por km.
  const ordered = [...positions].sort(([a, aKm], [b, bKm]) => a.getTime() - b.getTime() || aKm - bKm);
  const [latestAt, latestKm] = ordered.at(-1) as Sample;
  const window = ordered.filter(([at]) => at.getTime() >= latestAt.getTime() - WINDOW_MS);
  if (window.length < 2) return null;
  const [firstAt, firstKm] = window[0] as Sample;
  const hours = (latestAt.getTime() - firstAt.getTime()) / HOUR_MS;
  const progress = latestKm - firstKm;
  if (hours <= 0 || progress < MIN_PROGRESS_KM) return null;
  return progress / hours;
}

/** La hora estimada de llegada. Nunca antes de `now`. */
export function estimateArrival(
  now: Date,
  kmLeft: number,
  averageKmh: number,
  positions: readonly Sample[] = [],
  delaysMinutes: readonly (number | null)[] = [],
): Date {
  if (kmLeft <= 0) return now;
  let speed = observedSpeedKmh(positions) ?? averageKmh;
  speed = Math.max(speed, averageKmh * MIN_SPEED_FRACTION);
  // Date solo guarda milisegundos; timedelta de Python redondea igual, al par.
  const drivingMs = roundHalfEven((kmLeft / speed) * HOUR_MS);
  const waitingMinutes = delaysMinutes.reduce<number>((sum, d) => (d && d > 0 ? sum + d : sum), 0);
  return new Date(now.getTime() + drivingMs + waitingMinutes * MINUTE_MS);
}
