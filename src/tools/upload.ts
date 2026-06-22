import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";
import { uploadDocument } from "../clio/upload.js";

export function registerUploadTool(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_upload_document",
    "Upload a local file as a new document under a matter or folder. Handles Clio's multi-step storage upload atomically.",
    {
      file_path: z.string().describe("Absolute path to the local file to upload"),
      name: z.string().optional().describe("Document name in Clio; defaults to the file's basename"),
      matter_id: z.number().optional(),
      parent_folder_id: z.number().optional(),
      content_type: z.string().optional(),
    },
    async (args) =>
      audited(ctx, "clio_upload_document", { matter: args.matter_id ? String(args.matter_id) : undefined }, async () => {
        const bytes = await fs.readFile(args.file_path);
        return uploadDocument(ctx.client, {
          name: args.name ?? path.basename(args.file_path),
          bytes,
          matterId: args.matter_id,
          parentFolderId: args.parent_folder_id,
          contentType: args.content_type,
        });
      }),
  );
}
