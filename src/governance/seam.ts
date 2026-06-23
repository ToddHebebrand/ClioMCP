export interface Decision {
  allow: boolean;
  requireApproval: boolean;
  reason?: string;
}

export interface GovernanceSeam {
  decide(action: string, target: Record<string, unknown>): Promise<Decision>;
}

const DESTRUCTIVE_ACTION_NAMES = [
  "update_document",
  "move_document",
  "delete_document",
  "delete_folder",
  "delete_activity",
  "delete_calendar_entry",
] as const;

// The closed set of destructive actions the local guard enforces a two-step
// confirm on. `ActionName` is derived from this one tuple, so every guarded()
// call site's action is a compile-time-checked member — a typo can no longer
// silently skip the confirm guard (which would mean an unconfirmed delete).
export type ActionName = (typeof DESTRUCTIVE_ACTION_NAMES)[number];

export const DESTRUCTIVE_ACTIONS: ReadonlySet<string> = new Set(DESTRUCTIVE_ACTION_NAMES);

// Phase 1: allow everything; flag destructive actions for the two-step confirm guard.
// Phase 2 swaps this for a `delegant` seam that calls Delegant's wire contract.
export const localGuard: GovernanceSeam = {
  async decide(action) {
    return { allow: true, requireApproval: DESTRUCTIVE_ACTIONS.has(action) };
  },
};
