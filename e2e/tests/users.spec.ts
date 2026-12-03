import { choose, expect, login, test, uid } from "./helpers";

test("admin creates a user who can then log in", async ({ page, browser }) => {
  await login(page, "admin");
  await page.goto("/usuarios");
  await expect(page.getByRole("heading", { name: "Usuarios" })).toBeVisible();

  const id = uid();
  const name = `Prueba E2E ${id}`;
  const email = `e2e-${id}@rumbo.ec`;
  const password = `clave-${id}`;
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Crear usuario" }) });
  await form.getByLabel("Nombre").fill(name);
  await form.getByLabel("Correo").fill(email);
  await choose(page, "Rol", "Jefe de flota");
  await form.getByLabel("Contraseña temporal").fill(password);
  await form.getByRole("button", { name: "Crear usuario" }).click();

  const row = page.getByRole("row", { name: new RegExp(email) });
  await expect(row).toBeVisible();
  await expect(row.getByRole("combobox", { name: `Rol de ${name}` })).toHaveText(/Jefe de flota/);
  await expect(row).toContainText("Activo");
  await expect(form.getByLabel("Nombre")).toHaveValue("");

  // La persona nueva entra con su contraseña, en otra ventana.
  const context = await browser.newContext();
  const other = await context.newPage();
  await other.goto("/login");
  await other.getByLabel("Correo").fill(email);
  await other.getByLabel("Contraseña").fill(password);
  await other.getByRole("button", { name: "Ingresar" }).click();
  await expect(other.getByText(name)).toBeVisible();
  await expect(other.getByText("Jefe de flota", { exact: true })).toBeVisible();
  await expect(other.getByText("Vehículos activos")).toBeVisible();
  await context.close();

  // Desactivada al final, para no dejar cuentas abiertas en una app compartida.
  await row.getByRole("button", { name: `Acciones de ${name}` }).click();
  await page.getByRole("menuitem", { name: "Desactivar" }).click();
  await expect(row).toContainText("Inactivo");
});
