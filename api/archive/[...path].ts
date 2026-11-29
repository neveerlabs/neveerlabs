import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleReleaseArchiveRequest } from "../../src/server/archive-handler.js";

export default async function archiveHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleReleaseArchiveRequest(
    {
      method: request.method,
      url: request.url,
      headers: request.headers,
    },
    {
      status(code) {
        response.status(code);
        return this;
      },
      setHeader(name, value) {
        response.setHeader(name, value);
        return this;
      },
      end(body) {
        if (body === undefined) response.end();
        else response.end(body);
        return this;
      },
      json(body) {
        response.status(response.statusCode || 200).json(body);
        return this;
      },
    },
  );
}
