import { createRequire } from "node:module";
import fs from "node:fs/promises";
import { homePath, ensureHome } from "../paths.js";
import { encrypt, decrypt, loadOrCreateMasterKey } from "./crypto.js";

const require = createRequire(import.meta.url);

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch ms
}

export interface TokenStore {
  load(): Promise<StoredTokens | null>;
  save(t: StoredTokens): Promise<void>;
  clear(): Promise<void>;
}

const KEYCHAIN_SERVICE = "clio-mcp";
const KEYCHAIN_ACCOUNT = "tokens";

export function createFileTokenStore(): TokenStore {
  const file = homePath("credentials.enc");
  return {
    async load() {
      let blob: string;
      try {
        blob = await fs.readFile(file, "utf8");
      } catch {
        return null;
      }
      const key = await loadOrCreateMasterKey();
      return JSON.parse(decrypt(blob.trim(), key)) as StoredTokens;
    },
    async save(t) {
      await ensureHome();
      const key = await loadOrCreateMasterKey();
      await fs.writeFile(file, encrypt(JSON.stringify(t), key), { mode: 0o600 });
    },
    async clear() {
      await fs.rm(file, { force: true });
    },
  };
}

function createKeychainTokenStore(keytar: typeof import("keytar")): TokenStore {
  return {
    async load() {
      const raw = await keytar.getPassword(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT);
      return raw ? (JSON.parse(raw) as StoredTokens) : null;
    },
    async save(t) {
      await keytar.setPassword(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, JSON.stringify(t));
    },
    async clear() {
      await keytar.deletePassword(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT);
    },
  };
}

export function createTokenStore(): TokenStore {
  try {
    // keytar is an optional native dep; fall back to the encrypted file if absent.
    const keytar = require("keytar") as typeof import("keytar");
    return createKeychainTokenStore(keytar);
  } catch {
    return createFileTokenStore();
  }
}
