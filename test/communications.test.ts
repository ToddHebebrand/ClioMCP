import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCommsTools } from "../src/tools/communications.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerCommsTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("comms tools", () => {
  it("log_communication POSTs to /communications", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 1 } }) };
    const t = harness(client);
    await t["clio_log_communication"]({ type: "PhoneCommunication", subject: "Call", body: "Discussed terms", matter_id: 5, received_at: "2026-06-23T10:00:00Z" });
    const [, path, opts] = client.request.mock.calls[0];
    expect(path).toBe("/communications");
    expect(opts.body.data).toMatchObject({ type: "PhoneCommunication", subject: "Call", matter: { id: 5 } });
  });
  it("find_communications + get_communication paths", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_communications"]({ matter_id: 5, limit: 10 });
    await t["clio_get_communication"]({ id: 4 });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/communications", expect.objectContaining({ query: expect.objectContaining({ matter_id: 5 }) }));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/communications/4", expect.any(Object));
  });
  it("find_notes requires a type and passes it", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_notes"]({ type: "Matter", matter_id: 5, limit: 10 });
    await t["clio_get_note"]({ id: 2 });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/notes", expect.objectContaining({ query: expect.objectContaining({ type: "Matter", matter_id: 5 }) }));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/notes/2", expect.any(Object));
  });
});
