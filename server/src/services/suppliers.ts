import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { suppliers } from "../db/schema.ts";
import { fail } from "../errors.ts";
import type { SupplierCreate } from "../schemas/ocr.ts";

export type Supplier = typeof suppliers.$inferSelect;

export function supplierOut(supplier: Supplier) {
  return {
    id: supplier.id,
    name: supplier.name,
    ruc: supplier.ruc,
    address: supplier.address,
    phone: supplier.phone,
    active: supplier.active,
    created_at: supplier.created_at.toISOString(),
  };
}

export function listSuppliers(db: Db) {
  return db
    .select()
    .from(suppliers)
    .where(eq(suppliers.active, true))
    .orderBy(asc(suppliers.name), asc(suppliers.id))
    .all()
    .map(supplierOut);
}

export function createSupplier(db: Db, data: SupplierCreate) {
  if (db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.name, data.name)).get()) {
    fail(409, `Ya existe un proveedor con el nombre ${data.name}`);
  }
  if (data.ruc && db.select({ id: suppliers.id }).from(suppliers).where(eq(suppliers.ruc, data.ruc)).get()) {
    fail(409, `Ya existe un proveedor con el RUC ${data.ruc}`);
  }
  const created = db
    .insert(suppliers)
    .values({
      name: data.name,
      ruc: data.ruc,
      address: data.address,
      phone: data.phone,
    })
    .returning()
    .get();
  return supplierOut(created);
}
