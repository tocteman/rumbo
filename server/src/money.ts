// Dinero en céntimos enteros. Se lee el texto directamente, sin pasar por un número
// con decimales, para que "2.675" no se convierta en 2.67 en silencio (plan §8.15).

/** El monto no es válido. No lleva texto para el usuario: cada ruta pone el suyo. */
export class MoneyError extends Error {}

const AMOUNT = /^(\d*)(?:\.(\d*))?$/;

/** Convierte un monto (número o texto) a céntimos. Vacío (`""`, `null`) da `null`. */
export function toCents(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" && typeof value !== "number") throw new MoneyError();
  const text = String(value).trim();
  if (text === "") return null;
  const match = AMOUNT.exec(text);
  if (!match) throw new MoneyError();
  const whole = match[1] ?? "";
  const fraction = match[2] ?? "";
  // "." solo, sin dígitos, no es un número.
  if (whole === "" && fraction === "") throw new MoneyError();
  if (fraction.length > 2) throw new MoneyError();
  const cents = BigInt(whole || "0") * 100n + BigInt(fraction.padEnd(2, "0"));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new MoneyError();
  return Number(cents);
}

/** Céntimos al texto del contrato, con dos decimales: 1250 → "12.50". */
export function fromCents(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new RangeError(`Céntimos inválidos: ${cents}`);
  }
  const whole = Math.trunc(cents / 100);
  const fraction = String(cents % 100).padStart(2, "0");
  return `${whole}.${fraction}`;
}
