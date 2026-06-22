import { describe, it, expect, afterEach } from "vitest";
import { resolveHome, homePath } from "../src/paths.js";

describe("paths", () => {
  afterEach(() => { delete process.env.CLIO_MCP_HOME; });

  it("uses CLIO_MCP_HOME when set", () => {
    process.env.CLIO_MCP_HOME = "/tmp/clio-test-home";
    expect(resolveHome()).toBe("/tmp/clio-test-home");
    expect(homePath("audit.log")).toBe("/tmp/clio-test-home/audit.log");
  });

  it("defaults to ~/.clio-mcp", () => {
    expect(resolveHome().endsWith("/.clio-mcp")).toBe(true);
  });
});
