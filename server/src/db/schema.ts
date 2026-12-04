import {
  customType,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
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

export const OCR_DOCUMENT_STATUSES = ["pending", "validated", "rejected"] as const;
export type OcrDocumentStatus = (typeof OCR_DOCUMENT_STATUSES)[number];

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

// Los tokens personales con que un agente entra al MCP (/mcp). Se guarda el SHA-256
// del token, nunca el token: se muestra una sola vez, al crearlo.
export const api_tokens = sqliteTable(
  "api_tokens",
  {
    id: integer("id").primaryKey(),
    user_id: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    token_hash: text("token_hash").notNull().unique(),
    prefix: text("prefix").notNull(),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
    last_used_at: utcDateTime("last_used_at"),
    revoked_at: utcDateTime("revoked_at"),
  },
  (t) => [index("ix_api_tokens_user_id").on(t.user_id)],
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
  ],
);

export const ocr_documents = sqliteTable(
  "ocr_documents",
  {
    id: integer("id").primaryKey(),
    original_name: text("original_name").notNull(),
    stored_path: text("stored_path").notNull().unique(),
    mime_type: text("mime_type").notNull(),
    size_bytes: integer("size_bytes").notNull(),
    status: text("status", { enum: OCR_DOCUMENT_STATUSES })
      .notNull()
      .$defaultFn(() => "pending"),
    extracted_json: text("extracted_json").notNull().default("{}"),
    confidence: text("confidence", { enum: ["high", "medium", "low"] as const }),
    vehicle_id: integer("vehicle_id").references(() => vehicles.id),
    work_order_id: integer("work_order_id").references(() => work_orders.id),
    created_by: integer("created_by")
      .notNull()
      .references(() => users.id),
    created_at: utcDateTime("created_at").notNull().$defaultFn(utcNow),
    updated_at: utcDateTime("updated_at").notNull().$defaultFn(utcNow),
  },
  (t) => [
    index("ix_ocr_documents_status").on(t.status),
    index("ix_ocr_documents_vehicle_id").on(t.vehicle_id),
    index("ix_ocr_documents_work_order_id").on(t.work_order_id),
  ],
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
