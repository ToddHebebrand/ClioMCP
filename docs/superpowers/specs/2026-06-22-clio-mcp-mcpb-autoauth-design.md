# Clio MCP — MCPB Packaging + Auto-OAuth Design

**Date:** 2026-06-22
**Status:** Design / approved-to-spec (pre-implementation)
**Builds on:** the shipped Phase-1 clio-mcp server (`~/ClioMCP`, 18 tools, stdio).

---

## 1. Goal

Make clio-mcp install into Claude Desktop in **one click** and authenticate to Clio **on first use, automatically** — eliminating the clone → `npm install` → build → hand-edit `claude_desktop_config.json` → run-CLI-login sequence.

Two user-visible outcomes:
- **Install:** double-click a `clio-mcp.mcpb` file, type the Clio OAuth Client ID/Secret into Claude Desktop's settings form, done.
- **Auth:** the first time the user asks Claude to do anything with Clio, the server opens the Clio consent page in the browser; after the user approves, the request completes — no terminal, no separate login step.

Nothing in the existing 18-tool surface, the governance seam, the rate-limit queue, the audit log, or the token store's encryption changes.

---

## 2. Background / constraints discovered

- **Claude Desktop does not support MCP elicitation in this build.** The client's `initialize` advertises only `{"extensions":{"io.modelcontextprotocol/ui":…}}` — no `elicitation` capability. So the idiomatic URL-mode-elicitation OAuth path (SDK 1.29.0 supports it) would throw at runtime. Auto-auth must therefore be driven by the **server itself**, which is fine because it is a *local* process on the user's machine: it can open a browser and run a loopback listener directly.
- **MCPB (`.mcpb`)** is a zip of `manifest.json` + the server + bundled `node_modules` + icon. Claude Desktop ships its own Node, reads the manifest, collects `user_config` fields in a UI (secrets → OS keychain), and injects them into the server via `${user_config.*}` template literals in `mcp_config.env`.
- **keytar is a native module** and is fragile inside an MCPB bundle. The existing token store already falls back to an **AES-256-GCM encrypted file** (`~/.clio-mcp/credentials.enc`, key in `~/.clio-mcp/master.key`) when keytar can't load. The `.mcpb` relies on that fallback; keytar stays for CLI/dev installs.
- **Loopback redirect** `http://127.0.0.1:9991/callback` is already a registered redirect URI on the Clio app. The auto-auth reuses it.

---

## 3. Architecture (three parts)

```
Claude Desktop ──stdio──> clio-mcp (bundled in .mcpb, Claude Desktop's Node)
   user_config ─env─▶ CLIO_REGION / CLIO_CLIENT_ID / CLIO_CLIENT_SECRET
                              │
                    loadConfig() reads env first, ~/.clio-mcp/config.json fallback   ← Part 1
                              │
   tool call ─▶ audited()/guarded() ─▶ runWithAuth() ─▶ ctx.client.request()         ← Part 2
                              │ on auth-expired
                              ▼
                    ensureAuthenticated() ── single-flight ──▶ startInteractiveLogin()
                       (race: token stored ≤55s  vs  timeout→pending)   open browser + loopback :9991
```

Part 3 (MCPB) is packaging only: `manifest.json` + a `mcpb:pack` build step. No runtime code.

---

## 4. Part 1 — Config from environment

`loadConfig()` (`src/config.ts`) currently reads only `~/.clio-mcp/config.json`. Change it to read **environment variables first, per field, falling back to the file**:

- `region`  ← `CLIO_REGION`  → file `region` → default `"us"`
- `clientId` ← `CLIO_CLIENT_ID` → file `clientId`
- `clientSecret` ← `CLIO_CLIENT_SECRET` → file `clientSecret`

Behavior:
- Reading the config file is best-effort: if it's absent, treat as `{}` (do **not** throw yet) — env alone must be sufficient for the MCPB path.
- After overlaying env over file, validate: throw the existing clear errors if `clientId` or `clientSecret` is still missing. Region falls back to `"us"`.
- Region is validated against the known set (`us|eu|ca|au`); an unknown value throws a clear error rather than being cast blindly.

This is the only change that makes the MCPB `user_config` → env injection work, and it keeps the CLI/dev `config.json` path intact.

---

## 5. Part 2 — Auto-OAuth on first use

### 5.1 New unit: `src/auth/login-session.ts`

Refactor the existing `runLoopbackLogin` (in `oauth.ts`) into a reusable, non-blocking session that **stays alive until it captures a code**, so a late approval still completes after we've stopped waiting.

