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
