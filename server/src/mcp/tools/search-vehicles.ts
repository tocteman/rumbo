import { z } from "zod";
import { BASES, VEHICLE_STATUSES, VEHICLE_TYPES } from "../../db/schema.ts";
import { listVehicles } from "../../services/vehicles.ts";
import { jsonResult, type RegisterTool } from "../server.ts";

// La herramienta de ejemplo: la misma búsqueda que GET /api/vehicles, que puede usar
// cualquier rol. El nombre va en inglés, como el código; las descripciones, en
// español, porque las lee un modelo al que le hablan en español.
export const searchVehicles: RegisterTool = (server, { db }) => {
  server.registerTool(
    "search_vehicles",
    {
      title: "Buscar vehículos",
      description:
        "Busca vehículos de la flota por placa, marca o modelo, y por sede, estado o tipo. " +
        "Devuelve una página: items (cada vehículo con placa, marca, modelo, año, tipo, sede, " +
        "kilometraje y estado), total, page y page_size. Sin estado, no incluye los dados de baja.",
      inputSchema: {
        q: z.string().optional().describe("Texto a buscar en la placa, la marca o el modelo"),
        base: z.enum(BASES).optional().describe("Sede: Cuenca o Guayaquil"),
        status: z
          .enum(VEHICLE_STATUSES)
          .optional()
          .describe("active (activo), in_shop (en taller), out_of_service (fuera de servicio) o retired (dado de baja)"),
        type: z
          .enum(VEHICLE_TYPES)
          .optional()
          .describe("heavy_truck (camión pesado), light_truck (camión liviano), van (furgoneta) o pickup (camioneta)"),
        page: z.int().min(1).default(1).describe("Página, desde 1"),
        page_size: z.int().min(1).max(100).default(10).describe("Vehículos por página, hasta 100"),
      },
      annotations: { readOnlyHint: true },
    },
    (query) => jsonResult(listVehicles(db, query)),
  );
};
