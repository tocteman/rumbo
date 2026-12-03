import { describe, expect, test } from "vitest";
import { createRng, mulberry32 } from "../src/random.ts";

function take(next: () => number, n: number): number[] {
  return Array.from({ length: n }, next);
}

describe("mulberry32", () => {
  test("the same seed gives the same sequence", () => {
    expect(take(mulberry32(2026), 20)).toEqual(take(mulberry32(2026), 20));
  });

  test("another seed gives another sequence", () => {
    expect(take(mulberry32(2026), 20)).not.toEqual(take(mulberry32(2027), 20));
  });

  test("stays in [0, 1)", () => {
    for (const x of take(mulberry32(1), 10_000)) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe("createRng", () => {
  test("the same seed gives the same results through every method", () => {
    const run = () => {
      const rng = createRng(42);
      return [
        rng.random(),
        rng.uniform(10, 20),
        rng.randint(1, 6),
        rng.randrange(0, 100),
        rng.choice(["a", "b", "c"]),
        rng.choices(["x", "y"], [1, 3]),
        rng.sample([1, 2, 3, 4, 5], 3),
      ];
    };
    expect(run()).toEqual(run());
  });

  test("randint(1, 6) always falls in [1, 6] and gives every value", () => {
    const rng = createRng(7);
    const seen = new Set<number>();
    for (let i = 0; i < 1000; i++) {
      const n = rng.randint(1, 6);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(6);
      seen.add(n);
    }
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test("randrange excludes its upper end", () => {
    const rng = createRng(3);
    for (let i = 0; i < 1000; i++) {
      const n = rng.randrange(0, 3);
      expect([0, 1, 2]).toContain(n);
    }
  });

  test("uniform stays between its ends", () => {
    const rng = createRng(5);
    for (let i = 0; i < 1000; i++) {
      const x = rng.uniform(-2, 2);
      expect(x).toBeGreaterThanOrEqual(-2);
      expect(x).toBeLessThan(2);
    }
  });

  test("sample does not repeat", () => {
    const rng = createRng(11);
    const items = Array.from({ length: 20 }, (_, i) => i);
    for (let i = 0; i < 200; i++) {
      const picked = rng.sample(items, 10);
      expect(picked).toHaveLength(10);
      expect(new Set(picked).size).toBe(10);
    }
    expect(rng.sample(items, 20).sort((a, b) => a - b)).toEqual(items);
  });

  test("sample does not change the list it receives", () => {
    const items = [1, 2, 3, 4];
    createRng(1).sample(items, 4);
    expect(items).toEqual([1, 2, 3, 4]);
  });

  test("choices never picks an element with weight 0", () => {
    const rng = createRng(13);
    for (let i = 0; i < 2000; i++) {
      expect(rng.choices(["a", "b", "c"], [1, 0, 2])).not.toBe("b");
    }
  });

  test("choice picks from the list", () => {
    const rng = createRng(17);
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) seen.add(rng.choice(["a", "b", "c"]));
    expect([...seen].sort()).toEqual(["a", "b", "c"]);
  });

  test("rejects an empty choice", () => {
    expect(() => createRng(1).choice([])).toThrow(RangeError);
  });
});
