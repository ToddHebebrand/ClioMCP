# Clio MCP — MCPB Packaging + Auto-OAuth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship clio-mcp as a one-click `.mcpb` Desktop Extension that authenticates to Clio automatically on first use (browser opens, user approves, request completes) — no clone/build/config-edit/CLI-login.

**Architecture:** Three additive pieces on the existing stdio server: (1) `loadConfig()` reads `CLIO_*` env first (file fallback) so MCPB `user_config` can inject keys; (2) auto-OAuth — a reusable `startInteractiveLogin` (loopback listener that survives the wait) behind a single-flight `ensureAuthenticated` + `runWithAuth` wrapper woven into the `audited`/`guarded` tool wrappers; (3) an `mcpb` manifest + pack build. No existing tool behavior changes.

**Tech Stack:** Node ≥20, TypeScript (ESM/NodeNext), `@modelcontextprotocol/sdk` 1.29, `zod`, `vitest`, the `mcpb` CLI.

## Global Constraints

- ESM + NodeNext: `.js` import extensions on `.ts` sources are CORRECT — never remove them.
- Transport is stdio: all diagnostics to `process.stderr`, never `process.stdout`. Tokens never logged.
- Loopback redirect is exactly `http://127.0.0.1:9991/callback` (registered Clio redirect URI). Default port `9991`.
- Auto-auth wait window default: **55000 ms**.
- Env var names (exact): `CLIO_REGION`, `CLIO_CLIENT_ID`, `CLIO_CLIENT_SECRET`.
- Friendly auth-pending message (exact): `"I've opened Clio in your browser to connect your account. Approve access, then ask me again."`
- Network, clock, browser-open, and the login session are dependency-injected; tests never bind real sockets except the one explicit login-session integration test, and never open a real browser or wait real seconds.
- Audit status stays the existing enum `"ok" | "error" | "preview"` — auth-pending is recorded as `status:"error", error:"auth-pending"` (no schema change).
- Run `npx tsc --noEmit` clean and the full `npx vitest run` green at the end of every task that changes code.

---

## Task 1: Config from environment

**Files:**
- Modify: `src/config.ts` (`loadConfig`)
- Modify: `test/config.test.ts` (update two existing tests + add env tests)

**Interfaces:**
- Consumes: `homePath` from `src/paths.ts`; existing `Region`, `ClioConfig`.
- Produces: `loadConfig(): Promise<ClioConfig>` now resolves each field from env → file → (region default `"us"`); throws clear errors only when `clientId`/`clientSecret` are absent from BOTH sources, or region is unknown.

- [ ] **Step 1: Update + add the failing tests in `test/config.test.ts`**

Replace the existing `it("throws a clear error when config is missing", …)` and `it("throws when clientId/clientSecret are missing", …)` tests, and add env tests, so the `describe("config", …)` block contains these tests (keep the existing `hostsFor` test and the `loads a complete config file` test as-is):

```ts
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
```

Also ensure the `afterEach` deletes the env vars so tests don't bleed: add `delete process.env.CLIO_REGION; delete process.env.CLIO_CLIENT_ID; delete process.env.CLIO_CLIENT_SECRET;` to the existing `afterEach`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd ~/ClioMCP && npx vitest run test/config.test.ts`
Expected: FAIL — env-only test errors (current code throws "config.json not found"), unknown-region test fails (current code casts blindly).

- [ ] **Step 3: Rewrite `loadConfig` in `src/config.ts`**

Replace the current `loadConfig` (and add the region list constant near the top, after the `Region` type) with:

```ts
const REGIONS: readonly Region[] = ["us", "eu", "ca", "au"];
```

```ts
export async function loadConfig(): Promise<ClioConfig> {
  // File is best-effort: env alone must suffice (the MCPB path sets no file).
  let file: Partial<ClioConfig> = {};
  try {
    file = JSON.parse(await fs.readFile(homePath("config.json"), "utf8")) as Partial<ClioConfig>;
  } catch {
    /* no file — rely on env */
  }
  const region = (process.env.CLIO_REGION ?? file.region ?? "us") as Region;
  if (!REGIONS.includes(region)) {
    throw new Error(`Unknown Clio region "${region}" (expected one of ${REGIONS.join(", ")}).`);
  }
  const clientId = process.env.CLIO_CLIENT_ID ?? file.clientId;
  const clientSecret = process.env.CLIO_CLIENT_SECRET ?? file.clientSecret;
  if (!clientId) throw new Error("Missing Clio Client ID — set the CLIO_CLIENT_ID env var or clientId in ~/.clio-mcp/config.json.");
  if (!clientSecret) throw new Error("Missing Clio Client Secret — set the CLIO_CLIENT_SECRET env var or clientSecret in ~/.clio-mcp/config.json.");
  return { region, clientId, clientSecret };
}
```

