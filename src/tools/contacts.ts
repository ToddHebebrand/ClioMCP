import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerContactTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_contacts",
    "Search contacts (clients and parties) by name or free text.",
    { query: z.string().optional(), type: z.enum(["Person", "Company"]).optional(), limit: z.number().min(1).max(50).default(25) },
    async (args) =>
      audited(ctx, "clio_find_contacts", {}, () =>
        ctx.client.request("GET", "/contacts", {
          query: { query: args.query, type: args.type, limit: args.limit, fields: "id,name,type,primary_email_address" },
        }),
      ),
  );

  server.tool(
    "clio_get_contact",
    "Full detail for one contact.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_contact", { contact: String(args.id) }, () =>
        ctx.client.request("GET", `/contacts/${args.id}`, { query: { fields: "id,name,type,first_name,last_name,primary_email_address,primary_phone_number" } }),
      ),
  );

  server.tool(
    "clio_create_contact",
    "Create a client or party. Use type=Person with first/last name, or type=Company with name.",
    { type: z.enum(["Person", "Company"]), first_name: z.string().optional(), last_name: z.string().optional(), name: z.string().optional() },
    async (args) =>
      audited(ctx, "clio_create_contact", {}, () =>
        ctx.client.request("POST", "/contacts", {
          body: { data: { type: args.type, first_name: args.first_name, last_name: args.last_name, name: args.name } },
        }),
      ),
  );
}
