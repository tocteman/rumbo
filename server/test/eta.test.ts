import { expect, test } from "vitest";
import { createRng } from "../src/random.ts";
import { roundHalfEven } from "../src/round.ts";
import { estimateArrival, observedSpeedKmh, type Sample } from "../src/services/eta.ts";

const NOW = new Date("2026-12-04T15:00:00Z");
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function later(ms: number): Date {
  return new Date(NOW.getTime() + ms);
}

/** Una posición por minuto a velocidad constante, la última en NOW. */
function track(speedKmh: number, minutes = 10, startKm = 50): Sample[] {
  return Array.from({ length: minutes + 1 }, (_, i) => [
    new Date(NOW.getTime() - (minutes - i) * MINUTE_MS),
    startKm + (speedKmh * i) / 60,
  ]);
}

test("without positions the road average is used", () => {
  const eta = estimateArrival(NOW, 100, 50);

  expect(eta).toEqual(later(2 * HOUR_MS));
});

test("the observed speed wins over the average", () => {
  const eta = estimateArrival(NOW, 60, 40, track(60));

  expect(eta).toEqual(later(HOUR_MS));
});

test("a sped up feed gives an arrival in real time", () => {
  // El simulador a 30×: 1.800 km/h observados en tiempo real.
  const eta = estimateArrival(NOW, 90, 50, track(1800));

  expect(eta).toEqual(later(3 * MINUTE_MS));
});

test("a stopped truck falls back to the average", () => {
  const stopped: Sample[] = [0, 1, 2, 3, 4, 5].map((m) => [later(-m * MINUTE_MS), 80]);

  expect(observedSpeedKmh(stopped)).toBeNull();
  expect(estimateArrival(NOW, 50, 50, stopped)).toEqual(later(HOUR_MS));
});

test("open incidents add their delay", () => {
  const eta = estimateArrival(NOW, 50, 50, [], [25, 10]);

  expect(eta).toEqual(later(HOUR_MS + 35 * MINUTE_MS));
});

test("positions older than the window are ignored", () => {
  const old: Sample[] = [[later(-40 * MINUTE_MS), 0]];
  const recent = track(60, 5, 100);

  expect(roundHalfEven(observedSpeedKmh([...old, ...recent]) ?? 0)).toBe(60);
});

test("arrived means now", () => {
  expect(estimateArrival(NOW, 0, 50)).toEqual(NOW);
  expect(estimateArrival(NOW, -3, 50)).toEqual(NOW);
});

test("properties never in the past and more km never earlier", () => {
  // Con semilla fija: un fallo se puede repetir.
  const rng = createRng(7);
  for (let i = 0; i < 500; i++) {
    const average = rng.uniform(20, 90);
    const positions = track(rng.uniform(0, 120), rng.randint(0, 15));
    const delays = Array.from({ length: rng.randint(0, 3) }, () => rng.randint(0, 60));
    const km = rng.uniform(-10, 300);
    const more = km + rng.uniform(0, 100);

    const eta = estimateArrival(NOW, km, average, positions, delays);
    const laterEta = estimateArrival(NOW, more, average, positions, delays);

    expect(eta.getTime()).toBeGreaterThanOrEqual(NOW.getTime());
    expect(laterEta.getTime()).toBeGreaterThanOrEqual(eta.getTime());
  }
});

// ---------------------------------------------------------------------------
// Nuevos

test("a slow observed speed never goes under 40 percent of the average", () => {
  // 6 km/h observados en una carretera de 50: cuenta como 20.
  const eta = estimateArrival(NOW, 20, 50, track(6));

  expect(eta).toEqual(later(HOUR_MS));
});

test("positions may come in any order", () => {
  expect(observedSpeedKmh([...track(60)].reverse())).toBeCloseTo(60, 9);
});

test("null and negative delays add nothing", () => {
  expect(estimateArrival(NOW, 50, 50, [], [null, -5, 0, 15])).toEqual(later(HOUR_MS + 15 * MINUTE_MS));
});
