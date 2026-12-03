import { afterEach, vi } from "vitest";

// Ningún test deja la hora congelada al siguiente (atEcuador, atUtc).
afterEach(() => {
  vi.useRealTimers();
});
