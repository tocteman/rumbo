import { describe, expect, test } from "vitest";
import { roundHalfEven } from "../src/round.ts";

// Cada valor esperado sale de python3 -c "print(round(…))".
describe("roundHalfEven", () => {
  test.each([
    [40.5, 0, 40],
    [41.5, 0, 42],
    [2.5, 0, 2],
    [0.25, 1, 0.2],
    [0.35, 1, 0.3],
    [195.25, 1, 195.2],
    [2.675, 2, 2.67],
    [1.005, 2, 1.0],
    [0.125, 2, 0.12],
    [125, -1, 120],
    [135, -1, 140],
    [5, -1, 0],
    [123456, -1, 123460],
  ])("round(%d, %d) is %d, as in Python", (x, decimals, expected) => {
    expect(roundHalfEven(x, decimals)).toBe(expected);
  });

  test.each([
    [-2.5, 0, -2],
    [-3.5, 0, -4],
    [0.5, 0, 0],
    [1.5, 0, 2],
    [3.7, 0, 4],
    [-0.125, 2, -0.12],
    [72.45, 1, 72.5],
    [1250, -2, 1200],
    [1350, -2, 1400],
  ])("round(%d, %d) is %d, as in Python (more cases)", (x, decimals, expected) => {
    expect(roundHalfEven(x, decimals)).toBe(expected);
  });

  test("decimals defaults to 0", () => {
    expect(roundHalfEven(40.5)).toBe(40);
  });
});
