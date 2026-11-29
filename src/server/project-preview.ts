import { createClient } from "@supabase/supabase-js";
import type { Language } from "../types/projects.js";
import {
  renderProjectPreviewHtml,
  type ProjectPreviewSource,
} from "../utils/projectPreview.js";
import { projectSlug } from "../utils/projectSlug.js";
import { trackDatabaseActivity } from "./database-activity.js";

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

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function isProjectPreviewSource(value: unknown): value is ProjectPreviewSource {
  if (!value || typeof value !== "object") return false;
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
  return "primary_media" in value &&
    (typeof value.primary_media === "string" || value.primary_media === null);
}

export async function handleProjectPreviewRequest(
  request: PreviewRequest,
  response: PreviewResponse,
  env: Environment = process.env,
): Promise<void> {
  response.setHeader("X-Content-Type-Options", "nosniff");

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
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

    const requestedSlug = projectSlug(projectName).toLowerCase();
    const match = (projects ?? []).find((candidate) =>
      isProjectPreviewSource(candidate) &&
      projectSlug(candidate.name).toLowerCase() === requestedSlug
    );
    if (isProjectPreviewSource(match)) project = match;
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
    firstHeader(request.headers["x-forwarded-host"]) ??
    request.headers.host ??
    "localhost";
  const protocol =
    firstHeader(request.headers["x-forwarded-proto"]) ??
    (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  const origin = `${protocol}://${host}`;

  response.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.status(200).end(
    request.method === "HEAD"
      ? undefined
      : renderProjectPreviewHtml(project, languageParam as Language, origin),
  );
}
