import {
  createServiceRoleClient,
  hasValidSession,
  isSameOrigin,
  readJsonBody,
  type AdminRequest,
  type AdminResponse,
  type Environment,
} from "./admin-handler.js";
import { trackDatabaseActivity } from "./database-activity.js";

type LocalizedText = { en: string; zh: string };
type BlogPostFields = {
  slug: string;
  title: LocalizedText;
  excerpt: LocalizedText;
  content: LocalizedText;
  tags: string[];
  cover_image: string | null;
  status: "draft" | "published";
  featured: boolean;
  published_at: string | null;
};

const emptyLocalizedText: LocalizedText = { en: "", zh: "" };

function respond(response: AdminResponse, status: number, body: unknown): void {
  response.status(status).json(body);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isLocalizedText(value: unknown): value is LocalizedText {
  return isRecord(value) &&
    typeof value.en === "string" &&
    typeof value.zh === "string";
}

function cleanSlug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function sanitizeTags(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return [...new Set(
    value
      .filter((tag): tag is string => typeof tag === "string")
      .map((tag) => tag.trim())
      .filter(Boolean),
  )];
}

function parsePublishedAt(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (typeof value !== "string") return undefined;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? undefined : new Date(timestamp).toISOString();
}

function getInputError(input: Record<string, unknown>): string | null {
  for (const key of ["title", "excerpt", "content"] as const) {
    if (key in input && !isLocalizedText(input[key])) {
      return `"${key}" must contain English and Chinese strings.`;
    }
  }
  if ("slug" in input && typeof input.slug !== "string") {
    return '"slug" must be a string.';
  }
  if ("tags" in input && sanitizeTags(input.tags) === null) {
    return '"tags" must be an array.';
  }
  if ("cover_image" in input &&
    input.cover_image !== null &&
    typeof input.cover_image !== "string") {
    return '"cover_image" must be a string or null.';
  }
  if ("status" in input && input.status !== "draft" && input.status !== "published") {
    return '"status" must be "draft" or "published".';
  }
  if ("featured" in input && typeof input.featured !== "boolean") {
    return '"featured" must be a boolean.';
  }
  if ("published_at" in input && parsePublishedAt(input.published_at) === undefined) {
    return '"published_at" must be a valid timestamp or null.';
  }
  return null;
}

function createPostFields(input: Record<string, unknown>): BlogPostFields | string {
  const title = (input.title as LocalizedText | undefined) ?? emptyLocalizedText;
  const requestedSlug = input.slug === undefined
    ? cleanSlug(title.en)
    : cleanSlug(input.slug as string);
  if (!requestedSlug) return 'A URL-safe slug or non-empty English title is required.';

  const publishedAt = input.published_at === undefined
    ? null
    : parsePublishedAt(input.published_at);
  if (publishedAt === undefined) return '"published_at" must be a valid timestamp or null.';
  const status = (input.status as BlogPostFields["status"] | undefined) ?? "draft";
  return {
    slug: requestedSlug,
    title,
    excerpt: (input.excerpt as LocalizedText | undefined) ?? emptyLocalizedText,
    content: (input.content as LocalizedText | undefined) ?? emptyLocalizedText,
    tags: input.tags === undefined ? [] : sanitizeTags(input.tags)!,
    cover_image: (input.cover_image as string | null | undefined) ?? null,
    status,
    featured: (input.featured as boolean | undefined) ?? false,
    published_at: status === "published" && publishedAt === null
      ? new Date().toISOString()
      : publishedAt,
  };
}

function updatePostFields(
  input: Record<string, unknown>,
  current: { status: string; published_at: string | null },
): Partial<BlogPostFields> | string {
  const fields: Partial<BlogPostFields> = {};
  if ("slug" in input) {
    const slug = cleanSlug(input.slug as string);
    if (!slug) return 'A non-empty URL-safe slug is required.';
    fields.slug = slug;
  }
  for (const key of ["title", "excerpt", "content"] as const) {
    if (key in input) fields[key] = input[key] as LocalizedText;
  }
  if ("tags" in input) fields.tags = sanitizeTags(input.tags)!;
  if ("cover_image" in input) fields.cover_image = input.cover_image as string | null;
  if ("status" in input) fields.status = input.status as BlogPostFields["status"];
  if ("featured" in input) fields.featured = input.featured as boolean;
  if ("published_at" in input) {
    const publishedAt = parsePublishedAt(input.published_at);
    if (publishedAt === undefined) {
      return '"published_at" must be a valid timestamp or null.';
    }
    fields.published_at = publishedAt;
  }

  const status = fields.status ?? current.status;
  const publishedAt = fields.published_at === undefined
    ? current.published_at
    : fields.published_at;
  if (status === "published" && publishedAt === null) {
    fields.published_at = new Date().toISOString();
  }
  return fields;
}

export async function handleBlogAdminRequest(
  request: AdminRequest,
  response: AdminResponse,
  env: Environment = process.env,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");

  const method = request.method ?? "GET";
  const mutating = method === "POST" || method === "PUT" || method === "DELETE";
  if (mutating && !isSameOrigin(request, env)) {
    respond(response, 403, { error: "Request origin is not allowed." });
    return;
  }
  if (!hasValidSession(request, env)) {
    respond(response, 401, { error: "Admin authentication is required." });
    return;
  }

  try {
    const supabase = createServiceRoleClient(env);
    await trackDatabaseActivity(supabase);
    const url = new URL(
      request.url ?? "/api/admin/blog",
      `http://${request.headers.host ?? "localhost"}`,
    );

    if (method === "GET") {
      const { data, error } = await supabase
        .from("blog_posts")
        .select("*")
        .order("updated_at", { ascending: false });
      if (error) throw error;
      respond(response, 200, data ?? []);
      return;
    }

    if (method === "POST") {
      const body = await readJsonBody(request);
      if (!isRecord(body)) {
        respond(response, 400, { error: "A blog post object is required." });
        return;
      }
      const inputError = getInputError(body);
      if (inputError) {
        respond(response, 400, { error: inputError });
        return;
      }
      const fields = createPostFields(body);
      if (typeof fields === "string") {
        respond(response, 400, { error: fields });
        return;
      }
      const { data, error } = await supabase
        .from("blog_posts")
        .insert(fields)
        .select("*")
        .single();
      if (error) {
        respond(response, 400, { error: `Unable to create blog post: ${error.message}` });
        return;
      }
      respond(response, 201, data);
      return;
    }

    if (method === "PUT") {
      const body = await readJsonBody(request);
      if (!isRecord(body)) {
        respond(response, 400, { error: "A blog post object is required." });
        return;
      }
      const inputError = getInputError(body);
      if (inputError) {
        respond(response, 400, { error: inputError });
        return;
      }
      const id = url.searchParams.get("id") ??
        (typeof body.id === "string" ? body.id : null);
      if (!id) {
        respond(response, 400, { error: "A blog post id is required." });
        return;
      }
      const { data: current, error: currentError } = await supabase
        .from("blog_posts")
        .select("status,published_at")
        .eq("id", id)
        .maybeSingle();
      if (currentError) throw currentError;
      if (!current) {
        respond(response, 404, { error: "Blog post not found." });
        return;
      }
      const fields = updatePostFields(body, current);
      if (typeof fields === "string") {
        respond(response, 400, { error: fields });
        return;
      }
      const { data, error } = await supabase
        .from("blog_posts")
        .update(fields)
        .eq("id", id)
        .select("*")
        .single();
      if (error) {
        respond(response, 400, { error: `Unable to update blog post: ${error.message}` });
        return;
      }
      respond(response, 200, data);
      return;
    }

    if (method === "DELETE") {
      const id = url.searchParams.get("id");
      if (!id) {
        respond(response, 400, { error: "A blog post id is required." });
        return;
      }
      const { data, error } = await supabase
        .from("blog_posts")
        .delete()
        .eq("id", id)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        respond(response, 404, { error: "Blog post not found." });
        return;
      }
      respond(response, 200, { deleted: data.id });
      return;
    }

    response.setHeader("Allow", "GET, POST, PUT, DELETE");
    respond(response, 405, { error: "Method not allowed." });
  } catch (error) {
    console.error(
      "Admin blog API request failed:",
      error instanceof Error ? error.message : String(error),
    );
    respond(response, 500, { error: "Admin blog request failed. Check the server logs." });
  }
}

