import { api, choose, expect, login, test, uid, USERS } from "./helpers";

type Mechanic = { id: number; name: string };
type WorkOrder = { id: number; code: string };

test("fleet manager opens, starts and completes an order that lands in the history", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle({ defaultPlans: true });
  await login(page, "fleet");
  await page.goto(`/vehiculos/${vehicle.id}/ordenes`);
  await expect(page.getByText("No hay órdenes de trabajo.")).toBeVisible();
  await page.getByRole("link", { name: "Nueva orden" }).click();

  await expect(page).toHaveURL(new RegExp(`/ordenes/nueva\\?vehiculo=${vehicle.id}$`));
  await expect(page.getByRole("combobox", { name: "Vehículo", exact: true })).toContainText(vehicle.plate);
  await choose(page, "Plan de mantenimiento", "Cambio de aceite y filtros");
  // Elegir el plan llena la descripción.
  await expect(page.getByLabel("Descripción")).toHaveValue("Cambio de aceite y filtros");
  const description = `Cambio de aceite E2E ${uid()}`;
  await page.getByLabel("Descripción").fill(description);
  await choose(page, "Prioridad", "Alta");
  await choose(page, "Mecánico", USERS.mechanic.name);
  await page.getByRole("button", { name: "Abrir orden" }).click();

  await expect(page).toHaveURL(/\/ordenes\/\d+$/);
  await expect(page.getByText(description)).toBeVisible();
  await expect(page.getByText("Abierta", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Empezar trabajo" }).click();

  await expect(page.getByRole("heading", { name: "Completar orden" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Empezar trabajo" })).toHaveCount(0);
  await page.getByLabel("Kilometraje del vehículo").fill("10800");
  await page.getByRole("button", { name: "Completar" }).click();

  await expect(page.getByRole("heading", { name: "Completar orden" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancelar orden" })).toHaveCount(0);
  await expect(page.getByText("Completada").first()).toBeVisible();

  // El servicio queda en el historial del vehículo, con el código de la orden.
  await page.getByRole("link", { name: vehicle.plate }).click();
  await page.getByRole("tab", { name: "Mantenimiento" }).click();
  const record = page.getByRole("row", { name: new RegExp(description) });
  await expect(record).toBeVisible();
  await expect(record).toContainText("Cambio de aceite y filtros");
  await expect(record).toContainText("10.800 km");
  await expect(record).toContainText("Taller interno");
});

test("mechanic sees an assigned order and can only record its costs", async ({ page, fleet }) => {
  // La orden la abre el jefe de flota, por la API.
  const vehicle = await fleet.vehicle();
  await login(page, "fleet");
  const mechanics = await api<Mechanic[]>(page, "GET", "/work-orders/mechanics");
  const mechanic = mechanics.find((m) => m.name === USERS.mechanic.name);
  expect(mechanic, `no hay un mecánico llamado ${USERS.mechanic.name}`).toBeDefined();
  const description = `Revisar suspensión E2E ${uid()}`;
  const order = await api<WorkOrder>(page, "POST", "/work-orders", {
    vehicle_id: vehicle.id,
    plan_id: null,
    description,
    priority: "medium",
    assignee_id: mechanic!.id,
  });
  await page.context().clearCookies();

  await login(page, "mechanic");
  await page.goto("/ordenes");
  await expect(page.getByRole("heading", { name: "Mis órdenes de trabajo" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Nueva orden" })).toHaveCount(0);
  await page.getByRole("link", { name: order.code, exact: true }).click();

  await expect(page.getByText(description)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Costos" })).toBeVisible();
  // Ni cancelar ni reasignar: eso es del jefe de flota.
  await expect(page.getByRole("button", { name: "Cancelar orden" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Asignar a" })).toHaveCount(0);

  await page.getByLabel("Mano de obra (USD)").fill("45.5");
  await page.getByLabel("Repuestos (USD)").fill("10");
  await page.getByRole("button", { name: "Guardar costos" }).click();
  await expect(page.getByText(/55,50/)).toBeVisible();

  // Tampoco edita el vehículo.
  await page.getByRole("link", { name: vehicle.plate }).click();
  await expect(page.getByRole("heading", { name: vehicle.plate })).toBeVisible();
  await expect(page.getByRole("link", { name: "Editar" })).toHaveCount(0);
});
