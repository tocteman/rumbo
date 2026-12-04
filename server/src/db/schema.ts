import {
  blob,
  customType,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { utcNow } from "../clock.ts";

// Las 12 tablas que tenía el backend en Python, más las que vinieron después.
// Cada propiedad se llama igual que su columna, en snake_case, porque la API la
// devuelve con ese nombre (decisión 13).
// Las columnas van en el orden de la base que dejaba Python.

export const ROLES = ["admin", "fleet_manager", "mechanic"] as const;
export type Role = (typeof ROLES)[number];

export const VEHICLE_TYPES = ["heavy_truck", "light_truck", "van", "pickup"] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const VEHICLE_STATUSES = ["active", "in_shop", "out_of_service", "retired"] as const;
export type VehicleStatus = (typeof VEHICLE_STATUSES)[number];

export const BASES = ["Cuenca", "Guayaquil"] as const;
export type Base = (typeof BASES)[number];

export const MAINTENANCE_KINDS = ["oil", "brakes", "clutch", "tires", "alignment", "general"] as const;
export type MaintenanceKind = (typeof MAINTENANCE_KINDS)[number];

export const ODOMETER_SOURCES = ["initial", "manual", "maintenance", "trip"] as const;
export type OdometerSource = (typeof ODOMETER_SOURCES)[number];

export const LICENSE_TYPES = ["C", "E"] as const;
export type LicenseType = (typeof LICENSE_TYPES)[number];

export const PRIORITIES = ["low", "medium", "high"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const WORK_ORDER_STATUSES = ["open", "in_progress", "completed", "cancelled"] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

// Cómo va la lectura de un documento: pendiente de revisar, confirmada o fallida.
export const OCR_STATUSES = ["pending", "confirmed", "failed"] as const;
export type OcrStatus = (typeof OCR_STATUSES)[number];

// Las líneas de una orden leída de un documento: repuesto, mano de obra u otro.
export const WORK_ORDER_LINE_KINDS = ["part", "labor", "other"] as const;
export type WorkOrderLineKind = (typeof WORK_ORDER_LINE_KINDS)[number];

// Los tipos de documento que el OCR puede reconocer. El tipo no decide si se crea
// la orden: eso lo decide que tenga datos de orden y que el usuario confirme.
export const DOCUMENT_TYPES = [
  "work_order",
  "invoice",
  "quote",
  "delivery_act",
  "service_sheet",
  "statement",
  "receipt",
  "email",
  "letter",
  "registration",
  "other",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const EVENT_KINDS = ["departed", "passed", "incident", "incident_cleared", "arrived"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

// Un incidente es un evento `incident`. Mecánico o de vía se deduce del tipo, no se guarda.
export const MECHANICAL_INCIDENT_KINDS = ["mechanical", "tire", "overheating", "electrical"] as const;
export const ROAD_INCIDENT_KINDS = ["road_blocked", "roadworks", "weather", "no_signal", "long_stop"] as const;
export const INCIDENT_KINDS = [...MECHANICAL_INCIDENT_KINDS, ...ROAD_INCIDENT_KINDS] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];

export const INCIDENT_SEVERITIES = ["can_continue", "must_stop", "out_of_service"] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];

// pending: nadie ha decidido; ordered: tiene orden de trabajo; closed: cerrado.
export const INCIDENT_STATUSES = ["pending", "ordered", "closed"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const INCIDENT_SOURCES = ["driver", "mechanic", "manager", "gps"] as const;
export type IncidentSource = (typeof INCIDENT_SOURCES)[number];

/**
 * Fecha-hora en UTC, guardada como ISO 8601 con Z (`2026-12-02T15:04:05.123Z`). Ese
 * texto ordena bien, así que las comparaciones en SQL funcionan.
 */
export const utcDateTime = customType<{ data: Date; driverData: string }>({
  dataType: () => "text",
  toDriver(value) {
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new TypeError(`Fecha-hora inválida: ${String(value)}`);
    }
    return value.toISOString();
  },
  fromDriver: (value) => new Date(value),
});

export const users = sqliteTable("users", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  password_hash: text("password_hash").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().$defaultFn(() => true),
  created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
  role: text("role", { enum: ROLES }).notNull().default("fleet_manager"),
});

export const sessions = sqliteTable(
  "sessions",
  {
    // La clave va aparte, en primaryKey(): drizzle-kit quita el NOT NULL de una
    // columna con .primaryKey(), y SQLite deja NULL en una clave que no es entera.
    token: text("token").notNull(),
    user_id: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
    last_seen_at: utcDateTime("last_seen_at").notNull().$defaultFn(utcNow),
    expires_at: utcDateTime("expires_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.token] }), index("ix_sessions_user_id").on(t.user_id)],
);

export const vehicles = sqliteTable("vehicles", {
  id: integer("id").primaryKey(),
  plate: text("plate").notNull().unique(),
  make: text("make").notNull(),
  model: text("model").notNull(),
  year: integer("year").notNull(),
  type: text("type", { enum: VEHICLE_TYPES }).notNull(),
  base: text("base", { enum: BASES }).notNull(),
  odometer_km: integer("odometer_km").notNull().$defaultFn(() => 0),
  status: text("status", { enum: VEHICLE_STATUSES })
    .notNull()
    .$defaultFn(() => "active"),
  created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
});

export const maintenance_plans = sqliteTable(
  "maintenance_plans",
  {
    id: integer("id").primaryKey(),
    vehicle_id: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: MAINTENANCE_KINDS }).notNull(),
    interval_km: integer("interval_km"),
    interval_months: integer("interval_months"),
    last_done_on: text("last_done_on").notNull(),
    last_done_km: integer("last_done_km").notNull(),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
  },
  (t) => [index("ix_maintenance_plans_vehicle_id").on(t.vehicle_id)],
);

export const maintenance_records = sqliteTable(
  "maintenance_records",
  {
    id: integer("id").primaryKey(),
    plan_id: integer("plan_id").references(() => maintenance_plans.id, { onDelete: "set null" }),
    vehicle_id: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: MAINTENANCE_KINDS }).notNull(),
    performed_on: text("performed_on").notNull(),
    odometer_km: integer("odometer_km").notNull(),
    shop: text("shop").notNull(),
    cost_cents: integer("cost_cents").notNull(),
    notes: text("notes")
      .notNull()
      .$defaultFn(() => ""),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
  },
  (t) => [
    index("ix_maintenance_records_plan_id").on(t.plan_id),
    index("ix_maintenance_records_vehicle_id").on(t.vehicle_id),
  ],
);

