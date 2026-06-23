import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerLookupTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_list_practice_areas",
    "List the firm's practice areas (for tagging matters).",
    { limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_practice_areas", {}, () =>
        ctx.client.request("GET", "/practice_areas", { query: { limit: args.limit, fields: "id,name" } }),
      ),
  );

  server.tool(
    "clio_list_users",
    "List firm users (for assigning tasks/activities). Includes the current user.",
    { limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_users", {}, () =>
        ctx.client.request("GET", "/users", { query: { limit: args.limit, fields: "id,name,email,enabled" } }),
      ),
  );

  server.tool(
    "clio_list_activity_descriptions",
    "List activity descriptions (preset rates/descriptions) to use when logging time/expenses.",
    { limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_activity_descriptions", {}, () =>
        ctx.client.request("GET", "/activity_descriptions", { query: { limit: args.limit, fields: "id,name,default_rate,rate_type" } }),
      ),
  );
}
