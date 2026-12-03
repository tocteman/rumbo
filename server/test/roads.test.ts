import { describe, expect, test } from "vitest";
import {
  CITY_COORDINATES,
  destinationsFrom,
  placeNear,
  positionAt,
  road,
  roads,
  ROUTE_WEIGHTS,
  type Road,
} from "../src/services/roads.ts";
import { roundHalfEven } from "../src/round.ts";

// Las ciudades de backend/app/services/trips.py. La fase 4 las exporta desde
// src/services/trips.ts; hasta entonces, la lista va aquí.
const CITIES = ["Azogues", "Cuenca", "Gualaceo", "Guayaquil", "Loja", "Machala", "Paute"];

function mustRoad(origin: string, destination: string): Road {
  const found = road(origin, destination);
  if (!found) throw new Error(`No hay carretera de ${origin} a ${destination}`);
  return found;
}

test("every road joins two known cities", () => {
  for (const r of roads()) {
    expect(CITIES).toContain(r.origin);
    expect(CITIES).toContain(r.destination);
  }
});

test("points run from zero to the road length", () => {
  for (const r of roads()) {
    const kms = r.points.map((p) => p.km);
    expect(kms[0]).toBe(0);
    expect(kms.at(-1)).toBeCloseTo(r.km, 1);
    expect(kms).toEqual([...kms].sort((a, b) => a - b));
  }
});

test("the way back is the same road reversed", () => {
  const there = mustRoad("Cuenca", "Guayaquil");
  const back = mustRoad("Guayaquil", "Cuenca");

  expect(back.km).toBe(there.km);
  expect(back.points.map((p) => p.name)).toEqual(there.points.map((p) => p.name).reverse());
});

test("position at the ends is the city", () => {
  const r = mustRoad("Cuenca", "Loja");

  expect(positionAt(r, 0)).toEqual(CITY_COORDINATES["Cuenca"]);
  expect(positionAt(r, r.km)).toEqual(CITY_COORDINATES["Loja"]);
  expect(positionAt(r, r.km + 50)).toEqual(CITY_COORDINATES["Loja"]);
});

test("place near names the closest point", () => {
  const r = mustRoad("Cuenca", "Guayaquil");
  const molleturo = r.points.find((p) => p.name === "Molleturo");
  if (!molleturo) throw new Error("Falta Molleturo");

  expect(placeNear(r, molleturo.km + 2)).toBe("Molleturo");
});

test("there is no road to quito", () => {
  expect(road("Cuenca", "Quito")).toBeNull();
  expect(CITIES).not.toContain("Quito");
});

test("where each city can go", () => {
  const names = (city: string) => destinationsFrom(city).map((r) => r.destination);

  expect(names("Cuenca")).toEqual(["Guayaquil", "Machala", "Loja", "Azogues", "Paute", "Gualaceo"]);
  expect(names("Guayaquil")).toEqual(["Cuenca", "Machala"]);
  expect(names("Machala")).toEqual(["Cuenca", "Guayaquil"]);
  for (const city of ["Loja", "Azogues", "Paute", "Gualaceo"]) {
    expect(names(city)).toEqual(["Cuenca"]);
  }
  expect(names("Quito")).toEqual([]);
});

describe("the km of each point", () => {
  test.each([
    ["Cuenca", "Guayaquil", 4.0, [0.0, 11.3, 38.8, 68.8, 112.3, 145.7, 185.5, 195.0]],
    ["Cuenca", "Machala", 3.5, [0.0, 17.3, 48.0, 80.1, 126.2, 158.9, 185.0]],
    ["Cuenca", "Loja", 4.5, [0.0, 34.3, 71.5, 108.3, 137.4, 157.2, 205.0]],
    ["Cuenca", "Azogues", 0.8, [0.0, 11.2, 20.7, 33.0]],
    ["Cuenca", "Paute", 1.0, [0.0, 12.2, 22.5, 33.8, 42.0]],
    ["Cuenca", "Gualaceo", 0.9, [0.0, 10.7, 19.6, 27.7, 36.0]],
    ["Guayaquil", "Machala", 3.0, [0.0, 7.9, 40.8, 68.5, 88.0, 127.1, 169.0, 185.0]],
  ] as const)("%s to %s", (origin, destination, hours, points) => {
    const r = mustRoad(origin, destination);

    expect(r.hours).toBe(hours);
    expect(r.points.map((p) => p.km)).toEqual(points);
  });
});

test("the route weights from each base", () => {
  expect(ROUTE_WEIGHTS).toEqual({
    Cuenca: { Guayaquil: 4, Azogues: 3, Machala: 2, Loja: 2, Paute: 2, Gualaceo: 2 },
    Guayaquil: { Machala: 4, Cuenca: 3 },
  });
});

test("position between points is interpolated", () => {
  const r = mustRoad("Cuenca", "Azogues");
  const [a, b] = r.points as [Road["points"][number], Road["points"][number]];
  const middle = (a.km + b.km) / 2;

  expect(positionAt(r, middle)).toEqual([
    roundHalfEven((a.lat + b.lat) / 2, 5),
    roundHalfEven((a.lon + b.lon) / 2, 5),
  ]);
  expect(positionAt(r, -5)).toEqual(CITY_COORDINATES["Cuenca"]);
});