export const odometer_readings = sqliteTable(
  "odometer_readings",
  {
    id: integer("id").primaryKey(),
    vehicle_id: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id, { onDelete: "cascade" }),
    reading_km: integer("reading_km").notNull(),
    recorded_at: utcDateTime("recorded_at").notNull().$defaultFn(utcNow),
    source: text("source", { enum: ODOMETER_SOURCES })
      .notNull()
      .$defaultFn(() => "manual"),
  },
  (t) => [index("ix_odometer_readings_vehicle_id").on(t.vehicle_id)],
);

export const drivers = sqliteTable("drivers", {
  id: integer("id").primaryKey(),
  first_name: text("first_name").notNull(),
  last_name: text("last_name").notNull(),
  cedula: text("cedula").notNull().unique(),
  phone: text("phone")
    .notNull()
    .$defaultFn(() => ""),
  license_type: text("license_type", { enum: LICENSE_TYPES }).notNull(),
  license_expires_on: text("license_expires_on").notNull(),
  base: text("base", { enum: BASES }).notNull(),
  active: integer("active", { mode: "boolean" }).notNull().$defaultFn(() => true),
  created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
});

export const assignments = sqliteTable(
  "assignments",
  {
    id: integer("id").primaryKey(),
    driver_id: integer("driver_id")
      .notNull()
      .references(() => drivers.id),
    vehicle_id: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    starts_on: text("starts_on").notNull(),
    // Vacío: la asignación sigue vigente.
    ends_on: text("ends_on"),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
  },
  (t) => [
    index("ix_assignments_driver_id").on(t.driver_id),
    index("ix_assignments_vehicle_id").on(t.vehicle_id),
  ],
);

// Los talleres y proveedores que emiten documentos. El RUC es opcional: los talleres
// internos no lo tienen. El nombre es único para poder buscarlos sin ambigüedad.
export const suppliers = sqliteTable(
  "suppliers",
  {
    id: integer("id").primaryKey(),
    name: text("name").notNull().unique(),
    ruc: text("ruc").unique(),
    address: text("address")
      .notNull()
      .$defaultFn(() => ""),
    phone: text("phone")
      .notNull()
      .$defaultFn(() => ""),
    active: integer("active", { mode: "boolean" })
      .notNull()
      .$defaultFn(() => true),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
  },
  (t) => [index("ix_suppliers_name").on(t.name)],
);

