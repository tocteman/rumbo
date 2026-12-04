import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect } from "vitest";
import type { Db } from "../src/db/index.ts";
import { attachments, ocr_extractions, suppliers } from "../src/db/schema.ts";
import type { Config } from "../src/config.ts";
import {
  analyzeAttachment,
  confirmExtraction,
  normalizeDate,
  normalizeExtraction,
  normalizePlate,
  validateExtraction,
} from "../src/services/ocr.ts";
import { makeVehicle, test } from "./helpers.ts";

const CONFIDENCE = {
  document_type: 1,
  supplier: 1,
  client: 1,
  document_number: 1,
  document_date: 1,
  plates: 1,
  odometer_km: 1,
  description: 1,
  lines: 1,
  labor_usd: 1,
  parts_usd: 1,
  subtotal_usd: 1,
  tax_usd: 1,
  total_usd: 1,
  observations: 1,
};

const RAW = {
  document_type: "work_order",
  has_order_data: true,
  supplier: {
    name: "Lubricadora La Merced",
    ruc: "0194123388001",
    address: "Av. Huayna Cápac 4-58 y Pío Bravo, Cuenca",
    phone: "07 284 1936",
  },
  client: { name: "Transportes Rumbo Austral", ruc: "0193001122001" },
  document_number: "003108",
  document_date: "21/11/2026",
  document_dates: ["21/11/2026"],
  plates: ["AOD-6647"],
  vehicle_text: "Chevrolet NPR 2020",
  odometer_km: 269760,
  odometer_readings: [269760],
  description: "Cambio de aceite y filtros",
  lines: [
    {
      description: "Aceite 15W40 diésel (galón)",
      quantity: 3,
      unit_price_usd: "14.76",
      total_usd: "44.28",
      kind: "part",
    },
    {
      description: "Mano de obra",
      quantity: 1,
      unit_price_usd: "41.00",
      total_usd: "41.00",
      kind: "labor",
    },
  ],
  labor_usd: "41.00",
  parts_usd: "75.28",
  subtotal_usd: "116.28",
  tax_usd: "17.44",
  total_usd: "133.72",
  observations: null,
  confidence: CONFIDENCE,
  warnings: [],
};

function addSupplier(db: Db) {
  return db
    .insert(suppliers)
    .values({
      name: "Lubricadora La Merced",
      ruc: "0194123388001",
      address: "Av. Huayna Cápac 4-58 y Pío Bravo, Cuenca",
      phone: "07 284 1936",
    })
    .returning()
    .get();
}

function addAttachment(db: Db, userId: number) {
  return db
    .insert(attachments)
    .values({
      filename: "orden.jpg",
      content_type: "image/jpeg",
      size_bytes: 3,
      sha256: randomUUID().replaceAll("-", ""),
      data: Buffer.from([1, 2, 3]),
      uploaded_by: userId,
    })
    .returning()
    .get();
}

const fakeClient = async () => ({
  data: RAW,
  model: "test",
  durationMs: 1,
  costMicros: 0,
});

const INPUT = {
  vehicle_id: 0,
  supplier_id: 0,
  description: "Cambio de aceite y filtros",
  priority: "medium" as const,
  assignee_id: null,
  document_type: "work_order" as const,
  document_number: "003108",
  document_date: "2026-11-21",
  document_subtotal_usd: 11628,
  document_tax_usd: 1744,
  document_total_usd: 13372,
  observations: "",
  labor_usd: 4100,
  parts_usd: 7528,
  lines: [
    { description: "Aceite 15W40 diésel (galón)", quantity: 3, unit_price_usd: 1476, total_usd: 4428, kind: "part" as const },
    { description: "Mano de obra", quantity: 1, unit_price_usd: 4100, total_usd: 4100, kind: "labor" as const },
  ],
  acknowledge_warnings: true,
};

describe("normalización", () => {
  test("placas y fechas de los documentos", () => {
    expect(normalizePlate("aod 6647")).toBe("AOD-6647");
    expect(normalizePlate("AOD6647")).toBe("AOD-6647");
    expect(normalizePlate("no es placa")).toBeNull();
    expect(normalizeDate("21/11/2026")).toBe("2026-11-21");
    expect(normalizeDate("20-XI-2026")).toBe("2026-11-20");
    expect(normalizeDate("18 de noviembre de 2026")).toBe("2026-11-18");
    expect(normalizeDate("2026-13-01")).toBeNull();
  });

  test("normaliza montos y líneas", () => {
    const data = normalizeExtraction({
      ...RAW,
      labor_usd: "$ 1.234,56",
      lines: [{ description: "Llanta", quantity: 2, unit_price_usd: "1.006,36", total_usd: "2.012,72", kind: "part" }],
    });
    expect(data.labor_usd).toBe("1234.56");
    expect(data.lines[0]?.unit_price_usd).toBe("1006.36");
    expect(data.lines[0]?.total_usd).toBe("2012.72");
    expect(data.document_date).toBe("2026-11-21");
    expect(data.plates).toEqual(["AOD-6647"]);
  });
});

