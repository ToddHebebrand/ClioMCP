import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerContactTools } from "../src/tools/contacts.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerContactTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("contact tools", () => {
  it("finds contacts by query", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [{ id: 2, name: "Henderson" }] }) };
    const tools = harness(client);
    const out = await tools["clio_find_contacts"]({ query: "Hend", limit: 5 });
    expect(client.request).toHaveBeenCalledWith("GET", "/contacts", expect.objectContaining({ query: expect.objectContaining({ query: "Hend" }) }));
    expect(out.content[0].text).toContain("Henderson");
  });

  it("creates a Person contact", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 11 } }) };
    const tools = harness(client);
    await tools["clio_create_contact"]({ type: "Person", first_name: "Ada", last_name: "Lovelace" });
    expect(client.request).toHaveBeenCalledWith("POST", "/contacts", expect.objectContaining({
      body: { data: { type: "Person", first_name: "Ada", last_name: "Lovelace", name: undefined } },
    }));
  });
});
