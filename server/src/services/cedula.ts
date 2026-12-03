// Validación de la cédula de identidad ecuatoriana (persona natural).
//
// 10 dígitos: los dos primeros son la provincia (01 a 24, o 30 para quienes se
// inscribieron en el exterior), el tercero es menor que 6 y el último es un dígito
// verificador calculado con el módulo 10.

const COEFFICIENTS = [2, 1, 2, 1, 2, 1, 2, 1, 2] as const;

/** El dígito verificador de los nueve primeros dígitos. */
export function checkDigit(firstNine: string): number {
  if (!/^\d{9}$/.test(firstNine)) throw new RangeError(`Se esperaban nueve dígitos: ${firstNine}`);
  let total = 0;
  COEFFICIENTS.forEach((coefficient, i) => {
    const product = Number(firstNine[i]) * coefficient;
    total += product > 9 ? product - 9 : product;
  });
  return (10 - (total % 10)) % 10;
}

/**
 * Solo los dígitos 0-9 (plan §8.13): Python aceptaba cualquier dígito Unicode. Los
 * espacios de los extremos cuentan como parte del texto: la API los quita antes.
 */
export function isValidCedula(cedula: string): boolean {
  if (!/^\d{10}$/.test(cedula)) return false;
  const province = Number(cedula.slice(0, 2));
  if (!((province >= 1 && province <= 24) || province === 30)) return false;
  if (Number(cedula[2]) >= 6) return false;
  return checkDigit(cedula.slice(0, 9)) === Number(cedula[9]);
}
