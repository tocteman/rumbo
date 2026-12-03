// Redondeo como el round() de Python: redondea el valor binario exacto y, en un
// empate exacto, va al par. Math.round va siempre hacia arriba (plan §9).

/** `round(x, decimals)` de Python. Con `decimals` negativo, a decenas, centenas… */
export function roundHalfEven(x: number, decimals = 0): number {
  if (!Number.isFinite(x)) return x;
  // Desde 2^53 todo número ya es entero.
  if (decimals >= 0 && Math.abs(x) >= 2 ** 53) return x;
  if (!Number.isInteger(decimals)) throw new RangeError("decimals debe ser entero");
  if (decimals < 0) {
    const factor = 10 ** -decimals;
    return roundHalfEven(x / factor, 0) * factor;
  }
  // toFixed redondea el valor exacto, pero en los empates exactos va hacia arriba
  // (lejos del cero). Con más dígitos exactos se ve si hubo empate.
  const rounded = Number(x.toFixed(decimals));
  const exact = Math.abs(x).toFixed(Math.min(decimals + 25, 100));
  const tail = exact.slice(exact.indexOf(".") + 1 + decimals);
  if (!/^50*$/.test(tail)) return rounded;
  // Empate exacto: toFixed se alejó del cero; si quedó impar, se vuelve al par.
  const scaled = Math.abs(rounded) * 10 ** decimals;
  // scaled ya es un entero salvo por el error de la multiplicación: Math.round solo
  // quita ese error, no decide ningún empate.
  const units = Math.round(scaled);
  if (units % 2 === 0) return rounded;
  const step = 1 / 10 ** decimals;
  return Number((rounded - Math.sign(x) * step).toFixed(decimals));
}
