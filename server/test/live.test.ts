import { eq, inArray } from "drizzle-orm";
import { describe, expect, vi } from "vitest";
import { createApp } from "../src/app.ts";
import { utcNow } from "../src/clock.ts";
import { trip_events, trips } from "../src/db/schema.ts";
import { Broadcaster, QUEUE_SIZE, sse, type Subscription } from "../src/services/broadcast.ts";
import { depart, DEVICE_HEADERS, makeClient, readEvents, test, type Client } from "./helpers.ts";

const SESSION_EXPIRED = "Sesión no válida o expirada";
const HOUR_MS = 60 * 60 * 1000;

function assertUtc(value: string): void {
  expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
}

function post(client: Client, path: string, body: unknown) {
  return client.post(`/api/telemetry${path}`, body, { headers: DEVICE_HEADERS });
}

/** Todo lo que hay en la cola, sin esperar. */
async function drain(subscription: Subscription): Promise<string[]> {
  const messages: string[] = [];
  for (let message = await subscription.next(0); message !== null; message = await subscription.next(0)) {
    messages.push(message);
  }
  return messages;
}

// ---------------------------------------------------------------------------
// Los de test_live.py

test("the live view needs a session", async ({ client }) => {
  expect((await client.get("/api/live")).status).toBe(401);
  expect((await client.get("/api/live/stream")).status).toBe(401);
});

test("the snapshot has the map the trips and the log", async ({ client, login, onDuty }) => {
  login();
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Guayaquil")).body;
  await post(client, "/positions", { trip_id: trip.id, lat: -2.79, lon: -79.43, km: 69, speed_kmh: 41 });
  await post(client, "/events", {
    trip_id: trip.id,
    kind: "incident",
    place: "Molleturo",
    detail: "Neblina densa",
    delay_minutes: 15,
  });

  const live = (await client.get("/api/live")).body;

  const origins = new Set(live.roads.map((r: { origin: string }) => r.origin));
  expect(origins.has("Cuenca") && origins.has("Guayaquil")).toBe(true);
  expect(live.cities.map((c: { name: string }) => c.name)).toContain("Paute");
  expect(live.trips).toHaveLength(1);
  const [shown] = live.trips;
  expect(shown.plate).toBe("ABC-1234");
  expect([shown.km_done, shown.km_total, shown.near]).toEqual([69, 195, "Molleturo"]);
  expect(shown.speed_kmh).toBe(41);
  expect(shown.incidents[0].detail).toBe("Neblina densa");
  expect(shown.eta > live.server_time).toBe(true);
  expect(live.events.map((e: { kind: string }) => e.kind)).toEqual(["incident", "departed"]);
  expect(live.events[1].message).toBe("ABC-1234 salió de Cuenca hacia Guayaquil");
});

test("a trip without positions is placed by elapsed time", async ({ client, db, login, onDuty }) => {
  login();
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Guayaquil")).body;
  db.update(trips)
    .set({ departed_at: new Date(utcNow().getTime() - 2 * HOUR_MS) })
    .where(eq(trips.id, trip.id))
    .run();

  const [shown] = (await client.get("/api/live")).body.trips;

  // Cuenca–Guayaquil: 195 km en 4 h, a mitad de camino tras 2 h.
  expect(shown.km_done).toBeGreaterThanOrEqual(95);
  expect(shown.km_done).toBeLessThanOrEqual(100);
  expect(shown.lat).not.toBeNull();
  expect(shown.last_seen_at).toBeNull();
});

// En Python, test_the_broadcaster_delivers_messages_published_from_another_thread.
// Node no tiene hilos: se publica y se lee en el mismo. El JSON va sin espacios
// (plan §5).
test("publish delivers the message to every subscriber", async () => {
  const broadcaster = new Broadcaster();
  const first = broadcaster.subscribe();
  const second = broadcaster.subscribe();
  expect(broadcaster.subscribers).toBe(2);

  broadcaster.publish("closed", { id: 7 });

  expect(await first.next(1000)).toBe('event: closed\ndata: {"id":7}\n\n');
  expect(await second.next(1000)).toBe('event: closed\ndata: {"id":7}\n\n');
  first.close();
  second.close();
  expect(broadcaster.subscribers).toBe(0);
});

