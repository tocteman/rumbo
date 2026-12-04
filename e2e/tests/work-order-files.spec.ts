import { choose, expect, login, test, uid } from "./helpers";

// Un PNG de 1×1: basta para que la API lo acepte por su firma y el navegador lo dibuje.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("fleet manager opens an order from a file and the file stays with it", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle();
  await login(page, "fleet");
  await page.goto("/ordenes");
  const filename = `orden-${uid()}.png`;
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Nueva orden desde un archivo" }).click();
  await (await chooser).setFiles({ name: filename, mimeType: "image/png", buffer: PNG });

  await expect(page).toHaveURL(/\/ordenes\/nueva\?adjunto=\d+$/);
  await expect(page.getByRole("img", { name: filename })).toBeVisible();
  await expect(page.getByText("Queda guardado con la orden.")).toBeVisible();
  // Abierta desde un archivo, «volver» lleva a la lista de órdenes.
  const back = page.getByRole("main").getByRole("link", { name: "Órdenes de trabajo" });
  await expect(back).toHaveAttribute("href", "/ordenes");

  await choose(page, "Vehículo", new RegExp(vehicle.plate));
  const description = `Factura de frenos E2E ${uid()}`;
  await page.getByLabel("Descripción").fill(description);
  await page.getByLabel("Mano de obra (USD)").fill("45.50");
  await page.getByLabel("Repuestos (USD)").fill("120");
  await page.getByRole("button", { name: "Abrir orden" }).click();

  await expect(page).toHaveURL(/\/ordenes\/\d+$/);
  await expect(page.getByText(description)).toBeVisible();
  await expect(page.getByText(/165,50/)).toBeVisible();
  // La foto queda en la tarjeta «Archivos» de la orden.
  await expect(page.getByRole("heading", { name: "Archivos" })).toBeVisible();
  await expect(page.getByRole("img", { name: filename })).toBeVisible();
});

test("the new order form takes its initial values from the URL", async ({ page, fleet }) => {
  const vehicle = await fleet.vehicle();
  await login(page, "fleet");
  const description = `Cambio de pastillas E2E ${uid()}`;
  const query = new URLSearchParams({ vehiculo: String(vehicle.id), descripcion: description, mano_de_obra: "45.50" });
  await page.goto(`/ordenes/nueva?${query}`);

  await expect(page.getByRole("combobox", { name: "Vehículo", exact: true })).toContainText(vehicle.plate);
  await expect(page.getByLabel("Descripción")).toHaveValue(description);
  await expect(page.getByLabel("Mano de obra (USD)")).toHaveValue("45.50");
  await expect(page.getByLabel("Repuestos (USD)")).toHaveValue("");
  // Desde la ficha de un vehículo, «volver» lleva a ella.
  await expect(page.getByRole("main").getByRole("link", { name: vehicle.plate })).toHaveAttribute(
    "href",
    `/vehiculos/${vehicle.id}/ordenes`,
  );
});
