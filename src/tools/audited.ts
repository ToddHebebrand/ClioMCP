import type { ServerContext } from "../context.js";

export const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

export async function audited<T>(
  ctx: ServerContext,
  tool: string,
  targets: Record<string, string | undefined>,
  run: () => Promise<T>,
) {
  try {
    const result = await run();
    await ctx.audit({ tool, targets, status: "ok" });
    return text(result);
  } catch (err) {
    await ctx.audit({ tool, targets, status: "error", error: (err as Error).message });
    throw err;
  }
}
