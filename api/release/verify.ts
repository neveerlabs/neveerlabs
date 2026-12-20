import type { VercelRequest, VercelResponse } from "@vercel/node";
import { hasValidSession } from "../../src/server/admin-handler.js";
import { headObject } from "../../src/server/b2-client.js";

interface VerifyBody {
  objectKey?: unknown;
  projectId?: unknown;
  changelogId?: unknown;
  name?: unknown;
  contentType?: unknown;
  size?: unknown;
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

  const body = request.body as VerifyBody | undefined;
  const objectKey = typeof body?.objectKey === "string" ? body.objectKey : "";
  const name = typeof body?.name === "string" ? body.name : "";
  const contentType = typeof body?.contentType === "string" ? body.contentType : "";
  const size = typeof body?.size === "number" ? body.size : Number.NaN;

  if (
    !objectKey ||
    objectKey.startsWith("/") ||
    objectKey.includes("..") ||
    objectKey.includes("\\") ||
    !name ||
    !Number.isSafeInteger(size)
  ) {
    response.status(400).json({ error: "Invalid verification request." });
    return;
  }

  try {
    const head = await headObject(objectKey);
    if (!head.exists || head.size !== size) {
      response.status(409).json({
        error: `B2 object verification failed (exists=${head.exists}, size=${head.size}, expected=${size}).`,
      });
      return;
    }

    const workerBaseUrl = process.env.CF_WORKER_BASE_URL?.trim().replace(/\/+$/, "");
    if (!workerBaseUrl) {
      response.status(500).json({ error: "CF_WORKER_BASE_URL is not configured." });
      return;
    }
    response.status(200).json({
      name,
      url: `${workerBaseUrl}/${objectKey}`,
      size,
      contentType,
      provider: "b2",
      objectKey,
    });
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : "Unable to verify release upload.",
    });
  }
}
