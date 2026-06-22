import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import { appendAudit } from "../src/audit/audit-log.js";

const HOME = "/tmp/clio-audit-test";

describe("appendAudit", () => {
  beforeEach(async () => {
    process.env.CLIO_MCP_HOME = HOME;
    await fs.mkdir(HOME, { recursive: true });
  });
  afterEach(async () => {
    delete process.env.CLIO_MCP_HOME;
    await fs.rm(HOME, { recursive: true, force: true });
  });

  it("appends JSONL records with a timestamp", async () => {
    await appendAudit({ tool: "clio_get_matter", targets: { matter: "5" }, status: "ok" });
    await appendAudit({ tool: "clio_delete_document", targets: { document: "9" }, status: "preview" });
    const lines = (await fs.readFile(`${HOME}/audit.log`, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]);
    expect(first.tool).toBe("clio_get_matter");
    expect(first.targets.matter).toBe("5");
    expect(typeof first.ts).toBe("string");
  });

  it("never writes token-like fields", async () => {
    await appendAudit({ tool: "x", targets: { matter: "1" }, status: "ok" });
    const raw = await fs.readFile(`${HOME}/audit.log`, "utf8");
    expect(raw.toLowerCase()).not.toContain("token");
  });
});
