import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";
import { guarded } from "./guarded.js";

export function registerBillingTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_log_time",
    "Log a time entry on a matter (hours). Becomes a billable line unless non_billable is set.",
    {
      matter_id: z.number(),
      date: z.string().describe("ISO date YYYY-MM-DD"),
      quantity: z.number().describe("Time in hours (decimal, e.g. 1.5)"),
      note: z.string().optional(),
      activity_description_id: z.number().optional().describe("From clio_list_activity_descriptions"),
      price: z.number().optional().describe("Rate override"),
      non_billable: z.boolean().optional(),
    },
    async (args) =>
      audited(ctx, "clio_log_time", { matter: String(args.matter_id) }, () =>
        ctx.client.request("POST", "/activities", {
          body: {
            data: {
              type: "TimeEntry",
              matter: { id: args.matter_id },
              date: args.date,
              quantity: args.quantity,
              ...(args.note ? { note: args.note } : {}),
              ...(args.activity_description_id ? { activity_description: { id: args.activity_description_id } } : {}),
              ...(args.price !== undefined ? { price: args.price } : {}),
              ...(args.non_billable !== undefined ? { non_billable: args.non_billable } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_log_expense",
    "Log an expense entry on a matter.",
    {
      matter_id: z.number(),
      date: z.string().describe("ISO date YYYY-MM-DD"),
      quantity: z.number().describe("Units (e.g. 1)"),
      price: z.number().describe("Cost per unit"),
      note: z.string().optional(),
      activity_description_id: z.number().optional(),
    },
    async (args) =>
      audited(ctx, "clio_log_expense", { matter: String(args.matter_id) }, () =>
        ctx.client.request("POST", "/activities", {
          body: {
            data: {
              type: "ExpenseEntry",
              matter: { id: args.matter_id },
              date: args.date,
              quantity: args.quantity,
              price: args.price,
              ...(args.note ? { note: args.note } : {}),
              ...(args.activity_description_id ? { activity_description: { id: args.activity_description_id } } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_find_activities",
    "List time/expense entries, filtered by matter, user, type, or date range.",
    {
      matter_id: z.number().optional(),
      user_id: z.number().optional(),
      type: z.enum(["TimeEntry", "ExpenseEntry"]).optional(),
      from: z.string().optional().describe("ISO date lower bound"),
      to: z.string().optional().describe("ISO date upper bound"),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_activities", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/activities", {
          query: {
            matter_id: args.matter_id,
            user_id: args.user_id,
            type: args.type,
            created_since: args.from,
            created_before: args.to,
            limit: args.limit,
            fields: "id,type,date,quantity,price,total,note,matter{id,display_number},user{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_activity",
    "Full detail for one time/expense entry.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_activity", { activity: String(args.id) }, () =>
        ctx.client.request("GET", `/activities/${args.id}`, {
          query: { fields: "id,type,date,quantity,price,total,note,billed,matter{id,display_number},activity_description{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_update_activity",
    "Update a time/expense entry (e.g. fix hours, note, or date).",
    { id: z.number(), date: z.string().optional(), quantity: z.number().optional(), price: z.number().optional(), note: z.string().optional() },
    async (args) =>
      audited(ctx, "clio_update_activity", { activity: String(args.id) }, () => {
        const data = {
          ...(args.date ? { date: args.date } : {}),
          ...(args.quantity !== undefined ? { quantity: args.quantity } : {}),
          ...(args.price !== undefined ? { price: args.price } : {}),
          ...(args.note !== undefined ? { note: args.note } : {}),
        };
        if (Object.keys(data).length === 0) {
          throw new Error("clio_update_activity requires at least one field to change (date, quantity, price, or note).");
        }
        return ctx.client.request("PATCH", `/activities/${args.id}`, { body: { data } });
      }),
  );

  server.tool(
    "clio_delete_activity",
    "Delete a time/expense entry. Destructive: first call previews + returns confirm_token; call again with it to execute.",
    { id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_delete_activity", "delete_activity", { activity: args.id }, args.confirm_token, async () => {
        await ctx.client.request("DELETE", `/activities/${args.id}`);
        return { deleted: true, id: args.id };
      }),
  );

  server.tool(
    "clio_find_bills",
    "List bills, filtered by matter, client, or state.",
    {
      matter_id: z.number().optional(),
      client_id: z.number().optional(),
      state: z.enum(["draft", "awaiting_payment", "paid", "void"]).optional(),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_bills", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/bills", {
          query: {
            matter_id: args.matter_id,
            client_id: args.client_id,
            state: args.state,
            limit: args.limit,
            fields: "id,number,state,issued_at,due_at,total,balance,client{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_bill",
    "Full detail for one bill.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_bill", { bill: String(args.id) }, () =>
        ctx.client.request("GET", `/bills/${args.id}`, {
          query: { fields: "id,number,state,issued_at,due_at,total,paid,balance,client{id,name}" },
        }),
      ),
  );
}
