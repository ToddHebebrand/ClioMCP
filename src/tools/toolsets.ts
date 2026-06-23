import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { registerMatterTools } from "./matters.js";
import { registerContactTools } from "./contacts.js";
import { registerDocumentReadTools } from "./documents.js";
import { registerUploadTool } from "./upload.js";
import { registerDestructiveTools } from "./destructive.js";
import { registerBillingTools } from "./billing.js";
import { registerCalendarTools } from "./calendar.js";
import { registerTaskTools } from "./tasks.js";
import { registerCommsTools } from "./communications.js";
import { registerFieldsTools } from "./custom-fields.js";
import { registerLookupTools } from "./lookups.js";

export type ToolsetName = "core" | "billing" | "calendar" | "tasks" | "comms" | "fields" | "lookups";

export function registerCoreTools(server: McpServer, ctx: ServerContext): void {
  registerMatterTools(server, ctx);
  registerContactTools(server, ctx);
  registerDocumentReadTools(server, ctx);
  registerUploadTool(server, ctx);
  registerDestructiveTools(server, ctx);
}

export const TOOLSETS: Record<ToolsetName, (server: McpServer, ctx: ServerContext) => void> = {
  core: registerCoreTools,
  billing: registerBillingTools,
  calendar: registerCalendarTools,
  tasks: registerTaskTools,
  comms: registerCommsTools,
  fields: registerFieldsTools,
  lookups: registerLookupTools,
};

const ALL = Object.keys(TOOLSETS) as ToolsetName[];

export function selectedToolsets(raw: string | undefined): ToolsetName[] {
  if (!raw || raw.trim().toLowerCase() === "all") return [...ALL];
  const valid = new Set<string>(ALL);
  const picked = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => valid.has(s)) as ToolsetName[];
  const unique = [...new Set(picked)];
  return unique.length > 0 ? unique : ["core"];
}
