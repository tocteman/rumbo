import { expect, login, test, USERS } from "./helpers";

test("admin sees the whole dashboard and the users section", async ({ page }) => {
  await login(page, "admin");
  await page.goto("/");
  await expect(page.getByText("Vehículos activos")).toBeVisible();
  await expect(page.getByText("Mantenimientos vencidos")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mantenimientos por atender" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Vehículos sin conductor" })).toBeVisible();
  await expect(page.getByText(USERS.admin.role, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Usuarios" })).toBeVisible();
});

test("fleet manager sees the fleet dashboard without the users section", async ({ page }) => {
  await login(page, "fleet");
  await page.goto("/");
  await expect(page.getByText("Vehículos activos")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Vehículos sin conductor" })).toBeVisible();
  await expect(page.getByText(USERS.fleet.role, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Órdenes de trabajo" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Usuarios" })).toHaveCount(0);
});

test("mechanic sees only the maintenance part of the dashboard", async ({ page }) => {
  await login(page, "mechanic");
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Mantenimientos por atender" })).toBeVisible();
  await expect(page.getByText("Mantenimientos vencidos")).toBeVisible();
  await expect(page.getByText(USERS.mechanic.role, { exact: true })).toBeVisible();
  await expect(page.getByText("Vehículos activos")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Vehículos sin conductor" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Usuarios" })).toHaveCount(0);
});
