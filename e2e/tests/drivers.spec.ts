import { choose, ecuadorDate, expect, login, newCedula, test, uid } from "./helpers";

// La fecha exacta se prueba en dates.spec.ts: aquí basta con que haya una.
const DATE = String.raw`\d{2}/\d{2}/\d{4}`;

test("creates a driver, assigns a vehicle and ends the assignment", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle();
  await login(page, "fleet");
  await page.goto("/conductores");
  await page.getByRole("link", { name: "Nuevo conductor" }).click();

  const lastName = `Abad ${uid()}`;
  await page.getByLabel("Nombres").fill("María José");
  await page.getByLabel("Apellidos").fill(lastName);
  await page.getByLabel("Cédula").fill(newCedula());
  await page.getByLabel("Teléfono").fill("0998765432");
  await choose(page, "Tipo de licencia", "Tipo E (carga pesada)");
  await page.getByLabel("Vencimiento de la licencia").fill(ecuadorDate(400));
  await page.getByRole("button", { name: "Guardar" }).click();

  await expect(page).toHaveURL(/\/conductores\/\d+$/);
  const driverId = Number(page.url().split("/").pop());
  fleet.track("driver", driverId);
  await expect(page.getByRole("heading", { name: `María José ${lastName}` })).toBeVisible();
  await expect(page.getByText("Tipo E", { exact: true })).toBeVisible();
  await expect(page.getByText("Nunca tuvo un vehículo asignado.")).toBeVisible();

  await page.goto(`/vehiculos/${vehicle.id}/conductores`);
  await expect(page.getByText("Sin conductor asignado")).toBeVisible();
  await choose(page, "Conductor", new RegExp(`^${lastName}, María José`));
  await page.getByRole("button", { name: "Asignar" }).click();

  await expect(page.getByRole("link", { name: `María José ${lastName}` }).first()).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(`${lastName}.*Vigente`) })).toBeVisible();
  await page.getByRole("button", { name: "Terminar asignación" }).click();

  await expect(page.getByText("Sin conductor asignado")).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(`${lastName}.*${DATE}.*${DATE}`) })).toBeVisible();

  // La ficha del conductor guarda el historial.
  await page.goto(`/conductores/${driverId}`);
  const row = page.getByRole("row", { name: new RegExp(vehicle.plate) });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("Vigente");
});
