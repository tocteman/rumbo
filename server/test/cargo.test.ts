import { expect, test } from "vitest";
import { createRng, type Rng } from "../src/random.ts";
import { CAPACITY_KG, GOODS, pickCargo } from "../src/services/cargo.ts";

// Las ciudades de backend/app/services/trips.py. La fase 4 las exporta desde
// src/services/trips.ts; hasta entonces, la lista va aquí.
const CITIES = ["Azogues", "Cuenca", "Gualaceo", "Guayaquil", "Loja", "Machala", "Paute"];

/** Un Rng que devuelve, en orden, los números de la lista; los demás métodos salen de random(). */
function fixedRng(numbers: number[]): Rng {
  const queue = [...numbers];
  const next = () => {
    const value = queue.shift();
    if (value === undefined) throw new Error("Se acabaron los números");
    return value;
  };
  const base = createRng(0);
  const randrange = (a: number, b: number) => a + Math.floor(next() * (b - a));
  return {
    ...base,
    random: next,
    uniform: (a, b) => a + (b - a) * next(),
    randint: (a, b) => randrange(a, b + 1),
    randrange,
    choice: (items) => items[randrange(0, items.length)] as (typeof items)[number],
  };
}

test("every city ships something", () => {
  expect(Object.keys(GOODS).sort()).toEqual([...CITIES].sort());
});

test("the load fits the vehicle", () => {
  const rng = createRng(1);
  for (const [vehicleType, capacity] of Object.entries(CAPACITY_KG)) {
    for (const city of CITIES) {
      const [, , weight] = pickCargo(rng, city, vehicleType);
      expect(weight).toBeGreaterThan(0);
      expect(weight).toBeLessThanOrEqual(capacity);
    }
  }
});

// En Python usaba la semilla 3, que en Node no da lo mismo: el azar es una lista fija.
test("paute ships flowers", () => {
  const [client, cargo] = pickCargo(fixedRng([0.1, 0.5, 0.7]), "Paute", "van");

  expect((GOODS["Paute"] ?? []).some(([c]) => c === cargo)).toBe(true);
  expect(client).toBeTruthy();
});

test("capacity by vehicle type", () => {
  expect(CAPACITY_KG).toEqual({ heavy_truck: 12_000, light_truck: 5_000, van: 2_000, pickup: 1_000 });
});

test("an unknown city or type ships like cuenca in a light truck", () => {
  const rng = createRng(2);
  for (let i = 0; i < 50; i++) {
    const [client, cargo, weight] = pickCargo(rng, "Quito", "bus");
    expect((GOODS["Cuenca"] ?? []).some(([c, clients]) => c === cargo && clients.includes(client))).toBe(true);
    expect(weight).toBeGreaterThanOrEqual(0.45 * 5_000 - 25);
    expect(weight).toBeLessThanOrEqual(0.95 * 5_000 + 25);
    expect(weight % 50).toBe(0);
  }
});

test("picks the cargo, then the weight, then the client", () => {
  // 0.5 elige la tercera carga de Cuenca; 0 da el peso mínimo; 0.99, el último cliente.
  const [client, cargo, weight] = pickCargo(fixedRng([0.5, 0, 0.99]), "Cuenca", "light_truck");

  expect(cargo).toBe("Lácteos refrigerados");
  expect(weight).toBe(2250);
  expect(client).toBe("Quesera San Joaquín");
});
