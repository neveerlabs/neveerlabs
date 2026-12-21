import type { VercelRequest, VercelResponse } from "@vercel/node";
import { hasValidSession } from "../../src/server/admin-handler.js";
import { deleteObject } from "../../src/server/b2-client.js";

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

  const body = request.body as { objectKey?: unknown } | undefined;
  const objectKey = typeof body?.objectKey === "string" ? body.objectKey : "";
  if (!objectKey || objectKey.startsWith("/") || objectKey.includes("..") || objectKey.includes("\\")) {
    response.status(400).json({ error: "Invalid objectKey." });
    return;
  }
  try {
    await deleteObject(objectKey);
    response.status(200).json({ deleted: true });
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : "Unable to delete release object.",
    });
  }
}