test("publishing without subscribers does nothing", () => {
  expect(() => new Broadcaster().publish("trip", { id: 1 })).not.toThrow();
});

// Cambia respecto de Python (plan §5): las fechas salen en Z, no en +00:00, y el
// JSON va sin espacios. Las tildes siguen sin escaparse.
test("sse messages are json with dates", () => {
  const message = sse("event", { at: new Date("2026-12-02T15:04:05.000Z"), place: "Girón" });

  expect(message.startsWith("event: event\ndata: {")).toBe(true);
  expect(message).toContain('"at":"2026-12-02T15:04:05.000Z"');
  expect(message).toContain('"place":"Girón"');
  expect(message.endsWith("\n\n")).toBe(true);
});

test("the stream opens as server sent events", async ({ client, login }) => {
  login();

  const res = await client.raw("GET", "/api/live/stream");

  expect(res.status).toBe(200);
  expect(res.headers.get("Content-Type")?.startsWith("text/event-stream")).toBe(true);
  expect(res.headers.get("Cache-Control")).toBe("no-cache");
  const [first] = await readEvents(res, 1);
  expect(first).toContain("retry: 3000");
});

// ---------------------------------------------------------------------------
// Los de la fase 0

test("the live view without a session says so", async ({ client }) => {
  for (const path of ["/api/live", "/api/live/stream"]) {
    expect((await client.get(path)).body).toEqual({ detail: SESSION_EXPIRED });
  }
});

test("the stream starts with retry and a comment", async ({ client, login }) => {
  login(undefined, { role: "mechanic" });

  const res = await client.raw("GET", "/api/live/stream");

  expect(res.headers.get("X-Accel-Buffering")).toBe("no");
  expect(await readEvents(res, 1)).toEqual(["retry: 3000\n: conectado"]);
});

test("the snapshot has every road once as declared", async ({ client, login }) => {
  login();

  const live = (await client.get("/api/live")).body;

  assertUtc(live.server_time);
  expect(live.roads.map((r: { origin: string; destination: string; km: number }) => [r.origin, r.destination, r.km]))
    .toEqual([
      ["Cuenca", "Guayaquil", 195],
      ["Cuenca", "Machala", 185],
      ["Cuenca", "Loja", 205],
      ["Cuenca", "Azogues", 33],
      ["Cuenca", "Paute", 42],
      ["Cuenca", "Gualaceo", 36],
      ["Guayaquil", "Machala", 185],
    ]);
  const azogues = live.roads[3].points;
  expect(azogues).toEqual([
    { name: "Cuenca", lat: -2.897, lon: -79.004, km: 0 },
    { name: "Challuabamba", lat: azogues[1].lat, lon: azogues[1].lon, km: 11.2 },
    { name: "El Descanso", lat: azogues[2].lat, lon: azogues[2].lon, km: 20.7 },
    { name: "Azogues", lat: -2.74, lon: -78.847, km: 33 },
  ]);
  expect(live.cities).toEqual([
    { name: "Azogues", lat: -2.74, lon: -78.847 },
    { name: "Cuenca", lat: -2.897, lon: -79.004 },
    { name: "Gualaceo", lat: -2.892, lon: -78.778 },
    { name: "Guayaquil", lat: -2.189, lon: -79.889 },
    { name: "Loja", lat: -3.993, lon: -79.204 },
    { name: "Machala", lat: -3.258, lon: -79.955 },
    { name: "Paute", lat: -2.777, lon: -78.759 },
  ]);
  expect([live.trips, live.events]).toEqual([[], []]);
});

test("a trip without a road is shown where it left", async ({ client, db, login, onDuty }) => {
  // El alta manual ya no acepta Loja→Machala (plan §8.19); un viaje así, ya
  // guardado, se sigue mostrando: sin carretera, en su origen.
  login();
  const { vehicle, driver } = onDuty();
  db.insert(trips)
    .values({
      vehicle_id: vehicle.id,
      driver_id: driver.id,
      origin: "Loja",
      destination: "Machala",
      departed_at: new Date(utcNow().getTime() - HOUR_MS),
      start_km: 120_000,
    })
    .run();

  const live = (await client.get("/api/live")).body;

  expect(live.trips).toHaveLength(1);
  const [shown] = live.trips;
  expect([shown.km_done, shown.km_total]).toEqual([0, 0]);
  expect([shown.lat, shown.lon, shown.near]).toEqual([null, null, "Loja"]);
  expect(shown.eta).toBe(live.server_time);
});

