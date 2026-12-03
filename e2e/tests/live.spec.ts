import { api, DEVICE_KEY, expect, login, test } from "./helpers";

type LiveTrip = { id: number };

test("loads the live snapshot and connects to the stream", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/en-vivo");
  await expect(page.getByRole("heading", { name: "En vivo" })).toBeVisible();
  await expect(page.getByText("Recibiendo posiciones")).toBeVisible();
  for (const stat of ["En ruta", "Con incidente", "Llegan en la próxima hora", "Carga en ruta"]) {
    await expect(page.getByText(stat, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Viajes en curso" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Bitácora" })).toBeVisible();
});

test("shows a trip as soon as the GPS reports its departure", async ({ page, fleet }) => {
  test.skip(!DEVICE_KEY, "Sin E2E_DEVICE_KEY no se puede hablar como el GPS");
  const { vehicle } = await fleet.vehicleWithDriver();
  await login(page, "fleet");
  await page.goto("/en-vivo");
  await expect(page.getByText("Recibiendo posiciones")).toBeVisible();

  const gps = { "X-Device-Key": DEVICE_KEY! };
  const trip = await api<LiveTrip>(page, "POST", "/telemetry/departures", { vehicle_id: vehicle.id, destination: "Guayaquil" }, gps);
  try {
    // Llega por el stream, sin recargar la página.
    const row = page.getByRole("button", { name: new RegExp(`${vehicle.plate} · desde Cuenca`) });
    await expect(row).toBeVisible();
    await expect(row).toContainText("→ Guayaquil");
    await expect(page.getByRole("row", { name: new RegExp(vehicle.plate) }).first()).toBeVisible();
  } finally {
    await api(page, "POST", "/telemetry/arrivals", { trip_id: trip.id }, gps);
  }
});

// Python no avisaba al stream al cerrar un viaje a mano (plan §8.18).
test("a trip closed by hand leaves the live view at once @node-only", async ({ page, fleet }) => {
  const { vehicle, driver } = await fleet.vehicleWithDriver();
  await login(page, "fleet");
  const trip = await api<LiveTrip>(page, "POST", "/trips", {
    vehicle_id: vehicle.id,
    driver_id: driver.id,
    origin: "Cuenca",
    destination: "Machala",
    departed_at: new Date().toISOString(),
  });
  await page.goto("/en-vivo");
  const row = page.getByRole("button", { name: new RegExp(`${vehicle.plate} · desde Cuenca`) });
  await expect(row).toBeVisible();
  await expect(page.getByText("Recibiendo posiciones")).toBeVisible();

  await api(page, "POST", `/trips/${trip.id}/close`, { arrived_at: new Date().toISOString(), end_km: 10190 });
  await expect(row).toHaveCount(0);
});
