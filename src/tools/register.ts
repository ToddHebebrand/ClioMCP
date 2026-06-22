import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { registerMatterTools } from "./matters.js";
import { registerContactTools } from "./contacts.js";
import { registerDocumentReadTools } from "./documents.js";
import { registerUploadTool } from "./upload.js";
import { registerDestructiveTools } from "./destructive.js";

export function registerAllTools(server: McpServer, ctx: ServerContext): void {
  registerMatterTools(server, ctx);
  registerContactTools(server, ctx);
  registerDocumentReadTools(server, ctx);
  registerUploadTool(server, ctx);
  registerDestructiveTools(server, ctx);
}
