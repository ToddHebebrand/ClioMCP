import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { TOOLSETS, selectedToolsets } from "./toolsets.js";

export function registerAllTools(server: McpServer, ctx: ServerContext): void {
  const active = selectedToolsets(process.env.CLIO_TOOLSETS);
  for (const name of active) TOOLSETS[name](server, ctx);
  process.stderr.write(`clio-mcp toolsets active: ${active.join(", ")}\n`);
}
