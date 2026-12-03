import { api, displayDate, ecuadorDate, expect, login, test, uid } from "./helpers";

type Plan = { id: number; kind: string };

// Las fechas sin hora se muestran tal como se escribieron. En Python, formatDate las
// mostraba un día antes (plan de la migración, decisión 16): estas pruebas son solo
// para Node.
test("shows dates without time as they were entered @node-only", async ({ page, fleet }) => {
  const { vehicle, driver } = await fleet.vehicleWithDriver();
  await login(page, "fleet");
  const plans = await api<Plan[]>(page, "POST", `/maintenance/vehicles/${vehicle.id}/plans/defaults`);
  const shop = `Lubricadora E2E ${uid()}`;
  const serviceDay = ecuadorDate(-10);
  await api(page, "POST", "/maintenance/records", {
    plan_id: plans.find((p) => p.kind === "oil")!.id,
    performed_on: serviceDay,
    odometer_km: 10000,
    shop,
    cost_usd: "30.00",
    notes: "",
  });

  await page.goto(`/conductores/${driver.id}`);
  // El vencimiento de la licencia y el inicio de la asignación.
  await expect(page.getByText(displayDate(ecuadorDate(365)))).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(vehicle.plate) })).toContainText(displayDate(ecuadorDate()));

  await page.goto(`/vehiculos/${vehicle.id}/mantenimiento`);
  await expect(page.getByRole("row", { name: new RegExp(shop) })).toContainText(displayDate(serviceDay));
});
