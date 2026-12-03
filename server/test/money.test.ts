import { describe, expect, test } from "vitest";
import { MoneyError, fromCents, toCents } from "../src/money.ts";

describe("toCents", () => {
  test.each([
    ["12", 1200],
    ["12.5", 1250],
    ["12.50", 1250],
    ["0", 0],
    [12.5, 1250],
    [12, 1200],
    ["  7.05 ", 705],
    ["2.67", 267],
    [".5", 50],
    ["5.", 500],
    ["0.01", 1],
  ])("reads %j as %i cents", (input, cents) => {
    expect(toCents(input)).toBe(cents);
  });

  test.each([[""], ["   "], [null], [undefined]])("treats %j as empty", (input) => {
    expect(toCents(input)).toBeNull();
  });

  test.each([
    ["2.675"],
    ["-1"],
    [-1],
    ["1E+3"],
    ["1e3"],
    [1e21],
    ["nan"],
    ["NaN"],
    ["inf"],
    ["Infinity"],
    [Number.NaN],
    ["abc"],
    ["."],
    ["1.2.3"],
    ["1,50"],
    ["+5"],
    ["0x10"],
    [true],
    [{}],
    [String(Number.MAX_SAFE_INTEGER)],
  ])("rejects %j", (input) => {
    expect(() => toCents(input)).toThrow(MoneyError);
  });

  test("accepts the largest safe amount", () => {
    expect(toCents("90071992547409.91")).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe("fromCents", () => {
  test.each([
    [1250, "12.50"],
    [0, "0.00"],
    [5, "0.05"],
    [100, "1.00"],
    [267, "2.67"],
    [123456789, "1234567.89"],
  ])("formats %i as %s", (cents, text) => {
    expect(fromCents(cents)).toBe(text);
  });

  test("rejects cents that are not a non-negative integer", () => {
    expect(() => fromCents(1.5)).toThrow(RangeError);
    expect(() => fromCents(-1)).toThrow(RangeError);
  });
});
