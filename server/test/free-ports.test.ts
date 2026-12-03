import net from "node:net";
import { afterEach, expect, test } from "vitest";
import { freePair, isFree } from "../../scripts/free-ports.ts";

const servers: net.Server[] = [];

function occupy(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen({ port, host: "127.0.0.1" }, () => resolve());
    servers.push(server);
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
});

// Un par alto al azar: así no choca con un npm run dev abierto en 8000 y 5173.
function randomPair(): [number, number] {
  const p = 40000 + Math.floor(Math.random() * 9000);
  return [p, p + 1000];
}

test("an occupied pair moves to the next one", async () => {
  const [p, q] = randomPair();
  await occupy(p);
  await occupy(q);

  expect(await isFree(p)).toBe(false);
  expect(await freePair(p, q)).toEqual([p + 1, q + 1]);
});

test("one busy port is enough to skip the pair", async () => {
  const [p, q] = randomPair();
  await occupy(q);

  expect(await freePair(p, q)).toEqual([p + 1, q + 1]);
});
