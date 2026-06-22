import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildContext } from "./context.js";
import { registerAllTools } from "./tools/register.js";

export async function serve(): Promise<void> {
  const ctx = await buildContext();
  const server = new McpServer({ name: "clio-mcp", version: "0.1.0" });
  registerAllTools(server, ctx);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("clio-mcp serving over stdio.\n");
}
