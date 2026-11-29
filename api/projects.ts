import { createClient } from "@supabase/supabase-js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Language, Project } from "../src/types/projects.js";
import { attachContributorAssignments } from "../src/server/contributor-data.js";
import { trackDatabaseActivity } from "../src/server/database-activity.js";
import { projectSlug } from "../src/utils/projectSlug.js";
import {
  renderProjectPreviewHtml,
  type ProjectPreviewSource,
} from "../src/utils/projectPreview.js";

interface ApiRequest {
  method?: string;
  url?: string;
  headers: {
    host?: string;
    "x-forwarded-host"?: string | string[];
    "x-forwarded-proto"?: string | string[];
  };
}

interface ApiResponse {
  status(code: number): ApiResponse;
  setHeader(name: string, value: string | number | readonly string[]): ApiResponse;
  json(body: unknown): ApiResponse;
  end(body?: string): ApiResponse;
}
type Environment = Record<string, string | undefined>;

const cacheControl = "s-maxage=30, stale-while-revalidate=60";

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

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
  return "primary_media" in value &&
    (typeof value.primary_media === "string" || value.primary_media === null);
}

export async function handleProjectsRequest(
  request: ApiRequest,
  response: ApiResponse,
  env: Environment = process.env,
): Promise<void> {
  response.setHeader("Cache-Control", cacheControl);
  response.setHeader("Content-Type", "application/json; charset=utf-8");

  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "Method not allowed." });
    return;
  }

  const supabaseUrl = env.SUPABASE_URL;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Projects API requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
    response.status(500).json({ error: "Projects are temporarily unavailable." });
    return;
  }

  try {
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    await trackDatabaseActivity(supabase);
    const requestUrl = new URL(
      request.url ?? "/api/projects",
      `https://${request.headers.host ?? "localhost"}`,
    );
    if (requestUrl.searchParams.get("footer") === "pinned") {
      response.setHeader("Cache-Control", "no-store");
      const { data: pinnedProjects, error: pinnedProjectsError } = await supabase
        .from("projects")
        .select("id, name, footer_pin_order")
        .eq("visibility", "public")
        .not("footer_pin_order", "is", null)
        .order("footer_pin_order", { ascending: true });

      if (pinnedProjectsError) throw pinnedProjectsError;
      response.status(200).json(pinnedProjects ?? []);
      return;
    }

    const name = requestUrl.searchParams.get("name");

    if (name !== null) {
      const { data: projects, error: projectError } = await supabase
        .from("projects")
        .select("*")
        .eq("visibility", "public");

      if (projectError) throw projectError;
      const requestedName = name.trim();
      const requestedSlug = projectSlug(requestedName).toLowerCase();
      const project = (projects ?? []).find((candidate) =>
        candidate.name === requestedName ||
        candidate.name.toLowerCase() === requestedName.toLowerCase() ||
        projectSlug(candidate.name).toLowerCase() === requestedSlug
      );
      if (!project) {
        response.status(404).json({ error: "Project not found." });
        return;
      }

      if (requestUrl.searchParams.get("preview") === "1") {
        const languageParam = requestUrl.searchParams.get("lang");
        if (languageParam !== "en" && languageParam !== "zh") {
          response.setHeader("Cache-Control", "no-store");
          response.setHeader("Content-Type", "text/plain; charset=utf-8");
          response.status(400).end("Invalid project preview language.");
          return;
        }

        if (!isProjectPreviewData(project)) {
          response.setHeader("Cache-Control", "no-store");
          response.setHeader("Content-Type", "text/plain; charset=utf-8");
          response.status(503).end("Project preview is temporarily unavailable.");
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
        return;
      }

      const { data: changelogs, error: changelogError } = await supabase
        .from("project_changelogs")
        .select("*")
        .eq("project_id", project.id)
        .order("released_at", { ascending: false });

      if (changelogError) throw changelogError;
      const [projectWithContributors] = await attachContributorAssignments(
        supabase,
        [project],
        "project",
      );
      const changelogsWithContributors = await attachContributorAssignments(
        supabase,
        changelogs ?? [],
        "changelog",
      );
      response.status(200).json({
        ...projectWithContributors,
        changelogs: changelogsWithContributors,
      } satisfies Project);
      return;
    }

    const { data: projects, error: projectsError } = await supabase
      .from("projects")
      .select("*")
      .eq("visibility", "public")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false });

    if (projectsError) throw projectsError;
    const projectRows = projects ?? [];
    if (projectRows.length === 0) {
      response.status(200).json([]);
      return;
    }

    const projectIds = projectRows.map((project) => project.id);
    const { data: changelogs, error: changelogError } = await supabase
      .from("project_changelogs")
      .select("*")
      .in("project_id", projectIds)
      .order("released_at", { ascending: false });

    if (changelogError) throw changelogError;

    const projectsWithContributors = await attachContributorAssignments(
      supabase,
      projectRows,
      "project",
    );
    const changelogsWithContributors = await attachContributorAssignments(
      supabase,
      changelogs ?? [],
      "changelog",
    );
    const changelogsByProject = new Map<string, Project["changelogs"]>();
    for (const changelog of changelogsWithContributors) {
      const rows = changelogsByProject.get(changelog.project_id) ?? [];
      rows.push(changelog);
      changelogsByProject.set(changelog.project_id, rows);
    }

    response.status(200).json(
      projectsWithContributors.map((project) => ({
        ...project,
        changelogs: changelogsByProject.get(project.id) ?? [],
      })) satisfies Project[],
    );
  } catch (error) {
    console.error("Projects API request failed:", error);
    response.status(500).json({ error: "Projects are temporarily unavailable." });
  }
}

export default async function projectsHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleProjectsRequest(request, response);
}
