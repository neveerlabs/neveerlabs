import type { VercelRequest, VercelResponse } from "@vercel/node";
import { hasValidSession } from "../../src/server/admin-handler.js";
import { getPublicUrl, headObject } from "../../src/server/supabase-b-client.js";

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
    objectKey?: unknown;
    name?: unknown;
    contentType?: unknown;
    size?: unknown;
    scope?: unknown;
  } | undefined;
  const objectKey = typeof body?.objectKey === "string" ? body.objectKey : "";
  const name = typeof body?.name === "string" ? body.name : "";
  const contentType = typeof body?.contentType === "string" ? body.contentType : "";
  const size = typeof body?.size === "number" ? body.size : Number.NaN;
  const scope = body?.scope ?? "release";
  if (scope !== "release" && scope !== "share") {
    response.status(400).json({ error: "Invalid upload scope." });
    return;
  }
  if (scope === "share" && (!objectKey.startsWith("share/") || size > 50 * 1024 * 1024)) {
    response.status(400).json({ error: "Invalid share object." });
    return;
  }
  if (!objectKey || objectKey.startsWith("/") || objectKey.includes("..") || objectKey.includes("\\") || !name || !Number.isSafeInteger(size)) {
    response.status(400).json({ error: "Invalid verification request." });
    return;
  }
  try {
    const head = await headObject(objectKey);
    if (!head.exists || head.size !== size) {
      response.status(409).json({
        error: `Supabase B object verification failed (exists=${head.exists}, size=${head.size}, expected=${size}).`,
      });
      return;
    }
    response.status(200).json({
      name,
      url: getPublicUrl(objectKey),
      size,
      contentType,
      provider: "supabase-b",
      objectKey,
    });
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : "Unable to verify release upload.",
    });
  }
}
