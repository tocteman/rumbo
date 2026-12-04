import type { RegisterTool } from "../server.ts";
import { searchVehicles } from "./search-vehicles.ts";
import { weeklyReportTool } from "./weekly-report.ts";

// Las herramientas del MCP. Una por archivo; agrega la tuya a esta lista.
export const TOOLS: RegisterTool[] = [searchVehicles, weeklyReportTool];
