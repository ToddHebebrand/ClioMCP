interface QueueDeps {
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class RateLimitQueue {
  private chain: Promise<unknown> = Promise.resolve();
  private waitUntilReset = 0; // ms to sleep before the next job, set when remaining hits 0
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;

  constructor(deps: QueueDeps = {}) {
    this.sleep = deps.sleep ?? defaultSleep;
    this.maxRetries = deps.maxRetries ?? 3;
  }

  add(fn: () => Promise<Response>): Promise<Response> {
    const run = async (): Promise<Response> => {
      if (this.waitUntilReset > 0) {
        const ms = this.waitUntilReset;
        this.waitUntilReset = 0;
        await this.sleep(ms);
      }
      let attempt = 0;
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const resp = await fn();
        if (resp.status === 429 && attempt < this.maxRetries) {
          attempt += 1;
          const retryAfter = Number(resp.headers.get("Retry-After") ?? "1");
          await this.sleep(retryAfter * 1000);
          continue;
        }
        const remaining = resp.headers.get("X-RateLimit-Remaining");
        if (remaining === "0") {
          const reset = Number(resp.headers.get("X-RateLimit-Reset") ?? "1");
          this.waitUntilReset = reset * 1000;
        }
        return resp;
      }
    };
    // Serialize: each job runs after the previous settles, regardless of outcome.
    const result = this.chain.then(run, run);
    this.chain = result.catch(() => undefined);
    return result;
  }
}
