import { randomUUID } from "node:crypto";
import { hasValidSession } from "./admin-handler.js";
import { trackDatabaseActivity } from "./database-activity.js";
import {
  createServiceRoleClient,
  logSafeError,
  type Environment,
} from "./security.js";
import { deleteObjects } from "./supabase-b-client.js";
import type { ShareFile } from "../types/share.js";

type ServiceRoleClientFactory = (
  env: Environment,
) => ReturnType<typeof createServiceRoleClient>;
type StorageDeleteFactory = (
  objectKeys: string[],
  env: Environment,
) => Promise<void>;

interface ShareRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  [Symbol.asyncIterator](): AsyncIterator<Uint8Array>;
}

interface ShareResponse {
  status(code: number): ShareResponse;
  setHeader(name: string, value: string | number | readonly string[]): ShareResponse;
  json(body: unknown): ShareResponse;
  redirect(url: string, status?: number): ShareResponse;
  end(body?: string): ShareResponse;
}

const maxFileSize = 50 * 1024 * 1024;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validShareFile(value: unknown): value is ShareFile {
  if (!value || typeof value !== "object") return false;
  const file = value as Record<string, unknown>;
  return typeof file.name === "string" &&
    file.name.trim().length > 0 &&
    file.name.length <= 200 &&
    typeof file.url === "string" &&
    file.url.startsWith("https://") &&
    file.url.length <= 4096 &&
    typeof file.size === "number" &&
    Number.isSafeInteger(file.size) &&
    file.size > 0 &&
    file.size <= maxFileSize &&
    typeof file.contentType === "string" &&
    file.contentType.length > 0 &&
    file.contentType.length <= 255 &&
    typeof file.path === "string" &&
    file.path.startsWith("share/") &&
    file.path.length <= 2048;
}

function parseBody(request: ShareRequest): Record<string, unknown> | null {
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
    return null;
  }
  return request.body as Record<string, unknown>;
}

function unauthorized(response: ShareResponse): void {
  response.status(401).json({ error: "Admin authentication is required." });
}

export async function handleSharesAdminRequest(
  request: ShareRequest,
  response: ShareResponse,
  env: Environment = process.env,
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
  storageDelete: StorageDeleteFactory = deleteObjects,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");

  if (!hasValidSession(request, env)) {
    unauthorized(response);
    return;
  }

  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url ?? "/api/shares", "http://localhost");
  } catch {
    response.status(400).json({ error: "Invalid share request." });
    return;
  }

  const method = request.method ?? "GET";
  const id = requestUrl.searchParams.get("id");
  if (method === "GET") {
    try {
      const supabase = clientFactory(env);
      await trackDatabaseActivity(supabase);
      const { data, error } = await supabase
        .from("share")
        .select("id,title,files,expires_at,created_at")
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false });
      if (error) throw error;
      response.status(200).json(data ?? []);
    } catch (error) {
      logSafeError("Share list request failed:", error);
      response.status(503).json({ error: "Shares are temporarily unavailable." });
    }
    return;
  }

  if (method === "POST") {
    const body = parseBody(request);
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    const expiresAt = typeof body?.expiresAt === "string" ? body.expiresAt : "";
    const files = body?.files;
    const requestedId = typeof body?.id === "string" ? body.id : randomUUID();
    const expiry = Date.parse(expiresAt);
    if (
      title.length === 0 ||
      title.length > 200 ||
      !uuidPattern.test(requestedId) ||
      !Number.isFinite(expiry) ||
      expiry <= Date.now() ||
      !Array.isArray(files) ||
      files.length === 0 ||
      files.length > 100 ||
      !files.every(validShareFile)
    ) {
      response.status(400).json({ error: "Invalid share." });
      return;
    }

    try {
      const supabase = clientFactory(env);
      await trackDatabaseActivity(supabase);
      const { data, error } = await supabase
        .from("share")
        .insert({
          id: requestedId,
          title,
          files,
          expires_at: new Date(expiry).toISOString(),
        })
        .select("id,title,files,expires_at,created_at")
        .single();
      if (error) throw error;
      response.status(201).json(data);
    } catch (error) {
      logSafeError("Share create request failed:", error);
      response.status(503).json({ error: "Unable to create share." });
    }
    return;
  }

  if (method === "DELETE" && id && uuidPattern.test(id)) {
    try {
      const supabase = clientFactory(env);
      await trackDatabaseActivity(supabase);
      const { data: share, error: readError } = await supabase
        .from("share")
        .select("id,files")
        .eq("id", id)
        .maybeSingle();
      if (readError) throw readError;
      if (!share) {
        response.status(404).json({ error: "Share not found." });
        return;
      }
      const paths = Array.isArray(share.files)
        ? share.files
          .map((file: unknown) => validShareFile(file) ? file.path : null)
          .filter((path): path is string => Boolean(path))
        : [];
      await storageDelete(paths, env);
      const { error: deleteError } = await supabase
        .from("share")
        .delete()
        .eq("id", id);
      if (deleteError) throw deleteError;
      response.status(200).json({ deleted: true });
    } catch (error) {
      logSafeError("Share delete request failed:", error);
      response.status(503).json({ error: "Unable to delete share." });
    }
    return;
  }

  response.setHeader("Allow", "GET, POST, DELETE");
  response.status(method === "DELETE" ? 400 : 405).json({ error: "Method not allowed." });
}

export async function handlePublicShareRequest(
  request: ShareRequest,
  response: ShareResponse,
  env: Environment = process.env,
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD");
    response.status(405).json({ error: "Method not allowed." });
    return;
  }

  let requestUrl: URL;
  try {
    requestUrl = new URL(request.url ?? "/api/share", "http://localhost");
  } catch {
    response.status(400).json({ error: "Invalid share request." });
    return;
  }
  const id = requestUrl.searchParams.get("id");
  const fileName = requestUrl.searchParams.get("file");
  if (!id || !uuidPattern.test(id)) {
    response.status(404).json({ error: "Share not found." });
    return;
  }

  try {
    const supabase = clientFactory(env);
    await trackDatabaseActivity(supabase);
    const { data: share, error } = await supabase
      .from("share")
      .select("id,title,files,expires_at,created_at")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (
      !share ||
      typeof share.expires_at !== "string" ||
      Date.parse(share.expires_at) <= Date.now()
    ) {
      response.status(404).json({ error: "Share not found." });
      return;
    }

    if (fileName) {
      const file = Array.isArray(share.files)
        ? share.files.find((item: unknown) => validShareFile(item) && item.name === fileName)
        : null;
      if (!file) {
        response.status(404).json({ error: "File not found." });
        return;
      }
      response.redirect(file.url, 302);
      return;
    }

    response.status(200).json({
      id: share.id,
      title: share.title,
      expires_at: share.expires_at,
      files: Array.isArray(share.files)
        ? share.files.map((file: unknown) =>
          validShareFile(file)
            ? {
              name: file.name,
              url: `/share/${share.id}/${encodeURIComponent(file.name)}`,
              size: file.size,
              contentType: file.contentType,
            }
            : null
        ).filter(Boolean)
        : [],
    });
  } catch (error) {
    logSafeError("Public share request failed:", error);
    response.status(503).json({ error: "Share is temporarily unavailable." });
  }
}
