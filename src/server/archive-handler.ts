import { isIP } from "node:net";
import { extname } from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";
import JSZip from "jszip";
import { projectSlug } from "../utils/projectSlug.js";
import { verifyProjectPassword } from "./project-password-core.mjs";
import {
  createServiceRoleClient,
  logSafeError,
  type Environment,
} from "./security.js";

type ServiceRoleClientFactory = (
  env: Environment,
) => ReturnType<typeof createServiceRoleClient>;

interface ArchiveRequest {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface ArchiveResponse {
  status(code: number): ArchiveResponse;
  setHeader(name: string, value: string | number | readonly string[]): ArchiveResponse;
  end(body?: Uint8Array | string): ArchiveResponse;
  json(body: unknown): ArchiveResponse;
}

type ReleaseAsset = {
  name: string;
  url: string;
  contentType?: string | null;
};

type ReleaseProject = {
  id: string;
  name: string;
  visibility?: string | null;
  password?: string | null;
};

const releaseAccessCookieName = "neverlabs_release_access";
const releaseAccessDurationSeconds = 60;

async function findReleaseAssets(
  supabase: ReturnType<typeof createServiceRoleClient>,
  projectId: string,
  version: string,
): Promise<ReleaseAsset[]> {
  let query = supabase
    .from("project_changelogs")
    .select("assets")
    .eq("project_id", projectId);
  if (version === "latest") {
    query = query.order("released_at", { ascending: false }).limit(1);
  } else {
    query = query.eq("version", version);
  }
  const { data: release, error } = await query.maybeSingle();
  if (error) throw error;
  return Array.isArray(release?.assets)
    ? release.assets.filter(
        (item): item is ReleaseAsset =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.name === "string" &&
          typeof item.url === "string",
      )
    : [];
}

async function findReleaseAsset(
  supabase: ReturnType<typeof createServiceRoleClient>,
  projectId: string,
  version: string,
  fileName: string,
): Promise<ReleaseAsset | undefined> {
  const assets = await findReleaseAssets(supabase, projectId, version);
  return assets.find((item) => item.name === fileName);
}

function header(request: ArchiveRequest, name: string): string {
  const value = request.headers[name.toLowerCase()];
  if (Array.isArray(value)) return value.length === 1 ? value[0] ?? "" : "";
  return value ?? "";
}

function releaseSessionSecret(env: Environment): string | null {
  const secret = env.ADMIN_SESSION_SECRET ?? "";
  return secret.length >= 32 && !/\s/.test(secret) ? secret : null;
}

function releaseSessionSignature(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function safeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  return timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

function getReleaseAccessCookie(request: ArchiveRequest): string | null {
  const cookies = header(request, "cookie").split(";");
  const values: string[] = [];
  for (const cookie of cookies) {
    const [name, ...valueParts] = cookie.trim().split("=");
    if (name === releaseAccessCookieName) values.push(valueParts.join("="));
  }
  return values.length === 1 && values[0].length <= 512
    ? values[0] || null
    : null;
}

function hasValidReleaseAccessCookie(
  request: ArchiveRequest,
  projectId: string,
  secret: string,
): boolean {
  const token = getReleaseAccessCookie(request);
  if (!token) return false;
  const [expiresAtText, cookieProjectId, signature, ...rest] = token.split(".");
  const expiresAt = Number(expiresAtText);
  const now = Math.floor(Date.now() / 1000);
  if (
    rest.length > 0 ||
    !expiresAtText ||
    !cookieProjectId ||
    !signature ||
    !/^\d{10}$/.test(expiresAtText) ||
    cookieProjectId !== projectId ||
    !/^[A-Za-z0-9_-]{43}$/.test(signature) ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + releaseAccessDurationSeconds
  ) {
    return false;
  }
  return safeEqual(
    signature,
    releaseSessionSignature(
      `release-download:${projectId}:${expiresAt}`,
      secret,
    ),
  );
}

function setReleaseAccessCookie(
  request: ArchiveRequest,
  response: ArchiveResponse,
  projectId: string,
  secret: string,
  env: Environment,
): void {
  const expiresAt = Math.floor(Date.now() / 1000) + releaseAccessDurationSeconds;
  const signature = releaseSessionSignature(
    `release-download:${projectId}:${expiresAt}`,
    secret,
  );
  const secure =
    env.NODE_ENV === "production" ||
    header(request, "x-forwarded-proto").split(",")[0]?.trim().toLowerCase() === "https";
  response.setHeader(
    "Set-Cookie",
    `${releaseAccessCookieName}=${expiresAt}.${projectId}.${signature}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${releaseAccessDurationSeconds}${secure ? "; Secure" : ""}`,
  );
}

async function authorizeReleaseProject(
  request: ArchiveRequest,
  response: ArchiveResponse,
  env: Environment,
  project: ReleaseProject,
): Promise<boolean> {
  if (project.visibility !== "private") return true;

  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("Vary", "Cookie");
  if (typeof project.password !== "string" || project.password.length === 0) {
    response.status(403).json({ error: "Release access is not configured." });
    return false;
  }

  const secret = releaseSessionSecret(env);
  if (!secret) {
    response.status(503).json({ error: "Release access is temporarily unavailable." });
    return false;
  }

  const suppliedPassword = header(request, "x-download-password");
  if (suppliedPassword) {
    if (!await verifyProjectPassword(suppliedPassword, project.password)) {
      response.status(401).json({ error: "Invalid release password." });
      return false;
    }
    setReleaseAccessCookie(request, response, project.id, secret, env);
    return true;
  }

  if (hasValidReleaseAccessCookie(request, project.id, secret)) return true;
  response.status(401).json({ error: "Release password required." });
  return false;
}

function safeFilename(value: string): string {
  const safe = value.normalize("NFKC").replace(/[^A-Za-z0-9._-]/g, "_");
  return safe.slice(0, 180) || "release-asset";
}

function isPublicIpv4(hostname: string): boolean {
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [first, second] = parts;
  return first !== 0 &&
    first !== 10 &&
    first !== 127 &&
    !(first === 169 && second === 254) &&
    !(first === 172 && second >= 16 && second <= 31) &&
    !(first === 192 && second === 168) &&
    first < 224;
}

function isPublicIpv6(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized !== "::" &&
    normalized !== "::1" &&
    !normalized.startsWith("fc") &&
    !normalized.startsWith("fd") &&
    !/^fe[89ab]/.test(normalized) &&
    !normalized.startsWith("::ffff:");
}

function safeRemoteUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      /[\u0000-\u0020\u007f]/.test(value)
    ) return false;
    const hostname = url.hostname.toLowerCase();
    if (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal")
    ) return false;
    const ipVersion = isIP(hostname);
    if (ipVersion === 4) return isPublicIpv4(hostname);
    if (ipVersion === 6) return isPublicIpv6(hostname);
    return hostname.includes(".") && !hostname.endsWith(".");
  } catch {
    return false;
  }
}

