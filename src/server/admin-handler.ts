import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { isIP } from "node:net";
import { basename, dirname, extname } from "node:path";
import { attachContributorAssignments } from "./contributor-data.js";
import { trackDatabaseActivity } from "./database-activity.js";
import {
  enqueueCleanup,
  skipCleanup,
  tryCleanupNow,
  type CleanupRequest,
} from "./storage-cleanup.js";
import {
  createServiceRoleClient,
  logSafeError,
  RequestBodyError,
  ServerConfigurationError,
  type Environment,
} from "./security.js";
import { hashProjectPassword } from "./project-password-core.mjs";

export type { Environment } from "./security.js";

export interface AdminRequest extends AsyncIterable<Uint8Array> {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

function isPasswordSentinel(value: unknown): boolean {
  return typeof value === "string" &&
    ["********", "••••••••", "••••••••••••", "[set]"].includes(value);
}

function projectRowForAdmin(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const row = { ...(value as Record<string, unknown>) };
  const hasPassword = typeof row.password === "string" && row.password.length > 0;
  delete row.password;
  return { ...row, has_password: hasPassword };
}

function redactProjectPasswords(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactProjectPasswords);
  if (!value || typeof value !== "object") return value;
  const redacted: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key !== "password") redacted[key] = redactProjectPasswords(item);
  }
  return redacted;
}

async function normalizeProjectChanges(changes: unknown[]): Promise<unknown[]> {
  return Promise.all(changes.map(async (change) => {
    if (!change || typeof change !== "object" || Array.isArray(change)) return change;
    const changeRecord = change as Record<string, unknown>;
    if (changeRecord.table !== "projects" || changeRecord.operation === "delete") {
      return change;
    }

    const record = changeRecord.record;
    if (!record || typeof record !== "object" || Array.isArray(record)) return change;

    const project = { ...(record as Record<string, unknown>) };
    delete project.license_file_name;
    delete project.license_url;
    const licenseName = project.license_name;
    const licenseContent = project.license_content;
    if (licenseName === null || licenseName === undefined || licenseName === "") {
      project.license_content = null;
    }
    if (licenseContent === null || licenseContent === undefined || licenseContent === "") {
      project.license_name = null;
    }
    const visibility = project.visibility;
    const password = project.password;
    if (visibility === "public" || visibility === null) {
      project.password = null;
    } else if (visibility === "private") {
      if (isPasswordSentinel(password)) {
        if (changeRecord.operation === "insert") {
          throw new RequestBodyError(
            "A private project requires a download password.",
            400,
          );
        }
        delete project.password;
      } else if (typeof password === "string" && password.length > 0) {
        project.password = await hashProjectPassword(password);
      } else if (password === null) {
        if (changeRecord.operation === "insert") {
          throw new RequestBodyError(
            "A private project requires a download password.",
            400,
          );
        }
        project.password = null;
      } else if (changeRecord.operation === "insert") {
        throw new RequestBodyError(
          "A private project requires a download password.",
          400,
        );
      } else {
        delete project.password;
      }
    } else if (isPasswordSentinel(password)) {
      if (changeRecord.operation !== "insert") delete project.password;
    } else if (typeof password === "string" && password.length > 0) {
      project.password = await hashProjectPassword(password);
    } else if (password === null) {
      project.password = null;
    } else if (changeRecord.operation !== "insert") {
      delete project.password;
    }
    return { ...changeRecord, record: project };
  }));
}

function isPrivatePasswordCommitError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" &&
    message.includes("Private projects need a download password");
}

export interface AdminResponse {
  status(code: number): AdminResponse;
  setHeader(
    name: string,
    value: string | number | readonly string[],
  ): AdminResponse;
  json(body: unknown): AdminResponse;
}

const cookieName = "neverlabs_admin_session";
const sessionDurationSeconds = 30 * 60;
const maxRequestBytes = 4 * 1024 * 1024;
const storageBucket = "project-media";
const uploadTypes: Record<string, string> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".m4v": "video/x-m4v",
  ".mov": "video/quicktime",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".webm": "video/webm",
  ".webp": "image/webp",
};

class LoginRateLimitUnavailableError extends Error {
  constructor() {
    super("Admin login rate limiting is unavailable.");
    this.name = "LoginRateLimitUnavailableError";
  }
}

function header(request: AdminRequest, name: string): string {
  const value = request.headers[name.toLowerCase()];
  if (Array.isArray(value)) return value.length === 1 ? value[0] ?? "" : "";
  return value ?? "";
}

function respond(
  response: AdminResponse,
  status: number,
  body: unknown,
): void {
  response.status(status).json(body);
}

export async function readJsonBody(request: AdminRequest): Promise<unknown> {
  if (request.body !== undefined) {
    if (typeof request.body === "string") {
      if (Buffer.byteLength(request.body) > maxRequestBytes) {
        throw new RequestBodyError("Request body is too large.", 413);
      }
      return parseJson(request.body);
    }
    if (Buffer.isBuffer(request.body)) {
      if (request.body.byteLength > maxRequestBytes) {
        throw new RequestBodyError("Request body is too large.", 413);
      }
      return parseJson(request.body.toString("utf8"));
    }
    let serialized: string;
    try {
      serialized = JSON.stringify(request.body);
    } catch {
      throw new RequestBodyError("Request body must be valid JSON.", 400);
    }
    if (typeof serialized !== "string") {
      throw new RequestBodyError("Request body must be valid JSON.", 400);
    }
    if (Buffer.byteLength(serialized) > maxRequestBytes) {
      throw new RequestBodyError("Request body is too large.", 413);
    }
    return request.body;
  }

  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.byteLength;
    if (bytes > maxRequestBytes) {
      throw new RequestBodyError("Request body is too large.", 413);
    }
    chunks.push(chunk);
  }

  const body = Buffer.concat(chunks).toString("utf8");
  return body ? parseJson(body) : {};
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new RequestBodyError("Request body must be valid JSON.", 400);
  }
}

export function hasJsonContentType(request: AdminRequest): boolean {
  return /^application\/json(?:\s*;|$)/i.test(header(request, "content-type").trim());
}

function requestUrl(request: AdminRequest): URL {
  return new URL(request.url ?? "/api/admin", "http://localhost");
}

