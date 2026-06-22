# Clio MCP (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a standalone, firm-controlled Clio MCP server that lets a law firm drive Clio matters and documents from Claude Desktop in natural language, with per-user OAuth, encrypted token storage, rate-limit handling, a local audit log, and a two-step destructive-action guard.

**Architecture:** A local Node/TypeScript process that speaks MCP over **stdio** to Claude Desktop (one copy per user). Five independently-testable layers — tool surface → governance seam → Clio API client (with a rate-limit queue) → auth/token store. Every tool call passes through a single `decide(action, target)` governance chokepoint (Phase-1 `localGuard`, swappable for a Delegant implementation in Phase 2) and is recorded in an append-only audit log. The Clio client is the only thing that talks HTTPS to Clio.

**Tech Stack:** Node ≥20, TypeScript (ESM), `@modelcontextprotocol/sdk` (MCP server + stdio transport), `zod` (tool input schemas), `keytar` (optional, OS keychain) with an AES-256-GCM encrypted-file fallback, Node global `fetch`, `vitest` (unit + contract tests).

## Global Constraints

- **Runtime:** Node ≥20, TypeScript, ESM (`"type": "module"`), `@modelcontextprotocol/sdk` ^1.0.0.
- **Region:** US only for Phase 1 (`app.clio.com`). Region is a single config switch that rewrites all Clio hosts; EU/CA/AU is a future one-line change.
- **Transport:** local **stdio**. Never write logs or diagnostics to `stdout` — stdout is the MCP channel. All human/diagnostic logging goes to `stderr`.
- **Secrets:** refresh and access tokens are encrypted at rest (OS keychain preferred, AES-256-GCM file fallback). Tokens are **never** written to the audit log, to stdout, or to stderr.
- **Audit:** every tool invocation appends one JSONL record to `~/.clio-mcp/audit.log` capturing timestamp, tool, target ids, and status — never token values or document contents.
- **Rate limits:** Clio allows ~50 requests/minute per token. A single serialized in-process queue honors `X-RateLimit-*` and `Retry-After`. `find_*` tools cap page size; no unbounded "list everything" fan-out.
- **Destructive tools** (`clio_update_document`, `clio_move_document`, `clio_delete_document`, `clio_delete_folder`) require the two-step confirm-token guard before executing.
- **Home dir:** all state lives under `~/.clio-mcp/` (`config.json`, `credentials.enc`, `master.key`, `audit.log`, `downloads/`). Resolve via `os.homedir()`; allow override with the `CLIO_MCP_HOME` env var (used by tests).
- **Testability:** network and clock are injected. `fetch` is passed in as `fetchFn`; never call global `fetch` directly inside testable units.

---

## File Structure

```
ClioMCP/
  package.json                      # npm bin: clio-mcp ; deps
  tsconfig.json
  vitest.config.ts
  README.md                         # install + claude_desktop_config snippet
  src/
    paths.ts                        # ~/.clio-mcp path resolution (CLIO_MCP_HOME aware)
    config.ts                       # load config.json; region -> hosts map
    auth/
      token-store.ts                # StoredTokens + TokenStore iface; keychain & file impls
      crypto.ts                     # AES-256-GCM encrypt/decrypt + master key mgmt
      oauth.ts                      # login (loopback + manual), exchange, refresh
    clio/
      rate-limit-queue.ts           # serialized queue honoring rate headers / 429
      errors.ts                     # ClioError + mapHttpError
      client.ts                     # ClioClient: typed request, 401 refresh, error mapping
    audit/
      audit-log.ts                  # appendAudit (JSONL)
    governance/
      seam.ts                       # GovernanceSeam iface + localGuard
      destructive-guard.ts          # stateless confirm-token make/verify
      guard-action.ts               # guardAction() helper used by tools
    context.ts                      # ServerContext wiring (client, seam, audit)
    tools/
      register.ts                   # registerAllTools(server, ctx)
      matters.ts                    # clio_find_matters/get/create/update/add_note/create_task
      contacts.ts                   # clio_find_contacts/get/create
      documents.ts                  # clio_browse/get/download/create_folder
      upload.ts                     # clio_upload_document (3-step S3 state machine)
      destructive.ts                # clio_update_document/move_document/delete_document/delete_folder
    server.ts                       # MCP server bootstrap (stdio)
    cli.ts                          # `clio-mcp` entrypoint: serve | login
  test/
    fixtures/                       # recorded Clio HTTP fixtures
    *.test.ts                       # one test file per src module under test
```

---

## Task 1: Repo scaffold + tooling

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `src/paths.ts`, `test/paths.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `resolveHome(): string` (returns `CLIO_MCP_HOME` or `~/.clio-mcp`), `homePath(...segments: string[]): string`, `ensureHome(): Promise<void>` from `src/paths.ts`.

- [ ] **Step 1: Initialize the repo and git**

Run:
```bash
cd ~/ClioMCP && git init -q && node -v
```
Expected: prints a Node version ≥ v20.

- [ ] **Step 2: Write `package.json`**

```json
{
  "name": "clio-mcp",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=20" },
  "bin": { "clio-mcp": "dist/cli.js" },
  "scripts": {
    "build": "tsc",
    "dev": "node --import tsx src/cli.ts",
    "start": "node --import tsx src/cli.ts serve",
    "login": "node --import tsx src/cli.ts login",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.0.0",
    "zod": "^3.23.8",
    "tsx": "^4.19.0"
  },
  "optionalDependencies": {
    "keytar": "^7.9.0"
  },
  "devDependencies": {
    "@types/node": "^20.0.0",
    "typescript": "^5.6.0",
    "vitest": "^2.1.0"
  }
}
```

- [ ] **Step 3: Write `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "declaration": false,
    "sourceMap": true
  },
  "include": ["src"]
}
```

- [ ] **Step 4: Write `vitest.config.ts` and `.gitignore`**

`vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
```

`.gitignore`:
```
node_modules
dist
*.log
.DS_Store
```

- [ ] **Step 5: Install dependencies**

Run:
```bash
cd ~/ClioMCP && npm install
```
Expected: completes; `node_modules/@modelcontextprotocol/sdk` exists. (If `keytar` fails to build, that is fine — it is optional and the code falls back to file storage.)

- [ ] **Step 6: Write the failing test for `src/paths.ts`**

`test/paths.test.ts`:
```ts
import { describe, it, expect, afterEach } from "vitest";
import { resolveHome, homePath } from "../src/paths.js";

describe("paths", () => {
  afterEach(() => { delete process.env.CLIO_MCP_HOME; });

  it("uses CLIO_MCP_HOME when set", () => {
    process.env.CLIO_MCP_HOME = "/tmp/clio-test-home";
    expect(resolveHome()).toBe("/tmp/clio-test-home");
    expect(homePath("audit.log")).toBe("/tmp/clio-test-home/audit.log");
  });

  it("defaults to ~/.clio-mcp", () => {
    expect(resolveHome().endsWith("/.clio-mcp")).toBe(true);
  });
});
```

- [ ] **Step 7: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/paths.test.ts`
Expected: FAIL — cannot resolve `../src/paths.js`.

- [ ] **Step 8: Implement `src/paths.ts`**

```ts
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";

export function resolveHome(): string {
  return process.env.CLIO_MCP_HOME ?? path.join(os.homedir(), ".clio-mcp");
}

export function homePath(...segments: string[]): string {
  return path.join(resolveHome(), ...segments);
}

export async function ensureHome(): Promise<void> {
  await fs.mkdir(resolveHome(), { recursive: true, mode: 0o700 });
  await fs.mkdir(homePath("downloads"), { recursive: true, mode: 0o700 });
}
```

- [ ] **Step 9: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/paths.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 10: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "chore: scaffold clio-mcp repo + paths module"
```

---

## Task 2: Config loader + region→hosts map

**Files:**
- Create: `src/config.ts`, `test/config.test.ts`

**Interfaces:**
- Consumes: `homePath` from `src/paths.ts`.
- Produces:
  - `type Region = "us" | "eu" | "ca" | "au"`
  - `interface ClioConfig { region: Region; clientId: string; clientSecret: string }`
  - `interface ClioHosts { authorize: string; token: string; api: string; approval: string }`
  - `function hostsFor(region: Region): ClioHosts`
  - `async function loadConfig(): Promise<ClioConfig>` — reads `~/.clio-mcp/config.json`, throws a clear error if missing or incomplete.

- [ ] **Step 1: Write the failing test**

`test/config.test.ts`:
```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/config.test.ts`
Expected: FAIL — cannot resolve `../src/config.js`.

- [ ] **Step 3: Implement `src/config.ts`**

```ts
import fs from "node:fs/promises";
import { homePath } from "./paths.js";

export type Region = "us" | "eu" | "ca" | "au";

export interface ClioConfig {
  region: Region;
  clientId: string;
  clientSecret: string;
}

export interface ClioHosts {
  authorize: string;
  token: string;
  api: string;
  approval: string;
}

const HOST_ROOTS: Record<Region, string> = {
  us: "https://app.clio.com",
  eu: "https://eu.app.clio.com",
  ca: "https://ca.app.clio.com",
  au: "https://au.app.clio.com",
};

export function hostsFor(region: Region): ClioHosts {
  const root = HOST_ROOTS[region];
  if (!root) throw new Error(`Unknown region: ${region}`);
  return {
    authorize: `${root}/oauth/authorize`,
    token: `${root}/oauth/token`,
    api: `${root}/api/v4`,
    approval: `${root}/oauth/approval`,
  };
}

export async function loadConfig(): Promise<ClioConfig> {
  const file = homePath("config.json");
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    throw new Error(`config.json not found at ${file}. Run \`clio-mcp login\` after creating it.`);
  }
  const parsed = JSON.parse(raw) as Partial<ClioConfig>;
  const region = (parsed.region ?? "us") as Region;
  if (!parsed.clientId) throw new Error("config.json missing clientId (Clio OAuth app key).");
  if (!parsed.clientSecret) throw new Error("config.json missing clientSecret (Clio OAuth app secret).");
  return { region, clientId: parsed.clientId, clientSecret: parsed.clientSecret };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/config.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: config loader + region->hosts map"
