import { describe, it, expect, vi } from "vitest";
import { RateLimitQueue } from "../src/clio/rate-limit-queue.js";

function res(status: number, headers: Record<string, string> = {}): Response {
  return new Response("{}", { status, headers });
}

describe("RateLimitQueue", () => {
  it("runs jobs serially in order", async () => {
    const order: number[] = [];
    const q = new RateLimitQueue();
    const make = (n: number) => () => { order.push(n); return Promise.resolve(res(200)); };
    await Promise.all([q.add(make(1)), q.add(make(2)), q.add(make(3))]);
    expect(order).toEqual([1, 2, 3]);
  });

  it("retries on 429 honoring Retry-After, then succeeds", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const q = new RateLimitQueue({ sleep });
    let calls = 0;
    const fn = () => {
      calls += 1;
      return Promise.resolve(calls === 1 ? res(429, { "Retry-After": "2" }) : res(200));
    };
    const out = await q.add(fn);
    expect(out.status).toBe(200);
    expect(calls).toBe(2);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("waits for reset when remaining hits 0", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const q = new RateLimitQueue({ sleep });
    await q.add(() => Promise.resolve(res(200, { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "5" })));
    await q.add(() => Promise.resolve(res(200)));
    expect(sleep).toHaveBeenCalledWith(5000);
  });

  it("gives up after maxRetries on persistent 429", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const q = new RateLimitQueue({ sleep, maxRetries: 2 });
    const out = await q.add(() => Promise.resolve(res(429, { "Retry-After": "1" })));
    expect(out.status).toBe(429);
  });
});
