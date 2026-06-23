export interface Decision {
  allow: boolean;
  requireApproval: boolean;
  reason?: string;
}

export interface GovernanceSeam {
  decide(action: string, target: Record<string, unknown>): Promise<Decision>;
}

export const DESTRUCTIVE_ACTIONS: ReadonlySet<string> = new Set([
  "update_document",
  "move_document",
  "delete_document",
  "delete_folder",
  "delete_activity",
  "delete_calendar_entry",
]);

// Phase 1: allow everything; flag destructive actions for the two-step confirm guard.
// Phase 2 swaps this for a `delegant` seam that calls Delegant's wire contract.
export const localGuard: GovernanceSeam = {
  async decide(action) {
    return { allow: true, requireApproval: DESTRUCTIVE_ACTIONS.has(action) };
  },
};
