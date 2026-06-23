import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCalendarTools } from "../src/tools/calendar.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerCalendarTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("calendar tools", () => {
  it("create POSTs a calendar entry", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 1 } }) };
    const t = harness(client);
    await t["clio_create_calendar_entry"]({ calendar_id: 3, summary: "Hearing", start_at: "2026-07-01T15:00:00Z", end_at: "2026-07-01T16:00:00Z", matter_id: 5 });
    expect(client.request).toHaveBeenCalledWith("POST", "/calendar_entries", expect.objectContaining({
      body: { data: { calendar_owner: { id: 3 }, summary: "Hearing", start_at: "2026-07-01T15:00:00Z", end_at: "2026-07-01T16:00:00Z", all_day: false, matter: { id: 5 } } },
    }));
  });
  it("find GETs /calendar_entries; get + list + update hit their paths", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [] }) };
    const t = harness(client);
    await t["clio_find_calendar_entries"]({ calendar_id: 3, from: "2026-07-01", to: "2026-07-31", limit: 10 });
    await t["clio_get_calendar_entry"]({ id: 8 });
    await t["clio_list_calendars"]({});
    await t["clio_update_calendar_entry"]({ id: 8, summary: "Moved" });
    expect(client.request).toHaveBeenNthCalledWith(1, "GET", "/calendar_entries", expect.objectContaining({ query: expect.objectContaining({ calendar_id: 3, from: "2026-07-01", to: "2026-07-31" }) }));
    expect(client.request).toHaveBeenNthCalledWith(2, "GET", "/calendar_entries/8", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(3, "GET", "/calendars", expect.any(Object));
    expect(client.request).toHaveBeenNthCalledWith(4, "PATCH", "/calendar_entries/8", expect.objectContaining({ body: { data: { summary: "Moved" } } }));
  });
  it("delete_calendar_entry is guarded", async () => {
    const client = { request: vi.fn() };
    const t = harness(client);
    const out = await t["clio_delete_calendar_entry"]({ id: 8 });
    expect(JSON.parse(out.content[0].text).needsConfirmation).toBe(true);
    expect(client.request).not.toHaveBeenCalled();
  });
  it("update_calendar_entry rejects an empty update without calling the API", async () => {
    const client = { request: vi.fn() };
    const t = harness(client);
    await expect(t["clio_update_calendar_entry"]({ id: 8 })).rejects.toThrow(/at least one field/);
    expect(client.request).not.toHaveBeenCalled();
  });
});
