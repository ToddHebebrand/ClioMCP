import { describe, it, expect } from "vitest";
import { localGuard } from "../src/governance/seam.js";
import { makeConfirmToken, verifyConfirmToken } from "../src/governance/destructive-guard.js";
import { guardAction } from "../src/governance/guard-action.js";

describe("localGuard", () => {
  it("allows reads without approval", async () => {
    expect(await localGuard.decide("get_matter", { id: "1" })).toEqual({ allow: true, requireApproval: false });
  });
  it("requires approval for destructive actions", async () => {
    const d = await localGuard.decide("delete_document", { id: "9" });
    expect(d).toMatchObject({ allow: true, requireApproval: true });
  });
});

describe("confirm tokens", () => {
  it("verifies a token it made", () => {
    const t = makeConfirmToken("delete_document", { id: "9" });
    expect(verifyConfirmToken("delete_document", { id: "9" }, t)).toBe(true);
  });
  it("rejects a token for a different target", () => {
    const t = makeConfirmToken("delete_document", { id: "9" });
    expect(verifyConfirmToken("delete_document", { id: "10" }, t)).toBe(false);
  });
  it("rejects a garbage token", () => {
    expect(verifyConfirmToken("delete_document", { id: "9" }, "garbage")).toBe(false);
  });
  it("verifies regardless of target key order", () => {
    const t = makeConfirmToken("move_document", { document: "9", to_folder: "3" });
    expect(verifyConfirmToken("move_document", { to_folder: "3", document: "9" }, t)).toBe(true);
  });
});

describe("guardAction", () => {
  it("proceeds immediately for non-destructive actions", async () => {
    const r = await guardAction(localGuard, "get_matter", { id: "1" });
    expect(r.proceed).toBe(true);
  });
  it("returns a preview + token on first destructive call", async () => {
    const r = await guardAction(localGuard, "delete_document", { id: "9" });
    expect(r.proceed).toBe(false);
    expect(r.preview?.needsConfirmation).toBe(true);
    expect(typeof r.preview?.confirmToken).toBe("string");
  });
  it("proceeds when a valid token is echoed back", async () => {
    const first = await guardAction(localGuard, "delete_document", { id: "9" });
    const r = await guardAction(localGuard, "delete_document", { id: "9" }, first.preview!.confirmToken);
    expect(r.proceed).toBe(true);
  });
  it("does not proceed with a mismatched token", async () => {
    const first = await guardAction(localGuard, "delete_document", { id: "9" });
    const r = await guardAction(localGuard, "delete_document", { id: "8" }, first.preview!.confirmToken);
    expect(r.proceed).toBe(false);
  });
});
