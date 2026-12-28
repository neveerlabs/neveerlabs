import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { Project } from "../src/types/projects.js";
import { attachContributorAssignments } from "../src/server/contributor-data.js";
import { trackDatabaseActivity } from "../src/server/database-activity.js";
import {
  createServiceRoleClient,
  logSafeError,
} from "../src/server/security.js";
import { projectSlug } from "../src/utils/projectSlug.js";

interface ApiRequest {
  method?: string;
  url?: string;
  headers: { host?: string };
}

interface ApiResponse {
  status(code: number): ApiResponse;
  setHeader(name: string, value: string | number | readonly string[]): ApiResponse;
  json(body: unknown): ApiResponse;
}
type Environment = Record<string, string | undefined>;
type ServiceRoleClientFactory = (
  env: Environment,
) => ReturnType<typeof createServiceRoleClient>;

const projectListCacheControl =
  "no-store, no-cache, must-revalidate";
const projectDetailCacheControl =
  "no-store, no-cache, must-revalidate";
const publicProjectColumns =
  "id,name,visibility,platform,description,tech_stack,keyword,primary_media,media,url,license_name,license_file_name,created_at,completed_at,sort_order,footer_pin_order";
const publicChangelogColumns =
  "id,project_id,title,version,release,description,media,assets,released_at";

function validQuery(url: URL): boolean {
  const keys = [...new Set(url.searchParams.keys())];
  return keys.every((key) =>
    (key === "name" || key === "footer") &&
    url.searchParams.getAll(key).length === 1
  );
}

export async function handleProjectsRequest(
  request: ApiRequest,
  response: ApiResponse,
  env: Environment = process.env,
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("CDN-Cache-Control", "no-store");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");

  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.status(405).json({ error: "Method not allowed." });
    return;
  }

  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url ?? "/api/projects", "http://localhost");
  } catch {
    response.setHeader("Cache-Control", "no-store");
    response.status(400).json({ error: "Invalid projects query." });
    return;
  }
  const footer = requestUrl.searchParams.get("footer");
  const name = requestUrl.searchParams.get("name");
  if (
    !validQuery(requestUrl) ||
    (footer !== null && footer !== "pinned") ||
    (footer !== null && name !== null) ||
    (name !== null &&
      (!name.trim() ||
        name.length > 160 ||
        name.includes("/") ||
        name.includes("\\") ||
        /[\u0000-\u001f\u007f]/.test(name)))
  ) {
    response.setHeader("Cache-Control", "no-store");
    response.status(400).json({ error: "Invalid projects query." });
    return;
  }

  try {
    const supabase = clientFactory(env);
    await trackDatabaseActivity(supabase);
    if (footer === "pinned") {
      response.setHeader("Cache-Control", "no-store");
      const { data: pinnedProjects, error: pinnedProjectsError } = await supabase
        .from("projects")
        .select("id, name, footer_pin_order")
        .in("visibility", ["public", "private"])
        .not("footer_pin_order", "is", null)
        .order("footer_pin_order", { ascending: true })
        .limit(5);

      if (pinnedProjectsError) throw pinnedProjectsError;
      response.status(200).json(pinnedProjects ?? []);
      return;
    }

    if (name !== null) {
      const { data: projects, error: projectError } = await supabase
        .from("projects")
        .select(publicProjectColumns)
        .in("visibility", ["public", "private"])
        .limit(500);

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

      const { data: changelogs, error: changelogError } = await supabase
        .from("project_changelogs")
        .select(publicChangelogColumns)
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
      response.setHeader("Cache-Control", projectDetailCacheControl);
      response.status(200).json({
        ...projectWithContributors,
        changelogs: changelogsWithContributors,
      } satisfies Project);
      return;
    }

    const { data: projects, error: projectsError } = await supabase
      .from("projects")
      .select(publicProjectColumns)
      .in("visibility", ["public", "private"])
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: false })
      .limit(500);

    if (projectsError) throw projectsError;
    const projectRows = projects ?? [];
    if (projectRows.length === 0) {
      response.setHeader("Cache-Control", projectListCacheControl);
      response.status(200).json([]);
      return;
    }

    const projectIds = projectRows.map((project) => project.id);
    const { data: changelogs, error: changelogError } = await supabase
      .from("project_changelogs")
      .select(publicChangelogColumns)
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

    response.setHeader("Cache-Control", projectListCacheControl);
    response.status(200).json(
      projectsWithContributors.map((project) => ({
        ...project,
        changelogs: changelogsByProject.get(project.id) ?? [],
      })) satisfies Project[],
    );
  } catch (error) {
    logSafeError("Projects API request failed:", error);
    response.setHeader("Cache-Control", "no-store");
    response.status(503).json({ error: "Projects are temporarily unavailable." });
  }
}

export default async function projectsHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  await handleProjectsRequest(request, response);
}