test("speed and km are rounded half to even", async ({ client, login, onDuty }) => {
  login();
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;
  await post(client, "/positions", { trip_id: trip.id, lat: -2.8, lon: -79.2, km: 40.25, speed_kmh: 40.5 });

  const [shown] = (await client.get("/api/live")).body.trips;

  // Math.round daría 41: el simulador manda velocidades como 40.5 a menudo.
  expect([shown.speed_kmh, shown.km_done]).toEqual([40, 40.2]);
  assertUtc(shown.last_seen_at);
});

test("trips are shown by arrival time", async ({ client, login, onDuty }) => {
  login();
  const { vehicle: far } = onDuty();
  const { vehicle: near } = onDuty({ plate: "XYZ-9876", cedula: "0102030405" });
  const loja = (await depart(client, far.id, "Loja")).body;
  const azogues = (await depart(client, near.id, "Azogues")).body;

  const shown = (await client.get("/api/live")).body.trips;

  expect(shown.map((t: { id: number }) => t.id)).toEqual([azogues.id, loja.id]);
  expect(shown[0].eta < shown[1].eta).toBe(true);
});

test("the log keeps the last forty events newest first", async ({ client, db, login, onDuty }) => {
  login();
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id)).body;
  for (let i = 0; i < 45; i++) {
    await post(client, "/events", { trip_id: trip.id, kind: "passed", place: `Punto ${i}` });
  }
  // Mismo instante: manda el id más alto.
  db.update(trip_events)
    .set({ occurred_at: utcNow() })
    .where(inArray(trip_events.place, ["Punto 43", "Punto 44"]))
    .run();

  const { events } = (await client.get("/api/live")).body;

  expect(events).toHaveLength(40);
  expect(events.slice(0, 3).map((e: { place: string }) => e.place)).toEqual(["Punto 44", "Punto 43", "Punto 42"]);
  expect(events.at(-1).place).toBe("Punto 5");
});

test("the log keeps events of closed trips", async ({ client, login, onDuty }) => {
  login();
  const { vehicle } = onDuty();
  const trip = (await depart(client, vehicle.id, "Azogues")).body;
  await post(client, "/arrivals", { trip_id: trip.id });

  const live = (await client.get("/api/live")).body;

  expect(live.trips).toEqual([]);
  expect(live.events.map((e: { kind: string }) => e.kind)).toEqual(["arrived", "departed"]);
});

test("a full queue drops the new messages", async () => {
  const broadcaster = new Broadcaster();
  const subscription = broadcaster.subscribe();

  for (let i = 0; i < QUEUE_SIZE + 5; i++) broadcaster.publish("trip", { id: i });

  const messages = await drain(subscription);
  expect(QUEUE_SIZE).toBe(200);
  expect(messages).toHaveLength(200);
  expect(messages[0]).toBe('event: trip\ndata: {"id":0}\n\n');
  subscription.close();
});

// Python rechaza object(); en JavaScript, JSON.stringify callaría una función y
// lanzaría otro texto con un BigInt. sse() rechaza los tres con el texto de Python.
test("sse refuses what is not json", () => {
  expect(() => sse("trip", { x: 1n })).toThrow(new TypeError("No se puede convertir bigint a JSON"));
  expect(() => sse("trip", { x: () => 1 })).toThrow(new TypeError("No se puede convertir function a JSON"));
  expect(() => sse("trip", { x: Symbol("x") })).toThrow(new TypeError("No se puede convertir symbol a JSON"));
});

// ---------------------------------------------------------------------------
// Nuevos en Node: el cable del stream, la cola y el stream de punta a punta

