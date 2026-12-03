import { choose, expect, login, test } from "./helpers";

test("registers a manual trip and closes it", async ({ page, fleet }) => {
  const { vehicle, driver } = await fleet.vehicleWithDriver();
  await login(page, "fleet");
  await page.goto("/viajes");

  await choose(page, "Vehículo", `${vehicle.plate} · ${vehicle.model}`);
  await expect(page.getByLabel("Conductor")).toHaveValue(driver.full_name);
  await choose(page, "Destino", "Loja");
  await page.getByRole("button", { name: "Registrar salida" }).click();

  const title = page.getByRole("heading", { name: `${vehicle.plate} · Cuenca → Loja` });
  await expect(title).toBeVisible();
  // La tarjeta del viaje: el elemento más interno que tiene el título y el botón.
  const card = page
    .locator("div")
    .filter({ has: title })
    .filter({ has: page.getByRole("button", { name: "Cerrar viaje" }) })
    .last();
  await expect(card).toContainText(driver.full_name);
  await card.getByLabel("Km de llegada").fill("10210");
  await card.getByRole("button", { name: "Cerrar viaje" }).click();
  await expect(title).toHaveCount(0);

  await page.goto(`/vehiculos/${vehicle.id}/viajes`);
  const row = page.getByRole("row", { name: /Cuenca → Loja/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText("210 km");
  await expect(row).toContainText(driver.full_name);
  await expect(row).not.toContainText("En ruta");
});
