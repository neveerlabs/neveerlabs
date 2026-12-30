import { previewOrigin, type PreviewRequest } from "./project-preview.js";
import { projectSlug } from "../utils/projectSlug.js";
import { isValidBlogSlug } from "./blog-handler.js";
import type { Environment } from "./security.js";

interface MetaResponse {
  status(code: number): MetaResponse;
  setHeader(name: string, value: string | number | readonly string[]): MetaResponse;
  end(body?: string): MetaResponse;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export async function handleMetaPreviewRequest(
  request: PreviewRequest,
  response: MetaResponse,
  env: Environment = process.env,
): Promise<void> {
  response.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=1200");
  response.setHeader("X-Content-Type-Options", "nosniff");

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(405).end("Method not allowed.");
    return;
  }

  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url ?? "/api/meta", "http://localhost");
  } catch {
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(400).end("Invalid meta preview request.");
    return;
  }

  const origin = previewOrigin(request, env);
  if (!origin) {
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(503).end("Meta preview is temporarily unavailable.");
    return;
  }

  const language = requestUrl.searchParams.get("lang");
  const type = requestUrl.searchParams.get("type");
  const id = requestUrl.searchParams.get("id")?.trim();
  const fallbackImage = new URL("/images/og-preview.png", origin).href;
  let ogImage = fallbackImage;
  let canonicalUrl = `${origin}/`;

  if (language === "en" || language === "zh") {
    canonicalUrl = `${origin}/${language}/`;
    if (type === "project" && id && id.length <= 160) {
      const projectId = projectSlug(id);
      ogImage = new URL(
        `/api/og?type=project&id=${encodeURIComponent(projectId)}`,
        origin,
      ).href;
      canonicalUrl = `${origin}/${language}/projects/${encodeURIComponent(projectId)}`;
    } else if (type === "blog" && id && isValidBlogSlug(id)) {
      ogImage = new URL(
        `/api/og?type=blog&id=${encodeURIComponent(id)}`,
        origin,
      ).href;
      canonicalUrl = `${origin}/${language}/blog/${encodeURIComponent(id)}`;
    }
  }

  const title = "neverlabs";
  const escapedTitle = escapeHtml(title);
  const escapedCanonicalUrl = escapeHtml(canonicalUrl);
  const escapedOgImage = escapeHtml(ogImage);
  const html = `<!doctype html>
<html lang="${language === "zh" ? "zh-CN" : "en"}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="canonical" href="${escapedCanonicalUrl}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Neverlabs" />
    <meta property="og:url" content="${escapedCanonicalUrl}" />
    <meta property="og:title" content="${escapedTitle}" />
    <meta property="og:image" content="${escapedOgImage}" />
    <meta property="og:image:secure_url" content="${escapedOgImage}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapedTitle}" />
    <meta name="twitter:image" content="${escapedOgImage}" />
    <title>${escapedTitle}</title>
  </head>
  <body>
    <main><h1>${escapedTitle}</h1></main>
  </body>
</html>`;

  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.status(200).end(request.method === "HEAD" ? undefined : html);
}