interface PublicBlogRequest {
  method?: string;
  url?: string;
  headers: { host?: string };
}

interface PublicBlogResponse {
  status(code: number): PublicBlogResponse;
  setHeader(name: string, value: string | number | readonly string[]): PublicBlogResponse;
  json(body: unknown): PublicBlogResponse;
}

export async function handlePublicBlogRequest(
  request: PublicBlogRequest,
  response: PublicBlogResponse,
  env: Environment = process.env,
): Promise<void> {
  response.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("X-Content-Type-Options", "nosniff");

  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    respond(response, 405, { error: "Method not allowed." });
    return;
  }

  try {
    const supabase = createServiceRoleClient(env);
    await trackDatabaseActivity(supabase);
    const url = new URL(
      request.url ?? "/api/blog",
      `https://${request.headers.host ?? "localhost"}`,
    );
    const slug = url.searchParams.get("slug");
    if (slug !== null) {
      const { data, error } = await supabase
        .from("blog_posts")
        .select("*")
        .eq("slug", slug)
        .eq("status", "published")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        respond(response, 404, { error: "Blog post not found." });
        return;
      }
      respond(response, 200, data);
      return;
    }

    const { data, error } = await supabase
      .from("blog_posts")
      .select("*")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .order("created_at", { ascending: false });
    if (error) throw error;
    respond(response, 200, data ?? []);
  } catch (error) {
    console.error(
      "Public blog API request failed:",
      error instanceof Error ? error.message : String(error),
    );
    response.setHeader("Cache-Control", "no-store");
    respond(response, 500, { error: "Blog posts are temporarily unavailable." });
  }
}
