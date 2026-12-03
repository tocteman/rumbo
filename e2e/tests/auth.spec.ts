import { expect, PASSWORD, test, USERS } from "./helpers";

test("logs in through the form and logs out", async ({ page }) => {
  await page.goto("/vehiculos");
  // Sin sesión, la app manda a «Ingresar».
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Correo").fill(USERS.admin.email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Ingresar" }).click();

  // Vuelve a donde quería ir.
  await expect(page).toHaveURL(/\/vehiculos$/);
  await expect(page.getByRole("heading", { name: "Vehículos" })).toBeVisible();
  await expect(page.getByText(USERS.admin.role, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: "Ingresar" })).toBeVisible();
});

test("rejects a wrong password", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Correo").fill(USERS.fleet.email);
  await page.getByLabel("Contraseña").fill("no-es-la-clave");
  await page.getByRole("button", { name: "Ingresar" }).click();

  await expect(page.getByText("Correo o contraseña incorrectos")).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});