export function isSameOrigin(request: AdminRequest, env: Environment): boolean {
  const origin = header(request, "origin");
  const host = header(request, "host");
  if (!origin || !host) return false;

  try {
    const rawForwardedProtocol = request.headers["x-forwarded-proto"];
    if (
      (Array.isArray(rawForwardedProtocol) && rawForwardedProtocol.length !== 1) ||
      (typeof rawForwardedProtocol === "string" &&
        rawForwardedProtocol.includes(","))
    ) {
      return false;
    }
    const forwardedProtocol = header(request, "x-forwarded-proto").trim();
    if (rawForwardedProtocol !== undefined && !forwardedProtocol) return false;
    const protocol = env.NODE_ENV === "production"
      ? "https"
      : forwardedProtocol || "http";
    if (forwardedProtocol && forwardedProtocol !== protocol) return false;
    if (protocol !== "http" && protocol !== "https") return false;

    const parsedOrigin = new URL(origin);
    const parsedHost = new URL(`${protocol}://${host}`);
    if (
      parsedOrigin.username ||
      parsedOrigin.password ||
      parsedOrigin.pathname !== "/" ||
      parsedOrigin.search ||
      parsedOrigin.hash ||
      parsedHost.username ||
      parsedHost.password ||
      parsedHost.pathname !== "/" ||
      parsedHost.search ||
      parsedHost.hash
    ) {
      return false;
    }

    return (
      parsedOrigin.host.toLowerCase() === parsedHost.host.toLowerCase() &&
      parsedOrigin.protocol === `${protocol}:`
    );
  } catch {
    return false;
  }
}

function sessionSecret(env: Environment): string | null {
  const secret = env.ADMIN_SESSION_SECRET ?? "";
  return secret.length >= 32 && !/\s/.test(secret) ? secret : null;
}

function configuredAdminPassword(env: Environment): string | null {
  const password = env.ADMIN_PASSWORD;
  return typeof password === "string" &&
      password.length > 0 &&
      password.length <= 1024 &&
      password.trim().length > 0
    ? password
    : null;
}

export function isAdminAuthConfigured(env: Environment): boolean {
  return configuredAdminPassword(env) !== null && sessionSecret(env) !== null;
}

function sessionSignature(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function safeEqual(left: string, right: string): boolean {
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}

function getCookie(request: AdminRequest): string | null {
  const cookies = header(request, "cookie").split(";");
  const sessionCookies: string[] = [];
  for (const cookie of cookies) {
    const [name, ...valueParts] = cookie.trim().split("=");
    if (name === cookieName) sessionCookies.push(valueParts.join("="));
  }
  return sessionCookies.length === 1 && sessionCookies[0].length <= 512
    ? sessionCookies[0] || null
    : null;
}

export function hasValidSession(request: AdminRequest, env: Environment): boolean {
  const secret = sessionSecret(env);
  const token = getCookie(request);
  if (!secret || !token) return false;

  const [expiresAtText, nonce, signature, ...rest] = token.split(".");
  const expiresAt = Number(expiresAtText);
  const now = Math.floor(Date.now() / 1000);
  if (
    rest.length > 0 ||
    !expiresAtText ||
    !nonce ||
    !signature ||
    !/^\d{10}$/.test(expiresAtText) ||
    !/^[0-9a-f-]{36}$/i.test(nonce) ||
    !/^[A-Za-z0-9_-]{43}$/.test(signature) ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + sessionDurationSeconds + 60
  ) {
    return false;
  }

  return safeEqual(
    signature,
    sessionSignature(`${expiresAt}.${nonce}`, secret),
  );
}

function setSessionCookie(
  request: AdminRequest,
  response: AdminResponse,
  env: Environment,
): void {
  const secret = sessionSecret(env);
  if (!secret) throw new Error("Admin session signing is not configured.");

  const expiresAt = Math.floor(Date.now() / 1000) + sessionDurationSeconds;
  const payload = `${expiresAt}.${randomUUID()}`;
  const token = `${payload}.${sessionSignature(payload, secret)}`;
  const secure =
    env.NODE_ENV === "production" ||
    header(request, "x-forwarded-proto").trim() === "https";
  response.setHeader(
    "Set-Cookie",
    `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionDurationSeconds}${secure ? "; Secure" : ""}`,
  );
}

function clearSessionCookie(
  request: AdminRequest,
  response: AdminResponse,
  env: Environment,
): void {
  const secure =
    env.NODE_ENV === "production" ||
    header(request, "x-forwarded-proto").trim() === "https";
  response.setHeader(
    "Set-Cookie",
    `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`,
  );
}

function getClientKey(request: AdminRequest): string {
  const rawRealIp = request.headers["x-real-ip"];
  if (Array.isArray(rawRealIp)) {
    if (rawRealIp.length !== 1) return "unknown";
    const realIp = rawRealIp[0]?.trim() ?? "";
    if (isIP(realIp)) return realIp;
    return realIp ? "unknown" : getForwardedClientKey(request);
  }
  if (typeof rawRealIp === "string" && rawRealIp.trim()) {
    const realIp = rawRealIp.trim();
    return isIP(realIp) ? realIp : "unknown";
  }
  return getForwardedClientKey(request);
}

function getForwardedClientKey(request: AdminRequest): string {
  const rawForwardedIps = request.headers["x-forwarded-for"];
  const forwardedHeader = Array.isArray(rawForwardedIps)
    ? rawForwardedIps.length === 1 ? rawForwardedIps[0] : null
    : rawForwardedIps;
  if (!forwardedHeader || forwardedHeader.length > 512) return "unknown";

  const forwardedIps = forwardedHeader.split(",").map((ip) => ip.trim());
  if (forwardedIps.length > 16) return "unknown";
  const clientIp = forwardedIps.at(-1);
  return clientIp && isIP(clientIp) ? clientIp : "unknown";
}

function getClientKeyHash(request: AdminRequest, secret: string): string {
  return createHmac("sha256", secret)
    .update(`admin-login-rate-limit:${getClientKey(request)}`)
    .digest("hex");
}

async function updateLoginRateLimit(
  supabase: ReturnType<typeof createServiceRoleClient>,
  clientKeyHash: string,
  operation: "begin" | "clear",
): Promise<boolean> {
  const { data, error } = await supabase.rpc("admin_login_rate_limit", {
    p_client_key_hash: clientKeyHash,
    p_operation: operation,
  });
  if (error || typeof data !== "boolean") {
    throw new LoginRateLimitUnavailableError();
  }
  return data;
}

async function beginLoginAttempt(
  supabase: ReturnType<typeof createServiceRoleClient>,
  clientKeyHash: string,
): Promise<boolean> {
  return updateLoginRateLimit(supabase, clientKeyHash, "begin");
}

async function clearFailedLogins(
  supabase: ReturnType<typeof createServiceRoleClient>,
  clientKeyHash: string,
): Promise<void> {
  await updateLoginRateLimit(supabase, clientKeyHash, "clear");
}

function validateStoragePath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length <= 1024 &&
    path.startsWith("admin/") &&
    !path.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(path) &&
    path.split("/").every((segment) => segment && segment !== "." && segment !== "..")
  );
}

