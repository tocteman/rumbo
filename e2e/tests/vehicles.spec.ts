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
  await expect(page.getByText("Furgoneta")).toBeVisible();
  await expect(page.getByText("1.500 km").first()).toBeVisible();
  // «Aplicar los planes por defecto» viene marcado.
  await page.getByRole("tab", { name: "Mantenimiento" }).click();
  await expect(page.getByRole("cell", { name: "Cambio de aceite y filtros", exact: true })).toBeVisible();
});

test("searches a vehicle and opens its detail", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle();
  await login(page, "fleet");
  await page.goto("/vehiculos");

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
  await expect(row).toContainText(/\d{2}\/\d{2}\/\d{4}/);
  await expect(page.getByRole("heading", { name: "Registrar mantenimiento: Frenos" })).toHaveCount(0);
});
