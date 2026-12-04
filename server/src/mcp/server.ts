// El servidor MCP de Rumbo: lo que un agente puede consultar. Se arma uno por
// petición (sin sesiones), con la base y el usuario dueño del token.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Config } from "../config.ts";
import type { Db } from "../db/index.ts";
import type { Role, users } from "../db/schema.ts";
import { TOOLS } from "./tools/index.ts";

export type User = typeof users.$inferSelect;

/** Lo que recibe cada herramienta: la base, el usuario que llama y la config. */
export type ToolContext = { db: Db; user: User; config: Config };

/** Una herramienta se registra en el servidor con su contexto. */
export type RegisterTool = (server: McpServer, ctx: ToolContext) => void;

const INSTRUCTIONS =
  "Rumbo gestiona el mantenimiento de la flota de Transportes Rumbo Austral, con sedes " +
  "en Cuenca y Guayaquil. Las fechas son de Ecuador (UTC−5). Los montos están en dólares.";

export function createMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: "rumbo", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  for (const register of TOOLS) register(server, ctx);
  return server;
}

/**
 * El resultado de una herramienta: el JSON como texto, para los clientes que solo leen
 * texto, y como contenido estructurado. Las claves, como las de la API.
 */
export function jsonResult(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

/**
 * Las mismas reglas por rol que la API REST: si la ruta equivalente pide un rol,
 * la herramienta también. El agente recibe el error como resultado de la herramienta.
 */
export function forbidden(user: User, roles: readonly Role[]): CallToolResult | null {
  if (roles.includes(user.role)) return null;
  return { content: [{ type: "text", text: "No tiene permiso para esta acción" }], isError: true };
}