export const work_orders = sqliteTable(
  "work_orders",
  {
    id: integer("id").primaryKey(),
    number: integer("number").notNull().unique(),
    vehicle_id: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    plan_id: integer("plan_id").references(() => maintenance_plans.id, { onDelete: "set null" }),
    description: text("description").notNull(),
    // Los datos del documento que originó la orden. Nulos en una orden manual.
    supplier_id: integer("supplier_id").references(() => suppliers.id),
    document_type: text("document_type", { enum: DOCUMENT_TYPES }),
    document_number: text("document_number"),
    document_date: text("document_date"),
    document_subtotal_cents: integer("document_subtotal_cents"),
    document_tax_cents: integer("document_tax_cents"),
    document_total_cents: integer("document_total_cents"),
    observations: text("observations").notNull().default(""),
    priority: text("priority", { enum: PRIORITIES })
      .notNull()
      .$defaultFn(() => "medium"),
    status: text("status", { enum: WORK_ORDER_STATUSES })
      .notNull()
      .$defaultFn(() => "open"),
    assignee_id: integer("assignee_id").references(() => users.id),
    labor_cents: integer("labor_cents")
      .notNull()
      .$defaultFn(() => 0),
    parts_cents: integer("parts_cents")
      .notNull()
      .$defaultFn(() => 0),
    opened_at: utcDateTime("opened_at").notNull().$defaultFn(utcNow),
    started_at: utcDateTime("started_at"),
    completed_at: utcDateTime("completed_at"),
    cancelled_at: utcDateTime("cancelled_at"),
  },
  (t) => [
    index("ix_work_orders_assignee_id").on(t.assignee_id),
    index("ix_work_orders_vehicle_id").on(t.vehicle_id),
    // El número de documento es único por proveedor. Varios NULL no chocan.
    uniqueIndex("ux_work_orders_supplier_document").on(t.supplier_id, t.document_number),
  ],
);

// El detalle que trae el papel: cantidades, precios unitarios y valores por línea.
export const work_order_lines = sqliteTable(
  "work_order_lines",
  {
    id: integer("id").primaryKey(),
    work_order_id: integer("work_order_id")
      .notNull()
      .references(() => work_orders.id, { onDelete: "cascade" }),
    position: integer("position").notNull().$defaultFn(() => 0),
    kind: text("kind", { enum: WORK_ORDER_LINE_KINDS })
      .notNull()
      .$defaultFn(() => "part"),
    description: text("description").notNull(),
    quantity: real("quantity").notNull().$defaultFn(() => 1),
    unit_price_cents: integer("unit_price_cents").notNull().$defaultFn(() => 0),
    total_cents: integer("total_cents").notNull().$defaultFn(() => 0),
  },
  (t) => [index("ix_work_order_lines_work_order_id").on(t.work_order_id)],
);

export const trips = sqliteTable(
  "trips",
  {
    id: integer("id").primaryKey(),
    vehicle_id: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    driver_id: integer("driver_id")
      .notNull()
      .references(() => drivers.id),
    origin: text("origin").notNull(),
    destination: text("destination").notNull(),
    departed_at: utcDateTime("departed_at").notNull(),
    // Vacío: el vehículo está en ruta.
    arrived_at: utcDateTime("arrived_at"),
    start_km: integer("start_km").notNull(),
    end_km: integer("end_km"),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
    client: text("client").notNull().default(""),
    cargo: text("cargo").notNull().default(""),
    weight_kg: integer("weight_kg").notNull().default(0),
  },
  (t) => [index("ix_trips_driver_id").on(t.driver_id), index("ix_trips_vehicle_id").on(t.vehicle_id)],
);