function encodeStorageObjectPath(path: string): string {
  return path.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

function getUploadContentType(fileName: string): string {
  const extension = extname(fileName).toLowerCase();
  if (uploadTypes[extension]) return uploadTypes[extension];
  if (extension === ".zip") return "application/zip";
  if (extension === ".gz" || extension === ".tgz") return "application/gzip";
  if (extension === ".tar") return "application/x-tar";
  if (extension === ".deb") return "application/vnd.debian.binary-package";
  if (extension === ".pdf") return "application/pdf";
  if (extension === ".apk") return "application/vnd.android.package-archive";
  if (extension === ".dmg") return "application/x-apple-diskimage";
  if (extension === ".exe") return "application/vnd.microsoft.portable-executable";
  return "application/octet-stream";
}

function getPublicStorageUrl(
  supabase: ReturnType<typeof createServiceRoleClient>,
  path: string,
): string {
  const publicUrl = supabase.storage.from(storageBucket).getPublicUrl(path).data.publicUrl;
  const sdkPath = encodeURI(path);
  const pathIndex = publicUrl.lastIndexOf(sdkPath);
  if (pathIndex < 0) {
    throw new Error("Unable to safely construct the public media URL.");
  }
  return `${publicUrl.slice(0, pathIndex)}${encodeStorageObjectPath(path)}${publicUrl.slice(pathIndex + sdkPath.length)}`;
}

function validateMediaObjectPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length <= 1024 &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(path) &&
    path.split("/").every((segment) => segment && segment !== "." && segment !== "..")
  );
}

function storageObjectPathFromUrl(value: string): string | null {
  try {
    const pathname = new URL(value).pathname;
    const prefix = "/storage/v1/object/public/project-media/";
    const prefixIndex = pathname.indexOf(prefix);
    if (prefixIndex < 0) return null;
    return pathname
      .slice(prefixIndex + prefix.length)
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
  } catch {
    return null;
  }
}

function collectStorageReferences(
  value: unknown,
  candidates: Set<string>,
  matches: Set<string>,
): void {
  if (typeof value === "string") {
    if (candidates.has(value)) matches.add(value);
    const directPath = storageObjectPathFromUrl(value);
    if (directPath && candidates.has(directPath)) matches.add(directPath);
    const urls = value.match(/https?:\/\/[^\s<>"'`)\]]+/g) ?? [];
    for (const url of urls) {
      const path = storageObjectPathFromUrl(url.replace(/[.,!?;:]+$/, ""));
      if (path && candidates.has(path)) matches.add(path);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectStorageReferences(item, candidates, matches));
    return;
  }
  if (value && typeof value === "object") {
    Object.values(value).forEach((item) =>
      collectStorageReferences(item, candidates, matches),
    );
  }
}

interface StorageCleanupSummary {
  cleanedStorage: Array<{ target: string; bucket: string; objectKey: string }>;
  queued: Array<{ target: string; bucket: string; objectKey: string }>;
  skippedStorage: Array<{ target: string; bucket: string; objectKey: string }>;
  warnings: Array<{ target: string; objectKey: string; error: string }>;
}

async function enqueueCleanupRequests(
  supabase: ReturnType<typeof createServiceRoleClient>,
  requests: CleanupRequest[],
): Promise<CleanupRequest[]> {
  const newlyQueued: CleanupRequest[] = [];
  try {
    for (const request of requests) {
      const result = await enqueueCleanup(supabase, request);
      if (!result.alreadyQueued) newlyQueued.push(request);
    }
  } catch (error) {
    for (const request of newlyQueued) {
      try {
        await skipCleanup(supabase, request, "Cleanup enqueue failed; storage retained.");
      } catch (cleanupError) {
        logSafeError("Storage cleanup queue could not be cancelled:", cleanupError);
      }
    }
    throw error;
  }
  return newlyQueued;
}

async function skipNewCleanupRequests(
  supabase: ReturnType<typeof createServiceRoleClient>,
  requests: CleanupRequest[],
): Promise<void> {
  for (const request of requests) {
    try {
      await skipCleanup(supabase, request);
    } catch (error) {
      logSafeError("Storage cleanup queue could not be cancelled:", error);
    }
  }
}

async function runCleanupRequests(
  supabase: ReturnType<typeof createServiceRoleClient>,
  requests: CleanupRequest[],
  env: Environment,
): Promise<StorageCleanupSummary> {
  const summary: StorageCleanupSummary = {
    cleanedStorage: [],
    queued: [],
    skippedStorage: [],
    warnings: [],
  };
  for (const request of requests) {
    const item = {
      target: request.target,
      bucket: request.bucket,
      objectKey: request.objectKey,
    };
    let result;
    try {
      result = await tryCleanupNow(supabase, request, { env });
    } catch (error) {
      logSafeError("Storage cleanup deferred:", error);
      result = { status: "pending" as const, error: "Storage cleanup deferred." };
    }
    if (result.status === "resolved") {
      summary.cleanedStorage.push(item);
    } else if (result.status === "skipped") {
      summary.skippedStorage.push(item);
      summary.warnings.push({
        target: request.target,
        objectKey: request.objectKey,
        error: "Object remains referenced or is no longer pending.",
      });
    } else {
      summary.queued.push(item);
      summary.warnings.push({
        target: request.target,
        objectKey: request.objectKey,
        error: result.error,
      });
    }
  }
  return summary;
}

async function getAllRows(
  supabase: ReturnType<typeof createServiceRoleClient>,
  table: "projects" | "project_changelogs" | "contributors",
): Promise<unknown[]> {
  const rows: unknown[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    let query = supabase
      .from(table)
      .select("*")
      .order(table === "projects"
        ? "sort_order"
        : table === "project_changelogs"
          ? "released_at"
          : "name", {
        ascending: table !== "project_changelogs",
      });
    if (table === "projects") {
      query = query.order("created_at", { ascending: false });
    }
    query = query.range(offset, offset + pageSize - 1);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) {
      return table === "projects" ? rows.map(projectRowForAdmin) : rows;
    }
  }
}

async function getRowsWithContributors(
  supabase: ReturnType<typeof createServiceRoleClient>,
  table: "projects" | "project_changelogs",
): Promise<unknown[]> {
  const rows = await getAllRows(supabase, table) as Array<{ id: string }>;
  return attachContributorAssignments(
    supabase,
    rows,
    table === "projects" ? "project" : "changelog",
  );
}

function getFileName(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 255) return null;
  const name = basename(value)
    .normalize("NFKC")
    .replace(/[^A-Za-z0-9._-]+/g, "-");
  return name && name !== "." && name !== ".." ? name : null;
}

