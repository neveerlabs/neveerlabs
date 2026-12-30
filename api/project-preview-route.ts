import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleProjectPreviewRequest } from "../src/server/project-preview.js";

export default async function projectPreviewRouteHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleProjectPreviewRequest(
    {
      method: request.method,
      url: request.url,
      headers: {
        host: request.headers.host,
        "x-forwarded-host": request.headers["x-forwarded-host"],
        "x-forwarded-proto": request.headers["x-forwarded-proto"],
      },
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
        response.end(body);
        return this;
      },
    },
  );
}
