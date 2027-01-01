import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomUUID } from "node:crypto";
import { hasValidSession } from "../../src/server/admin-handler.js";
import { createSignedUploadUrl } from "../../src/server/supabase-b-client.js";

const allowedTypes = new Set([
  "application/zip",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-compressed-tar",
  "application/json",
  "application/x-msdownload",
  "application/octet-stream",
  "application/vnd.debian.binary-package",
  "text/plain",
]);

const maxReleaseSize = 5_000_000_000;
const maxShareSize = 50 * 1024 * 1024;

function safeFilename(filename: string): string | null {
  if (
    filename.length > 200 ||
    filename.includes("..") ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename !== filename.trim()
  ) return null;
  const safe = filename.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return safe || null;
}

export default async function handler(request: VercelRequest, response: VercelResponse) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "Method not allowed." });
    return;
  }
  if (!hasValidSession({
    method: request.method,
    url: request.url,
    headers: request.headers,
    [Symbol.asyncIterator]: request[Symbol.asyncIterator].bind(request),
  }, process.env)) {
    response.status(401).json({ error: "Admin authentication is required." });
    return;
  }
  const body = request.body as {
    filename?: unknown;
    contentType?: unknown;
    sizeBytes?: unknown;
    scope?: unknown;
    shareId?: unknown;
  } | undefined;
  const filename = typeof body?.filename === "string" ? safeFilename(body.filename) : null;
  const contentType = typeof body?.contentType === "string" ? body.contentType : "";
  const sizeBytes = typeof body?.sizeBytes === "number" ? body.sizeBytes : Number.NaN;
  const scope = body?.scope;
  const shareId = typeof body?.shareId === "string" ? body.shareId : "";
  const shareScope = scope === "share";
  const validShareId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(shareId);
  if (scope !== undefined && scope !== "release" && scope !== "share") {
    response.status(400).json({ error: "Invalid upload scope." });
    return;
  }
  if (!filename || (!shareScope && !allowedTypes.has(contentType)) || (shareScope && !contentType)) {
    response.status(400).json({ error: "Invalid filename or content type." });
    return;
  }
  if (shareScope && !validShareId) {
    response.status(400).json({ error: "Invalid share id." });
    return;
  }
  const maxSize = shareScope ? maxShareSize : maxReleaseSize;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > maxSize) {
    response.status(400).json({ error: "Invalid sizeBytes." });
    return;
  }
  const objectKey = shareScope
    ? `share/${shareId}/${filename}`
    : `release/${new Date().getUTCFullYear()}/${randomUUID()}-${filename}`;
  try {
    const signedUrl = await createSignedUploadUrl(objectKey);
    response.status(200).json({
      objectKey,
      uploadUrl: signedUrl,
      method: "PUT",
      headers: { "Content-Type": contentType },
      expiresIn: 3600,
    });
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : "Unable to create upload URL.",
    });
  }
}
