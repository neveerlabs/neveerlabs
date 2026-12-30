import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleProjectPreviewRequest } from "../src/server/project-preview.js";

export default async function projectPreviewHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  const query = new URLSearchParams();
  const lang = typeof request.query.lang === "string" ? request.query.lang : "";
  const name = typeof request.query.name === "string" ? request.query.name : "";
  if (lang) query.set("lang", lang);
  if (name) query.set("name", name);
  const handlerUrl = query.size > 0
    ? `/api/project-preview?${query}`
    : request.url;

  await handleProjectPreviewRequest(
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
