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
