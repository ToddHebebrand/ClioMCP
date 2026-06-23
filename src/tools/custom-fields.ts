import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerFieldsTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_list_custom_fields",
    "List custom field definitions for a parent type, so you know the field ids and value formats.",
    { parent_type: z.enum(["Matter", "Contact"]), limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_custom_fields", {}, () =>
        ctx.client.request("GET", "/custom_fields", {
          query: { parent_type: args.parent_type, limit: args.limit, fields: "id,name,field_type,parent_type,picklist_options{id,option}" },
        }),
      ),
  );

  server.tool(
    "clio_set_custom_field_values",
    "Set custom field values on a matter or contact. Use clio_list_custom_fields to get field ids.",
    {
      parent_type: z.enum(["Matter", "Contact"]),
      parent_id: z.number(),
      values: z.array(z.object({ custom_field_id: z.number(), value: z.union([z.string(), z.number(), z.boolean()]) })).describe("One entry per field to set"),
    },
    async (args) => {
      const path = args.parent_type === "Matter" ? `/matters/${args.parent_id}` : `/contacts/${args.parent_id}`;
      const target = args.parent_type === "Matter" ? { matter: String(args.parent_id) } : { contact: String(args.parent_id) };
      return audited(ctx, "clio_set_custom_field_values", target, () =>
        ctx.client.request("PATCH", path, {
          body: { data: { custom_field_values: args.values.map((v) => ({ custom_field: { id: v.custom_field_id }, value: v.value })) } },
        }),
      );
    },
  );
}
