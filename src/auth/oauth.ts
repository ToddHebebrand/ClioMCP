import crypto from "node:crypto";
import readline from "node:readline/promises";
import type { ClioConfig, ClioHosts } from "../config.js";
import { hostsFor, loadConfig } from "../config.js";
import type { StoredTokens } from "./token-store.js";
import { createTokenStore } from "./token-store.js";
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
