import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerMatterTools } from "../src/tools/matters.js";
import { localGuard } from "../src/governance/seam.js";

function harness(clientImpl: any) {
  const server = new McpServer({ name: "test", version: "0" });
  const tools: Record<string, Function> = {};
  // Capture handlers by spying on server.tool
  vi.spyOn(server, "tool").mockImplementation((name: any, _d: any, _s: any, handler: any) => {
    tools[name] = handler;
    return server as any;
  });
  const audit = vi.fn().mockResolvedValue(undefined);
  registerMatterTools(server, { client: clientImpl, seam: localGuard, audit } as any);
  return { tools, audit };
}

describe("matter tools", () => {
  it("clio_find_matters queries /matters and returns text content", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [{ id: 1, display_number: "0001-Henderson" }] }) };
    const { tools, audit } = harness(client);
    const out = await tools["clio_find_matters"]({ query: "Henderson", limit: 10 });
    expect(client.request).toHaveBeenCalledWith("GET", "/matters", expect.objectContaining({ query: expect.objectContaining({ query: "Henderson" }) }));
    expect(out.content[0].text).toContain("Henderson");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_find_matters", status: "ok" }));
  });

  it("clio_create_matter POSTs the wrapped body", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 7 } }) };
    const { tools } = harness(client);
    await tools["clio_create_matter"]({ client_id: 3, description: "New matter" });
    expect(client.request).toHaveBeenCalledWith("POST", "/matters", expect.objectContaining({
      body: { data: { client: { id: 3 }, description: "New matter" } },
    }));
  });

  it("audits errors and rethrows", async () => {
    const client = { request: vi.fn().mockRejectedValue(new Error("boom")) };
    const { tools, audit } = harness(client);
    await expect(tools["clio_get_matter"]({ id: 5 })).rejects.toThrow("boom");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_get_matter", status: "error" }));
  });
});