function safeStoragePrefix(value: string | null): string | null {
  if (!value) return "";
  const segments = value.split("/");
  if (
    value.length > 1024 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    segments.some((segment) => !segment || segment === "." || segment === "..")
  ) {
    return null;
  }
  return value;
}

const commitRecordFields = {
  contributors: ["id", "name", "url"],
  projects: [
    "id", "name", "visibility", "platform", "description", "tech_stack",
    "keyword", "primary_media", "media", "url", "password",
    "license_name", "license_content", "created_at", "completed_at",
    "sort_order", "footer_pin_order", "contributors",
  ],
  project_changelogs: [
    "id", "project_id", "title", "version", "release", "description",
    "media", "assets", "contributors", "released_at", "assets_provider",
    "assets_migrated_at",
  ],
} as const;

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isTimestamp(value: unknown, nullable = false): boolean {
  return (nullable && value === null) ||
    (typeof value === "string" && Number.isFinite(Date.parse(value)));
}

function isSafeWebUrl(
  value: unknown,
  allowLocalPath = false,
  httpsOnly = false,
): boolean {
  if (allowLocalPath && typeof value === "string" && value.startsWith("/")) {
    if (
      value.startsWith("//") ||
      value.length > 2048 ||
      /[\u0000-\u001f\u007f\\]/.test(value)
    ) return false;
    const path = value.split(/[?#]/, 1)[0]!;
    for (const segment of path.split("/")) {
      try {
        const decoded = decodeURIComponent(segment);
        if (
          decoded === "." ||
          decoded === ".." ||
          decoded.includes("/") ||
          decoded.includes("\\")
        ) return false;
      } catch {
        return false;
      }
    }
    return true;
  }
  if (typeof value !== "string" || value.length > 2048 || /[\u0000-\u0020\u007f]/.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || (!httpsOnly && url.protocol === "http:")) &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password;
  } catch {
    return false;
  }
}

function isStringArray(
  value: unknown,
  maxItems: number,
  maxLength: number,
): value is string[] {
  return Array.isArray(value) &&
    value.length <= maxItems &&
    value.every((item) =>
      typeof item === "string" &&
      item.trim().length <= maxLength &&
      !/[\u0000-\u001f\u007f]/.test(item)
    );
}

function isLocalizedTextInput(value: unknown, maxLength: number): boolean {
  return Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    hasOnlyKeys(value as Record<string, unknown>, ["en", "zh"]) &&
    typeof (value as Record<string, unknown>).en === "string" &&
    typeof (value as Record<string, unknown>).zh === "string" &&
    ((value as Record<string, string>).en.length <= maxLength) &&
    ((value as Record<string, string>).zh.length <= maxLength);
}

function isContributorIds(value: unknown): boolean {
  return value === null ||
    (Array.isArray(value) && value.length <= 100 && value.every(isUuid));
}

function isReleaseAssets(value: unknown): boolean {
  return value === null ||
    (Array.isArray(value) &&
      value.length <= 100 &&
      value.every((asset) =>
        Boolean(asset) &&
        typeof asset === "object" &&
        !Array.isArray(asset) &&
        hasOnlyKeys(asset as Record<string, unknown>, ["name", "url", "size", "contentType", "provider", "objectKey"]) &&
        typeof (asset as Record<string, unknown>).name === "string" &&
        (asset as Record<string, string>).name.trim().length > 0 &&
        (asset as Record<string, string>).name.length <= 255 &&
        !/[\/\\\u0000-\u001f\u007f]/.test((asset as Record<string, string>).name) &&
        isSafeWebUrl((asset as Record<string, unknown>).url, false, true) &&
        (!("size" in asset) ||
          asset.size === null ||
          (typeof asset.size === "number" &&
            Number.isSafeInteger(asset.size) &&
            asset.size >= 0)) &&
        (!("contentType" in asset) ||
          asset.contentType === null ||
          (typeof asset.contentType === "string" &&
            /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(asset.contentType))) &&
        (!("provider" in asset) ||
          asset.provider === null ||
          (typeof asset.provider === "string" &&
            ["b2", "supabase", "supabase-b"].includes(asset.provider))) &&
        (!("objectKey" in asset) ||
          asset.objectKey === null ||
          (typeof asset.objectKey === "string" &&
            asset.objectKey.length > 0 &&
            asset.objectKey.length <= 1024 &&
            !asset.objectKey.startsWith("/") &&
            !asset.objectKey.includes("..") &&
            !asset.objectKey.includes("\\")))
      ));
}

function releaseAssetObjectKey(asset: unknown): string | null {
  if (!asset || typeof asset !== "object" || Array.isArray(asset)) return null;
  const record = asset as Record<string, unknown>;
  if (record.provider !== "supabase-b" && record.provider !== undefined) return null;
  if (typeof record.objectKey === "string" && record.objectKey.length > 0) {
    return record.objectKey;
  }
  if (typeof record.url !== "string") return null;
  try {
    const pathname = new URL(record.url).pathname;
    const marker = "/release/";
    const index = pathname.indexOf(marker);
    return index >= 0 ? pathname.slice(index + 1) : null;
  } catch {
    return null;
  }
}

function supabaseBKeysFromAssets(assets: unknown): Set<string> {
  const keys = new Set<string>();
  if (!Array.isArray(assets)) return keys;
  for (const asset of assets) {
    if (
      !asset || typeof asset !== "object" ||
      (asset as Record<string, unknown>).provider !== "supabase-b"
    ) continue;
    const key = releaseAssetObjectKey(asset);
    if (key) keys.add(key);
  }
  return keys;
}

function isValidCommitRecord(
  table: keyof typeof commitRecordFields,
  record: Record<string, unknown>,
): boolean {
  if (table === "contributors") {
    return (!("id" in record) || isUuid(record.id)) &&
      (!("name" in record) ||
        (typeof record.name === "string" &&
          record.name.trim().length > 0 &&
          record.name.length <= 160 &&
          !/[\u0000-\u001f\u007f]/.test(record.name))) &&
      (!("url" in record) ||
        record.url === null ||
        isSafeWebUrl(record.url));
  }

  if ("id" in record && !isUuid(record.id)) return false;
  if ("description" in record &&
    record.description !== null &&
    !isLocalizedTextInput(record.description, 150_000)) return false;
  if ("media" in record &&
    record.media !== null &&
    (!isStringArray(record.media, 100, 2048) ||
      !record.media.every((url) => isSafeWebUrl(url, true, true)))) return false;
  if ("contributors" in record && !isContributorIds(record.contributors)) return false;

  if (table === "projects") {
    const allowedPlatforms = [
      "web", "mobile application", "desktop application", "cli", "other",
    ];
    if ("name" in record &&
      (typeof record.name !== "string" ||
        !record.name.trim() ||
        record.name.length > 160 ||
        /[\u0000-\u001f\u007f]/.test(record.name))) return false;
    if ("visibility" in record &&
      record.visibility !== null &&
      record.visibility !== "public" &&
      record.visibility !== "private") return false;
    if ("platform" in record &&
      record.platform !== null &&
      !((typeof record.platform === "string" &&
          allowedPlatforms.includes(record.platform)) ||
        (Array.isArray(record.platform) &&
          record.platform.length <= allowedPlatforms.length &&
          record.platform.every((item) =>
            typeof item === "string" && allowedPlatforms.includes(item)
          )))) return false;
    if ("tech_stack" in record &&
      record.tech_stack !== null &&
      !isStringArray(record.tech_stack, 50, 100)) return false;
    if ("keyword" in record &&
      record.keyword !== null &&
      !isStringArray(record.keyword, 50, 100)) return false;
    if ("primary_media" in record &&
      record.primary_media !== null &&
      !isSafeWebUrl(record.primary_media, true, true)) return false;
    if ("url" in record && record.url !== null && !isSafeWebUrl(record.url)) return false;
    if ("license_name" in record &&
      record.license_name !== null &&
      (typeof record.license_name !== "string" ||
        !record.license_name.trim() ||
        record.license_name.length > 160 ||
        /[\u0000-\u001f\u007f]/.test(record.license_name))) return false;
    if ("license_content" in record &&
      record.license_content !== null &&
      (typeof record.license_content !== "string" ||
        record.license_content.length > 500_000 ||
        record.license_content.includes("\u0000"))) return false;
    if ("password" in record &&
      record.password !== null &&
      typeof record.password !== "string") return false;
    if ("created_at" in record && !isTimestamp(record.created_at)) return false;
    if ("completed_at" in record && !isTimestamp(record.completed_at, true)) return false;
    if ("sort_order" in record &&
      (typeof record.sort_order !== "number" ||
        !Number.isSafeInteger(record.sort_order) ||
        Math.abs(record.sort_order) > 1_000_000)) return false;
    if ("footer_pin_order" in record &&
      record.footer_pin_order !== null &&
      (typeof record.footer_pin_order !== "number" ||
        !Number.isInteger(record.footer_pin_order) ||
        (record.footer_pin_order as number) < 1 ||
        (record.footer_pin_order as number) > 5)) return false;
    return true;
  }

  if ("project_id" in record && !isUuid(record.project_id)) return false;
  if ("title" in record &&
    (typeof record.title !== "string" ||
      !record.title.trim() ||
      record.title.length > 250 ||
      /[\u0000-\u001f\u007f]/.test(record.title))) return false;
  if ("version" in record &&
    (typeof record.version !== "string" ||
      !record.version.trim() ||
      record.version.length > 80 ||
      /[\u0000-\u001f\u007f/\\]/.test(record.version))) return false;
  if ("release" in record &&
    !["latest", "pre-release", "none"].includes(String(record.release))) return false;
  if ("assets" in record && !isReleaseAssets(record.assets)) return false;
  if ("released_at" in record && !isTimestamp(record.released_at)) return false;
  if ("assets_provider" in record &&
    record.assets_provider !== null &&
    typeof record.assets_provider !== "string") return false;
  if ("assets_migrated_at" in record &&
    record.assets_migrated_at !== null &&
    !isTimestamp(record.assets_migrated_at)) return false;
  return true;
}

export function isAllowedCommitChange(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const change = value as Record<string, unknown>;
  if (
    !hasOnlyKeys(change, ["table", "operation", "record", "id"]) ||
    typeof change.table !== "string" ||
    !Object.prototype.hasOwnProperty.call(commitRecordFields, change.table) ||
    !["insert", "update", "delete"].includes(String(change.operation))
  ) {
    return false;
  }

  if (change.operation === "delete") {
    return typeof change.id === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(change.id) &&
      change.record === undefined;
  }
  if (!change.record || typeof change.record !== "object" || Array.isArray(change.record)) {
    return false;
  }
  const record = change.record as Record<string, unknown>;
  const allowedFields = change.table === "projects"
    ? [...commitRecordFields.projects, "license_file_name", "license_url"]
    : commitRecordFields[change.table as keyof typeof commitRecordFields];
  if (
    !hasOnlyKeys(record, allowedFields) ||
    !isValidCommitRecord(change.table as keyof typeof commitRecordFields, record)
  ) return false;
  if (
    change.operation === "update" &&
    !isUuid(record.id)
  ) {
    return false;
  }
  return change.id === undefined;
}

function hasOnlyQueryParams(url: URL, allowed: readonly string[]): boolean {
  const keys = [...new Set(url.searchParams.keys())];
  return keys.every((key) =>
    allowed.includes(key) && url.searchParams.getAll(key).length === 1
  );
}

const adminRouteMethods: Record<string, readonly string[]> = {
  "/login": ["POST"],
  "/logout": ["POST"],
  "/projects": ["GET"],
  "/changelogs": ["GET"],
  "/contributors": ["GET"],
  "/media": ["GET"],
  "/media/prepare": ["POST"],
  "/media/upload-url": ["POST"],
  "/media/cleanup": ["POST"],
  "/media/delete": ["POST"],
  "/commit": ["POST"],
};

export async function handleAdminRequest(
  request: AdminRequest,
  response: AdminResponse,
  env: Environment = process.env,
  clientFactory: (env: Environment) => ReturnType<typeof createServiceRoleClient> =
    createServiceRoleClient,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("CDN-Cache-Control", "no-store");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");

  const url = requestUrl(request);
  const action = url.pathname.replace(/\/+$/, "").slice("/api/admin".length) || "/";
  const method = request.method ?? "GET";
  const allowedMethods = adminRouteMethods[action];
  if (!allowedMethods) {
    respond(response, 404, { error: "Admin API endpoint not found." });
    return;
  }
  if (!allowedMethods.includes(method)) {
    response.setHeader("Allow", allowedMethods.join(", "));
    respond(response, 405, { error: "Method not allowed." });
    return;
  }

  if (
    (action === "/login" || action === "/logout") &&
    !hasOnlyQueryParams(url, [])
  ) {
    respond(response, 400, { error: "Unexpected query parameters." });
    return;
  }

  if (method !== "GET" && !isSameOrigin(request, env)) {
    respond(response, 403, { error: "Request origin is not allowed." });
    return;
  }

  if (action !== "/logout" && !isAdminAuthConfigured(env)) {
    respond(response, 503, {
      error: "Admin access is temporarily unavailable.",
    });
    return;
  }

  if (method === "POST" && action === "/login") {
    const password = configuredAdminPassword(env);
    const secret = sessionSecret(env);
    if (!password || !secret) {
      respond(response, 503, {
        error: "Admin access is temporarily unavailable.",
      });
      return;
    }

    try {
      if (!hasJsonContentType(request)) {
        respond(response, 415, { error: "Content-Type must be application/json." });
        return;
      }
      const body = await readJsonBody(request);
      const suppliedPassword =
        body && typeof body === "object" && !Array.isArray(body)
          ? (body as Record<string, unknown>).password
          : null;
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        !hasOnlyKeys(body as Record<string, unknown>, ["password"])
      ) {
        respond(response, 400, { error: "Invalid login request." });
        return;
      }

      const supabase = clientFactory(env);
      const clientKeyHash = getClientKeyHash(request, secret);
      if (await beginLoginAttempt(supabase, clientKeyHash)) {
        respond(response, 429, { error: "Too many attempts. Try again in 15 minutes." });
        return;
      }

      if (
        typeof suppliedPassword !== "string" ||
        suppliedPassword.length > 1024 ||
        !safeEqual(suppliedPassword, password)
      ) {
        respond(response, 401, { error: "Password is incorrect." });
        return;
      }

      await clearFailedLogins(supabase, clientKeyHash);
      setSessionCookie(request, response, env);
      respond(response, 200, { authenticated: true });
    } catch (error) {
      if (error instanceof RequestBodyError) {
        respond(response, error.status, { error: error.message });
      } else if (
        error instanceof LoginRateLimitUnavailableError ||
        error instanceof ServerConfigurationError
      ) {
        logSafeError("Admin login rate limiting is unavailable:", error);
        respond(response, 503, {
          error: "Admin access is temporarily unavailable.",
        });
      } else {
        logSafeError("Admin login request failed:", error);
        respond(response, 500, { error: "Admin login failed." });
      }
    }
    return;
  }

  if (method === "POST" && action === "/logout") {
    clearSessionCookie(request, response, env);
    respond(response, 200, { authenticated: false });
    return;
  }

  if (!hasValidSession(request, env)) {
    respond(response, 401, { error: "Admin authentication is required." });
    return;
  }

  if (method === "POST" && !hasJsonContentType(request)) {
    respond(response, 415, { error: "Content-Type must be application/json." });
    return;
  }

  if (
    (action === "/projects" ||
      action === "/changelogs" ||
      action === "/contributors" ||
      action === "/commit") &&
    !hasOnlyQueryParams(url, [])
  ) {
    respond(response, 400, { error: "Unexpected query parameters." });
    return;
  }
  if (action === "/media" && !hasOnlyQueryParams(url, ["path", "offset"])) {
    respond(response, 400, { error: "Invalid media query parameters." });
    return;
  }
  if (
    action.startsWith("/media/") &&
    !hasOnlyQueryParams(url, [])
  ) {
    respond(response, 400, { error: "Unexpected query parameters." });
    return;
  }

  try {
    const supabase = clientFactory(env);
    await trackDatabaseActivity(supabase);

    if (method === "GET" && action === "/projects") {
      respond(response, 200, await getRowsWithContributors(supabase, "projects"));
      return;
    }

    if (method === "GET" && action === "/changelogs") {
      respond(response, 200, await getRowsWithContributors(supabase, "project_changelogs"));
      return;
    }

    if (method === "GET" && action === "/contributors") {
      respond(response, 200, await getAllRows(supabase, "contributors"));
      return;
    }

    if (method === "GET" && action === "/media") {
      const prefix = safeStoragePrefix(url.searchParams.get("path"));
      if (prefix === null) {
        respond(response, 400, { error: "Invalid media folder." });
        return;
      }
      const offsetText = url.searchParams.get("offset");
      const parsedOffset = offsetText === null ? 0 : Number(offsetText);
      if (
        (offsetText !== null && !/^(0|[1-9]\d*)$/.test(offsetText)) ||
        !Number.isSafeInteger(parsedOffset) ||
        parsedOffset < 0 ||
        parsedOffset > 100_000
      ) {
        respond(response, 400, { error: "Invalid media offset." });
        return;
      }
      const offset = parsedOffset;
      const { data, error } = await supabase.storage
        .from(storageBucket)
        .list(prefix, {
          limit: 100,
          offset,
          sortBy: { column: "name", order: "asc" },
        });
      if (error) throw error;

      const items = (data ?? []).map((item) => {
        const path = prefix ? `${prefix}/${item.name}` : item.name;
        const isFolder = item.id === null;
        return {
          name: item.name,
          path,
          type: isFolder ? "folder" : "file",
          size: item.metadata?.size ?? null,
          contentType: item.metadata?.mimetype ?? null,
          publicUrl: isFolder
            ? null
            : getPublicStorageUrl(supabase, path),
        };
      });
      respond(response, 200, {
        items,
        nextOffset: (data?.length ?? 0) === 100 ? offset + 100 : null,
      });
      return;
    }

    if (method === "POST" && action === "/media/prepare") {
      const body = await readJsonBody(request);
      if (!body || typeof body !== "object" || Array.isArray(body) ||
        !hasOnlyKeys(body as Record<string, unknown>, ["name"])) {
        respond(response, 400, { error: "Invalid media preparation request." });
        return;
      }
      const fileName =
        getFileName((body as Record<string, unknown>).name);
      if (!fileName) {
        respond(response, 400, {
          error: "Choose an image or video file with a supported extension.",
        });
        return;
      }

      const year = new Date().getUTCFullYear();
      const objectPath = `admin/${year}/${randomUUID()}-${fileName}`;
      const publicUrl = getPublicStorageUrl(supabase, objectPath);
      respond(response, 200, {
        path: objectPath,
        publicUrl,
        contentType: getUploadContentType(fileName),
      });
      return;
    }

    if (method === "POST" && action === "/media/upload-url") {
      const body = await readJsonBody(request);
      if (!body || typeof body !== "object" || Array.isArray(body) ||
        !hasOnlyKeys(body as Record<string, unknown>, ["path"])) {
        respond(response, 400, { error: "Invalid upload request." });
        return;
      }
      const objectPath =
        (body as Record<string, unknown>).path;
      if (!validateStoragePath(objectPath)) {
        respond(response, 400, { error: "Invalid pending media path." });
        return;
      }
      const contentType = getUploadContentType(basename(objectPath));

      const fileName = basename(objectPath);
      const folder = dirname(objectPath);
      const { data: existingFiles, error: listError } = await supabase.storage
        .from(storageBucket)
        .list(folder, { limit: 5, search: fileName });
      if (listError) throw listError;
      const publicUrl = getPublicStorageUrl(supabase, objectPath);
      if (existingFiles?.some((file) => file.name === fileName && file.id !== null)) {
        respond(response, 200, {
          alreadyUploaded: true,
          contentType,
          publicUrl,
        });
        return;
      }

      const { data, error } = await supabase.storage
        .from(storageBucket)
        .createSignedUploadUrl(encodeStorageObjectPath(objectPath), { upsert: false });
      if (error) throw error;
      respond(response, 200, {
        signedUrl: data.signedUrl,
        contentType,
        publicUrl,
      });
      return;
    }

    if (method === "POST" && action === "/media/cleanup") {
      const body = await readJsonBody(request);
      if (!body || typeof body !== "object" || Array.isArray(body) ||
        !hasOnlyKeys(body as Record<string, unknown>, ["paths"])) {
        respond(response, 400, { error: "Invalid media cleanup request." });
        return;
      }
      const paths =
        (body as Record<string, unknown>).paths;
      if (
        !Array.isArray(paths) ||
        paths.length > 1000 ||
        !paths.every(validateStoragePath)
      ) {
        respond(response, 400, { error: "Invalid media cleanup request." });
        return;
      }
      const cleanupPaths = paths as string[];
      const cleanupRequests = cleanupPaths.map((objectKey): CleanupRequest => ({
        target: "media",
        bucket: storageBucket,
        objectKey,
        reason: "asset_remove",
      }));
      await enqueueCleanupRequests(supabase, cleanupRequests);
      const summary = await runCleanupRequests(supabase, cleanupRequests, env);
      respond(response, 200, { removed: summary.cleanedStorage.length, ...summary });
      return;
    }

    if (method === "POST" && action === "/media/delete") {
      const body = await readJsonBody(request);
      if (!body || typeof body !== "object" || Array.isArray(body) ||
        !hasOnlyKeys(body as Record<string, unknown>, ["paths"])) {
        respond(response, 400, { error: "Invalid media deletion request." });
        return;
      }
      const paths =
        (body as Record<string, unknown>).paths;
      if (
        !Array.isArray(paths) ||
        paths.length === 0 ||
        paths.length > 1000 ||
        !paths.every(validateMediaObjectPath)
      ) {
        respond(response, 400, { error: "Invalid media deletion request." });
        return;
      }

      const pathSet = new Set(paths);
      const [projectRowsUnknown, changelogRowsUnknown] = await Promise.all([
        getAllRows(supabase, "projects"),
        getAllRows(supabase, "project_changelogs"),
      ]);
      const { data: blogRows, error: blogRowsError } = await supabase
        .from("blog_posts")
        .select("cover_image,content");
      if (blogRowsError) throw blogRowsError;
      const projectRows = projectRowsUnknown as Array<{
        primary_media?: unknown;
        media?: unknown;
        description?: unknown;
      }>;
      const changelogRows = changelogRowsUnknown as Array<{
        description?: unknown;
        media?: unknown;
        assets?: unknown;
      }>;
      const referencedPaths = new Set<string>();
      for (const project of projectRows) {
        collectStorageReferences(project.primary_media, pathSet, referencedPaths);
        collectStorageReferences(project.media, pathSet, referencedPaths);
        collectStorageReferences(project.description, pathSet, referencedPaths);
      }
      for (const changelog of changelogRows) {
        collectStorageReferences(changelog.description, pathSet, referencedPaths);
        collectStorageReferences(changelog.media, pathSet, referencedPaths);
        collectStorageReferences(changelog.assets, pathSet, referencedPaths);
      }
      for (const post of blogRows ?? []) {
        collectStorageReferences(post.cover_image, pathSet, referencedPaths);
        collectStorageReferences(post.content, pathSet, referencedPaths);
      }
      if (referencedPaths.size > 0) {
        respond(response, 409, {
          error: "One or more media files are still referenced by project data.",
        });
        return;
      }

      const cleanupPaths = paths as string[];
      const cleanupRequests = cleanupPaths.map((objectKey): CleanupRequest => ({
        target: "media",
        bucket: storageBucket,
        objectKey,
        reason: "asset_remove",
      }));
      await enqueueCleanupRequests(supabase, cleanupRequests);
      const summary = await runCleanupRequests(supabase, cleanupRequests, env);
      respond(response, 200, { removed: summary.cleanedStorage.length, ...summary });
      return;
    }

    if (method === "POST" && action === "/commit") {
      const body = await readJsonBody(request);
      if (!body || typeof body !== "object" || Array.isArray(body) ||
        !hasOnlyKeys(body as Record<string, unknown>, ["changes", "mediaPathsToDelete"])) {
        respond(response, 400, { error: "Invalid commit request." });
        return;
      }
      const requestBody = body as Record<string, unknown>;
      let changes = requestBody.changes as unknown[];
      const mediaPathsToDelete = requestBody.mediaPathsToDelete ?? [];
      if (
        !Array.isArray(changes) ||
        changes.length === 0 ||
        changes.length > 500 ||
        !changes.every(isAllowedCommitChange) ||
        !Array.isArray(mediaPathsToDelete) ||
        mediaPathsToDelete.length > 1000 ||
        !mediaPathsToDelete.every(validateMediaObjectPath)
      ) {
        respond(response, 400, {
          error: "Commit must contain between 1 and 500 valid row changes and valid media cleanup paths.",
        });
        return;
      }
      changes = await normalizeProjectChanges(changes);

      const oldSupabaseBKeys = new Set<string>();
      const retainedSupabaseBKeys = new Set<string>();
      const keyReasons = new Map<string, CleanupRequest["reason"]>();
      const changelogOperationById = new Map<string, string>();
      const changelogIds = changes
        .filter((change) =>
          change && typeof change === "object" &&
          (change as Record<string, unknown>).table === "project_changelogs")
        .map((change) => {
          const value = change as Record<string, unknown>;
          const record = value.record;
          const id = typeof value.id === "string"
            ? value.id
            : record && typeof record === "object"
              ? (record as Record<string, unknown>).id as string | undefined
              : undefined;
          if (id) changelogOperationById.set(id, String(value.operation));
          return id;
        })
        .filter((id): id is string => Boolean(id));
      if (changelogIds.length > 0) {
        const { data: oldChangelogs, error: readError } = await supabase
          .from("project_changelogs")
          .select("id,assets")
          .in("id", changelogIds);
        if (readError) throw readError;
        for (const changelog of oldChangelogs ?? []) {
          for (const key of supabaseBKeysFromAssets(changelog.assets)) {
            oldSupabaseBKeys.add(key);
            keyReasons.set(
              key,
              changelogOperationById.get(changelog.id) === "delete"
                ? "changelog_delete"
                : "asset_remove",
            );
          }
        }
      }
      const projectDeleteKeys = new Set<string>();
      const deletedProjectIds = changes
        .filter((change) =>
          change && typeof change === "object" &&
          (change as Record<string, unknown>).table === "projects" &&
          (change as Record<string, unknown>).operation === "delete")
        .map((change) => (change as Record<string, unknown>).id as string | undefined)
        .filter((id): id is string => Boolean(id));
      if (deletedProjectIds.length > 0) {
        const { data: projectChangelogs, error: readError } = await supabase
          .from("project_changelogs")
          .select("assets")
          .in("project_id", deletedProjectIds);
        if (readError) throw readError;
        for (const changelog of projectChangelogs ?? []) {
          for (const key of supabaseBKeysFromAssets(changelog.assets)) {
            oldSupabaseBKeys.add(key);
            projectDeleteKeys.add(key);
          }
        }
      }
      for (const change of changes) {
        if (!change || typeof change !== "object") continue;
        const record = (change as Record<string, unknown>).record;
        if (
          (change as Record<string, unknown>).table === "project_changelogs" &&
          (change as Record<string, unknown>).operation !== "delete" &&
          record && typeof record === "object"
        ) {
          for (const key of supabaseBKeysFromAssets((record as Record<string, unknown>).assets)) {
            retainedSupabaseBKeys.add(key);
          }
        }
      }

      const removedSupabaseBKeys = [...oldSupabaseBKeys].filter((key) => !retainedSupabaseBKeys.has(key));
      const cleanupRequests: CleanupRequest[] = [
        ...removedSupabaseBKeys.map((objectKey): CleanupRequest => ({
          target: "release",
          bucket: env.SUPABASE_B_BUCKET?.trim() || "neverlabs-releases",
          objectKey,
          reason: projectDeleteKeys.has(objectKey)
            ? "project_delete"
            : keyReasons.get(objectKey) ?? "asset_remove",
        })),
        ...(mediaPathsToDelete as string[]).map((objectKey): CleanupRequest => ({
          target: "media",
          bucket: storageBucket,
          objectKey,
          reason: "asset_remove",
        })),
      ];
      const newlyQueued = await enqueueCleanupRequests(supabase, cleanupRequests);
      const { data, error } = await supabase.rpc("apply_projects_commit", {
        p_changes: changes,
      });
      if (error) {
        await skipNewCleanupRequests(supabase, newlyQueued);
        if (isPrivatePasswordCommitError(error)) {
          throw new RequestBodyError(
            "Private projects need a download password",
            400,
          );
        }
        const rpcMessage =
          error && typeof error === "object" &&
          typeof (error as { message?: unknown }).message === "string"
            ? (error as { message: string }).message
            : "";
        if (/license/i.test(rpcMessage)) {
          throw new RequestBodyError(
            rpcMessage.includes("License")
              ? rpcMessage
              : "Project license data was rejected.",
            400,
          );
        }
        respond(response, 422, { error: "The commit data was rejected." });
        return;
      }
      const summary = await runCleanupRequests(supabase, cleanupRequests, env);
      const result =
        data && typeof data === "object" && !Array.isArray(data)
          ? { ...(data as Record<string, unknown>), ...summary }
          : { result: data, ...summary };
      respond(response, 200, redactProjectPasswords(result));
      return;
    }

  } catch (error) {
    logSafeError("Admin API request failed:", error);
    if (error instanceof RequestBodyError) {
      respond(response, error.status, { error: error.message });
    } else if (error instanceof ServerConfigurationError) {
      respond(response, 503, { error: "Admin service is temporarily unavailable." });
    } else {
      respond(response, 500, { error: "Admin request failed." });
    }
  }
}
