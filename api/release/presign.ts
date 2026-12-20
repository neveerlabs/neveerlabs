import type { VercelRequest, VercelResponse } from "@vercel/node";
import { randomUUID } from "node:crypto";
import { hasValidSession } from "../../src/server/admin-handler.js";
import { presignPut } from "../../src/server/b2-client.js";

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
]);

function safeFilename(filename: string): string | null {
  if (
    filename.length > 200 ||
    filename.includes("..") ||
    filename.includes("/") ||
    filename.includes("\\") ||
    filename !== filename.trim()
  ) return null;
  return filename.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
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
  }, process.env)) {
    response.status(401).json({ error: "Admin authentication is required." });
    return;
  }

  const body = request.body as { filename?: unknown; contentType?: unknown; sizeBytes?: unknown } | undefined;
  const filename = typeof body?.filename === "string" ? safeFilename(body.filename) : null;
  const contentType = typeof body?.contentType === "string" ? body.contentType : "";
  const sizeBytes = typeof body?.sizeBytes === "number" ? body.sizeBytes : Number.NaN;
  if (!filename || !allowedTypes.has(contentType)) {
    response.status(400).json({ error: "Invalid filename or content type." });
    return;
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > 5_000_000_000) {
    response.status(400).json({ error: "Invalid sizeBytes." });
    return;
  }

  const now = new Date();
  const year = now.getUTCFullYear();
  const objectKey = `release/${year}/${randomUUID()}-${filename}`;
  const expiresIn = 900;
  try {
    const uploadUrl = await presignPut(objectKey, contentType, expiresIn);
    response.status(200).json({
      objectKey,
      uploadUrl,
      method: "PUT",
      headers: { "Content-Type": contentType },
      expiresIn,
    });
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : "Unable to create upload URL.",
    });
  }
}
