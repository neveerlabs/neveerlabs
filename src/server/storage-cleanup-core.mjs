import { createClient } from "@supabase/supabase-js";

const queueTable = "pending_storage_cleanup";
const mediaBucket = "project-media";
const retryDelays = [500, 1000, 2000];

function isObjectKey(value) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= 1024 &&
    !value.startsWith("/") &&
    !value.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(value) &&
    value.split("/").every((segment) => segment && segment !== "." && segment !== "..");
}

export function mediaObjectKeyFromUrl(value, env = process.env) {
  if (typeof value !== "string" || !env.SUPABASE_URL?.trim()) return null;

  try {
    const url = new URL(value);
    const supabaseUrl = new URL(env.SUPABASE_URL.trim());
    const prefix = "/storage/v1/object/public/project-media/";
    if (
      url.origin !== supabaseUrl.origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith(prefix)
    ) return null;

    const path = url.pathname.slice(prefix.length)
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
    return isObjectKey(path) ? path : null;
  } catch {
    return null;
  }
}

function storageObjectPathFromUrl(value) {
  try {
    const pathname = new URL(value).pathname;
    const prefix = "/storage/v1/object/public/project-media/";
    const index = pathname.indexOf(prefix);
    if (index < 0) return null;
    const path = pathname.slice(index + prefix.length)
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
    return isObjectKey(path) ? path : null;
  } catch {
    return null;
  }
}

function containsMediaReference(value, objectKey) {
  if (typeof value === "string") {
    if (value === objectKey) return true;
    const directPath = storageObjectPathFromUrl(value);
    if (directPath === objectKey) return true;
    const urls = value.match(/https?:\/\/[^\s<>"'`)\]]+/g) ?? [];
    return urls.some((rawUrl) =>
      storageObjectPathFromUrl(rawUrl.replace(/[.,!?;:]+$/, "")) === objectKey,
    );
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsMediaReference(item, objectKey));
  }
  if (value && typeof value === "object") {
    return Object.values(value).some((item) => containsMediaReference(item, objectKey));
  }
  return false;
}

async function getAllRows(supabase, table, columns) {
  const rows = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from(table)
      .select(columns)
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return rows;
  }
}

async function isReferenced(supabase, request) {
  if (request.target === "release") {
    const changelogs = await getAllRows(supabase, "project_changelogs", "assets");
    return changelogs.some((changelog) =>
      (Array.isArray(changelog.assets) ? changelog.assets : []).some((asset) =>
        asset?.provider === "supabase-b" && asset.objectKey === request.objectKey,
      ),
    );
  }

  const [projects, posts, changelogs] = await Promise.all([
    getAllRows(supabase, "projects", "primary_media,media,description"),
    getAllRows(supabase, "blog_posts", "cover_image,content"),
    getAllRows(supabase, "project_changelogs", "description,media,assets"),
  ]);
  return projects.some((project) =>
    containsMediaReference(project.primary_media, request.objectKey) ||
    containsMediaReference(project.media, request.objectKey) ||
    containsMediaReference(project.description, request.objectKey),
  ) || posts.some((post) =>
    containsMediaReference(post.cover_image, request.objectKey) ||
    containsMediaReference(post.content, request.objectKey),
  ) || changelogs.some((changelog) =>
    containsMediaReference(changelog.description, request.objectKey) ||
    containsMediaReference(changelog.media, request.objectKey) ||
    containsMediaReference(changelog.assets, request.objectKey),
  );
}

function pendingQuery(supabase, request) {
  return supabase.from(queueTable)
    .select("id,attempts")
    .eq("target", request.target)
    .eq("bucket", request.bucket)
    .eq("object_key", request.objectKey)
    .eq("status", "pending");
}

function validateRequest(request) {
  return request &&
    (request.target === "media" || request.target === "release") &&
    typeof request.bucket === "string" &&
    request.bucket.length > 0 &&
    typeof request.reason === "string" &&
    request.reason.length > 0 &&
    request.reason.length <= 80 &&
    !/[\u0000-\u001f\u007f]/.test(request.reason) &&
    isObjectKey(request.objectKey);
}

export async function enqueueCleanup(supabase, request) {
  if (!validateRequest(request)) throw new Error("Invalid storage cleanup request.");

  const { data: existing, error: lookupError } = await pendingQuery(supabase, request).maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) return { queued: true, alreadyQueued: true };

  const { error } = await supabase.from(queueTable).insert({
    target: request.target,
    bucket: request.bucket,
    object_key: request.objectKey,
    reason: request.reason,
  });
  if (error?.code === "23505") return { queued: true, alreadyQueued: true };
  if (error) throw error;
  return { queued: true, alreadyQueued: false };
}

