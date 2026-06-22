import { describe, it, expect } from "vitest";
import { mapHttpError, ClioError } from "../src/clio/errors.js";

describe("mapHttpError", () => {
  it("maps 401 to auth-expired", () => {
    expect(mapHttpError(401, "{}").kind).toBe("auth-expired");
  });
  it("maps 429 to rate-limited", () => {
    expect(mapHttpError(429, "").kind).toBe("rate-limited");
  });
  it("maps 404 to not-found", () => {
    expect(mapHttpError(404, "").kind).toBe("not-found");
  });
  it("maps 422/400 to bad-request", () => {
    expect(mapHttpError(422, "").kind).toBe("bad-request");
    expect(mapHttpError(400, "").kind).toBe("bad-request");
  });
  it("maps everything else to unknown and keeps status", () => {
    const e = mapHttpError(503, "down");
    expect(e.kind).toBe("unknown");
    expect(e.status).toBe(503);
    expect(e).toBeInstanceOf(ClioError);
  });
});
