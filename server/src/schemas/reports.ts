import { z } from "zod";
import { BASES, VEHICLE_TYPES } from "../db/schema.ts";
import { checkPeriod, periodQuery } from "./common.ts";

export const weeklyReportQuery = z
  .object({
    ...periodQuery,
    base: z.enum(BASES).optional(),
    vehicle_type: z.enum(VEHICLE_TYPES).optional(),
    // El reporte siempre trae la narrativa; con false se puede pedir solo los datos.
    narrative: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value !== "false"),
  })
  .superRefine(checkPeriod);
