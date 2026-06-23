import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerCommsTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_communications",
    "List logged communications (calls/emails), filtered by matter, contact, or date range.",
    {
      matter_id: z.number().optional(),
      contact_id: z.number().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_communications", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/communications", {
          query: {
            matter_id: args.matter_id,
            contact_id: args.contact_id,
            received_since: args.from,
            received_before: args.to,
            limit: args.limit,
            fields: "id,type,subject,received_at,matter{id,display_number}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_communication",
    "Full detail for one communication.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_communication", { communication: String(args.id) }, () =>
        ctx.client.request("GET", `/communications/${args.id}`, {
          query: { fields: "id,type,subject,body,received_at,matter{id,display_number},senders{id,name},receivers{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_log_communication",
    "Record a phone call or email communication, optionally tied to a matter or contact.",
    {
      type: z.enum(["PhoneCommunication", "EmailCommunication"]),
      subject: z.string(),
      body: z.string().optional(),
      received_at: z.string().describe("ISO date/time"),
      matter_id: z.number().optional(),
      contact_id: z.number().optional().describe("Sender/receiver contact"),
    },
    async (args) =>
      audited(ctx, "clio_log_communication", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("POST", "/communications", {
          body: {
            data: {
              type: args.type,
              subject: args.subject,
              received_at: args.received_at,
              ...(args.body ? { body: args.body } : {}),
              ...(args.matter_id ? { matter: { id: args.matter_id } } : {}),
              ...(args.contact_id ? { senders: [{ id: args.contact_id, type: "Contact" }] } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_find_notes",
    "Read notes. The type is required: 'Matter' (with matter_id) or 'Contact' (with contact_id).",
    {
      type: z.enum(["Matter", "Contact"]),
      matter_id: z.number().optional(),
      contact_id: z.number().optional(),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_notes", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/notes", {
          query: {
            type: args.type,
            matter_id: args.matter_id,
            contact_id: args.contact_id,
            limit: args.limit,
            fields: "id,type,subject,detail,created_at,matter{id,display_number}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_note",
    "Full detail for one note.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_note", { note: String(args.id) }, () =>
        ctx.client.request("GET", `/notes/${args.id}`, { query: { fields: "id,type,subject,detail,created_at,matter{id,display_number}" } }),
      ),
  );
}
