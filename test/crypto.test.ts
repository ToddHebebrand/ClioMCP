import { describe, it, expect, beforeEach, afterEach } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { encrypt, decrypt, loadOrCreateMasterKey } from "../src/auth/crypto.js";

const HOME = "/tmp/clio-crypto-test";

describe("crypto", () => {
  beforeEach(async () => {
    process.env.CLIO_MCP_HOME = HOME;
    await fs.mkdir(HOME, { recursive: true });
  });
  afterEach(async () => {
    delete process.env.CLIO_MCP_HOME;
    delete process.env.CLIO_MCP_MASTER_KEY;
    await fs.rm(HOME, { recursive: true, force: true });
  });

  it("round-trips a secret", () => {
    const key = crypto.randomBytes(32);
    const secret = "refresh-token-abc-123";
    expect(decrypt(encrypt(secret, key), key)).toBe(secret);
  });

  it("fails to decrypt with the wrong key (tamper-evident)", () => {
    const blob = encrypt("x", crypto.randomBytes(32));
    expect(() => decrypt(blob, crypto.randomBytes(32))).toThrow();
  });

  it("generates a persistent 32-byte key file on first use", async () => {
    const k1 = await loadOrCreateMasterKey();
    const k2 = await loadOrCreateMasterKey();
    expect(k1.length).toBe(32);
    expect(k1.equals(k2)).toBe(true);
    const stat = await fs.stat(`${HOME}/master.key`);
    expect(stat.mode & 0o777).toBe(0o600);
  });

  it("prefers CLIO_MCP_MASTER_KEY env when set", async () => {
    const envKey = crypto.randomBytes(32);
    process.env.CLIO_MCP_MASTER_KEY = envKey.toString("base64");
    const k = await loadOrCreateMasterKey();
    expect(k.equals(envKey)).toBe(true);
  });
});
