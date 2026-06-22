import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerMatterTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_matters",
    "Search matters by client, status, practice area, or free text. Returns concise fields, paginated.",
    {
      query: z.string().optional().describe("Free-text search across matter fields"),
      status: z.enum(["open", "pending", "closed"]).optional(),
      client_id: z.number().optional().describe("Limit to one client's matters"),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_matters", {}, () =>
        ctx.client.request("GET", "/matters", {
          query: {
            query: args.query,
            status: args.status,
            client_id: args.client_id,
            limit: args.limit,
            fields: "id,display_number,description,status,client{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_matter",
    "Full detail for one matter, including linked client and recent documents.",
    { id: z.number().describe("Matter id") },
    async (args) =>
      audited(ctx, "clio_get_matter", { matter: String(args.id) }, () =>
        ctx.client.request("GET", `/matters/${args.id}`, {
          query: { fields: "id,display_number,description,status,open_date,client{id,name},practice_area{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_create_matter",
    "Create a new matter for a client.",
    {
      client_id: z.number().describe("Contact id of the client this matter belongs to"),
      description: z.string(),
      practice_area_id: z.number().optional(),
      status: z.enum(["open", "pending"]).default("open"),
    },
    async (args) =>
      audited(ctx, "clio_create_matter", { client: String(args.client_id) }, () =>
        ctx.client.request("POST", "/matters", {
          body: {
            data: {
              client: { id: args.client_id },
              description: args.description,
              status: args.status,
              ...(args.practice_area_id ? { practice_area: { id: args.practice_area_id } } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_update_matter",
    "Update a matter, including status changes (closing a matter is a status update to 'closed').",
    {
      id: z.number(),
      description: z.string().optional(),
      status: z.enum(["open", "pending", "closed"]).optional(),
    },
    async (args) =>
      audited(ctx, "clio_update_matter", { matter: String(args.id) }, () =>
        ctx.client.request("PATCH", `/matters/${args.id}`, {
          body: { data: { ...(args.description ? { description: args.description } : {}), ...(args.status ? { status: args.status } : {}) } },
        }),
      ),
  );

  server.tool(
    "clio_add_matter_note",
    "Append a note to a matter's timeline.",
    { matter_id: z.number(), subject: z.string().optional(), detail: z.string() },
    async (args) =>
      audited(ctx, "clio_add_matter_note", { matter: String(args.matter_id) }, () =>
        ctx.client.request("POST", "/notes", {
          body: { data: { type: "Matter", matter: { id: args.matter_id }, subject: args.subject ?? "Note", detail: args.detail } },
        }),
      ),
  );

  server.tool(
    "clio_create_task",
    "Create a task tied to a matter.",
    { matter_id: z.number(), name: z.string(), due_at: z.string().optional().describe("ISO date"), description: z.string().optional() },
    async (args) =>
      audited(ctx, "clio_create_task", { matter: String(args.matter_id) }, () =>
        ctx.client.request("POST", "/tasks", {
          body: { data: { name: args.name, matter: { id: args.matter_id }, due_at: args.due_at, description: args.description } },
        }),
      ),
  );
}