describe("validación", () => {
  test("una orden normal queda lista para confirmar", ({ db, login }) => {
    const user = login();
    makeVehicle(db, { plate: "AOD-6647", odometer_km: 200000 });
    const supplier = addSupplier(db);
    const attachment = addAttachment(db, user.id);
    const data = normalizeExtraction(RAW);
    const validation = validateExtraction(db, data, attachment);
    expect(validation.supplier?.id).toBe(supplier.id);
    expect(validation.vehicle?.plate).toBe("AOD-6647");
    expect(validation.warnings).toEqual([]);
    expect(validation.can_confirm).toBe(true);
  });

  test("bloquea placa inexistente, dos placas y total que no cuadra", ({ db, login }) => {
    const user = login();
    const supplier = addSupplier(db);
    const attachment = addAttachment(db, user.id);
    const data = normalizeExtraction({
      ...RAW,
      plates: ["ANA-2834"],
      total_usd: "999.99",
    });
    const validation = validateExtraction(db, data, attachment);
    expect(validation.can_confirm).toBe(false);
    expect(validation.warnings.map((warning) => warning.code)).toEqual(
      expect.arrayContaining(["vehicle_missing", "total_mismatch"]),
    );

    const two = normalizeExtraction({ ...RAW, plates: ["AOD-6647", "OZY-1289"] });
    expect(validateExtraction(db, two, attachment).warnings.map((warning) => warning.code)).toContain("multiple_plates");
    expect(supplier.id).toBeGreaterThan(0);
  });
});

describe("extracción y confirmación", () => {
  test("analiza, guarda la extracción y crea la orden con líneas y adjunto", async ({ db, login, config }) => {
    const user = login();
    const vehicle = makeVehicle(db, { plate: "AOD-6647", odometer_km: 200000 });
    const supplier = addSupplier(db);
    const attachment = addAttachment(db, user.id);

    const extraction = await analyzeAttachment(db, config as Config, attachment.id, user, fakeClient);
    expect(extraction.status).toBe("pending");
    expect(extraction.can_confirm).toBe(true);
    expect(extraction.data.document_number).toBe("003108");
    expect(extraction.data.plates).toEqual(["AOD-6647"]);

    const order = confirmExtraction(db, extraction.id, user, {
      ...INPUT,
      vehicle_id: vehicle.id,
      supplier_id: supplier.id,
    });
    expect(order.document_number).toBe("003108");
    expect(order.lines).toHaveLength(2);
    expect(order.supplier_name).toBe("Lubricadora La Merced");
    expect(order.document_total_usd).toBe("133.72");

    const linked = db.select().from(attachments).where(eq(attachments.id, attachment.id)).get();
    expect(linked?.work_order_id).toBe(order.id);
    const saved = db.select().from(ocr_extractions).where(eq(ocr_extractions.id, extraction.id)).get();
    expect(saved?.status).toBe("confirmed");
    expect(saved?.work_order_id).toBe(order.id);
  });

  test("la ruta de confirmación crea la orden", async ({ db, client, login, config }) => {
    const user = login();
    const vehicle = makeVehicle(db, { plate: "AOD-6647", odometer_km: 200000 });
    const supplier = addSupplier(db);
    const attachment = addAttachment(db, user.id);
    const extraction = await analyzeAttachment(db, config as Config, attachment.id, user, fakeClient);

    const res = await client.post(`/api/ocr/extractions/${extraction.id}/confirm`, {
      ...INPUT,
      vehicle_id: vehicle.id,
      supplier_id: supplier.id,
      document_date: "2026-11-21",
    });
    expect(res.status).toBe(201);
    expect(res.body.code).toBe("OT-0001");
    expect(res.body.lines).toHaveLength(2);
  });

  test("bloquea un documento duplicado del mismo proveedor", async ({ db, login, config }) => {
    const user = login();
    const vehicle = makeVehicle(db, { plate: "AOD-6647", odometer_km: 200000 });
    const supplier = addSupplier(db);
    const first = addAttachment(db, user.id);
    const extraction = await analyzeAttachment(db, config as Config, first.id, user, fakeClient);
    confirmExtraction(db, extraction.id, user, { ...INPUT, vehicle_id: vehicle.id, supplier_id: supplier.id });

    const second = addAttachment(db, user.id);
    const duplicate = await analyzeAttachment(db, config as Config, second.id, user, fakeClient);
    expect(duplicate.can_confirm).toBe(false);
    expect(duplicate.warnings.map((warning) => warning.code)).toContain("duplicate_document");
  });

  test("no confirma si quedan advertencias sin aceptar", async ({ db, login, config }) => {
    const user = login();
    const vehicle = makeVehicle(db, { plate: "AOD-6647", odometer_km: 200000 });
    const supplier = addSupplier(db);
    const attachment = addAttachment(db, user.id);
    const extraction = await analyzeAttachment(db, config as Config, attachment.id, user, fakeClient);
    expect(() =>
      confirmExtraction(db, extraction.id, user, {
        ...INPUT,
        vehicle_id: vehicle.id,
        supplier_id: supplier.id,
        document_total_usd: 99999,
        acknowledge_warnings: false,
      }),
    ).toThrow("Hay advertencias: revisa los datos y confirma que los revisaste.");
    const pending = db.select().from(ocr_extractions).where(eq(ocr_extractions.id, extraction.id)).get();
    expect(pending?.status).toBe("pending");
  });
});
