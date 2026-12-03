import { defineConfig, devices } from "@playwright/test";

// Con E2E_BASE_URL las pruebas van contra esa app y no se levanta nada. Sin ella,
// global-setup.ts levanta su propia app y deja su URL en E2E_STACK_URL.
const external = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "tests",
  globalSetup: external ? undefined : "./global-setup.ts",
  fullyParallel: true,
  workers: 4,
  retries: 0,
  // Una prueba recorre varias pantallas: le damos más que los 30 s de siempre.
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: external ?? process.env.E2E_STACK_URL,
    locale: "es-EC",
    timezoneId: "America/Guayaquil",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
