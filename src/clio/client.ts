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

  get apiBase(): string { return this.hosts.api; }

  async accessToken(): Promise<string> {
    const t = await this.store.load();
    if (!t) throw new ClioError("auth-expired", "No stored Clio tokens — run `clio-mcp login`.");
    return t.accessToken;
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
