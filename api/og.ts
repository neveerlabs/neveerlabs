import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleOgImageRequest } from "../src/server/og-image.js";

export default async function ogImageHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleOgImageRequest(
    {
      method: request.method,
      url: request.url,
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
