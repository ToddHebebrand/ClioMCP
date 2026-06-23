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