export async function listPendingCleanups(supabase, { limit = 100 } = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new Error("Cleanup queue limit must be between 1 and 1000.");
  }
  const { data, error } = await supabase.from(queueTable)
    .select("id,target,bucket,object_key,reason,attempts,status,last_error,created_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

export async function skipCleanup(supabase, request, reason = "Database commit failed; storage retained.") {
  const { error } = await supabase.from(queueTable).update({
    status: "skipped",
    last_error: reason,
    resolved_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq("target", request.target)
    .eq("bucket", request.bucket)
    .eq("object_key", request.objectKey)
    .eq("status", "pending");
  if (error) throw error;
}

function safeErrorLabel(error) {
  const statusValue = error && typeof error === "object"
    ? error.statusCode ?? error.status
    : undefined;
  const status = Number(statusValue);
  if (Number.isInteger(status) && status >= 100 && status <= 599) {
    return `Storage cleanup failed (HTTP ${status}).`;
  }
  const code = error && typeof error === "object" ? error.code : undefined;
  if (typeof code === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(code)) {
    return `Storage cleanup failed (${code}).`;
  }
  return "Storage cleanup failed.";
}

function isTransientError(error) {
  const statusValue = error && typeof error === "object"
    ? error.statusCode ?? error.status
    : undefined;
  const status = Number(statusValue);
  return !Number.isInteger(status) ||
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status >= 500;
}

function createStorageClient(target, supabase, env, storageClientFactory) {
  if (storageClientFactory) return storageClientFactory(target);
  if (target === "media") return supabase;
  const url = env.SUPABASE_B_URL?.trim();
  const key = env.SUPABASE_B_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) throw new Error("Supabase B storage is not configured.");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

async function updatePendingRow(supabase, row, values) {
  const { error } = await supabase.from(queueTable)
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("status", "pending");
  return error;
}

async function recordFailure(supabase, row, attempts, lastError) {
  const error = await updatePendingRow(supabase, row, {
    attempts: row.attempts + attempts,
    last_error: lastError,
  });
  return error ? "Cleanup remains pending; queue update failed." : lastError;
}

export async function tryCleanupNow(
  supabase,
  request,
  { env = process.env, sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)), storageClientFactory } = {},
) {
  if (!validateRequest(request)) throw new Error("Invalid storage cleanup request.");

  const { data: row, error: queueError } = await pendingQuery(supabase, request).maybeSingle();
  if (queueError) return { status: "pending", error: "Cleanup queue lookup failed." };
  if (!row) return { status: "skipped", reason: "not_pending" };

  let referenced;
  try {
    referenced = await isReferenced(supabase, request);
  } catch {
    const error = await recordFailure(supabase, row, 1, "Storage reference check failed.");
    return { status: "pending", error };
  }
  if (referenced) {
    const updateError = await updatePendingRow(supabase, row, {
      status: "skipped",
      last_error: "Object is still referenced.",
      resolved_at: new Date().toISOString(),
    });
    return updateError
      ? { status: "pending", error: "Object is referenced; queue update failed." }
      : { status: "skipped", reason: "referenced" };
  }

  let storageClient;
  try {
    storageClient = createStorageClient(request.target, supabase, env, storageClientFactory);
  } catch {
    const error = await recordFailure(supabase, row, 1, "Storage client configuration failed.");
    return { status: "pending", error };
  }

  let attempts = 0;
  let lastError;
  for (let index = 0; index <= retryDelays.length; index += 1) {
    attempts += 1;
    try {
      const { error } = await storageClient.storage.from(request.bucket).remove([request.objectKey]);
      if (!error) {
        const updateError = await updatePendingRow(supabase, row, {
          attempts: row.attempts + attempts,
          status: "resolved",
          last_error: null,
          resolved_at: new Date().toISOString(),
        });
        return updateError
          ? { status: "pending", error: "Object removed; queue resolution failed." }
          : { status: "resolved", attempts };
      }
      lastError = error;
    } catch (error) {
      lastError = error;
    }

    if (index === retryDelays.length || !isTransientError(lastError)) break;
    await sleep(retryDelays[index]);
  }

  const error = await recordFailure(supabase, row, attempts, safeErrorLabel(lastError));
  return { status: "pending", attempts, error };
}

export async function processPendingCleanups(
  supabase,
  { limit = 100, env = process.env, sleep, storageClientFactory } = {},
) {
  const rows = await listPendingCleanups(supabase, { limit });
  const summary = { processed: 0, resolved: 0, skipped: 0, failed: 0 };
  for (const row of rows) {
    summary.processed += 1;
    const result = await tryCleanupNow(supabase, {
      target: row.target,
      bucket: row.bucket,
      objectKey: row.object_key,
      reason: row.reason,
    }, { env, sleep, storageClientFactory });
    if (result.status === "resolved") summary.resolved += 1;
    else if (result.status === "skipped") summary.skipped += 1;
    else summary.failed += 1;
  }
  return summary;
}
