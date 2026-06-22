import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import { hostsFor, loadConfig } from "../src/config.js";

const HOME = "/tmp/clio-cfg-test";

describe("config", () => {
  beforeEach(async () => {
    process.env.CLIO_MCP_HOME = HOME;
    await fs.mkdir(HOME, { recursive: true });
  });
  afterEach(async () => {
    delete process.env.CLIO_MCP_HOME;
    await fs.rm(HOME, { recursive: true, force: true });
  });

  it("maps the US region to app.clio.com hosts", () => {
    const h = hostsFor("us");
    expect(h.authorize).toBe("https://app.clio.com/oauth/authorize");
    expect(h.token).toBe("https://app.clio.com/oauth/token");
    expect(h.api).toBe("https://app.clio.com/api/v4");
    expect(h.approval).toBe("https://app.clio.com/oauth/approval");
  });

  it("loads a complete config file", async () => {
    await fs.writeFile(
      `${HOME}/config.json`,
      JSON.stringify({ region: "us", clientId: "abc", clientSecret: "xyz" }),
    );
    const cfg = await loadConfig();
    expect(cfg).toEqual({ region: "us", clientId: "abc", clientSecret: "xyz" });
  });

  it("throws a clear error when config is missing", async () => {
    await expect(loadConfig()).rejects.toThrow(/config\.json not found/i);
  });

  it("throws when clientId/clientSecret are missing", async () => {
    await fs.writeFile(`${HOME}/config.json`, JSON.stringify({ region: "us" }));
    await expect(loadConfig()).rejects.toThrow(/clientId/i);
  });
});
