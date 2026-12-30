import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleMetaPreviewRequest } from "../../../../src/server/meta-preview.js";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function metaPreviewRouteHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  const lang = firstValue(request.query.lang);
  const type = firstValue(request.query.type);
  const id = firstValue(request.query.id);
  const query = new URLSearchParams();
  if (lang) query.set("lang", lang);
  if (type) query.set("type", type);
  if (id) query.set("id", id);

  await handleMetaPreviewRequest(
    {
      method: request.method,
      url: `/api/meta?${query}`,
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
