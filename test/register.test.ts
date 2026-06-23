import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAllTools } from "../src/tools/register.js";
import { localGuard } from "../src/governance/seam.js";

describe("registerAllTools", () => {
  it("registers the full Phase 1 tool surface", () => {
    const server = new McpServer({ name: "t", version: "0" });
    const names: string[] = [];
    vi.spyOn(server, "tool").mockImplementation((n: any) => { names.push(n); return server as any; });
    registerAllTools(server, { client: {} as any, seam: localGuard, audit: vi.fn() } as any);
    expect(names).toEqual(expect.arrayContaining([
      "clio_find_matters", "clio_get_matter", "clio_create_matter", "clio_update_matter", "clio_add_matter_note", "clio_create_task",
      "clio_find_contacts", "clio_get_contact", "clio_create_contact",
      "clio_browse", "clio_get_document", "clio_download_document", "clio_create_folder",
      "clio_upload_document",
      "clio_update_document", "clio_move_document", "clio_delete_document", "clio_delete_folder",
    ]));
    expect(names.length).toBeGreaterThanOrEqual(46);
  });
});
