import { z } from "zod";
import { int, intField } from "./common.ts";

// Los campos de más se ignoran, y la velocidad puede llegar como texto, como hoy.
export const simulationIn = z.object({
  speed: intField(int()),
});
