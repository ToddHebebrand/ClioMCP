import { describe, it, expect, vi } from "vitest";
import { audited } from "../src/tools/audited.js";
import { AuthPendingError } from "../src/auth/ensure-auth.js";

describe("audited + AuthPendingError", () => {
  it("renders a needs_auth result and audits auth-pending (no rethrow)", async () => {
    const audit = vi.fn().mockResolvedValue(undefined);
    const ctx = { audit } as any;
    const out = await audited(ctx, "clio_find_matters", {}, async () => { throw new AuthPendingError("https://authz/go"); });
    const payload = JSON.parse(out.content[0].text);
    expect(payload.needs_auth).toBe(true);
    expect(payload.authorize_url).toBe("https://authz/go");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_find_matters", status: "error", error: "auth-pending" }));
  });

  it("still audits + rethrows ordinary errors", async () => {
    const audit = vi.fn().mockResolvedValue(undefined);
    await expect(audited({ audit } as any, "clio_get_matter", { matter: "5" }, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error: "boom" }));
  });
});
