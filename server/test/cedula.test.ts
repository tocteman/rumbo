import { expect } from "vitest";
import { checkDigit, isValidCedula } from "../src/services/cedula.ts";
import { test } from "./helpers.ts";

test.each(["0103456786", "0908765431", "0301122339", "1712345675"])("valid cedulas: %s", (cedula) => {
  expect(isValidCedula(cedula)).toBe(true);
});

test.each([
  ["0103456787", "dígito verificador incorrecto"],
  ["010345678", "nueve dígitos"],
  ["01034567860", "once dígitos"],
  ["01034A6786", "letras"],
  ["2503456786", "provincia 25 no existe"],
  ["0003456786", "provincia 00 no existe"],
  ["0163456786", "tercer dígito mayor que 5"],
])("invalid cedulas: %s (%s)", (cedula) => {
  expect(isValidCedula(cedula)).toBe(false);
});

test("province 30 is valid for ecuadorians abroad", () => {
  expect(isValidCedula(`301234567${checkDigit("301234567")}`)).toBe(true);
});

test("check digit examples", () => {
  expect(checkDigit("010345678")).toBe(6);
  expect(checkDigit("090876543")).toBe(1);
});

test("surrounding spaces are not part of the cedula", () => {
  // La API quita los espacios antes de validar; la función no.
  expect(isValidCedula(" 0103456786")).toBe(false);
});

// 0103456786 escrita con dígitos arábigo-índicos.
const ARABIC_INDIC = "٠١٠٣٤٥٦٧٨٦";

// Plan §8.13: solo los dígitos 0-9. En Python, este test es un xfail.
test.each([ARABIC_INDIC, "²103456786"])("only ascii digits are valid: %s", (cedula) => {
  expect(isValidCedula(cedula)).toBe(false);
});

// Plan §8.13, por la API. En Python era un xfail, solo con los arábigo-índicos;
// aquí también con un superíndice.
test.for([ARABIC_INDIC, "²103456786"])("the api rejects a cedula in arabic indic digits: %s", async (cedula, { client, login }) => {
  login(undefined, { role: "fleet_manager" });

  const res = await client.post("/api/drivers", {
    first_name: "Marco",
    last_name: "Pesántez",
    cedula,
    license_type: "E",
    license_expires_on: "2029-05-31",
    base: "Cuenca",
  });

  expect(res.status).toBe(422);
  expect(res.body.detail[0]).toEqual({ loc: ["body", "cedula"], msg: "Cédula inválida", type: "value_error" });
});
