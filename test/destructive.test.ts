import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerDestructiveTools } from "../src/tools/destructive.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  const audit = vi.fn().mockResolvedValue(undefined);
  registerDestructiveTools(server, { client, seam: localGuard, audit } as any);
  return { tools, audit };
}

describe("destructive tools", () => {
  it("returns a preview + token on the first delete call and does not call the API", async () => {
    const client = { request: vi.fn() };
    const { tools, audit } = harness(client);
    const out = await tools["clio_delete_document"]({ id: 9 });
    const payload = JSON.parse(out.content[0].text);
    expect(payload.needsConfirmation).toBe(true);
    expect(typeof payload.confirmToken).toBe("string");
    expect(client.request).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_delete_document", status: "preview" }));
  });

  it("executes the delete when a valid token is echoed back", async () => {
    const client = { request: vi.fn().mockResolvedValue(undefined) };
    const { tools, audit } = harness(client);
    const first = JSON.parse((await tools["clio_delete_document"]({ id: 9 })).content[0].text);
    const out = await tools["clio_delete_document"]({ id: 9, confirm_token: first.confirmToken });
    expect(client.request).toHaveBeenCalledWith("DELETE", "/documents/9");
    expect(JSON.parse(out.content[0].text)).toMatchObject({ deleted: true, id: 9 });
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_delete_document", status: "ok" }));
  });

  it("rejects a token minted for a different target", async () => {
    const client = { request: vi.fn() };
    const { tools } = harness(client);
    const first = JSON.parse((await tools["clio_delete_document"]({ id: 9 })).content[0].text);
    const out = await tools["clio_delete_document"]({ id: 10, confirm_token: first.confirmToken });
    expect(JSON.parse(out.content[0].text).needsConfirmation).toBe(true);
    expect(client.request).not.toHaveBeenCalled();
  });

  it("update_document with neither name nor new version errors after confirm (no phantom success)", async () => {
    const client = { request: vi.fn() };
    const { tools } = harness(client);
    const first = JSON.parse((await tools["clio_update_document"]({ id: 9 })).content[0].text);
    await expect(tools["clio_update_document"]({ id: 9, confirm_token: first.confirmToken })).rejects.toThrow(/name|new_version/);
    expect(client.request).not.toHaveBeenCalled();
  });
});