```

---

## Task 3: AES-256-GCM crypto + master key

**Files:**
- Create: `src/auth/crypto.ts`, `test/crypto.test.ts`

**Interfaces:**
- Consumes: `homePath`, `ensureHome` from `src/paths.ts`.
- Produces:
  - `async function loadOrCreateMasterKey(): Promise<Buffer>` — reads 32-byte key from `CLIO_MCP_MASTER_KEY` (base64) if set, else from `~/.clio-mcp/master.key` (mode 0600), generating it on first use.
  - `function encrypt(plaintext: string, key: Buffer): string` — returns `base64(iv).base64(tag).base64(ciphertext)`.
  - `function decrypt(blob: string, key: Buffer): string`.

- [ ] **Step 1: Write the failing test**

`test/crypto.test.ts`:
```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/crypto.test.ts`
Expected: FAIL — cannot resolve `../src/auth/crypto.js`.

- [ ] **Step 3: Implement `src/auth/crypto.ts`**

```ts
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/crypto.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: AES-256-GCM crypto + master key management"
```

---

## Task 4: Token store (keychain + encrypted-file fallback)

**Files:**
- Create: `src/auth/token-store.ts`, `test/token-store.test.ts`

**Interfaces:**
- Consumes: `encrypt`, `decrypt`, `loadOrCreateMasterKey` from `src/auth/crypto.ts`; `homePath`, `ensureHome` from `src/paths.ts`.
- Produces:
  - `interface StoredTokens { accessToken: string; refreshToken: string; expiresAt: number }` (`expiresAt` = epoch ms).
  - `interface TokenStore { load(): Promise<StoredTokens | null>; save(t: StoredTokens): Promise<void>; clear(): Promise<void> }`
  - `function createTokenStore(): TokenStore` — uses keychain if `keytar` loads, else the AES-256-GCM file at `~/.clio-mcp/credentials.enc`.

- [ ] **Step 1: Write the failing test (file-fallback path)**

`test/token-store.test.ts`:
```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/token-store.test.ts`
Expected: FAIL — cannot resolve `../src/auth/token-store.js`.

- [ ] **Step 3: Implement `src/auth/token-store.ts`**

```ts
import fs from "node:fs/promises";
import { homePath, ensureHome } from "../paths.js";
import { encrypt, decrypt, loadOrCreateMasterKey } from "./crypto.js";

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
```

Note: this file uses `require` for the optional dep. Add `import { createRequire } from "node:module";` and `const require = createRequire(import.meta.url);` at the top of the file so `require` resolves under ESM.

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/token-store.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: token store with keychain + encrypted-file fallback"
```

---

## Task 5: Clio error mapping

**Files:**
- Create: `src/clio/errors.ts`, `test/errors.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `type ClioErrorKind = "auth-expired" | "rate-limited" | "not-found" | "bad-request" | "partial-upload" | "unknown"`
  - `class ClioError extends Error { kind: ClioErrorKind; status?: number; detail?: string }`
  - `function mapHttpError(status: number, body: string): ClioError`

- [ ] **Step 1: Write the failing test**

`test/errors.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { mapHttpError, ClioError } from "../src/clio/errors.js";

