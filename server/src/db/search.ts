// Búsqueda sin distinguir mayúsculas ni tildes (plan §8.14). La función de SQL `fold`
// se registra en cada conexión (openDb); las consultas buscan así:
//   sql`fold(${col}) LIKE ${containsPattern(q)} ESCAPE '!'`
// El escape es `!` y no `\`: dentro de una plantilla de JavaScript, '\' se
// convierte en '' y la consulta se rompe.

/** Quita las tildes y pasa a minúsculas. También convierte la ñ en n (aceptado). */
export function fold(text: string | null): string | null {
  if (text === null) return null;
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** El patrón LIKE de «contiene `q`», con `%`, `_` y `!` escapados con `!`. */
export function containsPattern(q: string): string {
  const escaped = (fold(q) ?? "").replace(/[%_!]/g, (c) => `!${c}`);
  return `%${escaped}%`;
}
