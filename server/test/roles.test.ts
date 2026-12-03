import { expect } from "vitest";
import { test } from "./helpers.ts";

test("me includes the role", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  expect((await client.get("/api/auth/me")).body.role).toBe("mechanic");
});
