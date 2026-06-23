import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { selectedToolsets, TOOLSETS } from "../src/tools/toolsets.js";
import { registerAllTools } from "../src/tools/register.js";
import { localGuard } from "../src/governance/seam.js";

describe("selectedToolsets", () => {
  it("undefined or 'all' -> every branch", () => {
    const all = Object.keys(TOOLSETS);
    expect(selectedToolsets(undefined).sort()).toEqual([...all].sort());
    expect(selectedToolsets("all").sort()).toEqual([...all].sort());
  });
  it("comma list -> exactly those; unknown names ignored", () => {
    expect(selectedToolsets("core, billing , bogus")).toEqual(["core", "billing"]);
  });
  it("empty/garbage -> falls back to core", () => {
    expect(selectedToolsets("bogus")).toEqual(["core"]);
  });
});

describe("registerAllTools honors CLIO_TOOLSETS", () => {
  function namesFor(value: string | undefined) {
    const prev = process.env.CLIO_TOOLSETS;
    if (value === undefined) delete process.env.CLIO_TOOLSETS; else process.env.CLIO_TOOLSETS = value;
    const server = new McpServer({ name: "t", version: "0" });
    const names: string[] = [];
    vi.spyOn(server, "tool").mockImplementation((n: any) => { names.push(n); return server as any; });
    registerAllTools(server, { client: {} as any, seam: localGuard, audit: vi.fn() } as any);
    if (prev === undefined) delete process.env.CLIO_TOOLSETS; else process.env.CLIO_TOOLSETS = prev;
    return names;
  }
  it("core,billing -> only core + billing tools", () => {
    const names = namesFor("core,billing");
    expect(names).toContain("clio_find_matters");      // core
    expect(names).toContain("clio_log_time");          // billing
    expect(names).not.toContain("clio_find_calendar_entries"); // calendar excluded
    expect(names).not.toContain("clio_list_practice_areas");   // lookups excluded
  });
  it("default (all) registers the full ~46-tool surface incl every branch", () => {
    const names = namesFor(undefined);
    for (const probe of ["clio_find_matters", "clio_log_time", "clio_find_calendar_entries", "clio_find_tasks", "clio_find_communications", "clio_list_custom_fields", "clio_list_practice_areas"]) {
      expect(names).toContain(probe);
    }
    expect(names.length).toBeGreaterThanOrEqual(46);
  });
});
