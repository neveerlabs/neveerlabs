import type { VercelRequest, VercelResponse } from "@vercel/node";
import { hasValidSession } from "../../src/server/admin-handler.js";
import { deleteObject } from "../../src/server/supabase-b-client.js";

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
  const body = request.body as { objectKeys?: unknown; objectKey?: unknown } | undefined;
  const keys = Array.isArray(body?.objectKeys)
    ? body.objectKeys
    : (typeof body?.objectKey === "string" ? [body.objectKey] : []);
  const validKeys = keys.filter((key): key is string =>
    typeof key === "string" &&
    key.length > 0 &&
    !key.startsWith("/") &&
    !key.includes("..") &&
    !key.includes("\\"),
  );
  if (validKeys.length !== keys.length || validKeys.length === 0) {
    response.status(400).json({ error: "Invalid objectKey." });
    return;
  }
  const results = await Promise.all(validKeys.map(async (objectKey) => {
    try {
      await deleteObject(objectKey);
      return { objectKey, deleted: true };
    } catch (error) {
      return {
        objectKey,
        deleted: false,
        error: error instanceof Error ? error.message : "Delete failed.",
      };
    }
  }));
  response.status(results.every((result) => result.deleted) ? 200 : 207).json({ results });
}
