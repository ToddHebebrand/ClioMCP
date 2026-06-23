import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerLookupTools } from "../src/tools/lookups.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerLookupTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("lookup tools", () => {
  it("each lookup GETs its endpoint", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_list_practice_areas"]({});
    await t["clio_list_users"]({});
    await t["clio_list_activity_descriptions"]({});
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/practice_areas", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/users", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(3, "GET", "/activity_descriptions", expect.any(Object));
  });
});
