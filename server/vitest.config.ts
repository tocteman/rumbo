import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Una base migrada por corrida, la plantilla; cada test trabaja en una copia.
    globalSetup: ["./test/setup.ts"],
    setupFiles: ["./test/each.ts"],
    restoreMocks: true,
  },
});
