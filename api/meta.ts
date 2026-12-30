import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleMetaPreviewRequest } from "../src/server/meta-preview.js";

export default async function metaPreviewHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  const query = new URLSearchParams();
  const lang = typeof request.query.lang === "string" ? request.query.lang : "";
  const type = typeof request.query.type === "string" ? request.query.type : "";
  const id = typeof request.query.id === "string" ? request.query.id : "";
  if (lang) query.set("lang", lang);
  if (type) query.set("type", type);
  if (id) query.set("id", id);
  const handlerUrl = query.size > 0
    ? `/api/meta?${query}`
    : request.url;

  await handleMetaPreviewRequest(
    {
      method: request.method,
      url: handlerUrl,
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