(The error strings contain the literal substrings `clientId` and `clientSecret` and the region error contains `region`, matching the test regexes.)

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd ~/ClioMCP && npx vitest run test/config.test.ts`
Expected: PASS (all config tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add src/config.ts test/config.test.ts && git commit -m "feat(config): read CLIO_* env vars first, file fallback"
```

---

## Task 2: Cross-platform browser opener

**Files:**
- Create: `src/auth/open-browser.ts`, `test/open-browser.test.ts`
- Modify: `src/cli.ts` (use the new opener)

**Interfaces:**
- Consumes: `node:child_process` `spawn`.
- Produces: `openBrowser(url: string, deps?: { platform?: NodeJS.Platform; spawnFn?: typeof import("node:child_process").spawn }): void` — `darwin`→`open`, `win32`→`start` (shell), else→`xdg-open`; best-effort (never throws).

- [ ] **Step 1: Write the failing test**

`test/open-browser.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { openBrowser } from "../src/auth/open-browser.js";

function harness(platform: NodeJS.Platform) {
  const calls: Array<{ cmd: string; args: string[] }> = [];
  const spawnFn = vi.fn((cmd: string, args: string[]) => {
    calls.push({ cmd, args });
    return { unref() {} } as any;
  });
  openBrowser("https://app.clio.com/x", { platform, spawnFn: spawnFn as any });
  return calls[0];
}

describe("openBrowser", () => {
  it("uses `open` on macOS", () => {
    expect(harness("darwin")).toEqual({ cmd: "open", args: ["https://app.clio.com/x"] });
  });
  it("uses `xdg-open` on linux", () => {
    expect(harness("linux")).toEqual({ cmd: "xdg-open", args: ["https://app.clio.com/x"] });
  });
  it("uses `start` on windows", () => {
    expect(harness("win32").cmd).toBe("start");
  });
  it("never throws if spawn fails", () => {
    expect(() => openBrowser("https://x", { platform: "darwin", spawnFn: (() => { throw new Error("nope"); }) as any })).not.toThrow();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/open-browser.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/auth/open-browser.ts`**

```ts
import { spawn as nodeSpawn } from "node:child_process";

export interface OpenBrowserDeps {
  platform?: NodeJS.Platform;
  spawnFn?: typeof nodeSpawn;
}

export function openBrowser(url: string, deps: OpenBrowserDeps = {}): void {
  const platform = deps.platform ?? process.platform;
  const spawnFn = deps.spawnFn ?? nodeSpawn;
  const cmd = platform === "darwin" ? "open" : platform === "win32" ? "start" : "xdg-open";
  const args = [url];
  try {
    const child = spawnFn(cmd, args, { stdio: "ignore", detached: true, shell: platform === "win32" });
    child.unref();
  } catch {
    /* best-effort; the caller surfaces the URL to the user */
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/open-browser.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Use it in `src/cli.ts`**

In `src/cli.ts`, replace the inline `import("node:child_process")…spawn("open",…)` browser-open block in the `login` branch. The login branch becomes (Task 3 changes the `runLoopbackLogin` import; for now just swap the opener — leave the existing `runLoopbackLogin` import as-is from `./auth/oauth.js` so this task compiles):

```ts
  if (cmd === "login") {
    const manual = rest.includes("--manual");
    const tokens = manual
      ? await runManualLogin()
      : await runLoopbackLogin((url) => {
          openBrowser(url);
          process.stderr.write(`If your browser didn't open, visit:\n${url}\n`);
        });
    process.stderr.write(tokens ? "Login successful. Tokens stored.\n" : "Login failed.\n");
    return;
  }
