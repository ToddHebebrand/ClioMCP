import crypto from "node:crypto";

// A per-process salt: confirm tokens are short-lived and meant to be echoed back
// immediately by the agent. A restart invalidates outstanding previews, which is fine.
const PROCESS_SALT = crypto.randomBytes(16);

function canonical(target: unknown): string {
  if (target === null || typeof target !== "object") return JSON.stringify(target);
  return JSON.stringify(target, Object.keys(target).sort());
}

export function makeConfirmToken(action: string, target: unknown): string {
  return crypto.createHmac("sha256", PROCESS_SALT).update(`${action}:${canonical(target)}`).digest("hex").slice(0, 32);
}

export function verifyConfirmToken(action: string, target: unknown, token: string): boolean {
  const expected = makeConfirmToken(action, target);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(token, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