describe("the stream on the wire", () => {
  test("a message is an event line and one data line", async ({ client, login, broadcaster }) => {
    login();
    const res = await client.raw("GET", "/api/live/stream");

    broadcaster.publish("closed", { id: 7, place: "Girón" });

    expect(await readEvents(res, 2)).toEqual(["retry: 3000\n: conectado", 'event: closed\ndata: {"id":7,"place":"Girón"}']);
  });

  test("the exact bytes of the first chunk and of a message", async ({ client, login, broadcaster }) => {
    login();
    const res = await client.raw("GET", "/api/live/stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();

    const first = decoder.decode((await reader.read()).value);
    broadcaster.publish("trip", { id: 1 });
    const second = decoder.decode((await reader.read()).value);
    await reader.cancel();

    expect(first).toBe("retry: 3000\n: conectado\n\n");
    expect(second).toBe('event: trip\ndata: {"id":1}\n\n');
  });

  test("without messages it beats", async ({ db, config, broadcaster, client, login }) => {
    login();
    const app = createApp(db, { config, broadcaster, heartbeatMs: 20 });
    const own = makeClient(app);
    for (const [name, value] of client.cookies) own.cookies.set(name, value);

    const res = await own.raw("GET", "/api/live/stream");

    expect(await readEvents(res, 3)).toEqual(["retry: 3000\n: conectado", ": latido", ": latido"]);
  });

  test("closing the connection unsubscribes at once", async ({ client, login, broadcaster }) => {
    login();
    const res = await client.raw("GET", "/api/live/stream");
    expect(broadcaster.subscribers).toBe(1);

    // readEvents cancela el lector: Hono aborta el stream y onAbort suelta la cola,
    // sin esperar al latido de 15 s.
    await readEvents(res, 1);

    await vi.waitFor(() => expect(broadcaster.subscribers).toBe(0), { timeout: 500 });
    expect(() => broadcaster.publish("trip", { id: 1 })).not.toThrow();
  });

  test("a connection that does not read loses only its new messages", async () => {
    const broadcaster = new Broadcaster();
    const asleep = broadcaster.subscribe();
    const awake = broadcaster.subscribe();
    const received: string[] = [];

    for (let i = 0; i <= QUEUE_SIZE; i++) {
      broadcaster.publish("trip", { id: i });
      received.push(...(await drain(awake)));
    }

    const kept = await drain(asleep);
    expect(kept).toHaveLength(200);
    expect([kept[0], kept.at(-1)]).toEqual(['event: trip\ndata: {"id":0}\n\n', 'event: trip\ndata: {"id":199}\n\n']);
    expect(received).toHaveLength(201);
    expect(received.at(-1)).toBe('event: trip\ndata: {"id":200}\n\n');
    asleep.close();
    awake.close();
  });
});

describe("the stream end to end", () => {
  function name(block: string | undefined): string | undefined {
    return block?.split("\n")[0];
  }

  function data(block: string | undefined) {
    return JSON.parse(block?.split("\n")[1]?.slice("data: ".length) ?? "null");
  }

  test("a gps event arrives as event then trip", async ({ client, login, onDuty }) => {
    login();
    const { vehicle } = onDuty();
    const trip = (await depart(client, vehicle.id, "Azogues")).body;
    const res = await client.raw("GET", "/api/live/stream");

    const event = (await post(client, "/events", { trip_id: trip.id, kind: "passed", place: "Challuabamba" })).body;

    const [, first, second] = await readEvents(res, 3);
    expect([name(first), name(second)]).toEqual(["event: event", "event: trip"]);
    expect(data(first)).toEqual(event);
    expect(data(second)).toMatchObject({ id: trip.id, plate: "ABC-1234" });
    // Las fechas del stream van en Z, como en REST.
    assertUtc(data(second).eta);
  });

  test("an arrival arrives as event then closed", async ({ client, login, onDuty }) => {
    login();
    const { vehicle } = onDuty();
    const trip = (await depart(client, vehicle.id, "Azogues")).body;
    const res = await client.raw("GET", "/api/live/stream");

    await post(client, "/arrivals", { trip_id: trip.id });

    const [, first, second] = await readEvents(res, 3);
    expect(name(first)).toBe("event: event");
    expect(data(first).kind).toBe("arrived");
    expect(second).toBe(`event: closed\ndata: {"id":${trip.id}}`);
  });

  test("a speed change arrives as simulation", async ({ client, login }) => {
    login(undefined, { role: "admin", name: "Gabriela Peña" });
    const res = await client.raw("GET", "/api/live/stream");

    const body = (await client.put("/api/live/simulation", { speed: 30 })).body;

    const [, message] = await readEvents(res, 2);
    expect(name(message)).toBe("event: simulation");
    expect(data(message)).toEqual(body);
    expect(data(message).set_by).toBe("Gabriela Peña");
  });
});
