import crypto from "node:crypto";
import fs from "node:fs/promises";
import { homePath, ensureHome } from "../paths.js";

const ALGO = "aes-256-gcm";

export function encrypt(plaintext: string, key: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64"), tag.toString("base64"), ct.toString("base64")].join(".");
}

export function decrypt(blob: string, key: Buffer): string {
  const [ivB64, tagB64, ctB64] = blob.split(".");
  if (!ivB64 || !tagB64 || !ctB64) throw new Error("Malformed ciphertext blob.");
  const decipher = crypto.createDecipheriv(ALGO, key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]).toString("utf8");
}

export async function loadOrCreateMasterKey(): Promise<Buffer> {
  const env = process.env.CLIO_MCP_MASTER_KEY;
  if (env) {
    const key = Buffer.from(env, "base64");
    if (key.length !== 32) throw new Error("CLIO_MCP_MASTER_KEY must be 32 bytes (base64).");
    return key;
  }
  await ensureHome();
  const keyFile = homePath("master.key");
  try {
    const existing = await fs.readFile(keyFile);
    if (existing.length === 32) return existing;
  } catch { /* generate below */ }
  const key = crypto.randomBytes(32);
  await fs.writeFile(keyFile, key, { mode: 0o600 });
  return key;
}