```ts
export interface LoginSession {
  authorizeUrl: string;     // for surfacing to the user on timeout
  done: Promise<void>;      // resolves once a code is captured, exchanged, and the token stored
}

// Starts the loopback listener on 127.0.0.1:9991, opens the browser to the consent URL,
// and resolves `done` when the redirect code is captured + exchanged + saved.
// The listener is NOT torn down on any external timeout — only after it captures a valid
// callback (success) or hits a terminal bind error (done rejects).
export async function startInteractiveLogin(deps?: LoginSessionDeps): Promise<LoginSession>;

export interface LoginSessionDeps {
  openBrowser?: (url: string) => void;     // injectable; defaults to the cross-platform opener
  loadConfig?: typeof loadConfig;          // injectable for tests
  fetchFn?: typeof fetch;                  // injectable for tests
  store?: TokenStore;                      // injectable for tests
}
```

- Builds `config`/`hosts`/`state`/`redirectUri` (port 9991), constructs `authorizeUrl`, starts listening, opens the browser, and returns `{ authorizeUrl, done }` once the server is listening.
- On the `/callback` hit: validate `state`, exchange the code, `store.save(tokens)`, resolve `done`, then close the listener. State mismatch / missing code → keep listening (ignore the bad hit) rather than tearing down, so a stray request can't kill a pending login. A genuine bind error (`EADDRINUSE`) → `done` rejects.
- `runLoopbackLogin` (used by `clio-mcp login`) is reimplemented on top of `startInteractiveLogin` (await its `done`) so there's one code path. `runManualLogin` is unchanged.

### 5.2 New unit: `src/auth/ensure-auth.ts`

```ts
export class AuthPendingError extends Error {
  authorizeUrl: string;
  constructor(authorizeUrl: string);
}

export type AuthOutcome = { status: "authenticated" } | { status: "pending"; authorizeUrl: string };

// Single-flight, hybrid-timeout interactive auth.
export async function ensureAuthenticated(deps?: EnsureAuthDeps): Promise<AuthOutcome>;

// Wrap a Clio operation so a missing/revoked token auto-triggers login then retries once.
export async function runWithAuth<T>(run: () => Promise<T>, deps?: EnsureAuthDeps): Promise<T>;
```

`ensureAuthenticated`:
1. If the store currently holds a token whose `accessToken` is **non-expired** (`expiresAt > now`), return `{authenticated}` — covers the case where a concurrent call's login just succeeded. (We do *not* short-circuit merely because a refresh token exists — the caller only reaches here after `request()` already failed auth, i.e. no token or a dead refresh token.)
2. **Single-flight:** keep one module-level in-flight `LoginSession`. If none, `await startInteractiveLogin()` and store it; clear it when its `done` settles. Concurrent callers reuse the same session — only one browser/listener.
3. **Hybrid race:** `Promise.race([ session.done → "done", delay(55_000) → "timeout" ])`.
   - `"done"` → `{authenticated}`.
   - `"timeout"` → `{pending, authorizeUrl}` (the listener keeps running in the background).
