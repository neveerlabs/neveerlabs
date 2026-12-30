import { isValidBlogSlug } from "./blog-handler.js";
import { trackDatabaseActivity } from "./database-activity.js";
import {
  createServiceRoleClient,
  logSafeError,
  type Environment,
} from "./security.js";
import { projectSlug } from "../utils/projectSlug.js";

type ServiceRoleClientFactory = (
  env: Environment,
) => ReturnType<typeof createServiceRoleClient>;

interface OgImageRequest {
  method?: string;
  url?: string;
}

interface OgImageResponse {
  status(code: number): OgImageResponse;
  setHeader(name: string, value: string | number | readonly string[]): OgImageResponse;
  end(body?: string): OgImageResponse;
}

const fallbackImagePath = "/images/og-preview.png";

function validImageUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return false;

  if (value.startsWith("/")) {
    if (value.startsWith("//")) return false;
    try {
      const url = new URL(value, "https://neverlabs.invalid");
      return url.pathname === value.split(/[?#]/, 1)[0];
    } catch {
      return false;
    }
  }

  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validProjectName(value: string): boolean {
  return value.length <= 160 &&
    !value.includes("/") &&
    !value.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(value);
}

function redirect(response: OgImageResponse, location: string): void {
  response.setHeader("Location", location);
  response.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.status(302).end();
}

export async function handleOgImageRequest(
  request: OgImageRequest,
  response: OgImageResponse,
  env: Environment = process.env,
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
): Promise<void> {
  response.setHeader("X-Content-Type-Options", "nosniff");

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    response.status(405).end("Method not allowed.");
    return;
  }

  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url ?? "/api/og", "http://localhost");
  } catch {
    redirect(response, fallbackImagePath);
    return;
  }

  const keys = [...new Set(requestUrl.searchParams.keys())];
  if (
    keys.some((key) => !["type", "id"].includes(key)) ||
    ["type", "id"].some((key) => requestUrl.searchParams.getAll(key).length > 1)
  ) {
    redirect(response, fallbackImagePath);
    return;
  }

  const type = requestUrl.searchParams.get("type");
  const id = requestUrl.searchParams.get("id")?.trim();
  if (!type || !id) {
    redirect(response, fallbackImagePath);
    return;
  }

  let imageUrl: string | null = null;
  try {
    const supabase = clientFactory(env);
    await trackDatabaseActivity(supabase);

    if (type === "project" && validProjectName(id)) {
      const requestedSlug = projectSlug(id).toLowerCase();
      const { data: projects, error } = await supabase
        .from("projects")
        .select("name,primary_media")
        .in("visibility", ["public", "private"])
        .limit(500);
      if (error) throw error;
      const project = (projects ?? []).find((candidate) =>
        typeof candidate.name === "string" &&
        projectSlug(candidate.name).toLowerCase() === requestedSlug
      );
      if (project && validImageUrl(project.primary_media)) {
        imageUrl = project.primary_media;
      }
    } else if (type === "blog" && isValidBlogSlug(id)) {
      const { data: post, error } = await supabase
        .from("blog_posts")
        .select("cover_image")
        .eq("slug", id)
        .eq("status", "published")
        .maybeSingle();
      if (error) throw error;
      if (post && validImageUrl(post.cover_image)) {
        imageUrl = post.cover_image;
      }
    }
  } catch (error) {
    logSafeError("OG image request failed:", error);
  }

  redirect(response, imageUrl ?? fallbackImagePath);
}
