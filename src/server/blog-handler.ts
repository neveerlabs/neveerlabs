import {
  hasJsonContentType,
  hasValidSession,
  isAdminAuthConfigured,
  isSameOrigin,
  readJsonBody,
  type AdminRequest,
  type AdminResponse,
} from "./admin-handler.js";
import { trackDatabaseActivity } from "./database-activity.js";
import {
  createServiceRoleClient,
  logSafeError,
  RequestBodyError,
  ServerConfigurationError,
  type Environment,
} from "./security.js";
import {
  enqueueCleanup,
  mediaObjectKeyFromUrl,
  skipCleanup,
  tryCleanupNow,
  type CleanupResult,
  type CleanupRequest,
} from "./storage-cleanup.js";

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
type ServiceRoleClientFactory = (
  env: Environment,
) => ReturnType<typeof createServiceRoleClient>;

const emptyLocalizedText: LocalizedText = { en: "", zh: "" };

function respond(response: AdminResponse, status: number, body: unknown): void {
  response.status(status).json(body);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isLocalizedText(value: unknown): value is LocalizedText {
  return isRecord(value) &&
    Object.keys(value).every((key) => key === "en" || key === "zh") &&
    typeof value.en === "string" &&
    typeof value.zh === "string" &&
    value.en.length <= 150_000 &&
    value.zh.length <= 150_000;
}

function cleanSlug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function isValidBlogSlug(value: string): boolean {
  return value.length <= 120 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function sanitizeTags(value: unknown): string[] | null {
  if (
    !Array.isArray(value) ||
    value.length > 30 ||
    !value.every((tag) =>
      typeof tag === "string" &&
      tag.trim().length <= 50 &&
      !/[\u0000-\u001f\u007f]/.test(tag)
    )
  ) return null;
  return [...new Set(value.map((tag: string) => tag.trim()).filter(Boolean))];
}

function parsePublishedAt(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
  ) return undefined;
  const timestamp = Date.parse(value);
  const datePart = value.slice(0, 10);
  const dateOnly = new Date(`${datePart}T00:00:00.000Z`);
  if (
    Number.isNaN(timestamp) ||
    Number.isNaN(dateOnly.getTime()) ||
    dateOnly.toISOString().slice(0, 10) !== datePart
  ) return undefined;
  return new Date(timestamp).toISOString();
}

export function getBlogInputError(input: Record<string, unknown>): string | null {
  const allowedFields = [
    "slug", "title", "excerpt", "content", "tags", "cover_image",
    "status", "featured", "published_at",
  ];
  const unexpected = Object.keys(input).find((key) => !allowedFields.includes(key));
  if (unexpected) return "Unexpected fields are not allowed.";

  for (const key of ["title", "excerpt", "content"] as const) {
    if (key in input && !isLocalizedText(input[key])) {
      return `"${key}" must contain English and Chinese strings.`;
    }
  }
  if ("title" in input) {
    const title = input.title as LocalizedText;
    if (title.en.length > 500 || title.zh.length > 500) {
      return '"title" must not exceed 500 characters per language.';
    }
  }
  if ("excerpt" in input) {
    const excerpt = input.excerpt as LocalizedText;
    if (excerpt.en.length > 5000 || excerpt.zh.length > 5000) {
      return '"excerpt" must not exceed 5000 characters per language.';
    }
  }
  if ("slug" in input && (
    typeof input.slug !== "string" ||
    input.slug.length > 120 ||
    (input.slug.trim() !== "" && !isValidBlogSlug(input.slug))
  )) {
    return '"slug" must be a URL-safe lowercase slug.';
  }
  if ("tags" in input && sanitizeTags(input.tags) === null) {
    return '"tags" must be an array.';
  }
  if ("cover_image" in input &&
    input.cover_image !== null &&
    input.cover_image !== "" &&
    (typeof input.cover_image !== "string" ||
      input.cover_image.length > 2048 ||
      /[\u0000-\u001f\u007f\\]/.test(input.cover_image))) {
    return '"cover_image" must be a safe URL/path or null.';
  }
  if (typeof input.cover_image === "string") {
    const coverImage = input.cover_image;
    if (coverImage === "") return null;
    if (coverImage.startsWith("/")) {
      const path = coverImage.split(/[?#]/, 1)[0]!;
      let unsafeSegment = false;
      for (const segment of path.split("/")) {
        try {
          const decoded = decodeURIComponent(segment);
          if (
            decoded === "." ||
            decoded === ".." ||
            decoded.includes("/") ||
            decoded.includes("\\") ||
            /[\u0000-\u001f\u007f]/.test(decoded)
          ) unsafeSegment = true;
        } catch {
          unsafeSegment = true;
        }
      }
      if (path.startsWith("//") || unsafeSegment) {
        return '"cover_image" must be a safe URL/path or null.';
      }
    } else {
      try {
        const url = new URL(coverImage);
        if (url.protocol !== "https:" || url.username || url.password) {
          return '"cover_image" must be an HTTPS URL or local path.';
        }
      } catch {
        return '"cover_image" must be an HTTPS URL or local path.';
      }
    }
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
  const requestedSlug = typeof input.slug === "string" && input.slug.trim() !== ""
    ? input.slug.trim()
    : cleanSlug(title.en);
  if (!isValidBlogSlug(requestedSlug)) {
    return "A valid URL-safe slug or non-empty English title is required.";
  }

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
    cover_image: !input.cover_image
      ? null
      : input.cover_image as string | null,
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
    const slug = input.slug as string;
    if (!isValidBlogSlug(slug)) return "A valid URL-safe slug is required.";
    fields.slug = slug;
  }
  for (const key of ["title", "excerpt", "content"] as const) {
    if (key in input) fields[key] = input[key] as LocalizedText;
  }
  if ("tags" in input) fields.tags = sanitizeTags(input.tags)!;
  if ("cover_image" in input) {
    fields.cover_image = input.cover_image
      ? input.cover_image as string
      : null;
  }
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
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");

  const method = request.method ?? "GET";
  const mutating = method === "POST" || method === "PUT" || method === "DELETE";
  if (!["GET", "POST", "PUT", "DELETE"].includes(method)) {
    response.setHeader("Allow", "GET, POST, PUT, DELETE");
    respond(response, 405, { error: "Method not allowed." });
    return;
  }
  if (mutating && !isSameOrigin(request, env)) {
    respond(response, 403, { error: "Request origin is not allowed." });
    return;
  }
  if (!isAdminAuthConfigured(env)) {
    respond(response, 503, { error: "Admin blog service is temporarily unavailable." });
    return;
  }
  if (!hasValidSession(request, env)) {
    respond(response, 401, { error: "Admin authentication is required." });
    return;
  }

  const url = new URL(request.url ?? "/api/admin/blog", "http://localhost");
  const allowedQuery = method === "PUT" || method === "DELETE" ? ["id"] : [];
  const queryKeys = [...new Set(url.searchParams.keys())];
  if (
    !queryKeys.every((key) =>
      allowedQuery.includes(key) && url.searchParams.getAll(key).length === 1
    )
  ) {
    respond(response, 400, { error: "Invalid blog query parameters." });
    return;
  }
  if ((method === "POST" || method === "PUT") && !hasJsonContentType(request)) {
    respond(response, 415, { error: "Content-Type must be application/json." });
    return;
  }
  const id = url.searchParams.get("id");
  if ((method === "PUT" || method === "DELETE") && (!id || !isUuid(id))) {
    respond(response, 400, { error: "A valid blog post id is required." });
    return;
  }

  try {
    const supabase = clientFactory(env);
    await trackDatabaseActivity(supabase);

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
      const inputError = getBlogInputError(body);
      if (inputError) {
        respond(response, 422, { error: inputError });
        return;
      }
      const fields = createPostFields(body);
      if (typeof fields === "string") {
        respond(response, 422, { error: fields });
        return;
      }
      const { data, error } = await supabase
        .from("blog_posts")
        .insert(fields)
        .select("*")
        .single();
      if (error) {
        if (error.code === "23505") {
          respond(response, 409, { error: "A blog post with that slug already exists." });
          return;
        }
        throw error;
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
      const inputError = getBlogInputError(body);
      if (inputError) {
        respond(response, 422, { error: inputError });
        return;
      }
      if (Object.keys(body).length === 0) {
        respond(response, 422, { error: "At least one blog post field is required." });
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
        respond(response, 422, { error: fields });
        return;
      }
      const { data, error } = await supabase
        .from("blog_posts")
        .update(fields)
        .eq("id", id)
        .select("*")
        .single();
      if (error) {
        if (error.code === "23505") {
          respond(response, 409, { error: "A blog post with that slug already exists." });
          return;
        }
        throw error;
      }
      respond(response, 200, data);
      return;
    }

    if (method === "DELETE") {
      const { data: post, error: readError } = await supabase
        .from("blog_posts")
        .select("id,cover_image")
        .eq("id", id)
        .maybeSingle();
      if (readError) throw readError;
      if (!post) {
        respond(response, 404, { error: "Blog post not found." });
        return;
      }

      const coverKey = mediaObjectKeyFromUrl(post.cover_image, env);
      const cleanupRequest: CleanupRequest | null = coverKey
        ? { target: "media", bucket: "project-media", objectKey: coverKey, reason: "blog_delete" }
        : null;
      if (cleanupRequest) {
        try {
          await enqueueCleanup(supabase, cleanupRequest);
        } catch (error) {
          logSafeError("Blog cover cleanup could not be queued:", error);
          respond(response, 503, {
            error: "Blog post was not deleted because cover cleanup could not be queued.",
          });
          return;
        }
      }

      const { data, error } = await supabase
        .from("blog_posts")
        .delete()
        .eq("id", id)
        .select("id")
        .maybeSingle();
      if (error) {
        if (cleanupRequest) {
          try {
            await skipCleanup(supabase, cleanupRequest);
          } catch (cleanupError) {
            logSafeError("Blog cover cleanup queue could not be cancelled:", cleanupError);
          }
        }
        throw error;
      }
      if (!data) {
        if (cleanupRequest) {
          try {
            await skipCleanup(supabase, cleanupRequest);
          } catch (cleanupError) {
            logSafeError("Blog cover cleanup queue could not be cancelled:", cleanupError);
          }
        }
        respond(response, 404, { error: "Blog post not found." });
        return;
      }

      const cleanedStorage = [];
      const queued = [];
      const skippedStorage = [];
      const warnings = [];
      if (cleanupRequest) {
        let result: CleanupResult;
        try {
          result = await tryCleanupNow(supabase, cleanupRequest, { env });
        } catch (error) {
          logSafeError("Blog cover cleanup deferred:", error);
          result = { status: "pending", error: "Storage cleanup deferred." };
        }
        if (result.status === "resolved") {
          cleanedStorage.push({ target: "media", bucket: cleanupRequest.bucket, objectKey: cleanupRequest.objectKey });
        } else if (result.status === "skipped") {
          skippedStorage.push({ target: "media", bucket: cleanupRequest.bucket, objectKey: cleanupRequest.objectKey });
          warnings.push({ target: "media", objectKey: cleanupRequest.objectKey, error: "Object remains referenced." });
        } else {
          queued.push({ target: "media", bucket: cleanupRequest.bucket, objectKey: cleanupRequest.objectKey });
          warnings.push({ target: "media", objectKey: cleanupRequest.objectKey, error: result.error });
        }
      }
      respond(response, 200, {
        deleted: data.id,
        cleanedStorage,
        queued,
        skippedStorage,
        warnings,
      });
      return;
    }

  } catch (error) {
    logSafeError("Admin blog API request failed:", error);
    if (error instanceof RequestBodyError) {
      respond(response, error.status, { error: error.message });
    } else if (error instanceof ServerConfigurationError) {
      respond(response, 503, { error: "Admin blog service is temporarily unavailable." });
    } else {
      respond(response, 500, { error: "Admin blog request failed." });
    }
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
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");

  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    respond(response, 405, { error: "Method not allowed." });
    return;
  }

  const url = new URL(request.url ?? "/api/blog", "http://localhost");
  const keys = [...new Set(url.searchParams.keys())];
  if (
    !keys.every((key) =>
      key === "slug" && url.searchParams.getAll(key).length === 1
    )
  ) {
    response.setHeader("Cache-Control", "no-store");
    respond(response, 400, { error: "Invalid blog query parameters." });
    return;
  }
  const slug = url.searchParams.get("slug");
  if (slug !== null && !isValidBlogSlug(slug)) {
    response.setHeader("Cache-Control", "no-store");
    respond(response, 400, { error: "Invalid blog slug." });
    return;
  }

  try {
    const supabase = clientFactory(env);
    await trackDatabaseActivity(supabase);
    if (slug !== null) {
      const { data, error } = await supabase
        .from("blog_posts")
        .select("id,slug,title,excerpt,content,tags,cover_image,featured,published_at,created_at")
        .eq("slug", slug)
        .eq("status", "published")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        respond(response, 404, { error: "Blog post not found." });
        return;
      }
      response.setHeader(
        "Cache-Control",
        "public, s-maxage=600, stale-while-revalidate=1200",
      );
      respond(response, 200, data);
      return;
    }

    const { data, error } = await supabase
      .from("blog_posts")
      .select("id,slug,title,excerpt,content,tags,cover_image,featured,published_at,created_at")
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    response.setHeader(
      "Cache-Control",
      "public, s-maxage=300, stale-while-revalidate=600",
    );
    respond(response, 200, data ?? []);
  } catch (error) {
    logSafeError("Public blog API request failed:", error);
    response.setHeader("Cache-Control", "no-store");
    respond(response, 503, { error: "Blog posts are temporarily unavailable." });
  }
}
