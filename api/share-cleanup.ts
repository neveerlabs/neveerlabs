import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleShareCleanupRequest } from "../src/server/share-cleanup.js";

export default async function shareCleanupHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleShareCleanupRequest(request, response);
}
