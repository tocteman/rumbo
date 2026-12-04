import { afterEach, describe, expect, test, vi } from "vitest";
import { addDays, daysBetween, localToday, startOfLocalDay, toLocalDate, utcNow } from "../src/clock.ts";

afterEach(() => {
  vi.useRealTimers();
});

describe("localToday", () => {
  test("at 23:30 in Ecuador it is still today, although UTC is already tomorrow", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T04:30:00Z")); // 2026-12-02 23:30 en Ecuador
    expect(localToday()).toBe("2026-12-02");
  });

  test("at 00:30 in Ecuador it is already tomorrow", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T05:30:00Z")); // 2026-12-03 00:30 en Ecuador
    expect(localToday()).toBe("2026-12-03");
  });

  test("at 19:00 in Ecuador, when UTC changes day, it is still today", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z")); // 2026-12-31 19:00 en Ecuador
    expect(localToday()).toBe("2026-12-31");
  });

  test("utcNow follows the system clock", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T15:04:05.123Z"));
    expect(utcNow().toISOString()).toBe("2026-12-02T15:04:05.123Z");
  });
});

describe("toLocalDate", () => {
  test("gives the Ecuador date of an instant", () => {
    expect(toLocalDate(new Date("2026-03-01T04:59:59Z"))).toBe("2026-02-28");
    expect(toLocalDate(new Date("2026-03-01T05:00:00Z"))).toBe("2026-03-01");
  });
});

describe("addDays", () => {
  test("crosses the end of the month", () => {
    expect(addDays("2026-01-31", 1)).toBe("2026-02-01");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  test("crosses the end of the year", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2026-12-02", 365)).toBe("2027-12-02");
  });

  test("rejects a malformed date", () => {
    expect(() => addDays("2026-1-5", 1)).toThrow(RangeError);
  });
});

describe("daysBetween", () => {
  test("counts calendar days", () => {
    expect(daysBetween("2026-12-02", "2026-12-02")).toBe(0);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-02-01", "2026-03-01")).toBe(28);
  });

  test("is negative when to is before from", () => {
    expect(daysBetween("2026-12-02", "2026-11-30")).toBe(-2);
  });
});

describe("startOfLocalDay", () => {
  test("is 05:00 UTC of the same day: midnight in Ecuador", () => {
    expect(startOfLocalDay("2026-11-30").toISOString()).toBe("2026-11-30T05:00:00.000Z");
  });

  test("its instant is that Ecuador day, and one millisecond before is the day before", () => {
    const start = startOfLocalDay("2026-03-01");
    expect(toLocalDate(start)).toBe("2026-03-01");
    expect(toLocalDate(new Date(start.getTime() - 1))).toBe("2026-02-28");
  });
});
