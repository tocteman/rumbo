import { choose, ecuadorDate, expect, login, newPlate, test, uid } from "./helpers";

test("creates a vehicle after fixing a validation error", async ({ page, fleet }) => {
  await login(page, "fleet");
  await page.goto("/vehiculos");
  await page.getByRole("link", { name: "Nuevo vehículo" }).click();
  await expect(page.getByRole("heading", { name: "Nuevo vehículo" })).toBeVisible();

  const model = `Dutro E2E ${uid()}`;
  await page.getByLabel("Placa").fill("AB-12");
  await page.getByLabel("Marca").fill("Hino");
  await page.getByLabel("Modelo").fill(model);
  await choose(page, "Tipo", "Furgoneta");
  await choose(page, "Sede", "Guayaquil");
  await page.getByLabel("Kilometraje inicial").fill("1500");
  await page.getByRole("button", { name: "Guardar" }).click();

  // La API rechaza la placa y el formulario se queda con lo escrito.
  await expect(page.getByText("La placa debe tener el formato ABC-1234")).toBeVisible();
  await expect(page.getByLabel("Modelo")).toHaveValue(model);

  const plate = newPlate();
  await page.getByLabel("Placa").fill(plate.toLowerCase());
  await expect(page.getByLabel("Placa")).toHaveValue(plate);
  await page.getByRole("button", { name: "Guardar" }).click();

  await expect(page).toHaveURL(/\/vehiculos\/\d+$/);
  fleet.track("vehicle", Number(page.url().split("/").pop()));
  await expect(page.getByRole("heading", { name: plate })).toBeVisible();
  await expect(page.getByText(`Hino ${model}`).first()).toBeVisible();
  await expect(page.getByText(/Furgoneta · Guayaquil/)).toBeVisible();
  await expect(page.getByText("1.500 km").first()).toBeVisible();
  // «Aplicar los planes por defecto» viene marcado.
  await page.getByRole("tab", { name: "Mantenimiento" }).click();
  await expect(page.getByRole("cell", { name: "Cambio de aceite y filtros", exact: true })).toBeVisible();
});

test("searches a vehicle and opens its detail", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle();
  await login(page, "fleet");
  // En la vista de tabla, para contar filas.
  await page.goto("/vehiculos?vista=tabla");

  await page.getByRole("searchbox", { name: "Buscar vehículo" }).fill(vehicle.model);
  await expect(page).toHaveURL(/q=/);
  const rows = page.getByRole("row");
  // Encabezado y una fila: el modelo es único.
  await expect(rows).toHaveCount(2);
  await page.getByRole("link", { name: vehicle.plate }).click();

  await expect(page).toHaveURL(new RegExp(`/vehiculos/${vehicle.id}$`));
  await expect(page.getByRole("heading", { name: vehicle.plate })).toBeVisible();
  await expect(page.getByText("Sin asignar")).toBeVisible();
  await expect(page.getByText("10.000 km").first()).toBeVisible();
});

test("only the admin sees and records vehicle valuations", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle();
  await login(page, "admin");
  await page.goto("/vehiculos");

  const list = page.locator("details").filter({ hasText: "Valoraciones de la flota" });
  await expect(list).not.toHaveAttribute("open");
  await list.getByText("Valoraciones de la flota").click();
  await list.getByLabel("Fecha").fill(ecuadorDate(-1));
  await list.getByLabel("Kilometraje").fill("12345");
  await list.getByLabel("Valor USD").fill("18500");
  await choose(page, "Vehículo", new RegExp(vehicle.plate));
  await list.getByRole("button", { name: "Registrar" }).click();
  await expect(list.getByRole("row", { name: new RegExp(vehicle.plate) })).toContainText("18.500,00");

  await page.goto(`/vehiculos/${vehicle.id}`);
  const detail = page.locator("details").filter({ hasText: "Valoraciones" });
  await expect(detail).not.toHaveAttribute("open");
  await detail.getByText("Valoraciones", { exact: true }).click();
  await expect(detail.getByText("18.500,00")).toBeVisible();
});

test("fleet manager does not see vehicle valuations", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle();
  await login(page, "fleet");
  await page.goto("/vehiculos");
  await expect(page.getByText("Valoraciones de la flota")).toHaveCount(0);
  await page.goto(`/vehiculos/${vehicle.id}`);
  await expect(page.getByText("Valoraciones", { exact: true })).toHaveCount(0);
});

test("adds an odometer reading", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle();
  await login(page, "fleet");
  await page.goto(`/vehiculos/${vehicle.id}`);

  const reading = page.getByLabel("Lectura actual del odómetro (km)");
  await reading.fill("12345");
  await page.getByRole("button", { name: "Actualizar" }).click();

  await expect(reading).toHaveValue("");
  await expect(page.getByText("Lectura manual")).toBeVisible();
  await expect(page.getByText("12.345 km")).toHaveCount(2);
});

test("shows the maintenance plans and registers a service", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle({ defaultPlans: true });
  await login(page, "fleet");
  await page.goto(`/vehiculos/${vehicle.id}/mantenimiento`);

  for (const plan of ["Cambio de aceite y filtros", "Frenos", "Llantas"]) {
    await expect(page.getByRole("cell", { name: plan, exact: true })).toBeVisible();
  }
  await expect(page.getByText("Sin mantenimientos registrados.")).toBeVisible();

  await page.getByRole("button", { name: "Acciones de Frenos" }).click();
  await page.getByRole("menuitem", { name: "Registrar mantenimiento" }).click();
  await expect(page.getByRole("heading", { name: "Registrar mantenimiento: Frenos" })).toBeVisible();

  const shop = `Frenos del Sur E2E ${uid()}`;
  await page.getByLabel("Fecha").fill(ecuadorDate());
  await page.getByLabel("Kilometraje", { exact: true }).fill("10500");
  await page.getByLabel("Taller").fill(shop);
  await page.getByLabel("Costo (USD)").fill("120.50");
  await page.getByLabel("Observaciones").fill("Pastillas delanteras");
  await page.getByRole("button", { name: "Registrar", exact: true }).click();

  const row = page.getByRole("row", { name: new RegExp(shop) });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Frenos");
  await expect(row).toContainText("10.500 km");
  await expect(row).toContainText("120,50");
  await expect(row).toContainText(/\d{2} [a-z]{3} \d{4}/);
  await expect(page.getByRole("heading", { name: "Registrar mantenimiento: Frenos" })).toHaveCount(0);
});

test("shows the fleet as cards by base and filters by state", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle({ base: "Guayaquil" });
  await login(page, "fleet");
  await page.goto("/vehiculos");

  await expect(page.getByRole("region", { name: "Cuenca" })).toBeVisible();
  const tile = page.getByRole("region", { name: "Guayaquil" }).getByRole("link", { name: new RegExp(vehicle.plate) });
  await expect(tile).toContainText(vehicle.model);

  await page.getByRole("tab", { name: /Detenidos/ }).click();
  await expect(page).toHaveURL(/estado=stopped/);
  await expect(page.getByRole("link", { name: new RegExp(vehicle.plate) })).toHaveCount(0);

  await page.getByRole("button", { name: "Tabla" }).click();
  await expect(page).toHaveURL(/vista=tabla/);
  await expect(page.getByRole("columnheader", { name: "Peor servicio" })).toBeVisible();
});
