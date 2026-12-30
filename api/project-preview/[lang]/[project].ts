import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleProjectPreviewRequest } from "../../../src/server/project-preview.js";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function projectPreviewRouteHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  const lang = firstValue(request.query.lang);
  const project = firstValue(request.query.project);
  const query = new URLSearchParams();
  if (lang) query.set("lang", lang);
  if (project) query.set("name", project);

  await handleProjectPreviewRequest(
    {
      method: request.method,
      url: `/api/project-preview?${query}`,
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