export const trip_positions = sqliteTable(
  "trip_positions",
  {
    id: integer("id").primaryKey(),
    trip_id: integer("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    recorded_at: utcDateTime("recorded_at").notNull().$defaultFn(utcNow),
    lat: real("lat").notNull(),
    lon: real("lon").notNull(),
    // Recorridos desde el inicio del viaje, por la carretera.
    km: real("km").notNull(),
    speed_kmh: real("speed_kmh")
      .notNull()
      .$defaultFn(() => 0),
  },
  (t) => [index("ix_trip_positions_trip_id_recorded_at").on(t.trip_id, t.recorded_at)],
);

export const trip_events = sqliteTable(
  "trip_events",
  {
    id: integer("id").primaryKey(),
    // Vacío: un incidente en la base, fuera de un viaje.
    trip_id: integer("trip_id").references(() => trips.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: EVENT_KINDS }).notNull(),
    occurred_at: utcDateTime("occurred_at").notNull().$defaultFn(utcNow),
    place: text("place")
      .notNull()
      .$defaultFn(() => ""),
    detail: text("detail")
      .notNull()
      .$defaultFn(() => ""),
    delay_minutes: integer("delay_minutes"),
    // Vacío: el incidente sigue abierto.
    cleared_at: utcDateTime("cleared_at"),
    vehicle_id: integer("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    // Solo en los incidentes (kind = 'incident'); vacíos en los demás eventos.
    incident_kind: text("incident_kind", { enum: INCIDENT_KINDS }),
    severity: text("severity", { enum: INCIDENT_SEVERITIES }),
    status: text("status", { enum: INCIDENT_STATUSES }),
    source: text("source", { enum: INCIDENT_SOURCES }),
    work_order_id: integer("work_order_id").references(() => work_orders.id),
    reported_by: text("reported_by").notNull().default(""),
    // La nota de quien lo cerró sin orden de trabajo.
    resolution: text("resolution"),
  },
  (t) => [
    index("ix_trip_events_trip_id").on(t.trip_id),
    index("ix_trip_events_occurred_at").on(t.occurred_at),
    index("ix_trip_events_vehicle_id").on(t.vehicle_id),
    index("ix_trip_events_kind_status").on(t.kind, t.status),
  ],
);

/**
 * Un archivo subido a Rumbo: una foto del trabajo, la orden o la factura de un
 * taller. Sin orden (`work_order_id` nulo), es uno que alguien subió para crear una
 * orden con él, y solo lo ve quien lo subió. El contenido vive en la base.
 */
export const attachments = sqliteTable(
  "attachments",
  {
    id: integer("id").primaryKey(),
    work_order_id: integer("work_order_id").references(() => work_orders.id, { onDelete: "cascade" }),
    filename: text("filename").notNull(),
    content_type: text("content_type").notNull(),
    size_bytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    data: blob("data", { mode: "buffer" }).notNull(),
    uploaded_by: integer("uploaded_by")
      .notNull()
      .references(() => users.id),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
  },
  (t) => [
    index("ix_attachments_work_order_id").on(t.work_order_id),
    index("ix_attachments_uploaded_by").on(t.uploaded_by),
  ],
);

// La lectura de un documento con IA. Guarda el JSON crudo y las confianzas para
// auditar por qué se creó una orden; la orden confirmada apunta a esta fila.
export const ocr_extractions = sqliteTable(
  "ocr_extractions",
  {
    id: integer("id").primaryKey(),
    attachment_id: integer("attachment_id")
      .notNull()
      .references(() => attachments.id, { onDelete: "cascade" }),
    work_order_id: integer("work_order_id").references(() => work_orders.id, { onDelete: "set null" }),
    status: text("status", { enum: OCR_STATUSES })
      .notNull()
      .$defaultFn(() => "pending"),
    document_type: text("document_type", { enum: DOCUMENT_TYPES }).notNull(),
    model: text("model").notNull(),
    raw_json: text("raw_json").notNull(),
    confidence_json: text("confidence_json")
      .notNull()
      .$defaultFn(() => "{}"),
    warnings_json: text("warnings_json")
      .notNull()
      .$defaultFn(() => "[]"),
    cost_micros: integer("cost_micros").notNull().$defaultFn(() => 0),
    duration_ms: integer("duration_ms").notNull().$defaultFn(() => 0),
    created_by_id: integer("created_by_id")
      .notNull()
      .references(() => users.id),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
    confirmed_at: utcDateTime("confirmed_at"),
  },
  (t) => [
    index("ix_ocr_extractions_attachment_id").on(t.attachment_id),
    index("ix_ocr_extractions_status").on(t.status),
    index("ix_ocr_extractions_work_order_id").on(t.work_order_id),
  ],
);
