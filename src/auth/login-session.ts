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
