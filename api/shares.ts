import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleSharesAdminRequest } from "../src/server/share-handler.js";

export default async function sharesHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleSharesAdminRequest(
    {
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: request.body,
      [Symbol.asyncIterator]: request[Symbol.asyncIterator].bind(request),
    },
    response as never,
  );
}
