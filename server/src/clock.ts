// Fechas y horas. La base guarda UTC; el negocio vive en hora de Ecuador. «Hoy» sale
// solo de localToday(), y la fecha de un instante, solo de toLocalDate().

export const LOCAL_TZ = "America/Guayaquil";

// "en-CA" da la fecha como YYYY-MM-DD.
const localDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: LOCAL_TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** El instante actual. Los tests lo controlan con `vi.setSystemTime`. */
export function utcNow(): Date {
  return new Date();
}

/** La fecha de hoy en Ecuador, como YYYY-MM-DD. */
export function localToday(): string {
  return toLocalDate(utcNow());
}

/** La fecha de Ecuador de un instante, como YYYY-MM-DD. */
export function toLocalDate(at: Date): string {
  return localDateFormat.format(at);
}

/** Suma `n` días de calendario a una fecha YYYY-MM-DD (`n` puede ser negativo). */
export function addDays(day: string, n: number): string {
  return new Date(dayToUtcMs(day) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Días de calendario de `from` a `to`; negativo si `to` es anterior. */
export function daysBetween(from: string, to: string): number {
  // La resta de dos medianoches UTC es un múltiplo exacto de un día: Math.round no
  // redondea nada, solo deja el número como entero.
  return Math.round((dayToUtcMs(to) - dayToUtcMs(from)) / DAY_MS);
}

// Medianoche UTC de una fecha YYYY-MM-DD: sirve solo para contar días, nunca como
// instante del negocio.
function dayToUtcMs(day: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) throw new RangeError(`Fecha inválida: ${day}`);
  const [, year, month, date] = match;
  return Date.UTC(Number(year), Number(month) - 1, Number(date));
}
