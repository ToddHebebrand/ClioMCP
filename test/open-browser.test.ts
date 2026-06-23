import { describe, it, expect, vi } from "vitest";
import { openBrowser } from "../src/auth/open-browser.js";

function harness(platform: NodeJS.Platform) {
  const calls: Array<{ cmd: string; args: string[] }> = [];
  const spawnFn = vi.fn((cmd: string, args: string[]) => {
    calls.push({ cmd, args });
    return { unref() {} } as any;
  });
  openBrowser("https://app.clio.com/x", { platform, spawnFn: spawnFn as any });
  return calls[0];
}

describe("openBrowser", () => {
  it("uses `open` on macOS", () => {
    expect(harness("darwin")).toEqual({ cmd: "open", args: ["https://app.clio.com/x"] });
  });
  it("uses `xdg-open` on linux", () => {
    expect(harness("linux")).toEqual({ cmd: "xdg-open", args: ["https://app.clio.com/x"] });
  });
  it("uses `start` on windows", () => {
    expect(harness("win32").cmd).toBe("start");
  });
  it("never throws if spawn fails", () => {
    expect(() => openBrowser("https://x", { platform: "darwin", spawnFn: (() => { throw new Error("nope"); }) as any })).not.toThrow();
  });
});