```

Add at the top of `src/cli.ts`: `import { openBrowser } from "./auth/open-browser.js";`

- [ ] **Step 6: Verify build + suite**

Run: `cd ~/ClioMCP && npx tsc --noEmit && npx vitest run`
Expected: tsc clean; all tests pass.

- [ ] **Step 7: Commit**

```bash
cd ~/ClioMCP && git add src/auth/open-browser.ts test/open-browser.test.ts src/cli.ts && git commit -m "feat(auth): cross-platform browser opener; use it in CLI login"
```

---

## Task 3: Reusable login session (listener survives the wait)

**Files:**
- Create: `src/auth/login-session.ts`, `test/login-session.test.ts`
- Modify: `src/auth/oauth.ts` (remove `runLoopbackLogin` + now-unused `http` import)
- Modify: `src/cli.ts` (import `runLoopbackLogin` from login-session; pass deps)

**Interfaces:**
- Consumes: `buildAuthorizeUrl`, `exchangeCode` from `src/auth/oauth.ts`; `hostsFor`, `loadConfig` from `src/config.ts`; `createTokenStore`, `TokenStore` from `src/auth/token-store.ts`; `openBrowser` from `src/auth/open-browser.ts`.
- Produces:
  - `interface LoginSession { authorizeUrl: string; done: Promise<void> }`
  - `interface LoginSessionDeps { openBrowser?: (url: string) => void; loadConfig?: typeof loadConfig; fetchFn?: typeof fetch; store?: TokenStore; port?: number }`
  - `async function startInteractiveLogin(deps?: LoginSessionDeps): Promise<LoginSession>` — listener on `127.0.0.1:<port>` (default 9991), opens browser, resolves `done` after a valid `/callback` is captured, exchanged, and the token saved; an invalid/stray callback is ignored (keeps listening); a bind error rejects `done`.
  - `async function runLoopbackLogin(deps?: LoginSessionDeps): Promise<void>` — `await startInteractiveLogin(deps); await session.done`.

- [ ] **Step 1: Write the failing test**

`test/login-session.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { startInteractiveLogin } from "../src/auth/login-session.js";

const config = { region: "us" as const, clientId: "cid", clientSecret: "sec" };

function memStore() {
  let cur: any = null;
  return { get current() { return cur; }, async load() { return cur; }, async save(t: any) { cur = t; }, async clear() { cur = null; } };
}

describe("startInteractiveLogin", () => {
  it("captures the callback code, exchanges it, and stores the token", async () => {
    const store = memStore();
    let opened = "";
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_in: 100 }), { status: 200 }),
    );
    const session = await startInteractiveLogin({
      port: 19991, loadConfig: async () => config, fetchFn, store,
      openBrowser: (url) => { opened = url; },
    });
    // state is embedded in the authorize URL the "browser" was sent to
    const state = new URL(opened).searchParams.get("state");
    expect(session.authorizeUrl).toContain("/oauth/authorize");
    // simulate the browser redirect hitting the loopback listener
    const res = await fetch(`http://127.0.0.1:19991/callback?code=abc&state=${state}`);
    expect(res.status).toBe(200);
    await session.done;
    expect(store.current).toMatchObject({ accessToken: "at", refreshToken: "rt" });
  });

  it("ignores a stray callback with a bad state (keeps listening)", async () => {
    const store = memStore();
    let opened = "";
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_in: 100 }), { status: 200 }),
    );
    const session = await startInteractiveLogin({
      port: 19992, loadConfig: async () => config, fetchFn, store, openBrowser: (url) => { opened = url; },
    });
    const bad = await fetch(`http://127.0.0.1:19992/callback?code=abc&state=WRONG`);
    expect(bad.status).toBe(400);
    expect(store.current).toBeNull(); // not stored
    // a correct hit still works afterward
    const state = new URL(opened).searchParams.get("state");
    await fetch(`http://127.0.0.1:19992/callback?code=abc&state=${state}`);
    await session.done;
    expect(store.current).toMatchObject({ accessToken: "at" });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/login-session.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/auth/login-session.ts`**

```ts
import http from "node:http";
import crypto from "node:crypto";
import { hostsFor, loadConfig as defaultLoadConfig } from "../config.js";
import { buildAuthorizeUrl, exchangeCode } from "./oauth.js";
import { createTokenStore, type TokenStore } from "./token-store.js";
import { openBrowser as defaultOpenBrowser } from "./open-browser.js";

export interface LoginSession {
  authorizeUrl: string;
  done: Promise<void>;
}

export interface LoginSessionDeps {
  openBrowser?: (url: string) => void;
  loadConfig?: typeof defaultLoadConfig;
  fetchFn?: typeof fetch;
  store?: TokenStore;
  port?: number;
}

