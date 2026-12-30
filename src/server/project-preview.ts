import type { Language } from "../types/projects.js";
import {
  renderProjectPreviewHtml,
  type ProjectPreviewSource,
} from "../utils/projectPreview.js";
import { projectSlug } from "../utils/projectSlug.js";
import { trackDatabaseActivity } from "./database-activity.js";
import {
  createServiceRoleClient,
  logSafeError,
  type Environment,
} from "./security.js";

type ServiceRoleClientFactory = (
  env: Environment,
) => ReturnType<typeof createServiceRoleClient>;

export interface PreviewRequest {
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

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.length === 1 ? value[0] : undefined : value;
}

function deploymentOrigin(env: Environment): string | null {
  const configuredOrigin =
    env.SITE_URL ||
    env.URL ||
    env.DEPLOY_PRIME_URL ||
    (env.VERCEL_ENV === "production" && env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "") ||
    (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : "") ||
    env.CF_PAGES_URL ||
    "";
  if (configuredOrigin) {
    try {
      const parsed = new URL(
        configuredOrigin.includes("://")
          ? configuredOrigin
          : `https://${configuredOrigin}`,
      );
      if (
        (parsed.protocol === "https:" ||
          (env.NODE_ENV !== "production" &&
            parsed.protocol === "http:" &&
            ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname))) &&
        !parsed.username &&
        !parsed.password &&
        (parsed.pathname === "/" || parsed.pathname === "") &&
        !parsed.search &&
        !parsed.hash
      ) {
        return parsed.origin;
      }
    } catch {
      return null;
    }
    return null;
  }
  return null;
}

export function previewOrigin(request: PreviewRequest, env: Environment): string | null {
  const deployment = deploymentOrigin(env);
  if (deployment) return deployment;
  if (env.NODE_ENV === "production") return null;

  const host = firstHeader(request.headers.host);
  const forwardedProtocol = firstHeader(request.headers["x-forwarded-proto"]);
  const protocol = forwardedProtocol || "http";
  if (!host || (protocol !== "http" && protocol !== "https")) return null;
  try {
    const parsed = new URL(`${protocol}://${host}`);
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) return null;
    return parsed.origin;
  } catch {
    return null;
  }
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

function previewParams(requestUrl: URL): {
  language: string | null;
  projectName: string | null;
} {
  const language = requestUrl.searchParams.get("lang");
  const projectName = requestUrl.searchParams.get("name")?.trim() ?? null;
  if (
    (language === "en" || language === "zh") &&
    projectName &&
    projectName !== ":project"
  ) {
    return { language, projectName };
  }

  const pathMatch =
    requestUrl.pathname.match(/^\/(en|zh)\/projects\/([^/]+)\/?$/) ??
    requestUrl.pathname.match(/^\/api\/project-preview-route\/(en|zh)\/([^/]+)\/?$/);
  if (!pathMatch) return { language: null, projectName: null };

  try {
    return {
      language: pathMatch[1],
      projectName: decodeURIComponent(pathMatch[2]),
    };
  } catch {
    return { language: null, projectName: null };
  }
}

export async function handleProjectPreviewRequest(
  request: PreviewRequest,
  response: PreviewResponse,
  env: Environment = process.env,
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(405).end("Method not allowed.");
    return;
  }

  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url ?? "/api/project-preview", "http://localhost");
  } catch {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(400).end("Invalid project preview request.");
    return;
  }
  if ([...new Set(requestUrl.searchParams.keys())].some((key) =>
    !["lang", "name"].includes(key) ||
    requestUrl.searchParams.getAll(key).length !== 1
  )) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(400).end("Invalid project preview request.");
    return;
  }
  const { language: languageParam, projectName } = previewParams(requestUrl);
  if (
    (languageParam !== "en" && languageParam !== "zh") ||
    !projectName ||
    projectName.length > 160 ||
    projectName.includes("/") ||
    projectName.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(projectName)
  ) {
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(400).end("Invalid project preview request.");
    return;
  }

  const origin = previewOrigin(request, env);
  if (!origin) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(503).end("Project preview is temporarily unavailable.");
    return;
  }

  let project: ProjectPreviewSource | undefined;
  try {
    const supabase = clientFactory(env);
    await trackDatabaseActivity(supabase);
    const { data: projects, error } = await supabase
      .from("projects")
      .select("name,description,primary_media")
      .in("visibility", ["public", "private"])
      .limit(500);
    if (error) throw error;

    const requestedSlug = projectSlug(projectName).toLowerCase();
    const match = (projects ?? []).find((candidate) =>
      isProjectPreviewSource(candidate) &&
      projectSlug(candidate.name).toLowerCase() === requestedSlug
    );
    if (isProjectPreviewSource(match)) project = match;
  } catch (error) {
    logSafeError("Project preview request failed:", error);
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

  response.setHeader(
    "Cache-Control",
    "public, s-maxage=600, stale-while-revalidate=1200",
  );
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.status(200).end(
    request.method === "HEAD"
      ? undefined
      : renderProjectPreviewHtml(project, languageParam as Language, origin),
  );
}