describe("mapHttpError", () => {
  it("maps 401 to auth-expired", () => {
    expect(mapHttpError(401, "{}").kind).toBe("auth-expired");
  });
  it("maps 429 to rate-limited", () => {
    expect(mapHttpError(429, "").kind).toBe("rate-limited");
  });
  it("maps 404 to not-found", () => {
    expect(mapHttpError(404, "").kind).toBe("not-found");
  });
  it("maps 422/400 to bad-request", () => {
    expect(mapHttpError(422, "").kind).toBe("bad-request");
    expect(mapHttpError(400, "").kind).toBe("bad-request");
  });
  it("maps everything else to unknown and keeps status", () => {
    const e = mapHttpError(503, "down");
    expect(e.kind).toBe("unknown");
    expect(e.status).toBe(503);
    expect(e).toBeInstanceOf(ClioError);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/errors.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/clio/errors.ts`**

```ts
export type ClioErrorKind =
  | "auth-expired"
  | "rate-limited"
  | "not-found"
  | "bad-request"
  | "partial-upload"
  | "unknown";

export class ClioError extends Error {
  kind: ClioErrorKind;
  status?: number;
  detail?: string;
  constructor(kind: ClioErrorKind, message: string, status?: number, detail?: string) {
    super(message);
    this.name = "ClioError";
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

export function mapHttpError(status: number, body: string): ClioError {
  const detail = body?.slice(0, 500);
  if (status === 401) return new ClioError("auth-expired", "Clio authorization expired — run `clio-mcp login`.", status, detail);
  if (status === 429) return new ClioError("rate-limited", "Clio rate limit hit; retry shortly.", status, detail);
  if (status === 404) return new ClioError("not-found", "Requested Clio resource was not found.", status, detail);
  if (status === 400 || status === 422) return new ClioError("bad-request", "Clio rejected the request as invalid.", status, detail);
  return new ClioError("unknown", `Unexpected Clio error (HTTP ${status}).`, status, detail);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/errors.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: Clio HTTP error mapping"
```

---

## Task 6: Rate-limit queue

**Files:**
- Create: `src/clio/rate-limit-queue.ts`, `test/rate-limit-queue.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `interface QueueDeps { sleep?: (ms: number) => Promise<void>; maxRetries?: number }`
  - `class RateLimitQueue { constructor(deps?: QueueDeps); add(fn: () => Promise<Response>): Promise<Response> }`
  - Behavior: serializes all `fn` executions (one at a time). After each response it reads `X-RateLimit-Remaining`/`X-RateLimit-Reset`; if remaining is `0`, it waits until reset before releasing the next job. On a `429` it reads `Retry-After` (seconds), sleeps, and retries the same `fn` up to `maxRetries` (default 3) times.

- [ ] **Step 1: Write the failing test**

`test/rate-limit-queue.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { RateLimitQueue } from "../src/clio/rate-limit-queue.js";

function res(status: number, headers: Record<string, string> = {}): Response {
  return new Response("{}", { status, headers });
}

describe("RateLimitQueue", () => {
  it("runs jobs serially in order", async () => {
    const order: number[] = [];
    const q = new RateLimitQueue();
    const make = (n: number) => () => { order.push(n); return Promise.resolve(res(200)); };
    await Promise.all([q.add(make(1)), q.add(make(2)), q.add(make(3))]);
    expect(order).toEqual([1, 2, 3]);
  });

  it("retries on 429 honoring Retry-After, then succeeds", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const q = new RateLimitQueue({ sleep });
    let calls = 0;
    const fn = () => {
      calls += 1;
      return Promise.resolve(calls === 1 ? res(429, { "Retry-After": "2" }) : res(200));
    };
    const out = await q.add(fn);
    expect(out.status).toBe(200);
    expect(calls).toBe(2);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("waits for reset when remaining hits 0", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const q = new RateLimitQueue({ sleep });
    await q.add(() => Promise.resolve(res(200, { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "5" })));
    await q.add(() => Promise.resolve(res(200)));
    expect(sleep).toHaveBeenCalledWith(5000);
  });

  it("gives up after maxRetries on persistent 429", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const q = new RateLimitQueue({ sleep, maxRetries: 2 });
    const out = await q.add(() => Promise.resolve(res(429, { "Retry-After": "1" })));
    expect(out.status).toBe(429);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/rate-limit-queue.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/clio/rate-limit-queue.ts`**

```ts
interface QueueDeps {
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class RateLimitQueue {
  private chain: Promise<unknown> = Promise.resolve();
  private waitUntilReset = 0; // ms to sleep before the next job, set when remaining hits 0
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;

  constructor(deps: QueueDeps = {}) {
    this.sleep = deps.sleep ?? defaultSleep;
    this.maxRetries = deps.maxRetries ?? 3;
  }

  add(fn: () => Promise<Response>): Promise<Response> {
    const run = async (): Promise<Response> => {
      if (this.waitUntilReset > 0) {
        const ms = this.waitUntilReset;
        this.waitUntilReset = 0;
        await this.sleep(ms);
      }
      let attempt = 0;
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const resp = await fn();
        if (resp.status === 429 && attempt < this.maxRetries) {
          attempt += 1;
          const retryAfter = Number(resp.headers.get("Retry-After") ?? "1");
          await this.sleep(retryAfter * 1000);
          continue;
        }
        const remaining = resp.headers.get("X-RateLimit-Remaining");
        if (remaining === "0") {
          const reset = Number(resp.headers.get("X-RateLimit-Reset") ?? "1");
          this.waitUntilReset = reset * 1000;
        }
        return resp;
      }
    };
    // Serialize: each job runs after the previous settles, regardless of outcome.
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => undefined);
    return result;
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/rate-limit-queue.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: serialized rate-limit queue honoring Clio headers"
```

---

## Task 7: Clio API client (typed request + 401 refresh)

**Files:**
- Create: `src/auth/oauth.ts` (refresh only here; login flow in Task 13), `src/clio/client.ts`, `test/client.test.ts`

**Interfaces:**
- Consumes: `TokenStore`, `StoredTokens` (Task 4); `RateLimitQueue` (Task 6); `mapHttpError`, `ClioError` (Task 5); `ClioConfig`, `ClioHosts` (Task 2).
- Produces:
  - In `src/auth/oauth.ts`: `async function refreshTokens(deps: { refreshToken: string; config: ClioConfig; hosts: ClioHosts; fetchFn: typeof fetch }): Promise<StoredTokens>`
  - In `src/clio/client.ts`:
    - `interface RequestOpts { query?: Record<string, string | number | boolean | undefined>; body?: unknown; headers?: Record<string, string>; rawResponse?: boolean }`
    - `interface ClioClientDeps { store: TokenStore; queue: RateLimitQueue; config: ClioConfig; hosts: ClioHosts; fetchFn?: typeof fetch }`
    - `class ClioClient { constructor(deps: ClioClientDeps); request<T>(method: string, path: string, opts?: RequestOpts): Promise<T>; rawFetch(url: string, init: RequestInit): Promise<Response> }`
    - `request` attaches `Authorization: Bearer <accessToken>`, routes through the queue, maps non-2xx via `mapHttpError`, and on a `401` performs exactly one refresh (via `refreshTokens`), saves the new tokens, and retries once. `rawFetch` is an un-authenticated passthrough (used for S3 presigned URLs in Task 16), still routed through the queue.

- [ ] **Step 1: Write the failing test for `refreshTokens`**

`test/client.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { refreshTokens } from "../src/auth/oauth.js";
import { ClioClient } from "../src/clio/client.js";
import { RateLimitQueue } from "../src/clio/rate-limit-queue.js";
import type { TokenStore, StoredTokens } from "../src/auth/token-store.js";

const config = { region: "us" as const, clientId: "cid", clientSecret: "secret" };
const hosts = {
  authorize: "https://app.clio.com/oauth/authorize",
  token: "https://app.clio.com/oauth/token",
  api: "https://app.clio.com/api/v4",
  approval: "https://app.clio.com/oauth/approval",
};

function memStore(initial: StoredTokens | null): TokenStore & { current: StoredTokens | null } {
  let cur = initial;
  return {
    get current() { return cur; },
    async load() { return cur; },
    async save(t) { cur = t; },
    async clear() { cur = null; },
  };
}

describe("refreshTokens", () => {
  it("exchanges a refresh token for new tokens", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "new-at", refresh_token: "new-rt", expires_in: 2592000 }), { status: 200 }),
    );
    const out = await refreshTokens({ refreshToken: "old-rt", config, hosts, fetchFn });
    expect(out.accessToken).toBe("new-at");
    expect(out.refreshToken).toBe("new-rt");
    expect(out.expiresAt).toBeGreaterThan(0);
    const [, init] = fetchFn.mock.calls[0];
    expect((init.body as URLSearchParams).get("grant_type")).toBe("refresh_token");
  });
});

describe("ClioClient", () => {
  it("attaches the bearer token and parses JSON", async () => {
    const store = memStore({ accessToken: "at", refreshToken: "rt", expiresAt: Date.now() + 1e9 });
    const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { id: 5 } }), { status: 200 }));
    const client = new ClioClient({ store, queue: new RateLimitQueue(), config, hosts, fetchFn });
    const out = await client.request<{ data: { id: number } }>("GET", "/matters/5");
    expect(out.data.id).toBe(5);
    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe("https://app.clio.com/api/v4/matters/5");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer at");
  });

  it("refreshes once on 401 then retries", async () => {
    const store = memStore({ accessToken: "stale", refreshToken: "rt", expiresAt: Date.now() + 1e9 });
    const fetchFn = vi.fn()
      .mockResolvedValueOnce(new Response("{}", { status: 401 }))                                           // protected call
      .mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "fresh", refresh_token: "rt2", expires_in: 100 }), { status: 200 })) // token endpoint
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { id: 9 } }), { status: 200 }));           // retry
    const client = new ClioClient({ store, queue: new RateLimitQueue(), config, hosts, fetchFn });
    const out = await client.request<{ data: { id: number } }>("GET", "/matters/9");
    expect(out.data.id).toBe(9);
    expect(store.current?.accessToken).toBe("fresh");
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("maps a 404 to a ClioError", async () => {
    const store = memStore({ accessToken: "at", refreshToken: "rt", expiresAt: Date.now() + 1e9 });
    const fetchFn = vi.fn().mockResolvedValue(new Response("nope", { status: 404 }));
    const client = new ClioClient({ store, queue: new RateLimitQueue(), config, hosts, fetchFn });
    await expect(client.request("GET", "/matters/1")).rejects.toMatchObject({ kind: "not-found" });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/client.test.ts`
Expected: FAIL — cannot resolve modules.

- [ ] **Step 3: Implement `src/auth/oauth.ts` (refresh)**

```ts
import type { ClioConfig, ClioHosts } from "../config.js";
import type { StoredTokens } from "./token-store.js";
import { ClioError } from "../clio/errors.js";

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export function tokensFromResponse(r: TokenResponse): StoredTokens {
  return {
    accessToken: r.access_token,
    refreshToken: r.refresh_token,
    expiresAt: Date.now() + r.expires_in * 1000,
  };
}

export async function refreshTokens(deps: {
  refreshToken: string;
  config: ClioConfig;
  hosts: ClioHosts;
  fetchFn: typeof fetch;
}): Promise<StoredTokens> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: deps.refreshToken,
    client_id: deps.config.clientId,
    client_secret: deps.config.clientSecret,
  });
  const resp = await deps.fetchFn(deps.hosts.token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!resp.ok) {
    throw new ClioError("auth-expired", "Token refresh failed — run `clio-mcp login`.", resp.status);
  }
  return tokensFromResponse((await resp.json()) as TokenResponse);
}
```

- [ ] **Step 4: Implement `src/clio/client.ts`**

```ts
import type { ClioConfig, ClioHosts } from "../config.js";
import type { TokenStore } from "../auth/token-store.js";
import { RateLimitQueue } from "./rate-limit-queue.js";
import { mapHttpError, ClioError } from "./errors.js";
import { refreshTokens } from "../auth/oauth.js";

export interface RequestOpts {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  rawResponse?: boolean;
}

export interface ClioClientDeps {
  store: TokenStore;
  queue: RateLimitQueue;
  config: ClioConfig;
  hosts: ClioHosts;
  fetchFn?: typeof fetch;
}

export class ClioClient {
  private readonly store: TokenStore;
  private readonly queue: RateLimitQueue;
  private readonly config: ClioConfig;
  private readonly hosts: ClioHosts;
  private readonly fetchFn: typeof fetch;

  constructor(deps: ClioClientDeps) {
    this.store = deps.store;
    this.queue = deps.queue;
    this.config = deps.config;
    this.hosts = deps.hosts;
    this.fetchFn = deps.fetchFn ?? fetch;
  }

  private buildUrl(path: string, query?: RequestOpts["query"]): string {
    const url = new URL(this.hosts.api + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }
    return url.toString();
  }

  rawFetch(url: string, init: RequestInit): Promise<Response> {
    return this.queue.add(() => this.fetchFn(url, init));
  }

  async request<T>(method: string, path: string, opts: RequestOpts = {}): Promise<T> {
    const send = async (accessToken: string): Promise<Response> => {
      const init: RequestInit = {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
          ...opts.headers,
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      };
      return this.queue.add(() => this.fetchFn(this.buildUrl(path, opts.query), init));
    };

    let tokens = await this.store.load();
    if (!tokens) throw new ClioError("auth-expired", "No stored Clio tokens — run `clio-mcp login`.");

    let resp = await send(tokens.accessToken);
    if (resp.status === 401) {
      const refreshed = await refreshTokens({
        refreshToken: tokens.refreshToken,
        config: this.config,
        hosts: this.hosts,
        fetchFn: this.fetchFn,
      });
      await this.store.save(refreshed);
      tokens = refreshed;
      resp = await send(refreshed.accessToken);
    }

    if (!resp.ok) throw mapHttpError(resp.status, await resp.text());
    if (opts.rawResponse) return resp as unknown as T;
    if (resp.status === 204) return undefined as T;
    return (await resp.json()) as T;
  }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd ~/ClioMCP && npx vitest run test/client.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: Clio API client with 401 refresh + token endpoint"
```

---

## Task 8: Audit log

**Files:**
- Create: `src/audit/audit-log.ts`, `test/audit-log.test.ts`

**Interfaces:**
- Consumes: `homePath`, `ensureHome` from `src/paths.ts`.
- Produces:
  - `interface AuditEntry { ts: string; tool: string; targets: Record<string, string | undefined>; status: "ok" | "error" | "preview"; error?: string }`
  - `async function appendAudit(entry: Omit<AuditEntry, "ts">): Promise<void>` — stamps `ts` (ISO) and appends one JSON line to `~/.clio-mcp/audit.log`.

- [ ] **Step 1: Write the failing test**

`test/audit-log.test.ts`:
```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/audit-log.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/audit/audit-log.ts`**

```ts
import fs from "node:fs/promises";
import { homePath, ensureHome } from "../paths.js";

export interface AuditEntry {
  ts: string;
  tool: string;
  targets: Record<string, string | undefined>;
  status: "ok" | "error" | "preview";
  error?: string;
}

export async function appendAudit(entry: Omit<AuditEntry, "ts">): Promise<void> {
  await ensureHome();
  const record: AuditEntry = { ts: new Date().toISOString(), ...entry };
  await fs.appendFile(homePath("audit.log"), JSON.stringify(record) + "\n", { mode: 0o600 });
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/audit-log.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: append-only JSONL audit log"
```

---

## Task 9: Governance seam + destructive guard

**Files:**
- Create: `src/governance/seam.ts`, `src/governance/destructive-guard.ts`, `src/governance/guard-action.ts`, `test/governance.test.ts`

**Interfaces:**
- Consumes: nothing (pure logic).
- Produces:
  - In `seam.ts`:
    - `interface Decision { allow: boolean; requireApproval: boolean; reason?: string }`
    - `interface GovernanceSeam { decide(action: string, target: Record<string, unknown>): Promise<Decision> }`
    - `const DESTRUCTIVE_ACTIONS: ReadonlySet<string>` containing `"update_document"`, `"move_document"`, `"delete_document"`, `"delete_folder"`.
    - `const localGuard: GovernanceSeam` — allows everything; sets `requireApproval: true` exactly for `DESTRUCTIVE_ACTIONS`.
  - In `destructive-guard.ts`:
    - `function makeConfirmToken(action: string, target: unknown): string` — deterministic per (action, target, process-salt).
    - `function verifyConfirmToken(action: string, target: unknown, token: string): boolean`.
  - In `guard-action.ts`:
    - `interface GuardResult { proceed: boolean; preview?: { needsConfirmation: true; action: string; target: Record<string, unknown>; confirmToken: string; reason?: string } }`
    - `async function guardAction(seam: GovernanceSeam, action: string, target: Record<string, unknown>, confirmToken?: string): Promise<GuardResult>`

- [ ] **Step 1: Write the failing test**

`test/governance.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { localGuard } from "../src/governance/seam.js";
import { makeConfirmToken, verifyConfirmToken } from "../src/governance/destructive-guard.js";
import { guardAction } from "../src/governance/guard-action.js";

describe("localGuard", () => {
  it("allows reads without approval", async () => {
    expect(await localGuard.decide("get_matter", { id: "1" })).toEqual({ allow: true, requireApproval: false });
  });
  it("requires approval for destructive actions", async () => {
    const d = await localGuard.decide("delete_document", { id: "9" });
    expect(d).toMatchObject({ allow: true, requireApproval: true });
  });
});

describe("confirm tokens", () => {
  it("verifies a token it made", () => {
    const t = makeConfirmToken("delete_document", { id: "9" });
    expect(verifyConfirmToken("delete_document", { id: "9" }, t)).toBe(true);
  });
  it("rejects a token for a different target", () => {
    const t = makeConfirmToken("delete_document", { id: "9" });
    expect(verifyConfirmToken("delete_document", { id: "10" }, t)).toBe(false);
  });
  it("rejects a garbage token", () => {
    expect(verifyConfirmToken("delete_document", { id: "9" }, "garbage")).toBe(false);
  });
});

describe("guardAction", () => {
  it("proceeds immediately for non-destructive actions", async () => {
    const r = await guardAction(localGuard, "get_matter", { id: "1" });
    expect(r.proceed).toBe(true);
  });
  it("returns a preview + token on first destructive call", async () => {
    const r = await guardAction(localGuard, "delete_document", { id: "9" });
    expect(r.proceed).toBe(false);
    expect(r.preview?.needsConfirmation).toBe(true);
    expect(typeof r.preview?.confirmToken).toBe("string");
  });
  it("proceeds when a valid token is echoed back", async () => {
    const first = await guardAction(localGuard, "delete_document", { id: "9" });
    const r = await guardAction(localGuard, "delete_document", { id: "9" }, first.preview!.confirmToken);
    expect(r.proceed).toBe(true);
  });
  it("does not proceed with a mismatched token", async () => {
    const first = await guardAction(localGuard, "delete_document", { id: "9" });
    const r = await guardAction(localGuard, "delete_document", { id: "8" }, first.preview!.confirmToken);
    expect(r.proceed).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/governance.test.ts`
Expected: FAIL — cannot resolve modules.

- [ ] **Step 3: Implement `src/governance/seam.ts`**

```ts
export interface Decision {
  allow: boolean;
  requireApproval: boolean;
  reason?: string;
}

export interface GovernanceSeam {
  decide(action: string, target: Record<string, unknown>): Promise<Decision>;
}

export const DESTRUCTIVE_ACTIONS: ReadonlySet<string> = new Set([
  "update_document",
  "move_document",
  "delete_document",
  "delete_folder",
]);

// Phase 1: allow everything; flag destructive actions for the two-step confirm guard.
// Phase 2 swaps this for a `delegant` seam that calls Delegant's wire contract.
export const localGuard: GovernanceSeam = {
  async decide(action) {
    return { allow: true, requireApproval: DESTRUCTIVE_ACTIONS.has(action) };
  },
};
```

- [ ] **Step 4: Implement `src/governance/destructive-guard.ts`**

```ts
import crypto from "node:crypto";

// A per-process salt: confirm tokens are short-lived and meant to be echoed back
// immediately by the agent. A restart invalidates outstanding previews, which is fine.
const PROCESS_SALT = crypto.randomBytes(16);

function canonical(target: unknown): string {
  return JSON.stringify(target, Object.keys(target as object).sort());
}

export function makeConfirmToken(action: string, target: unknown): string {
  return crypto.createHmac("sha256", PROCESS_SALT).update(`${action}:${canonical(target)}`).digest("hex").slice(0, 32);
}

export function verifyConfirmToken(action: string, target: unknown, token: string): boolean {
  const expected = makeConfirmToken(action, target);
  if (token.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}
```

- [ ] **Step 5: Implement `src/governance/guard-action.ts`**

```ts
import type { GovernanceSeam } from "./seam.js";
import { makeConfirmToken, verifyConfirmToken } from "./destructive-guard.js";

export interface GuardResult {
  proceed: boolean;
  preview?: {
    needsConfirmation: true;
    action: string;
    target: Record<string, unknown>;
    confirmToken: string;
    reason?: string;
  };
}

export async function guardAction(
  seam: GovernanceSeam,
  action: string,
  target: Record<string, unknown>,
  confirmToken?: string,
): Promise<GuardResult> {
  const decision = await seam.decide(action, target);
  if (!decision.allow) {
    return { proceed: false, preview: { needsConfirmation: true, action, target, confirmToken: "", reason: decision.reason ?? "Denied by policy." } };
  }
  if (!decision.requireApproval) return { proceed: true };
  if (confirmToken && verifyConfirmToken(action, target, confirmToken)) return { proceed: true };
  return {
    proceed: false,
    preview: { needsConfirmation: true, action, target, confirmToken: makeConfirmToken(action, target), reason: decision.reason },
  };
}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd ~/ClioMCP && npx vitest run test/governance.test.ts`
Expected: PASS (10 tests).

- [ ] **Step 7: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: governance seam (localGuard) + two-step destructive guard"
```

---

## Task 10: Server context wiring

**Files:**
- Create: `src/context.ts`, `test/context.test.ts`

**Interfaces:**
- Consumes: `ClioClient` (Task 7), `GovernanceSeam`/`localGuard` (Task 9), `appendAudit` (Task 8), `createTokenStore` (Task 4), `RateLimitQueue` (Task 6), `loadConfig`/`hostsFor` (Task 2).
- Produces:
  - `interface ServerContext { client: ClioClient; seam: GovernanceSeam; audit: typeof appendAudit }`
  - `async function buildContext(overrides?: Partial<ServerContext>): Promise<ServerContext>` — assembles the real wiring; `overrides` lets tests inject a fake client/seam.

- [ ] **Step 1: Write the failing test**

`test/context.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { buildContext } from "../src/context.js";
import { localGuard } from "../src/governance/seam.js";

describe("buildContext", () => {
  it("honors overrides without touching config", async () => {
    const fakeClient = {} as any;
    const ctx = await buildContext({ client: fakeClient, seam: localGuard });
    expect(ctx.client).toBe(fakeClient);
    expect(ctx.seam).toBe(localGuard);
    expect(typeof ctx.audit).toBe("function");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/context.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/context.ts`**

```ts
import { ClioClient } from "./clio/client.js";
import { RateLimitQueue } from "./clio/rate-limit-queue.js";
import { createTokenStore } from "./auth/token-store.js";
import { loadConfig, hostsFor } from "./config.js";
import { localGuard, type GovernanceSeam } from "./governance/seam.js";
import { appendAudit } from "./audit/audit-log.js";

export interface ServerContext {
  client: ClioClient;
  seam: GovernanceSeam;
  audit: typeof appendAudit;
}

export async function buildContext(overrides: Partial<ServerContext> = {}): Promise<ServerContext> {
  const seam = overrides.seam ?? localGuard;
  const audit = overrides.audit ?? appendAudit;
  let client = overrides.client;
  if (!client) {
    const config = await loadConfig();
    const hosts = hostsFor(config.region);
    client = new ClioClient({ store: createTokenStore(), queue: new RateLimitQueue(), config, hosts });
  }
  return { client, seam, audit };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/context.test.ts`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: server context wiring with test overrides"
```

---

## Task 11: Matter tools

**Files:**
- Create: `src/tools/matters.ts`, `test/matters.test.ts`

**Interfaces:**
- Consumes: `ServerContext` (Task 10); `guardAction` (Task 9); `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`.
- Produces: `function registerMatterTools(server: McpServer, ctx: ServerContext): void` registering `clio_find_matters`, `clio_get_matter`, `clio_create_matter`, `clio_update_matter`, `clio_add_matter_note`, `clio_create_task`. Each handler returns `{ content: [{ type: "text", text: <JSON string> }] }` and audits via `ctx.audit`.

Note on MCP tool registration shape (used by all tool tasks): `server.tool(name, description, zodShape, async (args) => ({ content: [{ type: "text", text }] }))`, where `zodShape` is a plain object of zod validators (not a wrapped `z.object`).

- [ ] **Step 1: Write the failing test**

`test/matters.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerMatterTools } from "../src/tools/matters.js";
import { localGuard } from "../src/governance/seam.js";

function harness(clientImpl: any) {
  const server = new McpServer({ name: "test", version: "0" });
  const tools: Record<string, Function> = {};
  // Capture handlers by spying on server.tool
  vi.spyOn(server, "tool").mockImplementation((name: any, _d: any, _s: any, handler: any) => {
    tools[name] = handler;
    return server as any;
  });
  const audit = vi.fn().mockResolvedValue(undefined);
  registerMatterTools(server, { client: clientImpl, seam: localGuard, audit } as any);
  return { tools, audit };
}

describe("matter tools", () => {
  it("clio_find_matters queries /matters and returns text content", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [{ id: 1, display_number: "0001-Henderson" }] }) };
    const { tools, audit } = harness(client);
    const out = await tools["clio_find_matters"]({ query: "Henderson", limit: 10 });
    expect(client.request).toHaveBeenCalledWith("GET", "/matters", expect.objectContaining({ query: expect.objectContaining({ query: "Henderson" }) }));
    expect(out.content[0].text).toContain("Henderson");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_find_matters", status: "ok" }));
  });

  it("clio_create_matter POSTs the wrapped body", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 7 } }) };
    const { tools } = harness(client);
    await tools["clio_create_matter"]({ client_id: 3, description: "New matter" });
    expect(client.request).toHaveBeenCalledWith("POST", "/matters", expect.objectContaining({
      body: { data: { client: { id: 3 }, description: "New matter" } },
    }));
  });

  it("audits errors and rethrows", async () => {
    const client = { request: vi.fn().mockRejectedValue(new Error("boom")) };
    const { tools, audit } = harness(client);
    await expect(tools["clio_get_matter"]({ id: 5 })).rejects.toThrow("boom");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_get_matter", status: "error" }));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/matters.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/tools/matters.ts`**

```ts
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";

const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

// Wrap a read/write handler with audit. Destructive tools use the guard (Task 14) instead.
async function audited<T>(
  ctx: ServerContext,
  tool: string,
  targets: Record<string, string | undefined>,
  run: () => Promise<T>,
) {
  try {
    const result = await run();
    await ctx.audit({ tool, targets, status: "ok" });
    return text(result);
  } catch (err) {
    await ctx.audit({ tool, targets, status: "error", error: (err as Error).message });
    throw err;
  }
}

export function registerMatterTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_matters",
    "Search matters by client, status, practice area, or free text. Returns concise fields, paginated.",
    {
      query: z.string().optional().describe("Free-text search across matter fields"),
      status: z.enum(["open", "pending", "closed"]).optional(),
      client_id: z.number().optional().describe("Limit to one client's matters"),
      limit: z.number().min(1).max(50).default(25),
    },
    async (args) =>
      audited(ctx, "clio_find_matters", {}, () =>
        ctx.client.request("GET", "/matters", {
          query: {
            query: args.query,
            status: args.status,
            client_id: args.client_id,
            limit: args.limit,
            fields: "id,display_number,description,status,client{id,name}",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_matter",
    "Full detail for one matter, including linked client and recent documents.",
    { id: z.number().describe("Matter id") },
    async (args) =>
      audited(ctx, "clio_get_matter", { matter: String(args.id) }, () =>
        ctx.client.request("GET", `/matters/${args.id}`, {
          query: { fields: "id,display_number,description,status,open_date,client{id,name},practice_area{id,name}" },
        }),
      ),
  );

  server.tool(
    "clio_create_matter",
    "Create a new matter for a client.",
    {
      client_id: z.number().describe("Contact id of the client this matter belongs to"),
      description: z.string(),
      practice_area_id: z.number().optional(),
      status: z.enum(["open", "pending"]).default("open"),
    },
    async (args) =>
      audited(ctx, "clio_create_matter", { client: String(args.client_id) }, () =>
        ctx.client.request("POST", "/matters", {
          body: {
            data: {
              client: { id: args.client_id },
              description: args.description,
              status: args.status,
              ...(args.practice_area_id ? { practice_area: { id: args.practice_area_id } } : {}),
            },
          },
        }),
      ),
  );

  server.tool(
    "clio_update_matter",
    "Update a matter, including status changes (closing a matter is a status update to 'closed').",
    {
      id: z.number(),
      description: z.string().optional(),
      status: z.enum(["open", "pending", "closed"]).optional(),
    },
    async (args) =>
      audited(ctx, "clio_update_matter", { matter: String(args.id) }, () =>
        ctx.client.request("PATCH", `/matters/${args.id}`, {
          body: { data: { ...(args.description ? { description: args.description } : {}), ...(args.status ? { status: args.status } : {}) } },
        }),
      ),
  );

  server.tool(
    "clio_add_matter_note",
    "Append a note to a matter's timeline.",
    { matter_id: z.number(), subject: z.string().optional(), detail: z.string() },
    async (args) =>
      audited(ctx, "clio_add_matter_note", { matter: String(args.matter_id) }, () =>
        ctx.client.request("POST", "/notes", {
          body: { data: { type: "Matter", matter: { id: args.matter_id }, subject: args.subject ?? "Note", detail: args.detail } },
        }),
      ),
  );

  server.tool(
    "clio_create_task",
    "Create a task tied to a matter.",
    { matter_id: z.number(), name: z.string(), due_at: z.string().optional().describe("ISO date"), description: z.string().optional() },
    async (args) =>
      audited(ctx, "clio_create_task", { matter: String(args.matter_id) }, () =>
        ctx.client.request("POST", "/tasks", {
          body: { data: { name: args.name, matter: { id: args.matter_id }, due_at: args.due_at, description: args.description } },
        }),
      ),
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/matters.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Extract the shared `audited` helper**

Move the `text` and `audited` helpers from `matters.ts` into a new `src/tools/audited.ts` exporting both, and import them in `matters.ts`. Re-run `npx vitest run test/matters.test.ts` to confirm still green. (Contacts and documents tasks consume this helper.)

`src/tools/audited.ts`:
```ts
import type { ServerContext } from "../context.js";

export const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

export async function audited<T>(
  ctx: ServerContext,
  tool: string,
  targets: Record<string, string | undefined>,
  run: () => Promise<T>,
) {
  try {
    const result = await run();
    await ctx.audit({ tool, targets, status: "ok" });
    return text(result);
  } catch (err) {
    await ctx.audit({ tool, targets, status: "error", error: (err as Error).message });
    throw err;
  }
}
```

- [ ] **Step 6: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: matter tools (find/get/create/update/note/task)"
```

---

## Task 12: Contact tools

**Files:**
- Create: `src/tools/contacts.ts`, `test/contacts.test.ts`

**Interfaces:**
- Consumes: `audited`, `text` from `src/tools/audited.ts`; `ServerContext`; `McpServer`.
- Produces: `function registerContactTools(server: McpServer, ctx: ServerContext): void` registering `clio_find_contacts`, `clio_get_contact`, `clio_create_contact`.

- [ ] **Step 1: Write the failing test**

`test/contacts.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerContactTools } from "../src/tools/contacts.js";
import { localGuard } from "../src/governance/seam.js";

function harness(client: any) {
  const server = new McpServer({ name: "t", version: "0" });
  const tools: Record<string, Function> = {};
  vi.spyOn(server, "tool").mockImplementation((n: any, _d: any, _s: any, h: any) => { tools[n] = h; return server as any; });
  registerContactTools(server, { client, seam: localGuard, audit: vi.fn().mockResolvedValue(undefined) } as any);
  return tools;
}

describe("contact tools", () => {
  it("finds contacts by query", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: [{ id: 2, name: "Henderson" }] }) };
    const tools = harness(client);
    const out = await tools["clio_find_contacts"]({ query: "Hend", limit: 5 });
    expect(client.request).toHaveBeenCalledWith("GET", "/contacts", expect.objectContaining({ query: expect.objectContaining({ query: "Hend" }) }));
    expect(out.content[0].text).toContain("Henderson");
  });

  it("creates a Person contact", async () => {
    const client = { request: vi.fn().mockResolvedValue({ data: { id: 11 } }) };
    const tools = harness(client);
    await tools["clio_create_contact"]({ type: "Person", first_name: "Ada", last_name: "Lovelace" });
    expect(client.request).toHaveBeenCalledWith("POST", "/contacts", expect.objectContaining({
      body: { data: { type: "Person", first_name: "Ada", last_name: "Lovelace", name: undefined } },
    }));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/contacts.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/tools/contacts.ts`**

```ts
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";

export function registerContactTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_find_contacts",
    "Search contacts (clients and parties) by name or free text.",
    { query: z.string().optional(), type: z.enum(["Person", "Company"]).optional(), limit: z.number().min(1).max(50).default(25) },
    async (args) =>
      audited(ctx, "clio_find_contacts", {}, () =>
        ctx.client.request("GET", "/contacts", {
          query: { query: args.query, type: args.type, limit: args.limit, fields: "id,name,type,primary_email_address" },
        }),
      ),
  );

  server.tool(
    "clio_get_contact",
    "Full detail for one contact.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_contact", { contact: String(args.id) }, () =>
        ctx.client.request("GET", `/contacts/${args.id}`, { query: { fields: "id,name,type,first_name,last_name,primary_email_address,primary_phone_number" } }),
      ),
  );

  server.tool(
    "clio_create_contact",
    "Create a client or party. Use type=Person with first/last name, or type=Company with name.",
    { type: z.enum(["Person", "Company"]), first_name: z.string().optional(), last_name: z.string().optional(), name: z.string().optional() },
    async (args) =>
      audited(ctx, "clio_create_contact", {}, () =>
        ctx.client.request("POST", "/contacts", {
          body: { data: { type: args.type, first_name: args.first_name, last_name: args.last_name, name: args.name } },
        }),
      ),
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/contacts.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: contact tools (find/get/create)"
```

---

## Task 13: OAuth login flow + CLI scaffold

**Files:**
- Modify: `src/auth/oauth.ts` (add login + exchange)
- Create: `src/cli.ts`, `test/oauth-login.test.ts`

**Interfaces:**
- Consumes: `ClioConfig`, `ClioHosts`, `hostsFor`, `loadConfig` (Task 2); `tokensFromResponse` (Task 7); `createTokenStore` (Task 4).
- Produces:
  - In `oauth.ts`: `async function exchangeCode(deps: { code: string; redirectUri: string; config: ClioConfig; hosts: ClioHosts; fetchFn: typeof fetch }): Promise<StoredTokens>`; `function buildAuthorizeUrl(deps: { config: ClioConfig; hosts: ClioHosts; redirectUri: string; state: string }): string`.
  - `src/cli.ts`: a `clio-mcp` entrypoint dispatching `serve` (Task 17) and `login [--manual]`. (`serve` may be a stub until Task 17.)

- [ ] **Step 1: Write the failing test for exchange + authorize URL**

`test/oauth-login.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { buildAuthorizeUrl, exchangeCode } from "../src/auth/oauth.js";

const config = { region: "us" as const, clientId: "cid", clientSecret: "sec" };
const hosts = {
  authorize: "https://app.clio.com/oauth/authorize",
  token: "https://app.clio.com/oauth/token",
  api: "https://app.clio.com/api/v4",
  approval: "https://app.clio.com/oauth/approval",
};

describe("oauth login helpers", () => {
  it("builds an authorize URL with required params", () => {
    const url = new URL(buildAuthorizeUrl({ config, hosts, redirectUri: "http://127.0.0.1:9991/callback", state: "s1" }));
    expect(url.origin + url.pathname).toBe("https://app.clio.com/oauth/authorize");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("cid");
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:9991/callback");
    expect(url.searchParams.get("state")).toBe("s1");
  });

  it("exchanges an auth code for tokens", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_in: 2592000 }), { status: 200 }),
    );
    const out = await exchangeCode({ code: "abc", redirectUri: "http://127.0.0.1:9991/callback", config, hosts, fetchFn });
    expect(out).toMatchObject({ accessToken: "at", refreshToken: "rt" });
    const [, init] = fetchFn.mock.calls[0];
    expect((init.body as URLSearchParams).get("grant_type")).toBe("authorization_code");
    expect((init.body as URLSearchParams).get("code")).toBe("abc");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/oauth-login.test.ts`
Expected: FAIL — `buildAuthorizeUrl`/`exchangeCode` not exported.

- [ ] **Step 3: Add `buildAuthorizeUrl` and `exchangeCode` to `src/auth/oauth.ts`**

Append to `src/auth/oauth.ts`:
```ts
export function buildAuthorizeUrl(deps: {
  config: ClioConfig;
  hosts: ClioHosts;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(deps.hosts.authorize);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", deps.config.clientId);
  url.searchParams.set("redirect_uri", deps.redirectUri);
  url.searchParams.set("state", deps.state);
  return url.toString();
}

export async function exchangeCode(deps: {
  code: string;
  redirectUri: string;
  config: ClioConfig;
  hosts: ClioHosts;
  fetchFn: typeof fetch;
}): Promise<StoredTokens> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: deps.code,
    redirect_uri: deps.redirectUri,
    client_id: deps.config.clientId,
    client_secret: deps.config.clientSecret,
  });
  const resp = await deps.fetchFn(deps.hosts.token, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!resp.ok) throw new ClioError("auth-expired", `Authorization code exchange failed (HTTP ${resp.status}).`, resp.status);
  return tokensFromResponse((await resp.json()) as { access_token: string; refresh_token: string; expires_in: number });
}
```

Ensure the existing imports at the top of `oauth.ts` already include `ClioConfig`, `ClioHosts` (from Task 7); add them if missing.

- [ ] **Step 4: Implement the interactive login driver in `src/auth/oauth.ts`**

Append:
```ts
import http from "node:http";
import crypto from "node:crypto";
import readline from "node:readline/promises";
import { hostsFor, loadConfig } from "../config.js";
import { createTokenStore } from "./token-store.js";

// Loopback login: spin up a throwaway listener, open the browser, capture ?code.
export async function runLoopbackLogin(openBrowser: (url: string) => void): Promise<StoredTokens> {
  const config = await loadConfig();
  const hosts = hostsFor(config.region);
  const port = 9991;
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const state = crypto.randomBytes(8).toString("hex");

  const code = await new Promise<string>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", redirectUri);
      if (url.pathname !== "/callback") { res.writeHead(404).end(); return; }
      const got = url.searchParams.get("code");
      const gotState = url.searchParams.get("state");
      res.writeHead(200, { "Content-Type": "text/html" }).end("<h2>Clio MCP authorized. You can close this tab.</h2>");
      server.close();
      if (!got || gotState !== state) reject(new Error("OAuth callback missing code or state mismatch."));
      else resolve(got);
    });
    server.listen(port, "127.0.0.1", () => openBrowser(buildAuthorizeUrl({ config, hosts, redirectUri, state })));
    server.on("error", reject);
  });

  const tokens = await exchangeCode({ code, redirectUri, config, hosts, fetchFn: fetch });
  await createTokenStore().save(tokens);
  return tokens;
}

// Manual login: print the URL, user pastes the code (Clio oauth/approval redirect).
export async function runManualLogin(): Promise<StoredTokens> {
  const config = await loadConfig();
  const hosts = hostsFor(config.region);
  const redirectUri = hosts.approval; // Clio shows the code on this page
  const state = crypto.randomBytes(8).toString("hex");
  process.stderr.write(`Open this URL, authorize, and paste the code:\n${buildAuthorizeUrl({ config, hosts, redirectUri, state })}\n`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const code = (await rl.question("Paste code: ")).trim();
  rl.close();
  const tokens = await exchangeCode({ code, redirectUri, config, hosts, fetchFn: fetch });
  await createTokenStore().save(tokens);
  return tokens;
}
```

- [ ] **Step 5: Implement `src/cli.ts` (login wired; serve stubbed)**

```ts
#!/usr/bin/env node
import { runLoopbackLogin, runManualLogin } from "./auth/oauth.js";

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "login") {
    const manual = rest.includes("--manual");
    const tokens = manual ? await runManualLogin() : await runLoopbackLogin((url) => {
      // Lazy import keeps `open` optional; fall back to printing the URL.
      import("node:child_process").then(({ spawn }) => spawn("open", [url], { stdio: "ignore", detached: true }).unref()).catch(() => {
        process.stderr.write(`Open this URL to authorize:\n${url}\n`);
      });
    });
    process.stderr.write(tokens ? "Login successful. Tokens stored.\n" : "Login failed.\n");
    return;
  }
  if (cmd === "serve") {
    const { serve } = await import("./server.js");
    await serve();
    return;
  }
  process.stderr.write("Usage: clio-mcp <serve|login [--manual]>\n");
  process.exit(1);
}

main().catch((err) => { process.stderr.write(`${(err as Error).message}\n`); process.exit(1); });
```

(`./server.js` is created in Task 17; until then `serve` will fail to import, which is expected.)

- [ ] **Step 6: Run the login test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/oauth-login.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 7: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: OAuth login (loopback + manual) and CLI scaffold"
```

---

## Task 14: Document read tools (browse/get/download/create_folder)

**Files:**
- Create: `src/tools/documents.ts`, `test/documents.test.ts`

**Interfaces:**
- Consumes: `audited`, `text` (Task 11); `ServerContext`; `homePath`/`ensureHome` (Task 1); `ClioClient.request` and `ClioClient.rawFetch` (Task 7).
- Produces: `function registerDocumentReadTools(server: McpServer, ctx: ServerContext): void` registering `clio_browse`, `clio_get_document`, `clio_download_document`, `clio_create_folder`. `clio_download_document` streams content into `~/.clio-mcp/downloads/` and returns the path (plus inline content for text/markdown).

- [ ] **Step 1: Write the failing test**

`test/documents.test.ts`:
```ts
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
    };
    const tools = harness(client);
    const out = await tools["clio_download_document"]({ id: 9 });
    expect(out.content[0].text).toContain(`${HOME}/downloads/`);
    expect(out.content[0].text).toContain("hello world"); // inline for text/*
    const saved = await fs.readFile(`${HOME}/downloads/9-note.txt`, "utf8");
    expect(saved).toBe("hello world");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/documents.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/tools/documents.ts`**

```ts
import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import { Buffer } from "node:buffer";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited, text } from "./audited.js";
import { homePath, ensureHome } from "../paths.js";

interface DocResp {
  data: { id: number; name: string; content_type?: string; latest_document_version?: { id: number } };
}

export function registerDocumentReadTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_browse",
    "List folders and documents under a matter (or a parent folder).",
    { matter_id: z.number().optional(), parent_folder_id: z.number().optional(), limit: z.number().min(1).max(50).default(50) },
    async (args) =>
      audited(ctx, "clio_browse", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("GET", "/documents", {
          query: {
            "filter[matter_id]": args.matter_id,
            "filter[parent_id]": args.parent_folder_id,
            limit: args.limit,
            fields: "id,name,content_type,parent{id,name},updated_at",
          },
        }),
      ),
  );

  server.tool(
    "clio_get_document",
    "Document metadata plus version history.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_get_document", { document: String(args.id) }, () =>
        ctx.client.request("GET", `/documents/${args.id}`, {
          query: { fields: "id,name,content_type,matter{id,display_number},document_versions{id,version_number,created_at},latest_document_version{id}" },
        }),
      ),
  );

  server.tool(
    "clio_download_document",
    "Download a document's content to the local sandbox and return its path. Text/markdown is also returned inline.",
    { id: z.number() },
    async (args) =>
      audited(ctx, "clio_download_document", { document: String(args.id) }, async () => {
        const meta = (await ctx.client.request("GET", `/documents/${args.id}`, {
          query: { fields: "id,name,content_type,latest_document_version{id}" },
        })) as DocResp;
        const resp = await ctx.client.rawFetch(`${ctx.client["hosts"].api}/documents/${args.id}/download`, {
          method: "GET",
          headers: { Authorization: `Bearer ${(await ctx.client["store"].load())!.accessToken}` },
          redirect: "follow",
        });
        const bytes = Buffer.from(await resp.arrayBuffer());
        await ensureHome();
        const safeName = meta.data.name.replace(/[^\w.\-]+/g, "_");
        const dest = homePath("downloads", `${meta.data.id}-${safeName}`);
        await fs.writeFile(dest, bytes, { mode: 0o600 });
        const isText = (meta.data.content_type ?? "").startsWith("text/") || /\.(txt|md|markdown)$/i.test(meta.data.name);
        return { path: dest, name: meta.data.name, bytes: bytes.length, content: isText ? bytes.toString("utf8") : undefined };
      }),
  );

  server.tool(
    "clio_create_folder",
    "Create a folder under a matter or parent folder.",
    { name: z.string(), matter_id: z.number().optional(), parent_folder_id: z.number().optional() },
    async (args) =>
      audited(ctx, "clio_create_folder", { matter: args.matter_id ? String(args.matter_id) : undefined }, () =>
        ctx.client.request("POST", "/folders", {
          body: {
            data: {
              name: args.name,
              ...(args.parent_folder_id ? { parent: { id: args.parent_folder_id, type: "Folder" } } : {}),
              ...(args.matter_id ? { matter: { id: args.matter_id } } : {}),
            },
          },
        }),
      ),
  );
}
```

Note: `ctx.client["hosts"]` and `ctx.client["store"]` reach private fields for the download helper. To keep this clean, add two public accessors to `ClioClient` in `src/clio/client.ts`: `get apiBase(): string { return this.hosts.api; }` and `async accessToken(): Promise<string> { const t = await this.store.load(); if (!t) throw new ClioError("auth-expired", "No stored tokens."); return t.accessToken; }`. Then use `ctx.client.apiBase` and `await ctx.client.accessToken()` instead of the bracket access. Update the test's fake client to include `apiBase: \`${HOME}\`` and `accessToken: vi.fn().mockResolvedValue("at")` accordingly.

- [ ] **Step 4: Add the accessors to `ClioClient` and adjust the test fake**

In `src/clio/client.ts`, add inside the class:
```ts
  get apiBase(): string { return this.hosts.api; }
  async accessToken(): Promise<string> {
    const t = await this.store.load();
    if (!t) throw new ClioError("auth-expired", "No stored Clio tokens — run `clio-mcp login`.");
    return t.accessToken;
  }
```
Then in `documents.ts` replace `ctx.client["hosts"].api` with `ctx.client.apiBase` and `(await ctx.client["store"].load())!.accessToken` with `await ctx.client.accessToken()`. In the test fake client add: `apiBase: "https://app.clio.com/api/v4"`, `accessToken: vi.fn().mockResolvedValue("at")`.

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/documents.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: document read tools (browse/get/download/create_folder)"
```

---

## Task 15: Upload tool (3-step S3 state machine)

**Files:**
- Create: `src/clio/upload.ts`, `src/tools/upload.ts`, `test/upload.test.ts`

**Interfaces:**
- Consumes: `ClioClient` (`request`, `rawFetch`, `apiBase`, `accessToken`) (Task 7/14); `ClioError` (Task 5); `audited` (Task 11); `ServerContext`.
- Produces:
  - In `src/clio/upload.ts`: `async function uploadDocument(client: ClioClient, params: { name: string; bytes: Buffer; matterId?: number; parentFolderId?: number; contentType?: string }): Promise<{ documentId: number; name: string }>` — runs create-metadata → PUT-to-S3 → PATCH-finalize. On step 2/3 failure throws a `ClioError("partial-upload", …)` whose message includes the orphaned document id.
  - In `src/tools/upload.ts`: `function registerUploadTool(server, ctx)` registering `clio_upload_document` (reads a local file path, calls `uploadDocument`).

- [ ] **Step 1: Write the failing test for the state machine**

`test/upload.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { Buffer } from "node:buffer";
import { uploadDocument } from "../src/clio/upload.js";

function fakeClient(overrides: any = {}) {
  return {
    apiBase: "https://app.clio.com/api/v4",
    accessToken: vi.fn().mockResolvedValue("at"),
    request: vi.fn(),
    rawFetch: vi.fn(),
    ...overrides,
  };
}

describe("uploadDocument", () => {
  it("runs create -> PUT -> PATCH and returns the document id", async () => {
    const client = fakeClient();
    client.request
      .mockResolvedValueOnce({ data: { id: 42, latest_document_version: { put_url: "https://s3/put", put_headers: [{ name: "x-amz-acl", value: "private" }] } } }) // create
      .mockResolvedValueOnce({ data: { id: 42, name: "brief.pdf" } }); // PATCH finalize
    client.rawFetch.mockResolvedValueOnce(new Response("", { status: 200 })); // S3 PUT
    const out = await uploadDocument(client as any, { name: "brief.pdf", bytes: Buffer.from("PDFDATA"), matterId: 5 });
    expect(out).toEqual({ documentId: 42, name: "brief.pdf" });
    expect(client.request).toHaveBeenNthCalledWith(1, "POST", "/documents", expect.any(Object));
    expect(client.rawFetch).toHaveBeenCalledWith("https://s3/put", expect.objectContaining({ method: "PUT" }));
    expect(client.request).toHaveBeenNthCalledWith(2, "PATCH", "/documents/42", expect.objectContaining({
      body: { data: { fully_uploaded: true } },
    }));
  });

  it("throws partial-upload with the orphan id when the S3 PUT fails", async () => {
    const client = fakeClient();
    client.request.mockResolvedValueOnce({ data: { id: 99, latest_document_version: { put_url: "https://s3/put", put_headers: [] } } });
    client.rawFetch.mockResolvedValueOnce(new Response("denied", { status: 403 }));
    await expect(uploadDocument(client as any, { name: "x.pdf", bytes: Buffer.from("x") }))
      .rejects.toMatchObject({ kind: "partial-upload", message: expect.stringContaining("99") });
    expect(client.request).toHaveBeenCalledTimes(1); // never finalized
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/upload.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/clio/upload.ts`**

```ts
import type { Buffer } from "node:buffer";
import { ClioError } from "./errors.js";
import type { ClioClient } from "./client.js";

interface CreateDocResp {
  data: {
    id: number;
    latest_document_version?: { put_url?: string; put_headers?: Array<{ name: string; value: string }> };
  };
}

export async function uploadDocument(
  client: ClioClient,
  params: { name: string; bytes: Buffer; matterId?: number; parentFolderId?: number; contentType?: string },
): Promise<{ documentId: number; name: string }> {
  // Step 1: create metadata, get presigned S3 put_url + headers.
  const created = (await client.request("POST", "/documents", {
    query: { fields: "id,latest_document_version{put_url,put_headers}" },
    body: {
      data: {
        name: params.name,
        ...(params.matterId ? { matter: { id: params.matterId } } : {}),
        ...(params.parentFolderId ? { parent: { id: params.parentFolderId, type: "Folder" } } : {}),
        document: { uploaded: false },
      },
    },
  })) as CreateDocResp;

  const docId = created.data.id;
  const version = created.data.latest_document_version;
  if (!version?.put_url) {
    throw new ClioError("partial-upload", `Clio did not return an upload URL for document ${docId}. Orphaned draft id=${docId}.`);
  }

  // Step 2: PUT bytes straight to S3 with the exact headers Clio specified.
  const headers: Record<string, string> = { "Content-Type": params.contentType ?? "application/octet-stream" };
  for (const h of version.put_headers ?? []) headers[h.name] = h.value;
  const putResp = await client.rawFetch(version.put_url, { method: "PUT", headers, body: params.bytes });
  if (!putResp.ok) {
    throw new ClioError("partial-upload", `Upload to storage failed (HTTP ${putResp.status}). Orphaned draft id=${docId} — retry or delete it.`);
  }

  // Step 3: finalize.
  try {
    await client.request("PATCH", `/documents/${docId}`, { body: { data: { fully_uploaded: true } } });
  } catch (err) {
    throw new ClioError("partial-upload", `Finalize failed for document ${docId}: ${(err as Error).message}. Orphaned draft id=${docId}.`);
  }
  return { documentId: docId, name: params.name };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/upload.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Implement `src/tools/upload.ts`**

```ts
import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { audited } from "./audited.js";
import { uploadDocument } from "../clio/upload.js";

export function registerUploadTool(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_upload_document",
    "Upload a local file as a new document under a matter or folder. Handles Clio's multi-step storage upload atomically.",
    {
      file_path: z.string().describe("Absolute path to the local file to upload"),
      name: z.string().optional().describe("Document name in Clio; defaults to the file's basename"),
      matter_id: z.number().optional(),
      parent_folder_id: z.number().optional(),
      content_type: z.string().optional(),
    },
    async (args) =>
      audited(ctx, "clio_upload_document", { matter: args.matter_id ? String(args.matter_id) : undefined }, async () => {
        const bytes = await fs.readFile(args.file_path);
        return uploadDocument(ctx.client, {
          name: args.name ?? path.basename(args.file_path),
          bytes,
          matterId: args.matter_id,
          parentFolderId: args.parent_folder_id,
          contentType: args.content_type,
        });
      }),
  );
}
```

- [ ] **Step 6: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: atomic 3-step document upload + clio_upload_document tool"
```

---

## Task 16: Destructive tools (guarded)

**Files:**
- Create: `src/tools/destructive.ts`, `test/destructive.test.ts`

**Interfaces:**
- Consumes: `guardAction` (Task 9); `audited`/`text` (Task 11); `ServerContext`; `uploadDocument` (Task 15, for `update_document` new-version path).
- Produces: `function registerDestructiveTools(server: McpServer, ctx: ServerContext): void` registering `clio_update_document`, `clio_move_document`, `clio_delete_document`, `clio_delete_folder`. Each takes an optional `confirm_token`; without a valid token it returns the preview payload (status `preview` in audit), with one it executes (status `ok`).

- [ ] **Step 1: Write the failing test**

`test/destructive.test.ts`:
```ts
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
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/destructive.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/tools/destructive.ts`**

```ts
import { z } from "zod";
import fs from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { text } from "./audited.js";
import { guardAction } from "../governance/guard-action.js";
import { uploadDocument } from "../clio/upload.js";

// Shared guarded-execution wrapper for destructive tools.
async function guarded(
  ctx: ServerContext,
  tool: string,
  action: string,
  target: Record<string, unknown>,
  confirmToken: string | undefined,
  exec: () => Promise<unknown>,
) {
  const gate = await guardAction(ctx.seam, action, target, confirmToken);
  if (!gate.proceed) {
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "preview" });
    return text(gate.preview);
  }
  try {
    const result = await exec();
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "ok" });
    return text(result);
  } catch (err) {
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "error", error: (err as Error).message });
    throw err;
  }
}

function stringifyTargets(target: Record<string, unknown>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(target)) out[k] = v === undefined ? undefined : String(v);
  return out;
}

export function registerDestructiveTools(server: McpServer, ctx: ServerContext): void {
  server.tool(
    "clio_delete_document",
    "Delete a document. Destructive: first call returns a preview + confirm_token; call again with the token to execute.",
    { id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_delete_document", "delete_document", { document: args.id }, args.confirm_token, async () => {
        await ctx.client.request("DELETE", `/documents/${args.id}`);
        return { deleted: true, id: args.id };
      }),
  );

  server.tool(
    "clio_delete_folder",
    "Delete a folder. Destructive: first call returns a preview + confirm_token; call again with the token to execute.",
    { id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_delete_folder", "delete_folder", { folder: args.id }, args.confirm_token, async () => {
        await ctx.client.request("DELETE", `/folders/${args.id}`);
        return { deleted: true, id: args.id };
      }),
  );

  server.tool(
    "clio_move_document",
    "Move a document to a different folder. Destructive: requires confirm_token on the second call.",
    { id: z.number(), parent_folder_id: z.number(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(ctx, "clio_move_document", "move_document", { document: args.id, to_folder: args.parent_folder_id }, args.confirm_token, () =>
        ctx.client.request("PATCH", `/documents/${args.id}`, { body: { data: { parent: { id: args.parent_folder_id, type: "Folder" } } } }),
      ),
  );

  server.tool(
    "clio_update_document",
    "Rename a document, or upload a new version (overwrite). Destructive: requires confirm_token on the second call.",
    { id: z.number(), name: z.string().optional(), new_version_path: z.string().optional(), confirm_token: z.string().optional() },
    async (args) =>
      guarded(
        ctx,
        "clio_update_document",
        "update_document",
        { document: args.id, ...(args.name ? { rename_to: args.name } : {}), ...(args.new_version_path ? { new_version: args.new_version_path } : {}) },
        args.confirm_token,
        async () => {
          if (args.new_version_path) {
            const bytes = await fs.readFile(args.new_version_path);
            // New version: re-run the upload state machine targeting the existing document name.
            await uploadDocument(ctx.client, { name: args.name ?? path.basename(args.new_version_path), bytes });
          }
          if (args.name) {
            await ctx.client.request("PATCH", `/documents/${args.id}`, { body: { data: { name: args.name } } });
          }
          return { updated: true, id: args.id };
        },
      ),
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/destructive.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: guarded destructive tools (update/move/delete document, delete folder)"
```

---

## Task 17: MCP server bootstrap + tool registration

**Files:**
- Create: `src/tools/register.ts`, `src/server.ts`, `test/register.test.ts`

**Interfaces:**
- Consumes: all `register*Tools` functions (Tasks 11, 12, 14, 15, 16); `buildContext` (Task 10); `McpServer` + `StdioServerTransport` from the SDK.
- Produces:
  - `function registerAllTools(server: McpServer, ctx: ServerContext): void`
  - `async function serve(): Promise<void>` in `src/server.ts` — builds context, registers tools, connects stdio transport. Logs only to stderr.

- [ ] **Step 1: Write the failing test (all tools register)**

`test/register.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerAllTools } from "../src/tools/register.js";
import { localGuard } from "../src/governance/seam.js";

describe("registerAllTools", () => {
  it("registers the full Phase 1 tool surface", () => {
    const server = new McpServer({ name: "t", version: "0" });
    const names: string[] = [];
    vi.spyOn(server, "tool").mockImplementation((n: any) => { names.push(n); return server as any; });
    registerAllTools(server, { client: {} as any, seam: localGuard, audit: vi.fn() } as any);
    expect(names).toEqual(expect.arrayContaining([
      "clio_find_matters", "clio_get_matter", "clio_create_matter", "clio_update_matter", "clio_add_matter_note", "clio_create_task",
      "clio_find_contacts", "clio_get_contact", "clio_create_contact",
      "clio_browse", "clio_get_document", "clio_download_document", "clio_create_folder",
      "clio_upload_document",
      "clio_update_document", "clio_move_document", "clio_delete_document", "clio_delete_folder",
    ]));
    expect(names.length).toBe(18);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/register.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/tools/register.ts`**

```ts
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerContext } from "../context.js";
import { registerMatterTools } from "./matters.js";
import { registerContactTools } from "./contacts.js";
import { registerDocumentReadTools } from "./documents.js";
import { registerUploadTool } from "./upload.js";
import { registerDestructiveTools } from "./destructive.js";

export function registerAllTools(server: McpServer, ctx: ServerContext): void {
  registerMatterTools(server, ctx);
  registerContactTools(server, ctx);
  registerDocumentReadTools(server, ctx);
  registerUploadTool(server, ctx);
  registerDestructiveTools(server, ctx);
}
```

- [ ] **Step 4: Implement `src/server.ts`**

```ts
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildContext } from "./context.js";
import { registerAllTools } from "./tools/register.js";

export async function serve(): Promise<void> {
  const ctx = await buildContext();
  const server = new McpServer({ name: "clio-mcp", version: "0.1.0" });
  registerAllTools(server, ctx);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write("clio-mcp serving over stdio.\n");
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/register.test.ts`
Expected: PASS (1 test).

- [ ] **Step 6: Verify the whole suite and the TypeScript build**

Run: `cd ~/ClioMCP && npx vitest run && npx tsc --noEmit`
Expected: all test files PASS; `tsc` reports no errors.

- [ ] **Step 7: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "feat: register full tool surface + stdio server bootstrap"
```

---

## Task 18: Packaging, build, and docs

**Files:**
- Create: `README.md`
- Modify: `package.json` (confirm `bin` + `build`), `src/cli.ts` (already wired)

**Interfaces:**
- Consumes: everything. Produces a runnable `clio-mcp` bin and a documented Claude Desktop config.

- [ ] **Step 1: Build the distributable**

Run: `cd ~/ClioMCP && npm run build`
Expected: `dist/cli.js` and the rest of `dist/` exist, no `tsc` errors.

- [ ] **Step 2: Smoke-test the bin prints usage**

Run: `cd ~/ClioMCP && node dist/cli.js`
Expected: stderr prints `Usage: clio-mcp <serve|login [--manual]>` and exits non-zero.

- [ ] **Step 3: Write `README.md`**

````markdown
# clio-mcp

A standalone, firm-controlled MCP server that drives Clio matters and documents from Claude Desktop.

## Setup

1. Register **one** OAuth app in your firm's Clio developer account (US region). Note the client key and secret. Set the redirect URI to `http://127.0.0.1:9991/callback` (loopback login) — and additionally Clio's `oauth/approval` page if you use `--manual`.
2. Create `~/.clio-mcp/config.json`:
   ```json
   { "region": "us", "clientId": "<clio app key>", "clientSecret": "<clio app secret>" }
   ```
3. Install and build:
   ```bash
   npm install && npm run build
   ```
4. Authorize as yourself:
   ```bash
   node dist/cli.js login          # opens a browser (loopback)
   # or, on a locked-down machine:
   node dist/cli.js login --manual # paste the code from Clio's approval page
   ```

## Claude Desktop config

Add to `claude_desktop_config.json`:
```json
{
  "mcpServers": {
    "clio": {
      "command": "node",
      "args": ["/absolute/path/to/ClioMCP/dist/cli.js", "serve"]
    }
  }
}
```

## What it can do (Phase 1)

Matters: find, get, create, update (incl. close), add note, create task. Contacts: find, get, create. Documents: browse, get, download, upload, create folder. Destructive ops (rename/new-version, move, delete document, delete folder) require a two-step confirmation.

## Controls

- Per-user OAuth; refresh token encrypted at rest (OS keychain or AES-256-GCM file).
- Every tool call is recorded in `~/.clio-mcp/audit.log` (JSONL) — never tokens or document contents.
- Destructive actions return a preview + `confirm_token` first and only execute when the token is echoed back.
- Rate-limit aware (serialized queue honoring Clio's headers).

## Phase 2 (Delegant)

The governance seam (`src/governance/seam.ts`) is the swap point: replace `localGuard` with a `delegant` implementation to get firm-wide policy, human approval gates, and tamper-evident central audit — no tool rewrites.
````

- [ ] **Step 4: Final full verification**

Run: `cd ~/ClioMCP && npx vitest run && npx tsc --noEmit && npm run build`
Expected: all tests PASS, no type errors, `dist/` builds.

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add -A && git commit -m "docs: README + packaging; Phase 1 complete"
```

---

## Self-Review notes (coverage map spec → tasks)

- §4 five-layer architecture + governance seam → Tasks 7 (client), 9 (seam), 10 (wiring), 17 (server).
- §5 auth/token lifecycle (OAuth app, loopback + manual login, keychain/AES fallback, refresh-on-401, region switch) → Tasks 2, 3, 4, 7, 13.
- §6 full Phase-1 tool surface (18 tools) → Tasks 11, 12, 14, 15, 16, verified in 17.
- §7 3-step S3 upload as one atomic tool with partial-upload reporting → Task 15.
- §8 rate-limit queue, local audit log, two-step destructive guard, structured error mapping → Tasks 6, 8, 9, 5.
- §9 security posture (encrypted secrets, audit without content, reversibility) → Tasks 3, 4, 8.
- §10 Phase-2 seam left swappable (`localGuard` → `delegant`) → Tasks 9, 18 (README).
- §11 unit + (fixture-style) contract tests, npm bin packaging → every task's tests + Task 18.

Deferred per spec (Phase 3, intentionally **not** in this plan): billing/time entries, calendar, document text-extraction/full-text search, bulk operations.
```
