import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { openDb, type Db } from "../src/db/index.ts";
import { containsPattern, fold } from "../src/db/search.ts";

describe("fold", () => {
  test("removes accents and lowers the case", () => {
    expect(fold("Pesántez")).toBe("pesantez");
    expect(fold("ÁÉÍÓÚ Ü")).toBe("aeiou u");
  });

  // Aceptado en el plan (§8.14): «pena» encuentra a «Peña».
  test("turns ñ into n", () => {
    expect(fold("Peña")).toBe("pena");
    expect(fold("ÑANDÚ")).toBe("nandu");
  });

  test("keeps null as null", () => {
    expect(fold(null)).toBeNull();
  });
});

describe("containsPattern", () => {
  test("folds the search and wraps it in %", () => {
    expect(containsPattern("PESÁ")).toBe("%pesa%");
  });

  test("escapes %, _ and ! with !", () => {
    expect(containsPattern("50%_!")).toBe("%50!%!_!!%");
  });
});

describe("fold() in SQL", () => {
  let db: Db;

  beforeEach(() => {
    db = openDb(":memory:");
    db.$client.exec("CREATE TABLE people (name TEXT)");
    const insert = db.$client.prepare("INSERT INTO people (name) VALUES (?)");
    for (const name of ["Pesántez", "Peña", "Ana 50% off", "a_b", "hola!", "Quezada"]) {
      insert.run(name);
    }
    insert.run(null);
  });

  afterEach(() => {
    db.$client.close();
  });

  function search(q: string): string[] {
    const rows = db.all<{ name: string }>(
      sql`SELECT name FROM people WHERE fold(name) LIKE ${containsPattern(q)} ESCAPE '!' ORDER BY name`,
    );
    return rows.map((row) => row.name);
  }

  test.each([["pesantez"], ["PESÁ"], ["sánt"]])("finds «Pesántez» with %s", (q) => {
    expect(search(q)).toEqual(["Pesántez"]);
  });

  test("finds «Peña» with pena", () => {
    expect(search("pena")).toEqual(["Peña"]);
  });

  test("% searches for that character, not for everything", () => {
    expect(search("%")).toEqual(["Ana 50% off"]);
  });

  test("_ searches for that character, not for any character", () => {
    expect(search("_")).toEqual(["a_b"]);
  });

  test("! searches for that character", () => {
    expect(search("!")).toEqual(["hola!"]);
  });

  test("a null column does not break the search", () => {
    expect(search("")).toHaveLength(6);
    expect(db.get<{ v: string | null }>(sql`SELECT fold(NULL) AS v`)).toEqual({ v: null });
  });

  test("a number is folded as text", () => {
    expect(db.get<{ v: string | null }>(sql`SELECT fold(${12}) AS v`)).toEqual({ v: "12" });
  });
});
