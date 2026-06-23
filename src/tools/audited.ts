import type { ServerContext } from "../context.js";
import { runWithAuth, AuthPendingError } from "../auth/ensure-auth.js";

export const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

export const AUTH_PENDING_MESSAGE =
  "I've opened Clio in your browser to connect your account. Approve access, then ask me again.";

export function authPendingResult(authorizeUrl: string) {
  return text({ needs_auth: true, message: AUTH_PENDING_MESSAGE, authorize_url: authorizeUrl });
}

export async function audited<T>(
  ctx: ServerContext,
  tool: string,
  targets: Record<string, string | undefined>,
  run: () => Promise<T>,
) {
  try {
    const result = await runWithAuth(run);
    await ctx.audit({ tool, targets, status: "ok" });
    return text(result);
  } catch (err) {
    if (err instanceof AuthPendingError) {
      await ctx.audit({ tool, targets, status: "error", error: "auth-pending" });
      return authPendingResult(err.authorizeUrl);
    }
    await ctx.audit({ tool, targets, status: "error", error: (err as Error).message });
    throw err;
  }
}
