import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerBillingTools } from "../src/tools/billing.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerBillingTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("billing tools", () => {
  it("log_time POSTs a TimeEntry activity", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 1 } }) };
    const t = harness(client);
    await t["clio_log_time"]({ matter_id: 5, date: "2026-06-23", quantity: 1.5, note: "call" });
    expect(client.request).toHaveBeenCalledWith("POST", "/activities", expect.objectContaining({
      body: { data: { type: "TimeEntry", matter: { id: 5 }, date: "2026-06-23", quantity: 1.5, note: "call" } },
    }));
  });
  it("log_expense POSTs an ExpenseEntry activity", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 2 } }) };
    const t = harness(client);
    await t["clio_log_expense"]({ matter_id: 5, date: "2026-06-23", quantity: 1, price: 20 });
    const [, , opts] = client.request.mock.calls[0];
    expect(opts.body.data.type).toBe("ExpenseEntry");
  });
  it("find_activities GETs /activities with filters", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_activities"]({ matter_id: 5, type: "TimeEntry", limit: 10 });
    expect(client.request).toHaveBeenCalledWith("GET", "/activities", expect.objectContaining({
      query: expect.objectContaining({ matter_id: 5, type: "TimeEntry", limit: 10 }),
    }));
  });
  it("get_activity / find_bills / get_bill hit the right paths", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: {} }) };
    const t = harness(client);
    await t["clio_get_activity"]({ id: 7 });
    await t["clio_find_bills"]({ matter_id: 5 });
    await t["clio_get_bill"]({ id: 9 });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/activities/7", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/bills", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(3, "GET", "/bills/9", expect.any(Object));
  });
  it("delete_activity is guarded (preview first, no API call)", async () => {
    const client = { request: vi.fn() };
    const t = harness(client);
    const out = await t["clio_delete_activity"]({ id: 9 });
    expect(JSON.parse(out.content[0].text).needsConfirmation).toBe(true);
    expect(client.request).not.toHaveBeenCalled();
  });
  it("update_activity PATCHes changed fields, preserving quantity:0", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 7 } }) };
    const t = harness(client);
    await t["clio_update_activity"]({ id: 7, quantity: 0, note: "fix" });
    expect(client.request).toHaveBeenCalledWith("PATCH", "/activities/7", expect.objectContaining({
      body: { data: { quantity: 0, note: "fix" } },
    }));
  });
  it("update_activity rejects an empty update without calling the API", async () => {
    const client = { request: vi.fn() };
    const t = harness(client);
    await expect(t["clio_update_activity"]({ id: 7 })).rejects.toThrow(/at least one field/);
    expect(client.request).not.toHaveBeenCalled();
  });
});