4. If `startInteractiveLogin` rejects (e.g. port can't bind / headless) → return `{pending, authorizeUrl}` with the URL anyway, and the user-facing message will also point to `clio-mcp login --manual`.

`runWithAuth(run)`:
```
try { return await run(); }
catch (err) {
  if (!(err instanceof ClioError) || err.kind !== "auth-expired") throw err;   // unrelated error
  const r = await ensureAuthenticated();
  if (r.status === "authenticated") return await run();          // seamless retry, once
  throw new AuthPendingError(r.authorizeUrl);                    // surfaced as a friendly result
}
```
`delay` is injectable (tests pass a fake) so no real 55s wait in tests.

### 5.3 Integration into the tool wrappers

Both `audited` (`src/tools/audited.ts`) and `guarded` (`src/tools/destructive.ts`) wrap their core operation in `runWithAuth` and handle `AuthPendingError` as a **normal, non-error result** so Claude relays it to the user:

```ts
// inside audited():
try {
  const result = await runWithAuth(run);
  await ctx.audit({ tool, targets, status: "ok" });
  return text(result);
} catch (err) {
  if (err instanceof AuthPendingError) {
    await ctx.audit({ tool, targets, status: "error", error: "auth-pending" });
    return text({
      needs_auth: true,
      message: "I've opened Clio in your browser to connect your account. Approve access, then ask me again.",
      authorize_url: err.authorizeUrl,
    });
  }
  await ctx.audit({ tool, targets, status: "error", error: (err as Error).message });
  throw err;
}
```

`guarded` gets the identical `runWithAuth` + `AuthPendingError` handling around its `exec()`. The destructive confirm-token flow is unchanged and still runs *before* execution; auth is only triggered when the underlying Clio call reports `auth-expired`.

### 5.4 New unit: `src/auth/open-browser.ts`

Cross-platform browser opener (currently inlined in `cli.ts` as a macOS-only `spawn("open")`):
```ts
export function openBrowser(url: string): void;   // darwin: open · win32: start · else: xdg-open
```
Injectable `platform` + `spawn` for tests. `cli.ts` and `login-session.ts` both use it.

---

## 6. Part 3 — MCPB packaging

- **`manifest.json`** generated via the `mcpb` CLI (`mcpb init`), then customized:
  - `name` `clio-mcp`, `display_name` "Clio MCP", `version`, `description`, `author` (LanternOps, https://lanternops.io), `icon` (the lantern PNG). (The Claude Desktop extension name "Clio MCP" is independent of the Clio OAuth app's own name "Delegant MCP".)
  - `server.type: "node"`, `server.entry_point: "dist/cli.js"`, `server.mcp_config`:
    - `command: "node"`, `args: ["${__dirname}/dist/cli.js", "serve"]`
    - `env: { CLIO_REGION: "${user_config.region}", CLIO_CLIENT_ID: "${user_config.client_id}", CLIO_CLIENT_SECRET: "${user_config.client_secret}" }`
  - `user_config`:
    - `region` — string, default `"us"`, not required
    - `client_id` — string, required
    - `client_secret` — string, **sensitive: true**, required
  - `tools` — the 18 tool names, for discoverability.
  - Exact field names/casing are taken from `mcpb init`'s output + the mcpb MANIFEST spec; we don't hand-guess the schema.
- **Bundle contents:** `dist/` (compiled JS) + production `node_modules` + icon + manifest. Move `tsx` to `devDependencies` (the bundle runs compiled `dist` via plain Node — tsx is not a runtime dep). Runtime deps are `@modelcontextprotocol/sdk` + `zod`; `keytar` stays optional and is not relied on in the bundle (file token store is the fallback).
- **Build step:** `npm run mcpb:pack` → runs `npm run build`, then `mcpb pack`, emitting `clio-mcp.mcpb`. Validated with `mcpb validate`.
- **README:** add an "Install (one-click)" section — download `clio-mcp.mcpb`, double-click → Install, paste Client ID/Secret, then just ask Claude to use Clio (auth happens on first use). Keep the existing manual/CLI section below it for dev/headless.

---

## 7. Token storage in the bundle

Unchanged in code. In the `.mcpb` runtime, keytar typically won't load, so `createTokenStore()` returns the **file store**: tokens encrypted with AES-256-GCM under `~/.clio-mcp/master.key` (0600), `credentials.enc` (0600). The Clio Client ID/Secret themselves are held by Claude Desktop in the OS keychain via `user_config` (sensitive) and injected as env — never written to disk by us. Audit log and downloads remain under `~/.clio-mcp/`.

---

## 8. Testing

- **`loadConfig` env precedence:** env overrides file per-field; env-only works with no file; missing client_id/secret → clear error; unknown region → error.
- **`open-browser`:** selects `open`/`start`/`xdg-open` by injected platform; calls injected `spawn` with the URL.
- **`login-session`:** with injected `openBrowser`/`fetchFn`/`store` and a fake loopback driver, a captured code → `done` resolves and the token is saved; a state-mismatch hit does not resolve/tear down; bind error → `done` rejects. (No real sockets where avoidable; a thin real-socket happy-path test is acceptable since the listener is the unit's purpose.)
- **`ensureAuthenticated`:** non-expired token in store → `{authenticated}` without starting a session; two concurrent calls start **one** session (single-flight); race resolves `{authenticated}` when `done` wins, `{pending,url}` when the injected `delay` wins.
- **`runWithAuth`:** success passes through; non-auth error rethrows unchanged; `auth-expired` → ensureAuthenticated → retry once on `{authenticated}`; `{pending}` → throws `AuthPendingError(url)`.
- **`audited` / `guarded`:** `AuthPendingError` → returns the friendly `needs_auth` text and audits `status:"error", error:"auth-pending"`; ordinary success/error paths unchanged (existing tests stay green).
- **Manifest:** `mcpb validate` passes; a built `clio-mcp.mcpb` installs and exposes 18 tools (manual smoke test).
- **Live smoke (manual):** fresh `~/.clio-mcp` (no token) → first tool call opens the browser → approve → request completes; a second machine/locked-down path falls back to the pending message + `--manual`.

---

## 9. Out of scope / deferred

- URL-mode elicitation (revisit if/when Claude Desktop advertises the `elicitation` capability — it's strictly nicer than server-opens-browser).
- Signing/notarizing the `.mcpb` for distribution.
- The Phase-2 Delegant governance seam, and the Phase-3 practice-depth tools — unchanged by this work.
- True document *versioning* for `clio_update_document` (known limitation, tracked separately).

---

## 10. Open assumptions

- **Loopback availability:** assumes the user's machine can bind `127.0.0.1:9991` and open a browser. Headless/locked-down machines fall back to the pending message pointing at `clio-mcp login --manual`.
- **One login at a time:** the server's auto-login and a concurrently-run `clio-mcp login` CLI would contend for port 9991; not expected in practice, documented as a known edge.
- **mcpb CLI package name/flags** are resolved during implementation from the current mcpb toolchain, not hard-coded from memory.
