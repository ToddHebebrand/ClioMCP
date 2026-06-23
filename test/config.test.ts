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
    delete process.env.CLIO_REGION;
    delete process.env.CLIO_CLIENT_ID;
    delete process.env.CLIO_CLIENT_SECRET;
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

  it("reads credentials from env when no file exists", async () => {
    process.env.CLIO_CLIENT_ID = "env-id";
    process.env.CLIO_CLIENT_SECRET = "env-secret";
    const cfg = await loadConfig();
    expect(cfg).toEqual({ region: "us", clientId: "env-id", clientSecret: "env-secret" });
    delete process.env.CLIO_CLIENT_ID; delete process.env.CLIO_CLIENT_SECRET;
  });

  it("env overrides the file per-field", async () => {
    await fs.writeFile(`${HOME}/config.json`, JSON.stringify({ region: "us", clientId: "file-id", clientSecret: "file-secret" }));
    process.env.CLIO_CLIENT_ID = "env-id";
    const cfg = await loadConfig();
    expect(cfg.clientId).toBe("env-id");
    expect(cfg.clientSecret).toBe("file-secret");
    delete process.env.CLIO_CLIENT_ID;
  });

  it("throws when client id is missing from both env and file", async () => {
    await expect(loadConfig()).rejects.toThrow(/clientId/i);
  });

  it("throws on an unknown region", async () => {
    await fs.writeFile(`${HOME}/config.json`, JSON.stringify({ region: "uk", clientId: "a", clientSecret: "b" }));
    await expect(loadConfig()).rejects.toThrow(/region/i);
  });
});
