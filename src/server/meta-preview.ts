import { previewOrigin, type PreviewRequest } from "./project-preview.js";
import { projectSlug } from "../utils/projectSlug.js";
import { isValidBlogSlug } from "./blog-handler.js";
import { plainMarkdownText } from "../utils/markdownText.js";
import { trackDatabaseActivity } from "./database-activity.js";
import {
  createServiceRoleClient,
  logSafeError,
  type Environment,
} from "./security.js";

type ServiceRoleClientFactory = (
  env: Environment,
) => ReturnType<typeof createServiceRoleClient>;

type LocalizedText = { en: string; zh: string };

interface BlogPreviewSource {
  title: LocalizedText;
  excerpt: LocalizedText;
  content: LocalizedText;
  cover_image: string | null;
}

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

function localizedText(
  value: LocalizedText | null | undefined,
  language: "en" | "zh",
): string {
  if (!value) return "";
  return value[language] || value.en || value.zh || "";
}

function blogDescription(
  post: BlogPreviewSource,
  language: "en" | "zh",
): string {
  const excerpt = localizedText(post.excerpt, language).trim();
  const content = excerpt ||
    plainMarkdownText(localizedText(post.content, language));
  if (content.length <= 200) return content;
  const excerptLimit = content.slice(0, 200).trimEnd();
  const lastWordBoundary = excerptLimit.lastIndexOf(" ");
  const endIndex = lastWordBoundary > 140 ? lastWordBoundary : excerptLimit.length;
  return `${excerptLimit.slice(0, endIndex)}…`;
}

function metaParams(requestUrl: URL): {
  language: "en" | "zh" | null;
  type: "project" | "blog" | null;
  id: string | null;
} {
  const queryLanguage = requestUrl.searchParams.get("lang");
  const queryType = requestUrl.searchParams.get("type");
  const queryId = requestUrl.searchParams.get("id")?.trim() ?? null;
  const hasValidQuery =
    (queryLanguage === "en" || queryLanguage === "zh") &&
    (queryType === "project" || queryType === "blog") &&
    Boolean(queryId) &&
    queryId !== ":project" &&
    queryId !== ":slug";
  if (hasValidQuery) {
    return {
      language: queryLanguage,
      type: queryType,
      id: queryId,
    };
  }

  const projectMatch =
    requestUrl.pathname.match(/^\/(en|zh)\/projects\/([^/]+)\/?$/) ??
    requestUrl.pathname.match(/^\/api\/project-preview-route\/(en|zh)\/([^/]+)\/?$/);
  if (projectMatch) {
    try {
      return {
        language: projectMatch[1] as "en" | "zh",
        type: "project",
        id: decodeURIComponent(projectMatch[2]),
      };
    } catch {
      return { language: null, type: null, id: null };
    }
  }

  const blogMatch =
    requestUrl.pathname.match(/^\/(en|zh)\/blog\/([^/]+)\/?$/) ??
    requestUrl.pathname.match(/^\/api\/meta-route\/(en|zh)\/blog\/([^/]+)\/?$/);
  if (blogMatch) {
    try {
      return {
        language: blogMatch[1] as "en" | "zh",
        type: "blog",
        id: decodeURIComponent(blogMatch[2]),
      };
    } catch {
      return { language: null, type: null, id: null };
    }
  }

  return { language: null, type: null, id: null };
}

export async function handleMetaPreviewRequest(
  request: PreviewRequest,
  response: MetaResponse,
  env: Environment = process.env,
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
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

  const { language, type, id } = metaParams(requestUrl);
  const fallbackImage = new URL("/images/og-preview.png", origin).href;
  let ogImage = fallbackImage;
  let canonicalUrl = `${origin}/`;
  let ogType = "website";
  let title = "neverlabs";
  let description = "";
  let blogPost: BlogPreviewSource | null = null;

  if (language) {
    canonicalUrl = `${origin}/${language}/`;
    if (type === "project" && id && id.length <= 160 && projectSlug(id)) {
      const projectId = projectSlug(id);
      ogImage = new URL(
        `/api/og?type=project&id=${encodeURIComponent(projectId)}`,
        origin,
      ).href;
      canonicalUrl = `${origin}/${language}/projects/${encodeURIComponent(projectId)}`;
    } else if (type === "blog" && id && isValidBlogSlug(id)) {
      try {
        const supabase = clientFactory(env);
        await trackDatabaseActivity(supabase);
        const { data, error } = await supabase
          .from("blog_posts")
          .select("title,excerpt,content,cover_image")
          .eq("slug", id)
          .eq("status", "published")
          .maybeSingle();
        if (error) throw error;
        if (
          data &&
          typeof data.title === "object" &&
          typeof data.excerpt === "object" &&
          typeof data.content === "object"
        ) {
          blogPost = data as BlogPreviewSource;
        }
      } catch (error) {
        logSafeError("Blog meta preview request failed:", error);
      }

      ogImage = new URL(
        `/api/og?type=blog&id=${encodeURIComponent(id)}`,
        origin,
      ).href;
      canonicalUrl = `${origin}/${language}/blog/${encodeURIComponent(id)}`;
      ogType = "article";
      title = blogPost
        ? localizedText(blogPost.title, language).trim() || "neverlabs"
        : "neverlabs";
      description = blogPost
        ? blogDescription(blogPost, language)
        : "";
    }
  }

  const escapedTitle = escapeHtml(title);
  const escapedDescription = escapeHtml(description);
  const escapedCanonicalUrl = escapeHtml(canonicalUrl);
  const escapedOgImage = escapeHtml(ogImage);
  const html = `<!doctype html>
<html lang="${language === "zh" ? "zh-CN" : "en"}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    ${description ? `<meta name="description" content="${escapedDescription}" />` : ""}
    <link rel="canonical" href="${escapedCanonicalUrl}" />
    <meta property="og:type" content="${ogType}" />
    <meta property="og:site_name" content="Neverlabs" />
    <meta property="og:url" content="${escapedCanonicalUrl}" />
    <meta property="og:title" content="${escapedTitle}" />
    ${description ? `<meta property="og:description" content="${escapedDescription}" />` : ""}
    <meta property="og:image" content="${escapedOgImage}" />
    <meta property="og:image:secure_url" content="${escapedOgImage}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapedTitle}" />
    ${description ? `<meta name="twitter:description" content="${escapedDescription}" />` : ""}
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
