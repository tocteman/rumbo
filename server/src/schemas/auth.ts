import { z } from "zod";

// Como hoy, el correo no se valida como correo (se busca tal cual, sin espacios y
// en minúsculas) y los campos de más se ignoran.
export const loginBody = z.object({
  email: z.string(),
  password: z.string(),
});