export async function startInteractiveLogin(deps: LoginSessionDeps = {}): Promise<LoginSession> {
  const load = deps.loadConfig ?? defaultLoadConfig;
  const open = deps.openBrowser ?? defaultOpenBrowser;
  const fetchFn = deps.fetchFn ?? fetch;
  const store = deps.store ?? createTokenStore();
  const port = deps.port ?? 9991;

  const config = await load();
  const hosts = hostsFor(config.region);
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const state = crypto.randomBytes(8).toString("hex");
  const authorizeUrl = buildAuthorizeUrl({ config, hosts, redirectUri, state });

  let resolveDone!: () => void;
  let rejectDone!: (e: unknown) => void;
  const done = new Promise<void>((res, rej) => { resolveDone = res; rejectDone = rej; });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", redirectUri);
    if (url.pathname !== "/callback") { res.writeHead(404).end(); return; }
    const code = url.searchParams.get("code");
    const gotState = url.searchParams.get("state");
    if (!code || gotState !== state) {
      // Stray/invalid hit — do NOT tear down; a later valid redirect can still complete login.
      res.writeHead(400, { "Content-Type": "text/html" }).end("<h2>Invalid callback. Keep this tab; retry from Claude.</h2>");
      return;
    }
    try {
      const tokens = await exchangeCode({ code, redirectUri, config, hosts, fetchFn });
      await store.save(tokens);
      res.writeHead(200, { "Content-Type": "text/html" }).end("<h2>Clio connected. You can close this tab.</h2>");
      server.close();
      resolveDone();
    } catch (e) {
      res.writeHead(500, { "Content-Type": "text/html" }).end("<h2>Connection failed. Try again from Claude.</h2>");
      server.close();
      rejectDone(e);
    }
  });

  await new Promise<void>((res, rej) => {
    server.once("error", rej);
    server.listen(port, "127.0.0.1", () => res());
  });
  open(authorizeUrl);
  return { authorizeUrl, done };
}

export async function runLoopbackLogin(deps: LoginSessionDeps = {}): Promise<void> {
  const session = await startInteractiveLogin(deps);
  await session.done;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/login-session.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Remove the old `runLoopbackLogin` from `src/auth/oauth.ts`**

Delete the entire `runLoopbackLogin` function (the block starting `// Loopback login:` through its closing brace) from `src/auth/oauth.ts`, and remove the now-unused `import http from "node:http";` line at the top. Leave `runManualLogin`, `buildAuthorizeUrl`, `exchangeCode`, `refreshTokens`, `tokensFromResponse`, and the `crypto`/`readline` imports intact (still used by `runManualLogin`).

- [ ] **Step 6: Point `src/cli.ts` at the new `runLoopbackLogin`**

In `src/cli.ts`: change the `runLoopbackLogin` import to come from `./auth/login-session.js` (keep `runManualLogin` from `./auth/oauth.js`), and update the login branch to pass deps instead of a positional callback:

```ts
import { runManualLogin } from "./auth/oauth.js";
import { runLoopbackLogin } from "./auth/login-session.js";
import { openBrowser } from "./auth/open-browser.js";
```
```ts
  if (cmd === "login") {
    const manual = rest.includes("--manual");
    try {
      if (manual) await runManualLogin();
      else await runLoopbackLogin({ openBrowser: (url) => { openBrowser(url); process.stderr.write(`If your browser didn't open, visit:\n${url}\n`); } });
      process.stderr.write("Login successful. Tokens stored.\n");
    } catch (e) {
      process.stderr.write(`Login failed: ${(e as Error).message}\n`);
      process.exit(1);
    }
    return;
  }
```

- [ ] **Step 7: Verify build + full suite**

Run: `cd ~/ClioMCP && npx tsc --noEmit && npx vitest run`
Expected: tsc clean; all tests pass (including `test/oauth-login.test.ts`, which only used `buildAuthorizeUrl`/`exchangeCode`).

- [ ] **Step 8: Commit**

```bash
cd ~/ClioMCP && git add src/auth/login-session.ts test/login-session.test.ts src/auth/oauth.ts src/cli.ts && git commit -m "feat(auth): reusable login session; CLI login uses it"
```

---

## Task 4: ensureAuthenticated + runWithAuth (single-flight, hybrid timeout)

**Files:**
- Create: `src/auth/ensure-auth.ts`, `test/ensure-auth.test.ts`

**Interfaces:**
- Consumes: `ClioError` from `src/clio/errors.ts`; `createTokenStore`, `TokenStore` from `src/auth/token-store.ts`; `startInteractiveLogin`, `LoginSession` from `src/auth/login-session.ts`.
- Produces:
  - `class AuthPendingError extends Error { authorizeUrl: string }`
  - `type AuthOutcome = { status: "authenticated" } | { status: "pending"; authorizeUrl: string }`
  - `interface EnsureAuthDeps { store?: TokenStore; startLogin?: typeof startInteractiveLogin; delay?: (ms: number) => Promise<void>; now?: () => number; timeoutMs?: number }`
  - `async function ensureAuthenticated(deps?: EnsureAuthDeps): Promise<AuthOutcome>`
  - `async function runWithAuth<T>(run: () => Promise<T>, deps?: EnsureAuthDeps): Promise<T>`
  - `function _resetSingleFlightForTests(): void`

- [ ] **Step 1: Write the failing test**

`test/ensure-auth.test.ts`:
```ts
import { describe, it, expect, vi, afterEach } from "vitest";
import { ensureAuthenticated, runWithAuth, AuthPendingError, _resetSingleFlightForTests } from "../src/auth/ensure-auth.js";
import { ClioError } from "../src/clio/errors.js";

