import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";
import { guarded } from "./guarded.js";

export function registerCalendarTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_calendar_entries",
    "List calendar entries, filtered by calendar, matter, or date range.",
    {
      calendar_id: z.number().optional(),
      matter_id: z.number().optional(),
      from: z.string().optional().describe("ISO date/time lower bound"),
      to: z.string().optional().describe("ISO date/time upper bound"),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_calendar_entries", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/calendar_entries", {
          query: {
            calendar_id: args.calendar_id,
            matter_id: args.matter_id,
            from: args.from,
            to: args.to,
            limit: args.limit,
            fields: "id,summary,start_at,end_at,all_day,location,matter{id,display_number},calendar{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_calendar_entry",
    "Full detail for one calendar entry.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_calendar_entry", { entry: String(args.id) }, () =>
        ctx.client.request("GET", `/calendar_entries/${args.id}`, {
          query: { fields: "id,summary,description,start_at,end_at,all_day,location,matter{id,display_number},calendar{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_create_calendar_entry",
    "Create a calendar entry on a calendar, optionally tied to a matter.",
    {
      calendar_id: z.number().describe("Owning calendar (from clio_list_calendars)"),
      summary: z.string(),
      start_at: z.string().describe("ISO date/time"),
      end_at: z.string().describe("ISO date/time"),
      all_day: z.boolean().default(false),
      matter_id: z.number().optional(),
      location: z.string().optional(),
      description: z.string().optional(),
    },
    async (args) =>
      audited(ctx, "clio_create_calendar_entry", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("POST", "/calendar_entries", {
          body: {
            data: {
              calendar_owner: { id: args.calendar_id },
              summary: args.summary,
              start_at: args.start_at,
              end_at: args.end_at,
              all_day: args.all_day ?? false,
              ...(args.matter_id ? { matter: { id: args.matter_id } } : {}),
              ...(args.location ? { location: args.location } : {}),
              ...(args.description ? { description: args.description } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_update_calendar_entry",
    "Update a calendar entry (reschedule, rename, relocate).",
    { id: z.number(), summary: z.string().optional(), start_at: z.string().optional(), end_at: z.string().optional(), location: z.string().optional(), description: z.string().optional() },
    async (args) =>
      audited(ctx, "clio_update_calendar_entry", { entry: String(args.id) }, () => {
        const data = {
          ...(args.summary ? { summary: args.summary } : {}),
          ...(args.start_at ? { start_at: args.start_at } : {}),
          ...(args.end_at ? { end_at: args.end_at } : {}),
          ...(args.location !== undefined ? { location: args.location } : {}),
          ...(args.description !== undefined ? { description: args.description } : {}),
        };
        if (Object.keys(data).length === 0) {
          throw new Error("clio_update_calendar_entry requires at least one field to change (summary, start_at, end_at, location, or description).");
        }
        return ctx.client.request("PATCH", `/calendar_entries/${args.id}`, { body: { data } });
      }),
  );

  server.tool(
    "clio_delete_calendar_entry",
    "Delete a calendar entry. Destructive: first call previews + returns confirm_token; call again with it to execute.",
    { id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_delete_calendar_entry", "delete_calendar_entry", { entry: args.id }, args.confirm_token, async () => {
        await ctx.client.request("DELETE", `/calendar_entries/${args.id}`);
        return { deleted: true, id: args.id };
      }),
  );

  server.tool(
    "clio_list_calendars",
    "List the firm/user calendars available to schedule on.",
    { limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_list_calendars", {}, () =>
        ctx.client.request("GET", "/calendars", { query: { limit: args.limit, fields: "id,name,color,type" } }),
      ),
  );
}
