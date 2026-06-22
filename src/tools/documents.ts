import { z } from "zod";
import fs from "node:fs/promises";
import { Buffer } from "node:buffer";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited, text } from "./audited.js";
import { homePath, ensureHome } from "../paths.js";

interface DocResp {
  data: { id: number; name: string; content_type?: string; latest_document_version?: { id: number } };
}

export function registerDocumentReadTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_browse",
    "List folders and documents under a matter (or a parent folder).",
    { matter_id: z.number().optional(), parent_folder_id: z.number().optional(), limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_browse", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/documents", {
          query: {
            "filter[matter_id]": args.matter_id,
            "filter[parent_id]": args.parent_folder_id,
            limit: args.limit,
            fields: "id,name,content_type,parent{id,name},updated_at",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_document",
    "Document metadata plus version history.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_document", { document: String(args.id) }, () =>
        ctx.client.request("GET", `/documents/${args.id}`, {
          query: { fields: "id,name,content_type,matter{id,display_number},document_versions{id,version_number,created_at},latest_document_version{id}" },
        }),
      ),
  );

  server.tool(
    "clio_download_document",
    "Download a document's content to the local sandbox and return its path. Text/markdown is also returned inline.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_download_document", { document: String(args.id) }, async () => {
        const meta = (await ctx.client.request("GET", `/documents/${args.id}`, {
          query: { fields: "id,name,content_type,latest_document_version{id}" },
        })) as DocResp;
        const resp = await ctx.client.rawFetch(`${ctx.client.apiBase}/documents/${args.id}/download`, {
          method: "GET",
          headers: { Authorization: `Bearer ${await ctx.client.accessToken()}` },
          redirect: "follow",
        });
        const bytes = Buffer.from(await resp.arrayBuffer());
        await ensureHome();
        const safeName = meta.data.name.replace(/[^\w.\-]+/g, "_");
        const dest = homePath("downloads", `${meta.data.id}-${safeName}`);
        await fs.writeFile(dest, bytes, { mode: 0o600 });
        const isText = (meta.data.content_type ?? "").startsWith("text/") || /\.(txt|md|markdown)$/i.test(meta.data.name);
        return { path: dest, name: meta.data.name, bytes: bytes.length, content: isText ? bytes.toString("utf8") : undefined };
      }),
  );

  server.tool(
    "clio_create_folder",
    "Create a folder under a matter or parent folder.",
    { name: z.string(), matter_id: z.number().optional(), parent_folder_id: z.number().optional() },
    async (args) =>
      audited(ctx, "clio_create_folder", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("POST", "/folders", {
          body: {
            data: {
              name: args.name,
              ...(args.parent_folder_id ? { parent: { id: args.parent_folder_id, type: "Folder" } } : {}),
              ...(args.matter_id ? { matter: { id: args.matter_id } } : {}),
            },
          },
        }),
      ),
  );
}