afterEach(() => _resetSingleFlightForTests());

const tokenStore = (token: any) => ({ async load() { return token; }, async save() {}, async clear() {} });
const never = new Promise<void>(() => {});
const session = (done: Promise<void>, url = "https://authz") => async () => ({ authorizeUrl: url, done });

describe("ensureAuthenticated", () => {
  it("short-circuits when a non-expired token exists (no login)", async () => {
    const startLogin = vi.fn();
    const out = await ensureAuthenticated({ store: tokenStore({ accessToken: "a", refreshToken: "r", expiresAt: 2_000 }), now: () => 1_000, startLogin: startLogin as any });
    expect(out).toEqual({ status: "authenticated" });
    expect(startLogin).not.toHaveBeenCalled();
  });

  it("returns authenticated when login completes before the timeout", async () => {
    const out = await ensureAuthenticated({ store: tokenStore(null), startLogin: session(Promise.resolve()), delay: () => never });
    expect(out).toEqual({ status: "authenticated" });
  });

  it("returns pending (with url) when the timeout wins", async () => {
    const out = await ensureAuthenticated({ store: tokenStore(null), startLogin: session(never, "https://authz/x"), delay: () => Promise.resolve() });
    expect(out).toEqual({ status: "pending", authorizeUrl: "https://authz/x" });
  });

  it("single-flights concurrent calls into one login", async () => {
    const startLogin = vi.fn(session(never));
    await Promise.all([
      ensureAuthenticated({ store: tokenStore(null), startLogin: startLogin as any, delay: () => Promise.resolve() }),
      ensureAuthenticated({ store: tokenStore(null), startLogin: startLogin as any, delay: () => Promise.resolve() }),
    ]);
    expect(startLogin).toHaveBeenCalledTimes(1);
  });
});

