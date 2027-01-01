import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handlePublicShareRequest } from "../src/server/share-handler.js";

export default async function shareHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handlePublicShareRequest(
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
