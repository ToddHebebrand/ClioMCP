import type { Buffer } from "node:buffer";
import { ClioError } from "./errors.js";
import type { ClioClient } from "./client.js";

interface CreateDocResp {
  data: {
    id: number;
    latest_document_version?: { put_url?: string; put_headers?: Array<{ name: string; value: string }> };
  };
}

export async function uploadDocument(
  client: ClioClient,
  params: { name: string; bytes: Buffer; matterId?: number; parentFolderId?: number; contentType?: string },
): Promise<{ documentId: number; name: string }> {
  // Step 1: create metadata, get presigned S3 put_url + headers.
  const created = (await client.request("POST", "/documents", {
    query: { fields: "id,latest_document_version{put_url,put_headers}" },
    body: {
      data: {
        name: params.name,
        ...(params.matterId ? { matter: { id: params.matterId } } : {}),
        ...(params.parentFolderId ? { parent: { id: params.parentFolderId, type: "Folder" } } : {}),
        document: { uploaded: false },
      },
    },
  })) as CreateDocResp;

  const docId = created.data.id;
  const version = created.data.latest_document_version;
  if (!version?.put_url) {
    throw new ClioError("partial-upload", `Clio did not return an upload URL for document ${docId}. Orphaned draft id=${docId}.`);
  }

  // Step 2: PUT bytes straight to S3 with the exact headers Clio specified.
  const headers: Record<string, string> = { "Content-Type": params.contentType ?? "application/octet-stream" };
  for (const h of version.put_headers ?? []) headers[h.name] = h.value;
  const putResp = await client.rawFetch(version.put_url, { method: "PUT", headers, body: new Uint8Array(params.bytes) });
  if (!putResp.ok) {
    throw new ClioError("partial-upload", `Upload to storage failed (HTTP ${putResp.status}). Orphaned draft id=${docId} — retry or delete it.`);
  }

  // Step 3: finalize.
  try {
    await client.request("PATCH", `/documents/${docId}`, { body: { data: { fully_uploaded: true } } });
  } catch (err) {
    throw new ClioError("partial-upload", `Finalize failed for document ${docId}: ${(err as Error).message}. Orphaned draft id=${docId}.`);
  }
  return { documentId: docId, name: params.name };
}
