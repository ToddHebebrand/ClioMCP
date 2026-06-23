import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { text, authPendingResult } from "./audited.js";
import { runWithAuth, AuthPendingError } from "../auth/ensure-auth.js";
import { guardAction } from "../governance/guard-action.js";
import { uploadDocument } from "../clio/upload.js";

// Shared guarded-execution wrapper for destructive tools.
async function guarded(
  ctx: ServerContext,
  tool: string,
  action: string,
  target: Record<string, unknown>,
  confirmToken: string | undefined,
  exec: () => Promise<unknown>,
) {
  const gate = await guardAction(ctx.seam, action, target, confirmToken);
  if (!gate.proceed) {
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "preview" });
    return text(gate.preview);
  }
  try {
    const result = await runWithAuth(exec);
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "ok" });
    return text(result);
  } catch (err) {
    if (err instanceof AuthPendingError) {
      await ctx.audit({ tool, targets: stringifyTargets(target), status: "error", error: "auth-pending" });
      return authPendingResult(err.authorizeUrl);
    }
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "error", error: (err as Error).message });
    throw err;
  }
}

function stringifyTargets(target: Record<string, unknown>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(target)) out[k] = v === undefined ? undefined : String(v);
  return out;
}

export function registerDestructiveTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_delete_document",
    "Delete a document. Destructive: first call returns a preview + confirm_token; call again with the token to execute.",
    { id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_delete_document", "delete_document", { document: args.id }, args.confirm_token, async () => {
        await ctx.client.request("DELETE", `/documents/${args.id}`);
        return { deleted: true, id: args.id };
      }),
  );

  server.tool(
    "clio_delete_folder",
    "Delete a folder. Destructive: first call returns a preview + confirm_token; call again with the token to execute.",
    { id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_delete_folder", "delete_folder", { folder: args.id }, args.confirm_token, async () => {
        await ctx.client.request("DELETE", `/folders/${args.id}`);
        return { deleted: true, id: args.id };
      }),
  );

  server.tool(
    "clio_move_document",
    "Move a document to a different folder. Destructive: requires confirm_token on the second call.",
    { id: z.number(), parent_folder_id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_move_document", "move_document", { document: args.id, to_folder: args.parent_folder_id }, args.confirm_token, () =>
        ctx.client.request("PATCH", `/documents/${args.id}`, { body: { data: { parent: { id: args.parent_folder_id, type: "Folder" } } } }),
      ),
  );

  server.tool(
    "clio_update_document",
    "Rename a document, or upload a new version (overwrite). Destructive: requires confirm_token on the second call.",
    { id: z.number(), name: z.string().optional(), new_version_path: z.string().optional(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(
        ctx,
        "clio_update_document",
        "update_document",
        { document: args.id, ...(args.name ? { rename_to: args.name } : {}), ...(args.new_version_path ? { new_version: args.new_version_path } : {}) },
        args.confirm_token,
        async () => {
          if (args.new_version_path) {
            const bytes = await fs.readFile(args.new_version_path);
            // New version: re-run the upload state machine targeting the existing document name.
            await uploadDocument(ctx.client, { name: args.name ?? path.basename(args.new_version_path), bytes });
          }
          if (args.name) {
            await ctx.client.request("PATCH", `/documents/${args.id}`, { body: { data: { name: args.name } } });
          }
          return { updated: true, id: args.id };
        },
      ),
  );
}