describe("runWithAuth", () => {
  it("passes a successful run straight through", async () => {
    expect(await runWithAuth(async () => 42)).toBe(42);
  });
  it("rethrows non-auth errors unchanged", async () => {
    await expect(runWithAuth(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
  });
  it("on auth-expired, logs in then retries once", async () => {
    let calls = 0;
    const run = async () => { calls++; if (calls === 1) throw new ClioError("auth-expired", "x"); return "ok"; };
    const out = await runWithAuth(run, { store: tokenStore(null), startLogin: session(Promise.resolve()), delay: () => never });
    expect(out).toBe("ok");
    expect(calls).toBe(2);
  });
  it("throws AuthPendingError when login stays pending", async () => {
    const run = async () => { throw new ClioError("auth-expired", "x"); };
    await expect(runWithAuth(run, { store: tokenStore(null), startLogin: session(never, "https://authz/p"), delay: () => Promise.resolve() }))
      .rejects.toMatchObject({ name: "AuthPendingError", authorizeUrl: "https://authz/p" });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/ensure-auth.test.ts`
Expected: FAIL — cannot resolve module.

- [ ] **Step 3: Implement `src/auth/ensure-auth.ts`**

```ts
import { ClioError } from "../clio/errors.js";
import { createTokenStore, type TokenStore } from "./token-store.js";
import { startInteractiveLogin, type LoginSession } from "./login-session.js";

export class AuthPendingError extends Error {
  authorizeUrl: string;
  constructor(authorizeUrl: string) {
    super("auth-pending");
    this.name = "AuthPendingError";
    this.authorizeUrl = authorizeUrl;
  }
}

export type AuthOutcome = { status: "authenticated" } | { status: "pending"; authorizeUrl: string };

export interface EnsureAuthDeps {
  store?: TokenStore;
  startLogin?: typeof startInteractiveLogin;
  delay?: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
}

// Process-wide single login at a time (one browser, one listener).
let inFlight: Promise<LoginSession> | null = null;

export function _resetSingleFlightForTests(): void {
  inFlight = null;
}

export async function ensureAuthenticated(deps: EnsureAuthDeps = {}): Promise<AuthOutcome> {
  const store = deps.store ?? createTokenStore();
  const startLogin = deps.startLogin ?? startInteractiveLogin;
  const delay = deps.delay ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? 55_000;

  const existing = await store.load();
  if (existing && existing.expiresAt > now()) return { status: "authenticated" };

  if (!inFlight) {
    const p = startLogin();
    inFlight = p;
    // Clear the single-flight slot once the whole login settles (start failure, or done resolves/rejects).
    p.then(
      (session) => { void session.done.then(clearIf(p), clearIf(p)); },
      clearIf(p),
    );
  }
  const pending = inFlight;

  let session: LoginSession;
  try {
    session = await pending;
  } catch {
    return { status: "pending", authorizeUrl: "" }; // login could not start (e.g. port bind / headless)
  }

  const outcome = await Promise.race([
    session.done.then(() => "done" as const, () => "failed" as const),
    delay(timeoutMs).then(() => "timeout" as const),
  ]);
  return outcome === "done" ? { status: "authenticated" } : { status: "pending", authorizeUrl: session.authorizeUrl };
}

function clearIf(p: Promise<LoginSession>) {
  return () => { if (inFlight === p) inFlight = null; };
}

export async function runWithAuth<T>(run: () => Promise<T>, deps?: EnsureAuthDeps): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!(err instanceof ClioError) || err.kind !== "auth-expired") throw err;
    const outcome = await ensureAuthenticated(deps);
    if (outcome.status === "authenticated") return await run(); // seamless retry, once
    throw new AuthPendingError(outcome.authorizeUrl);
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd ~/ClioMCP && npx vitest run test/ensure-auth.test.ts`
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
cd ~/ClioMCP && git add src/auth/ensure-auth.ts test/ensure-auth.test.ts && git commit -m "feat(auth): ensureAuthenticated single-flight + runWithAuth retry"
```

---

## Task 5: Weave auto-auth into the tool wrappers

**Files:**
- Modify: `src/tools/audited.ts` (wrap `run` in `runWithAuth`; render `AuthPendingError`)
- Modify: `src/tools/destructive.ts` (`guarded`: wrap `exec` in `runWithAuth`; render `AuthPendingError`)
- Create: `test/auth-pending-render.test.ts`

**Interfaces:**
- Consumes: `runWithAuth`, `AuthPendingError` from `src/auth/ensure-auth.ts`.
- Produces: `audited` and `guarded` now return a normal `needs_auth` text result (not a thrown error) when an operation surfaces `AuthPendingError`. New exports from `audited.ts`: `AUTH_PENDING_MESSAGE`, `authPendingResult(authorizeUrl: string)`.

- [ ] **Step 1: Write the failing test**

`test/auth-pending-render.test.ts`:
```ts
import { describe, it, expect, vi } from "vitest";
import { audited } from "../src/tools/audited.js";
import { AuthPendingError } from "../src/auth/ensure-auth.js";

describe("audited + AuthPendingError", () => {
  it("renders a needs_auth result and audits auth-pending (no rethrow)", async () => {
    const audit = vi.fn().mockResolvedValue(undefined);
    const ctx = { audit } as any;
    const out = await audited(ctx, "clio_find_matters", {}, async () => { throw new AuthPendingError("https://authz/go"); });
    const payload = JSON.parse(out.content[0].text);
    expect(payload.needs_auth).toBe(true);
    expect(payload.authorize_url).toBe("https://authz/go");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ tool: "clio_find_matters", status: "error", error: "auth-pending" }));
  });

  it("still audits + rethrows ordinary errors", async () => {
    const audit = vi.fn().mockResolvedValue(undefined);
    await expect(audited({ audit } as any, "clio_get_matter", { matter: "5" }, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ status: "error", error: "boom" }));
  });
});
```

Note: a `run` that throws `AuthPendingError` directly passes through `runWithAuth` untouched (it only intercepts `ClioError("auth-expired")`), so this test exercises the wrapper's rendering without any real login. The auth-expired→login→pending path itself is covered in Task 4.

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd ~/ClioMCP && npx vitest run test/auth-pending-render.test.ts`
Expected: FAIL — `audited` currently rethrows `AuthPendingError` instead of rendering it.

- [ ] **Step 3: Update `src/tools/audited.ts`**

Replace the file with:

```ts
import type { ServerContext } from "../context.js";
import { runWithAuth, AuthPendingError } from "../auth/ensure-auth.js";

export const text = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });

export const AUTH_PENDING_MESSAGE =
  "I've opened Clio in your browser to connect your account. Approve access, then ask me again.";

export function authPendingResult(authorizeUrl: string) {
  return text({ needs_auth: true, message: AUTH_PENDING_MESSAGE, authorize_url: authorizeUrl });
}

export async function audited<T>(
  ctx: ServerContext,
  tool: string,
  targets: Record<string, string | undefined>,
  run: () => Promise<T>,
) {
  try {
    const result = await runWithAuth(run);
    await ctx.audit({ tool, targets, status: "ok" });
    return text(result);
  } catch (err) {
    if (err instanceof AuthPendingError) {
      await ctx.audit({ tool, targets, status: "error", error: "auth-pending" });
      return authPendingResult(err.authorizeUrl);
    }
    await ctx.audit({ tool, targets, status: "error", error: (err as Error).message });
    throw err;
  }
}
```

- [ ] **Step 4: Update `guarded` in `src/tools/destructive.ts`**

At the top of `src/tools/destructive.ts`, add imports:
```ts
import { authPendingResult } from "./audited.js";
import { runWithAuth, AuthPendingError } from "../auth/ensure-auth.js";
```
(`text` is already imported from `./audited.js`.) Then change the execute block of `guarded` (the `try { const result = await exec(); … }` portion) to:

```ts
  try {
    const result = await runWithAuth(exec);
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "ok" });
    return text(result);
  } catch (err) {
    if (err instanceof AuthPendingError) {
      await ctx.audit({ tool, targets: stringifyTargets(target), status: "error", error: "auth-pending" });
      return authPendingResult(err.authorizeUrl);
    }
    await ctx.audit({ tool, targets: stringifyTargets(target), status: "error", error: (err as Error).message });
    throw err;
  }
```

(The confirm-token gate above this block is unchanged — auth only triggers once a guarded action actually executes and the Clio call reports `auth-expired`.)

- [ ] **Step 5: Run the focused test + full suite**

Run: `cd ~/ClioMCP && npx vitest run test/auth-pending-render.test.ts && npx vitest run && npx tsc --noEmit`
Expected: the new test passes; the full suite stays green (existing matters/contacts/documents/destructive tests are unaffected — their runs never throw `ClioError("auth-expired")`); tsc clean.

- [ ] **Step 6: Commit**

```bash
cd ~/ClioMCP && git add src/tools/audited.ts src/tools/destructive.ts test/auth-pending-render.test.ts && git commit -m "feat(tools): auto-auth on first use via runWithAuth in audited/guarded"
```

---

## Task 6: MCPB manifest + packaging

**Files:**
- Modify: `package.json` (move `tsx` to devDependencies; add `mcpb:pack` script)
- Create: `manifest.json`, `.mcpbignore`, `assets/clio-mcp-icon.png` (copy of the lantern icon)
- Modify: `README.md` (one-click install section)

**Interfaces:**
- Consumes: the built `dist/` and the env-config support from Task 1.
- Produces: a runnable `clio-mcp.mcpb` bundle that installs into Claude Desktop and exposes all 18 tools.

- [ ] **Step 1: Move `tsx` out of runtime deps**

In `package.json`, move `"tsx"` from `dependencies` to `devDependencies` (the bundle runs compiled `dist/*.js` with plain Node; tsx is only used by the `dev`/`start` scripts). Then run `cd ~/ClioMCP && npm install` and confirm `node dist/cli.js` still prints usage (rebuild first): `npm run build && node dist/cli.js; echo "exit=$?"` → prints the usage line, exit 1.

- [ ] **Step 2: Resolve the mcpb CLI and scaffold a manifest**

Run `cd ~/ClioMCP && npx @anthropic-ai/mcpb@latest --version` to confirm the CLI package; if that package name 404s, try `npx @modelcontextprotocol/mcpb@latest --version`. Use whichever resolves as `<MCPB>` below. Generate a baseline manifest to learn the exact current schema field names:

Run: `cd ~/ClioMCP && npx <MCPB> init --yes` (this writes a `manifest.json` skeleton). Inspect the generated keys (e.g. `mcpb_version` vs `manifest_version`, the `user_config` field shape) — the generated file is the schema source of truth for the next step.

- [ ] **Step 3: Write the real `manifest.json`**

Edit `manifest.json` so it matches the schema the `init` skeleton used, with these concrete values (adapt only key *names* to the skeleton if they differ; values are fixed):

```json
{
  "manifest_version": "0.2",
  "name": "clio-mcp",
  "display_name": "Clio MCP",
  "version": "0.1.0",
  "description": "Drive Clio matters and documents from Claude in plain language. Every action is logged; moves, deletes, and overwrites require confirmation.",
  "author": { "name": "LanternOps", "url": "https://lanternops.io" },
  "icon": "assets/clio-mcp-icon.png",
  "server": {
    "type": "node",
    "entry_point": "dist/cli.js",
    "mcp_config": {
      "command": "node",
      "args": ["${__dirname}/dist/cli.js", "serve"],
      "env": {
        "CLIO_REGION": "${user_config.region}",
        "CLIO_CLIENT_ID": "${user_config.client_id}",
        "CLIO_CLIENT_SECRET": "${user_config.client_secret}"
      }
    }
  },
  "user_config": {
    "region": { "type": "string", "title": "Clio region", "description": "us, eu, ca, or au", "default": "us", "required": false },
    "client_id": { "type": "string", "title": "Clio OAuth Client ID", "required": true },
    "client_secret": { "type": "string", "title": "Clio OAuth Client Secret", "sensitive": true, "required": true }
  },
  "tools": [
    { "name": "clio_find_matters" }, { "name": "clio_get_matter" }, { "name": "clio_create_matter" },
    { "name": "clio_update_matter" }, { "name": "clio_add_matter_note" }, { "name": "clio_create_task" },
    { "name": "clio_find_contacts" }, { "name": "clio_get_contact" }, { "name": "clio_create_contact" },
    { "name": "clio_browse" }, { "name": "clio_get_document" }, { "name": "clio_download_document" },
    { "name": "clio_create_folder" }, { "name": "clio_upload_document" }, { "name": "clio_update_document" },
    { "name": "clio_move_document" }, { "name": "clio_delete_document" }, { "name": "clio_delete_folder" }
  ]
}
```

If `<MCPB> validate` (next step) rejects a field name, rename it to the validator's expected key (the `init` skeleton shows the right names) and re-validate — do not change the values.

- [ ] **Step 4: Copy the icon and add `.mcpbignore`**

Run: `cd ~/ClioMCP && cp assets/delegant-mcp-icon-512.png assets/clio-mcp-icon.png`

Create `.mcpbignore` (keeps the bundle to runtime essentials — excludes sources, tests, docs, dev/native modules):
```
src/
test/
docs/
.git/
.github/
*.log
vitest.config.ts
tsconfig.json
assets/*.svg
node_modules/.bin/
node_modules/keytar/
node_modules/tsx/
node_modules/typescript/
node_modules/vitest/
node_modules/@types/
node_modules/@vitest/
```

- [ ] **Step 5: Add the pack script and build the bundle**

In `package.json` `scripts`, add: `"mcpb:pack": "npm run build && npx <MCPB> pack"` (substitute the resolved package). Then run:

```bash
cd ~/ClioMCP && npx <MCPB> validate && npm run mcpb:pack
```
Expected: `validate` reports the manifest valid; `pack` writes `clio-mcp.mcpb` in the repo root.

- [ ] **Step 6: Verify the bundle contents**

Run: `cd ~/ClioMCP && unzip -l clio-mcp.mcpb | grep -E "manifest.json|dist/cli.js|node_modules/@modelcontextprotocol|node_modules/zod|assets/clio-mcp-icon.png" | head`
Expected: lists `manifest.json`, `dist/cli.js`, the sdk + zod under `node_modules`, and the icon. Confirm `node_modules/keytar` is NOT listed: `unzip -l clio-mcp.mcpb | grep keytar || echo "keytar excluded (good)"`.

- [ ] **Step 7: Update `README.md`**

Add an "Install (one-click)" section ABOVE the existing manual setup, worded:

````markdown
## Install (one-click, recommended)

1. Download **`clio-mcp.mcpb`**.
2. In Claude Desktop: Settings → Extensions → **Install Extension…** → pick the file.
3. Enter your Clio **OAuth Client ID** and **Client Secret** (region defaults to `us`) in the form. Secrets are stored in your OS keychain.
4. Just ask Claude to use Clio — e.g. *"find my open matters."* The first request opens Clio's consent page in your browser; approve it and the request completes. No terminal, no separate login.

> First-time auth: if approval takes more than ~55s, Claude will say "approve in your browser, then ask again" — the connection finishes in the background and your next request works.
````

Keep the existing manual/`config.json` + `clio-mcp login` section below it, retitled "Manual setup (dev / headless)".

- [ ] **Step 8: Final verification**

Run: `cd ~/ClioMCP && npx vitest run && npx tsc --noEmit && npm run build`
Expected: all tests pass, tsc clean, build clean.

- [ ] **Step 9: Commit**

```bash
cd ~/ClioMCP && git add package.json manifest.json .mcpbignore assets/clio-mcp-icon.png README.md && git commit -m "feat(mcpb): one-click Desktop Extension bundle + install docs"
```

(Note: `clio-mcp.mcpb` itself is a build artifact — add `*.mcpb` to `.gitignore` if not committing it, or attach it to a release.)

---

## Self-Review notes (spec §→task)

- §4 config-from-env → Task 1.
- §5.1 login-session (listener survives wait) → Task 3.
- §5.2 ensureAuthenticated single-flight + hybrid race + runWithAuth + AuthPendingError → Task 4.
- §5.3 integrate into audited + guarded (auth-pending as needs_auth result) → Task 5.
- §5.4 cross-platform openBrowser → Task 2.
- §6 MCPB manifest + pack + README → Task 6.
- §7 token storage unchanged (file fallback in bundle; tsx removed from runtime deps) → Task 6 step 1.
- §8 testing matrix → tests in Tasks 1–5 + manifest validate/contents in Task 6.

Deferred per spec (not in this plan): URL-mode elicitation, bundle signing, Delegant Phase-2 seam, true document versioning.
