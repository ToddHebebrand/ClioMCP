import { describe, it, expect } from "vitest";
import { buildContext } from "../src/context.js";
import { localGuard } from "../src/governance/seam.js";

describe("buildContext", () => {
  it("honors overrides without touching config", async () => {
    const fakeClient = {} as any;
    const ctx = await buildContext({ client: fakeClient, seam: localGuard });
    expect(ctx.client).toBe(fakeClient);
    expect(ctx.seam).toBe(localGuard);
    expect(typeof ctx.audit).toBe("function");
  });
});
