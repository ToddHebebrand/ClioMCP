import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerTaskTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_tasks",
    "List tasks, filtered by matter, assignee, status, or due-date range.",
    {
      matter_id: z.number().optional(),
      assignee_id: z.number().optional().describe("Responsible user id"),
      status: z.enum(["pending", "in_progress", "complete"]).optional(),
      due_from: z.string().optional().describe("ISO date lower bound"),
      due_to: z.string().optional().describe("ISO date upper bound"),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_tasks", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/tasks", {
          query: {
            matter_id: args.matter_id,
            assignee_id: args.assignee_id,
            status: args.status,
            due_at_from: args.due_from,
            due_at_to: args.due_to,
            limit: args.limit,
            fields: "id,name,status,due_at,priority,matter{id,display_number},assignee{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_task",
    "Full detail for one task.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_task", { task: String(args.id) }, () =>
        ctx.client.request("GET", `/tasks/${args.id}`, {
          query: { fields: "id,name,description,status,due_at,priority,matter{id,display_number},assignee{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_update_task",
    "Update a task (rename, reschedule, reassign, change priority/description).",
    { id: z.number(), name: z.string().optional(), due_at: z.string().optional(), description: z.string().optional(), priority: z.enum(["Low", "Normal", "High"]).optional(), assignee_id: z.number().optional() },
    async (args) =>
      audited(ctx, "clio_update_task", { task: String(args.id) }, () => {
        const data = {
          ...(args.name ? { name: args.name } : {}),
          ...(args.due_at ? { due_at: args.due_at } : {}),
          ...(args.description !== undefined ? { description: args.description } : {}),
          ...(args.priority ? { priority: args.priority } : {}),
          ...(args.assignee_id ? { assignee: { id: args.assignee_id } } : {}),
        };
        if (Object.keys(data).length === 0) {
          throw new Error("clio_update_task requires at least one field to change (name, due_at, description, priority, or assignee_id).");
        }
        return ctx.client.request("PATCH", `/tasks/${args.id}`, { body: { data } });
      }),
  );

  server.tool(
    "clio_complete_task",
    "Mark a task complete.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_complete_task", { task: String(args.id) }, () =>
        ctx.client.request("PATCH", `/tasks/${args.id}`, { body: { data: { status: "complete" } } }),
      ),
  );
}
