import { z } from "zod";
import { idParam, int, intField, isoDate } from "./common.ts";

export const assignmentParam = z.object({ assignment_id: idParam() });

// Los campos de más se ignoran, como hoy. Sin fecha (o con null), la de hoy en
// Ecuador.
export const assignmentCreate = z.object({
  driver_id: intField(int()),
  vehicle_id: intField(int()),
  starts_on: isoDate.nullish(),
});

export const assignmentEnd = z.object({
  ends_on: isoDate.nullish(),
});
