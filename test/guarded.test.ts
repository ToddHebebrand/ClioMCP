import { describe, it, expect, vi } from "vitest";
import { guarded } from "../src/tools/guarded.js";
import { localGuard, DESTRUCTIVE_ACTIONS } from "../src/governance/seam.js";

describe("guarded helper", () => {
  it("first call returns a preview + token without executing", async () => {
    const exec = vi.fn();
    const audit = vi.fn().mockResolvedValue(undefined);
    const out = await guarded({ seam: localGuard, audit } as any, "clio_delete_activity", "delete_activity", { activity: 9 }, undefined, exec);
    expect(JSON.parse(out.content[0].text).needsConfirmation).toBe(true);
    expect(exec).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_delete_activity", status: "preview" }));
  });
  it("executes with a valid echoed token", async () => {
    const exec = vi.fn().mockResolvedValue({ deleted: true });
    const audit = vi.fn().mockResolvedValue(undefined);
    const first = JSON.parse((await guarded({ seam: localGuard, audit } as any, "clio_delete_activity", "delete_activity", { activity: 9 }, undefined, exec)).content[0].text);
    const out = await guarded({ seam: localGuard, audit } as any, "clio_delete_activity", "delete_activity", { activity: 9 }, first.confirmToken, exec);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(JSON.parse(out.content[0].text)).toEqual({ deleted: true });
  });
  it("registers the new destructive actions", () => {
    expect(DESTRUCTIVE_ACTIONS.has("delete_activity")).toBe(true);
    expect(DESTRUCTIVE_ACTIONS.has("delete_calendar_entry")).toBe(true);
  });
  it("DESTRUCTIVE_ACTIONS is exactly the known closed set (single source for ActionName)", () => {
    expect([...DESTRUCTIVE_ACTIONS].sort()).toEqual(
      [
        "delete_activity",
        "delete_calendar_entry",
        "delete_document",
        "delete_folder",
        "move_document",
        "update_document",
      ].sort(),
    );
  });
});
