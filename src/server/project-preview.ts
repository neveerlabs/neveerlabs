import { createClient } from "@supabase/supabase-js";
import type { Language } from "../types/projects.js";
import { trackDatabaseActivity } from "./database-activity.js";
import {
  projectPreviewDescription,
  projectPreviewImage,
  projectPreviewTitle,
  type ProjectPreviewSource,
} from "../utils/projectPreview.js";
import { projectSlug } from "../utils/projectSlug.js";

interface PreviewRequest {
  method?: string;
  url?: string;
  headers: {
    host?: string;
    "x-forwarded-host"?: string | string[];
    "x-forwarded-proto"?: string | string[];
  };
}

interface PreviewResponse {
  status(code: number): PreviewResponse;
  setHeader(name: string, value: string | number | readonly string[]): PreviewResponse;
  end(body?: string): PreviewResponse;
}

type Environment = Record<string, string | undefined>;

function isProjectPreviewData(value: unknown): value is ProjectPreviewSource {
  if (typeof value !== "object" || value === null) return false;
  if (!("name" in value) || typeof value.name !== "string") return false;
  if (
    !("description" in value) ||
    typeof value.description !== "object" ||
    value.description === null ||
    !("en" in value.description) ||
    typeof value.description.en !== "string" ||
    !("zh" in value.description) ||
    typeof value.description.zh !== "string"
  ) {
    return false;
  }
  if (!("primary_media" in value)) return false;
  if (typeof value.primary_media !== "string" && value.primary_media !== null) return false;
  return true;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&#39;");
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function renderProjectPreviewHtml(
  project: ProjectPreviewSource,
  language: Language,
  origin: string,
): string {
  const title = projectPreviewTitle(project);
  const description = projectPreviewDescription(project, language);
  const canonicalUrl = `${origin}/${language}/projects/${encodeURIComponent(projectSlug(project.name))}`;
  const relativeImage = projectPreviewImage(project) ?? "/images/og-preview.png";
  const imageUrl = new URL(relativeImage, origin).href;
  const escapedTitle = escapeHtml(title);
  const escapedDescription = escapeHtml(description);
  const escapedCanonicalUrl = escapeHtml(canonicalUrl);
  const escapedImageUrl = escapeHtml(imageUrl);

  return `<!doctype html>
<html lang="${language === "zh" ? "zh-CN" : "en"}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="${escapedDescription}" />
    <link rel="canonical" href="${escapedCanonicalUrl}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Neverlabs" />
    <meta property="og:url" content="${escapedCanonicalUrl}" />
    <meta property="og:title" content="${escapedTitle}" />
    <meta property="og:description" content="${escapedDescription}" />
    <meta property="og:image" content="${escapedImageUrl}" />
    <meta property="og:image:secure_url" content="${escapedImageUrl}" />
    <meta property="og:image:alt" content="${escapedTitle}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapedTitle}" />
    <meta name="twitter:description" content="${escapedDescription}" />
    <meta name="twitter:image" content="${escapedImageUrl}" />
    <title>${escapedTitle}</title>
  </head>
  <body>
    <main>
      <h1>${escapedTitle}</h1>
      <p>${escapedDescription}</p>
      <img src="${escapedImageUrl}" alt="${escapedTitle}" />
    </main>
  </body>
</html>`;
}

export async function handleProjectPreviewRequest(
  request: PreviewRequest,
  response: PreviewResponse,
  env: Environment = process.env,
): Promise<void> {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(405).end("Method not allowed.");
    return;
  }

  const requestUrl = new URL(
    request.url ?? "/api/project-preview",
    `https://${request.headers.host ?? "localhost"}`,
  );
  const languageParam = requestUrl.searchParams.get("lang");
  const projectName = requestUrl.searchParams.get("name")?.trim();
  if (
    (languageParam !== "en" && languageParam !== "zh") ||
    !projectName
  ) {
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(400).end("Invalid project preview request.");
    return;
  }

  const supabaseUrl = env.SUPABASE_URL;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(503).end("Project preview is temporarily unavailable.");
    return;
  }

  let project: ProjectPreviewSource | undefined;
  try {
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    await trackDatabaseActivity(supabase);
    const { data: projects, error } = await supabase
      .from("projects")
      .select("name,description,primary_media")
      .eq("visibility", "public");
    if (error) throw error;

    const matchedProject = (projects ?? []).find((candidate) =>
      isProjectPreviewData(candidate) && (
        candidate.name === projectName ||
        candidate.name.toLowerCase() === projectName.toLowerCase() ||
        projectSlug(candidate.name).toLowerCase() === projectSlug(projectName).toLowerCase()
      )
    );
    if (isProjectPreviewData(matchedProject)) project = matchedProject;
  } catch (error) {
    console.error("Project preview request failed:", error);
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(503).end("Project preview is temporarily unavailable.");
    return;
  }

  if (!project) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(404).end("Project not found.");
    return;
  }

  const host =
    headerValue(request.headers["x-forwarded-host"]) ??
    request.headers.host ??
    "localhost";
  const forwardedProtocol = headerValue(request.headers["x-forwarded-proto"]);
  const protocol = forwardedProtocol ??
    (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  const origin = `${protocol}://${host}`;

  response.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.status(200).end(
    renderProjectPreviewHtml(project, languageParam, origin),
  );
}
