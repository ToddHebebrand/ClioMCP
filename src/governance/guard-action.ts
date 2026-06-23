import type { ActionName, GovernanceSeam } from "./seam.js";
import { makeConfirmToken, verifyConfirmToken } from "./destructive-guard.js";

export interface GuardResult {
  proceed: boolean;
  preview?: {
    needsConfirmation: true;
    action: string;
    target: Record<string, unknown>;
    confirmToken: string;
    reason?: string;
  };
}

export async function guardAction(
  seam: GovernanceSeam,
  action: ActionName,
  target: Record<string, unknown>,
  confirmToken?: string,
): Promise<GuardResult> {
  const decision = await seam.decide(action, target);
  if (!decision.allow) {
    return { proceed: false, preview: { needsConfirmation: true, action, target, confirmToken: "", reason: decision.reason ?? "Denied by policy." } };
  }
  if (!decision.requireApproval) return { proceed: true };
  if (confirmToken && verifyConfirmToken(action, target, confirmToken)) return { proceed: true };
  return {
    proceed: false,
    preview: { needsConfirmation: true, action, target, confirmToken: makeConfirmToken(action, target), reason: decision.reason },
  };
}
