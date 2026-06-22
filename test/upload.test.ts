import { describe, it, expect, vi } from "vitest";
import { Buffer } from "node:buffer";
import { uploadDocument } from "../src/clio/upload.js";

function fakeClient(overrides: any = {}) {
  return {
    apiBase: "https://app.clio.com/api/v4",
    accessToken: vi.fn().mockResolvedValue("at"),
    request: vi.fn(),
    rawFetch: vi.fn(),
    ...overrides,
  };
}

describe("uploadDocument", () => {
  it("runs create -> PUT -> PATCH and returns the document id", async () => {
    const client = fakeClient();
    client.request
      .mockResolvedValueOnce({ data: { id: 42, latest_document_version: { put_url: "https://s3/put", put_headers: [{ name: "x-amz-acl", value: "private" }] } } }) // create
      .mockResolvedValueOnce({ data: { id: 42, name: "brief.pdf" } }); // PATCH finalize
    client.rawFetch.mockResolvedValueOnce(new Response("", { status: 200 })); // S3 PUT
    const out = await uploadDocument(client as any, { name: "brief.pdf", bytes: Buffer.from("PDFDATA"), matterId: 5 });
    expect(out).toEqual({ documentId: 42, name: "brief.pdf" });
    expect(client.request).toHaveBeenNthCalledWith(1, "POST", "/documents", expect.any(Object));
    expect(client.rawFetch).toHaveBeenCalledWith("https://s3/put", expect.objectContaining({ method: "PUT" }));
    expect(client.request).toHaveBeenNthCalledWith(2, "PATCH", "/documents/42", expect.objectContaining({
      body: { data: { fully_uploaded: true } },
    }));
  });

  it("throws partial-upload with the orphan id when the S3 PUT fails", async () => {
    const client = fakeClient();
    client.request.mockResolvedValueOnce({ data: { id: 99, latest_document_version: { put_url: "https://s3/put", put_headers: [] } } });
    client.rawFetch.mockResolvedValueOnce(new Response("denied", { status: 403 }));
    await expect(uploadDocument(client as any, { name: "x.pdf", bytes: Buffer.from("x") }))
      .rejects.toMatchObject({ kind: "partial-upload", message: expect.stringContaining("99") });
    expect(client.request).toHaveBeenCalledTimes(1); // never finalized
  });
});
