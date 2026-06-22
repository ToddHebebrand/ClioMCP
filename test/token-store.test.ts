import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import { createFileTokenStore } from "../src/auth/token-store.js";

const HOME = "/tmp/clio-tokens-test";

describe("file token store", () => {
  beforeEach(async () => {
    process.env.CLIO_MCP_HOME = HOME;
    await fs.mkdir(HOME, { recursive: true });
  });
  afterEach(async () => {
    delete process.env.CLIO_MCP_HOME;
    await fs.rm(HOME, { recursive: true, force: true });
  });

  it("returns null when nothing is stored", async () => {
    const store = createFileTokenStore();
    expect(await store.load()).toBeNull();
  });

  it("saves and loads tokens through encryption", async () => {
    const store = createFileTokenStore();
    const tokens = { accessToken: "at", refreshToken: "rt", expiresAt: 123 };
    await store.save(tokens);
    expect(await store.load()).toEqual(tokens);
    // ciphertext on disk must not contain the raw token
    const onDisk = await fs.readFile(`${HOME}/credentials.enc`, "utf8");
    expect(onDisk).not.toContain("rt");
  });

  it("clears stored tokens", async () => {
    const store = createFileTokenStore();
    await store.save({ accessToken: "at", refreshToken: "rt", expiresAt: 1 });
    await store.clear();
    expect(await store.load()).toBeNull();
  });
});
