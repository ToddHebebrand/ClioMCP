export type ClioErrorKind =
  | "auth-expired"
  | "rate-limited"
  | "not-found"
  | "bad-request"
  | "partial-upload"
  | "unknown";

export class ClioError extends Error {
  kind: ClioErrorKind;
  status?: number;
  detail?: string;
  constructor(kind: ClioErrorKind, message: string, status?: number, detail?: string) {
    super(message);
    this.name = "ClioError";
    this.kind = kind;
    this.status = status;
    this.detail = detail;
  }
}

export function mapHttpError(status: number, body: string): ClioError {
  const detail = body?.slice(0, 500);
  if (status === 401) return new ClioError("auth-expired", "Clio authorization expired — run `clio-mcp login`.", status, detail);
  if (status === 429) return new ClioError("rate-limited", "Clio rate limit hit; retry shortly.", status, detail);
  if (status === 404) return new ClioError("not-found", "Requested Clio resource was not found.", status, detail);
  if (status === 400 || status === 422) return new ClioError("bad-request", "Clio rejected the request as invalid.", status, detail);
  return new ClioError("unknown", `Unexpected Clio error (HTTP ${status}).`, status, detail);
}
