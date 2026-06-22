import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerDocumentReadTools } from "../src/tools/documents.js";
import { localGuard } from "../src/governance/seam.js";

const HOME = "/tmp/clio-docs-test";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerDocumentReadTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("document read tools", () => {
  beforeEach(async () => { process.env.CLIO_MCP_HOME = HOME; await fs.mkdir(HOME, { recursive: true }); });
  afterEach(async () => { delete process.env.CLIO_MCP_HOME; await fs.rm(HOME, { recursive: true, force: true }); });

  it("browses a matter's documents", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [{ id: 1, name: "engagement.pdf" }] }) };
    const tools = harness(client);
    const out = await tools["clio_browse"]({ matter_id: 5 });
    expect(client.request).toHaveBeenCalledWith("GET", "/documents", expect.objectContaining({ query: expect.objectContaining({ "filter[matter_id]": 5 }) }));
    expect(out.content[0].text).toContain("engagement.pdf");
  });

  it("downloads document bytes to the sandbox dir and returns the path", async () => {
    const client = {
      request: vi.fn().mockResolvedValue({ data: { id: 9, name: "note.txt", content_type: "text/plain", latest_document_version: { id: 3 } } }),
      rawFetch: vi.fn().mockResolvedValue(new Response("hello world", { status: 200 })),
      apiBase: "https://app.clio.com/api/v4",
      accessToken: vi.fn().mockResolvedValue("at"),
    };
    const tools = harness(client);
    const out = await tools["clio_download_document"]({ id: 9 });
    expect(out.content[0].text).toContain(`${HOME}/downloads/`);
    expect(out.content[0].text).toContain("hello world"); // inline for text/*
    const saved = await fs.readFile(`${HOME}/downloads/9-note.txt`, "utf8");
    expect(saved).toBe("hello world");
  });
});
