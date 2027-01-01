import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleShareCleanupRequest } from "../src/server/share-cleanup.js";
import {
  handlePublicShareRequest,
  handleSharesAdminRequest,
} from "../src/server/share-handler.js";

export default async function sharesHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  const actionValue = request.query.action;
  const action = Array.isArray(actionValue) ? actionValue[0] : actionValue;
  const shareRequest = {
    method: request.method,
    url: request.url,
    headers: request.headers,
    body: request.body,
    [Symbol.asyncIterator]: request[Symbol.asyncIterator].bind(request),
  };

  if (action === "cleanup") {
    await handleShareCleanupRequest(request, response);
    return;
  }
  if (action === "public") {
    await handlePublicShareRequest(shareRequest, response as never);
    return;
  }
  await handleSharesAdminRequest(shareRequest, response as never);
}
