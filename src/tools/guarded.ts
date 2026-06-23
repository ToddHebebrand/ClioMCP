import type { ServerContext } from "../context.js";
import type { ActionName } from "../governance/seam.js";
import { text, authPendingResult } from "./audited.js";
import { runWithAuth, AuthPendingError } from "../auth/ensure-auth.js";
import { guardAction } from "../governance/guard-action.js";

export function stringifyTargets(target: Record<string, unknown>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(target)) out[k] = v === undefined ? undefined : String(v);
  return out;
}

// Shared guarded-execution wrapper for destructive tools.
export async function guarded(
  ctx: ServerContext,
  tool: string,
  action: ActionName,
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
