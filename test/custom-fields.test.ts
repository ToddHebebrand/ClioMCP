import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerFieldsTools } from "../src/tools/custom-fields.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerFieldsTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("custom field tools", () => {
  it("list_custom_fields GETs definitions by parent_type", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_list_custom_fields"]({ parent_type: "Matter" });
    expect(client.request).toHaveBeenCalledWith("GET", "/custom_fields", expect.objectContaining({ query: expect.objectContaining({ parent_type: "Matter" }) }));
  });
  it("set_custom_field_values PATCHes the matter with custom_field_values", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 5 } }) };
    const t = harness(client);
    await t["clio_set_custom_field_values"]({ parent_type: "Matter", parent_id: 5, values: [{ custom_field_id: 11, value: "Open" }] });
    expect(client.request).toHaveBeenCalledWith("PATCH", "/matters/5", expect.objectContaining({
      body: { data: { custom_field_values: [{ custom_field: { id: 11 }, value: "Open" }] } },
    }));
  });
  it("set_custom_field_values PATCHes the contact with custom_field_values", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 5 } }) };
    const t = harness(client);
    await t["clio_set_custom_field_values"]({ parent_type: "Contact", parent_id: 5, values: [{ custom_field_id: 11, value: "X" }] });
    expect(client.request).toHaveBeenCalledWith("PATCH", "/contacts/5", expect.objectContaining({
      body: { data: { custom_field_values: [{ custom_field: { id: 11 }, value: "X" }] } },
    }));
  });
});