async function createReleaseAssetsZip(
  assets: ReleaseAsset[],
): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const asset of assets) {
    if (!safeRemoteUrl(asset.url)) {
      throw new Error("Invalid release asset URL.");
    }
    const downloaded = await fetch(asset.url, {
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!downloaded.ok) {
      throw new Error("Release asset download failed.");
    }
    zip.file(asset.name, await downloaded.arrayBuffer());
  }
  return zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
  });
}

async function serveReleaseAssetsZip(
  request: ArchiveRequest,
  response: ArchiveResponse,
  env: Environment,
  supabase: ReturnType<typeof createServiceRoleClient>,
  project: ReleaseProject,
  version: string,
): Promise<void> {
  if (!await authorizeReleaseProject(request, response, env, project)) return;
  const assets = await findReleaseAssets(supabase, project.id, version);
  if (assets.length === 0) {
    response.status(404).json({ error: "Release asset not found." });
    return;
  }
  if (assets.some((asset) => !safeRemoteUrl(asset.url))) {
    response.status(404).json({ error: "Release asset not found." });
    return;
  }
  const bytes = await createReleaseAssetsZip(assets);
  const filename = safeFilename(
    `${projectSlug(project.name)}-${version}-assets.zip`,
  );
  response.setHeader("Content-Type", "application/zip");
  response.setHeader(
    "Content-Disposition",
    `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
  response.setHeader(
    "Cache-Control",
    project.visibility === "private" ? "private, no-store" : "private, max-age=300",
  );
  response.setHeader("Content-Length", bytes.byteLength);
  if (request.method === "HEAD") response.status(200).end();
  else response.status(200).end(bytes);
}

function mediaContentType(fileName: string): string | null {
  const contentTypes: Record<string, string> = {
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
  return contentTypes[extname(fileName).toLowerCase()] ?? null;
}

export async function handleReleaseArchiveRequest(
  request: ArchiveRequest,
  response: ArchiveResponse,
  env: Environment = process.env,
  clientFactory: ServiceRoleClientFactory = createServiceRoleClient,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");

  if (request.method !== "GET" && request.method !== "HEAD") {
    response.setHeader("Allow", "GET, HEAD").status(405).json({ error: "Method not allowed." });
    return;
  }

  const url = new URL(
    request.url ?? "/",
    `http://${header(request, "host") || "localhost"}`,
  );
  const parts = url.pathname.split("/").filter(Boolean);
  if (
    parts.length === 5 &&
    parts[0] === "archive" &&
    parts[1] === "projects" &&
    parts[3] === "license"
  ) {
    parts.splice(
      0,
      parts.length,
      "projects",
      parts[2],
      "archive",
      "public",
      "license",
      parts[4],
    );
  }
  if (
    parts.length === 6 &&
    parts[0] === "archive" &&
    parts[1] === "projects" &&
    parts[3] === "releases" &&
    parts[5] === "download"
  ) {
    parts.splice(
      0,
      parts.length,
      "projects",
      parts[2],
      "archive",
      "public",
      "release",
      parts[4],
    );
  }
  if (
    parts.length === 7 &&
    parts[0] === "archive" &&
    parts[1] === "projects" &&
    parts[3] === "releases" &&
    parts[5] === "download"
  ) {
    parts.splice(
      0,
      parts.length,
      "projects",
      parts[2],
      "archive",
      "public",
      "release",
      parts[4],
      parts[6],
    );
  }
  if (
    parts.length === 8 &&
    parts[0] === "api" &&
    parts[1] === "archive"
  ) {
    parts.splice(
      0,
      parts.length,
      parts[2],
      "projects",
      parts[3],
      "archive",
      "public",
      "release",
      parts[6],
      parts[7],
    );
  }
  if (
    parts.length === 6 &&
    parts[0] === "api" &&
    parts[1] === "archive" &&
    parts[2] === "release"
  ) {
    parts.splice(
      0,
      parts.length,
      "projects",
      parts[3],
      "archive",
      "public",
      "release",
      parts[4],
      parts[5],
    );
  }
  if (
    parts.length === 6 &&
    parts[0] === "api" &&
    parts[1] === "archive"
  ) {
    parts.splice(
      0,
      parts.length,
      "projects",
      parts[4],
      "archive",
      "public",
      "media",
      parts[5],
    );
  }
  if (
    parts.length === 6 &&
    parts[0] === "projects" &&
    parts[2] === "archive" &&
    parts[3] === "public" &&
    parts[4] === "media"
  ) {
    const projectSegment = parts[1];
    const fileSegment = parts[5];
    try {
      const projectSlugValue = decodeURIComponent(projectSegment);
      const fileName = decodeURIComponent(fileSegment);
      const contentType = mediaContentType(fileName);
      if (
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(projectSlugValue) ||
        !fileName ||
        /[\/\\\u0000-\u001f\u007f]/.test(fileName) ||
        !contentType
      ) {
        response.status(400).json({ error: "Invalid project media path." });
        return;
      }
      const supabase = clientFactory(env);
      const { data: projects, error: projectError } = await supabase
        .from("projects")
        .select("id,name,primary_media,media")
        .in("visibility", ["public", "private"])
        .limit(500);
      if (projectError) throw projectError;
      const project = (projects ?? []).find(
        (candidate) => projectSlug(candidate.name).toLowerCase() === projectSlugValue.toLowerCase(),
      );
      if (!project) {
        response.status(404).json({ error: "Project media not found." });
        return;
      }
      const mediaUrls = [...new Set([
        project.primary_media,
        ...(project.media ?? []),
      ].filter((item): item is string => typeof item === "string" && item.length > 0))];
      const mediaUrl = mediaUrls.find((item) => {
        try {
          return decodeURIComponent(new URL(item).pathname.split("/").filter(Boolean).at(-1) ?? "") === fileName;
        } catch {
          return false;
        }
      });
      if (!mediaUrl) {
        response.status(404).json({ error: "Project media not found." });
        return;
      }
      if (!safeRemoteUrl(mediaUrl)) {
        response.status(404).json({ error: "Project media not found." });
        return;
      }
      const downloaded = await fetch(mediaUrl, {
        headers: header(request, "range") ? { Range: header(request, "range") } : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!downloaded.ok && downloaded.status !== 206) {
        response.status(downloaded.status).json({ error: "Project media could not be loaded." });
        return;
      }
      const bytes = new Uint8Array(await downloaded.arrayBuffer());
      response.setHeader("Content-Type", contentType);
      response.setHeader("Content-Disposition", `inline; filename="${safeFilename(fileName)}"`);
      response.setHeader("Cache-Control", "public, max-age=300");
      response.setHeader("Accept-Ranges", "bytes");
      response.setHeader("Content-Length", bytes.byteLength);
      if (downloaded.status === 206) {
        const contentRange = downloaded.headers.get("content-range");
        if (contentRange) response.setHeader("Content-Range", contentRange);
        response.status(206).end(bytes);
      } else if (request.method === "HEAD") {
        response.status(200).end();
      } else {
        response.status(200).end(bytes);
      }
    } catch (error) {
      logSafeError("Project media archive request failed:", error);
      response.status(503).json({ error: "Project media is temporarily unavailable." });
    }
    return;
  }

  if (
    parts.length === 6 &&
    parts[0] === "projects" &&
    parts[2] === "archive" &&
    parts[3] === "public" &&
    parts[4] === "release"
  ) {
    const projectSegment = parts[1];
    const versionSegment = parts[5];
    try {
      const projectSlugValue = decodeURIComponent(projectSegment);
      const version = decodeURIComponent(versionSegment);
      if (
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(projectSlugValue) ||
        !version ||
        /[\/\\\u0000-\u001f\u007f]/.test(version)
      ) {
        response.status(400).json({ error: "Invalid release archive path." });
        return;
      }
      const supabase = clientFactory(env);
      const { data: projects, error: projectError } = await supabase
        .from("projects")
        .select("id,name,visibility,password")
        .in("visibility", ["public", "private"])
        .limit(500);
      if (projectError) throw projectError;
      const project = (projects ?? []).find(
        (candidate) =>
          projectSlug(candidate.name).toLowerCase() === projectSlugValue.toLowerCase(),
      );
      if (!project) {
        response.status(404).json({ error: "Release asset not found." });
        return;
      }
      await serveReleaseAssetsZip(
        request,
        response,
        env,
        supabase,
        project,
        version,
      );
    } catch (error) {
      logSafeError("Release archive request failed:", error);
      response.status(503).json({ error: "Release archive is temporarily unavailable." });
    }
    return;
  }

  if (
    parts.length === 6 &&
    parts[0] === "projects" &&
    parts[2] === "archive" &&
    parts[3] === "public" &&
    parts[4] === "license"
  ) {
    const projectSegment = parts[1];
    const fileSegment = parts[5];
    try {
      const projectSlugValue = decodeURIComponent(projectSegment);
      const fileName = decodeURIComponent(fileSegment);
      if (
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(projectSlugValue) ||
        !fileName ||
        /[\/\\\u0000-\u001f\u007f]/.test(fileName)
      ) {
        response.status(400).json({ error: "Invalid project license path." });
        return;
      }
      const supabase = clientFactory(env);
      const { data: projects, error: projectError } = await supabase
        .from("projects")
        .select("id,name,visibility,password,license_name,license_file_name,license_url")
        .in("visibility", ["public", "private"])
        .limit(500);
      if (projectError) throw projectError;
      const project = (projects ?? []).find(
        (candidate) =>
          projectSlug(candidate.name).toLowerCase() === projectSlugValue.toLowerCase(),
      );
      if (
        !project ||
        project.license_file_name !== fileName ||
        typeof project.license_url !== "string"
      ) {
        response.status(404).json({ error: "Project license not found." });
        return;
      }
      if (!await authorizeReleaseProject(request, response, env, project)) return;
      if (!safeRemoteUrl(project.license_url)) {
        response.status(404).json({ error: "Project license not found." });
        return;
      }
      const downloaded = await fetch(project.license_url, {
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!downloaded.ok) {
        response.status(downloaded.status).json({ error: "Project license could not be downloaded." });
        return;
      }
      const bytes = new Uint8Array(await downloaded.arrayBuffer());
      response.setHeader("Content-Type", "text/plain");
      response.setHeader(
        "Content-Disposition",
        `attachment; filename="${safeFilename(project.license_file_name || "LICENSE")}"`,
      );
      response.setHeader(
        "Cache-Control",
        project.visibility === "private" ? "private, no-store" : "private, max-age=300",
      );
      response.setHeader("Content-Length", bytes.byteLength);
      if (request.method === "HEAD") response.status(200).end();
      else response.status(200).end(bytes);
    } catch (error) {
      logSafeError("Project license request failed:", error);
      response.status(503).json({ error: "Project license is temporarily unavailable." });
    }
    return;
  }

  if (
    parts.length === 7 &&
    parts[0] === "projects" &&
    parts[2] === "archive" &&
    parts[3] === "public" &&
    parts[4] === "release"
  ) {
    parts.unshift("");
  }
  if (
    parts.length === 8 &&
    parts[1] === "projects" &&
    parts[3] === "archive" &&
    parts[4] === "public" &&
    parts[5] === "release"
  ) {
    const projectSegment = parts[2];
    const versionSegment = parts[6];
    const fileSegment = parts[7];
    try {
      const projectSlugValue = decodeURIComponent(projectSegment);
      const version = decodeURIComponent(versionSegment);
      const fileName = decodeURIComponent(fileSegment);
      if (
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(projectSlugValue) ||
        !version ||
        /[\/\\\u0000-\u001f\u007f]/.test(version) ||
        !fileName ||
        /[\/\\\u0000-\u001f\u007f]/.test(fileName)
      ) {
        response.status(400).json({ error: "Invalid release asset path." });
        return;
      }
      const supabase = clientFactory(env);
      const { data: projects, error: projectError } = await supabase
        .from("projects")
        .select("id,name,visibility,password")
        .in("visibility", ["public", "private"])
        .limit(500);
      if (projectError) throw projectError;
      const project = (projects ?? []).find(
        (candidate) => projectSlug(candidate.name).toLowerCase() === projectSlugValue.toLowerCase(),
      );
      if (!project) {
        response.status(404).json({ error: "Release asset not found." });
        return;
      }
      if (!await authorizeReleaseProject(request, response, env, project)) return;
      const asset = await findReleaseAsset(supabase, project.id, version, fileName);
      if (!asset?.url) {
        response.status(404).json({ error: "Release asset not found." });
        return;
      }
      if (!safeRemoteUrl(asset.url)) {
        response.status(404).json({ error: "Release asset not found." });
        return;
      }
      const downloadContentType = typeof asset.contentType === "string" &&
          /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(asset.contentType)
        ? asset.contentType
        : "application/octet-stream";
      const downloaded = await fetch(asset.url, {
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
      if (!downloaded.ok) {
        response.status(downloaded.status).json({ error: "Release asset could not be downloaded." });
        return;
      }
      const bytes = new Uint8Array(await downloaded.arrayBuffer());
      response.setHeader("Content-Type", downloadContentType);
      response.setHeader("Content-Disposition", `attachment; filename="${safeFilename(asset.name)}"; filename*=UTF-8''${encodeURIComponent(asset.name)}`);
      response.setHeader(
        "Cache-Control",
        project.visibility === "private" ? "private, no-store" : "private, max-age=300",
      );
      response.setHeader("Content-Length", bytes.byteLength);
      if (request.method === "HEAD") response.status(200).end();
      else response.status(200).end(bytes);
    } catch (error) {
      logSafeError("Release asset request failed:", error);
      response.status(503).json({ error: "Release asset is temporarily unavailable." });
    }
    return;
  }

  if (
    parts.length === 6 &&
    parts[0] === "api" &&
    parts[1] === "archive"
  ) {
    parts.splice(
      0,
      parts.length,
      parts[2],
      "projects",
      parts[3],
      "archive",
      "release",
      parts[4],
      parts[5],
    );
  }
  if (
    parts.length !== 7 ||
    parts[1] !== "projects" ||
    parts[3] !== "archive" ||
    parts[4] !== "release"
  ) {
    response.status(404).json({ error: "Release asset not found." });
    return;
  }

  const projectSegment = parts[2];
  const versionSegment = parts[5];
  const fileSegment = parts[6];

  try {
    [projectSegment, versionSegment, fileSegment].forEach((part) => {
      if (!part) throw new Error("Invalid archive path.");
    });
    const projectSlugValue = decodeURIComponent(projectSegment);
    const version = decodeURIComponent(versionSegment);
    const fileName = decodeURIComponent(fileSegment);
    if (
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(projectSlugValue) ||
      !version ||
      /[\/\\\u0000-\u001f\u007f]/.test(version) ||
      !fileName ||
      /[\/\\\u0000-\u001f\u007f]/.test(fileName)
    ) {
      response.status(400).json({ error: "Invalid release archive path." });
      return;
    }

    const supabase = clientFactory(env);
    const { data: projects, error: projectError } = await supabase
      .from("projects")
      .select("id,name,visibility,password")
      .in("visibility", ["public", "private"])
      .limit(500);
    if (projectError) throw projectError;
    const project = (projects ?? []).find(
      (candidate) =>
        projectSlug(candidate.name).toLowerCase() === projectSlugValue.toLowerCase(),
    );
    if (!project) {
      response.status(404).json({ error: "Release asset not found." });
      return;
    }
    if (!await authorizeReleaseProject(request, response, env, project)) return;

    const asset = await findReleaseAsset(supabase, project.id, version, fileName);
    if (!asset?.url) {
      response.status(404).json({ error: "Release asset not found." });
      return;
    }

    if (!safeRemoteUrl(asset.url)) {
      response.status(404).json({ error: "Release asset not found." });
      return;
    }
    const downloadContentType = typeof asset.contentType === "string" &&
        /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(asset.contentType)
      ? asset.contentType
      : "application/octet-stream";
    const downloaded = await fetch(asset.url, {
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!downloaded.ok) {
      response.status(downloaded.status).json({ error: "Release asset could not be downloaded." });
      return;
    }
    const bytes = new Uint8Array(await downloaded.arrayBuffer());
    const filename = safeFilename(asset.name);
    response.setHeader("Content-Type", downloadContentType);
    response.setHeader("Content-Disposition", `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    response.setHeader(
      "Cache-Control",
      project.visibility === "private" ? "private, no-store" : "private, max-age=300",
    );
    response.setHeader("Content-Length", bytes.byteLength);
    if (request.method === "HEAD") {
      response.status(200).end();
    } else {
      response.status(200).end(bytes);
    }
  } catch (error) {
    logSafeError("Release archive request failed:", error);
    response.status(503).json({ error: "Release archive is temporarily unavailable." });
  }
}
