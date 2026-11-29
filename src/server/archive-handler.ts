import { createClient } from "@supabase/supabase-js";
import { projectSlug } from "../utils/projectSlug.js";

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

type Environment = Record<string, string | undefined>;

function header(request: ArchiveRequest, name: string): string {
  const value = request.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function safeFilename(value: string): string {
  return value.replace(/[\r\n"]/g, "").slice(0, 255) || "release-asset";
}

export async function handleReleaseArchiveRequest(
  request: ArchiveRequest,
  response: ArchiveResponse,
  env: Environment = process.env,
): Promise<void> {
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
      const supabaseUrl = env.SUPABASE_URL;
      const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceRoleKey) {
        response.status(500).json({ error: "Project media is temporarily unavailable." });
        return;
      }
      const supabase = createClient(supabaseUrl, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data: projects, error: projectError } = await supabase
        .from("projects")
        .select("id,name,visibility,primary_media,media")
        .eq("visibility", "public");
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
      const downloaded = await fetch(mediaUrl, {
        headers: header(request, "range") ? { Range: header(request, "range") } : undefined,
      });
      if (!downloaded.ok && downloaded.status !== 206) {
        response.status(downloaded.status).json({ error: "Project media could not be loaded." });
        return;
      }
      const bytes = new Uint8Array(await downloaded.arrayBuffer());
      const contentType = downloaded.headers.get("content-type") || "application/octet-stream";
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
    } catch {
      response.status(400).json({ error: "Invalid project media path." });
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
      const supabaseUrl = env.SUPABASE_URL;
      const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceRoleKey) {
        response.status(500).json({ error: "Release asset is temporarily unavailable." });
        return;
      }
      const supabase = createClient(supabaseUrl, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data: projects, error: projectError } = await supabase
        .from("projects")
        .select("id,name,visibility")
        .eq("visibility", "public");
      if (projectError) throw projectError;
      const project = (projects ?? []).find(
        (candidate) => projectSlug(candidate.name).toLowerCase() === projectSlugValue.toLowerCase(),
      );
      if (!project) {
        response.status(404).json({ error: "Release asset not found." });
        return;
      }
      const { data: release, error: releaseError } = await supabase
        .from("project_changelogs")
        .select("assets")
        .eq("project_id", project.id)
        .eq("version", version)
        .maybeSingle();
      if (releaseError) throw releaseError;
      const asset = (release?.assets ?? []).find(
        (item: { name?: unknown }) =>
          typeof item.name === "string" && item.name === fileName,
      ) as { name: string; url: string; contentType?: string | null } | undefined;
      if (!asset?.url) {
        response.status(404).json({ error: "Release asset not found." });
        return;
      }
      const downloaded = await fetch(asset.url);
      if (!downloaded.ok) {
        response.status(downloaded.status).json({ error: "Release asset could not be downloaded." });
        return;
      }
      const bytes = new Uint8Array(await downloaded.arrayBuffer());
      const contentType = asset.contentType || downloaded.headers.get("content-type") || "application/octet-stream";
      response.setHeader("Content-Type", contentType);
      response.setHeader("Content-Disposition", `attachment; filename="${safeFilename(asset.name)}"; filename*=UTF-8''${encodeURIComponent(asset.name)}`);
      response.setHeader("Cache-Control", "private, max-age=300");
      response.setHeader("Content-Length", bytes.byteLength);
      if (request.method === "HEAD") response.status(200).end();
      else response.status(200).end(bytes);
    } catch {
      response.status(400).json({ error: "Invalid release asset path." });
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
    const supabaseUrl = env.SUPABASE_URL;
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceRoleKey) {
      response.status(500).json({ error: "Release archive is temporarily unavailable." });
      return;
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: projects, error: projectError } = await supabase
      .from("projects")
      .select("id,name,visibility")
      .eq("visibility", "public");
    if (projectError) throw projectError;
    const project = (projects ?? []).find(
      (candidate) =>
        projectSlug(candidate.name).toLowerCase() === projectSlugValue.toLowerCase(),
    );
    if (!project) {
      response.status(404).json({ error: "Release asset not found." });
      return;
    }

    const { data: release, error: releaseError } = await supabase
      .from("project_changelogs")
      .select("assets")
      .eq("project_id", project.id)
      .eq("version", version)
      .maybeSingle();
    if (releaseError) throw releaseError;
    const asset = (release?.assets ?? []).find(
      (item: { name?: unknown }) =>
        typeof item.name === "string" && item.name === fileName,
    ) as { name: string; url: string; contentType?: string | null } | undefined;
    if (!asset?.url) {
      response.status(404).json({ error: "Release asset not found." });
      return;
    }

    const downloaded = await fetch(asset.url);
    if (!downloaded.ok) {
      response.status(downloaded.status).json({ error: "Release asset could not be downloaded." });
      return;
    }
    const bytes = new Uint8Array(await downloaded.arrayBuffer());
    const contentType = asset.contentType || downloaded.headers.get("content-type") || "application/octet-stream";
    const filename = safeFilename(asset.name);
    response.setHeader("Content-Type", contentType);
    response.setHeader("Content-Disposition", `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    response.setHeader("Cache-Control", "private, max-age=300");
    response.setHeader("Content-Length", bytes.byteLength);
    if (request.method === "HEAD") {
      response.status(200).end();
    } else {
      response.status(200).end(bytes);
    }
  } catch {
    response.status(400).json({ error: "Invalid release archive path." });
  }
}
