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
