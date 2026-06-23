import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerTaskTools } from "../src/tools/tasks.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerTaskTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("task tools", () => {
  it("find/get/update hit the right paths", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_tasks"]({ matter_id: 5, status: "pending", limit: 10 });
    await t["clio_get_task"]({ id: 7 });
    await t["clio_update_task"]({ id: 7, name: "Renamed" });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/tasks", expect.objectContaining({ query: expect.objectContaining({ matter_id: 5, status: "pending" }) }));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/tasks/7", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(3, "PATCH", "/tasks/7", expect.objectContaining({ body: { data: { name: "Renamed" } } }));
  });
  it("complete_task PATCHes the task complete", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 7 } }) };
    const t = harness(client);
    await t["clio_complete_task"]({ id: 7 });
    expect(client.request).toHaveBeenCalledWith("PATCH", "/tasks/7", expect.objectContaining({ body: { data: { status: "complete" } } }));
  });
  it("update_task rejects an empty update without calling the API", async () => {
    const client = { request: vi.fn() };
    const t = harness(client);
    await expect(t["clio_update_task"]({ id: 7 })).rejects.toThrow(/at least one field/);
    expect(client.request).not.toHaveBeenCalled();
  });
});
