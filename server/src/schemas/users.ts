import { z } from "zod";
import { ROLES } from "../db/schema.ts";
import { idParam } from "./common.ts";

const INVALID_EMAIL = "Correo electrónico inválido";

// Un validador simple, a propósito: el email-validator de Python aceptaba cosas que
// z.email() rechaza (tildes, «Nombre <correo>») y al revés. Pide una @, una parte
// local sin espacios, un dominio con punto y nunca dos puntos seguidos.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine((value) => EMAIL.test(value) && !value.includes(".."), { error: INVALID_EMAIL });

// El nombre se guarda sin espacios en los extremos; uno de solo espacios es vacío
// (plan §8.11).
const name = z.string().trim().min(1).max(120);
const password = z.string().min(8);
const role = z.enum(ROLES);

export const userParam = z.object({ user_id: idParam() });

export const userCreate = z.strictObject({ name, email, role, password });

// Todos opcionales, ninguno null (plan §8.9). El correo no se cambia: es un campo
// de más.
export const userUpdate = z.strictObject({
  name: name.optional(),
  role: role.optional(),
  active: z.boolean().optional(),
  password: password.optional(),
});
