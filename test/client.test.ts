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
