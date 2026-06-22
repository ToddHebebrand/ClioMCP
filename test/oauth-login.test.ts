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
