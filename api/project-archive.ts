import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleReleaseArchiveRequest } from "../src/server/archive-handler.js";

function queryValue(value: string | string[] | undefined): string | null {
  if (typeof value === "string") return value;
  return Array.isArray(value) && value.length === 1 ? value[0] : null;
}

export default async function projectArchiveHandler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");

  if (Object.keys(request.query).some((key) =>
    !["type", "project", "file", "version"].includes(key)
  )) {
    response.status(400).json({ error: "Invalid project archive request." });
    return;
  }

  const type = queryValue(request.query.type);
  const project = queryValue(request.query.project);
  const file = queryValue(request.query.file);
  const version = queryValue(request.query.version);

  if (
    (type !== "media" && type !== "release" && type !== "license") ||
    !project ||
    (type === "media" && !file) ||
    (type === "release" && file !== null && !file) ||
    project.length > 180 ||
    (file !== null && file.length > 255) ||
    /[\u0000-\u001f\u007f/\\]/.test(project) ||
    (file !== null && /[\u0000-\u001f\u007f/\\]/.test(file)) ||
    (type === "release" &&
      (!version ||
        version.length > 120 ||
        /[\u0000-\u001f\u007f/\\]/.test(version))) ||
    (type !== "release" && version !== null) ||
    (type === "license" && !file)
  ) {
    response.status(400).json({ error: "Invalid project archive request." });
    return;
  }

  const archivePath = type === "media"
    ? `/projects/${encodeURIComponent(project)}/archive/public/media/${encodeURIComponent(file)}`
    : type === "license"
      ? `/projects/${encodeURIComponent(project)}/archive/public/license/${encodeURIComponent(file)}`
    : file === null
      ? `/projects/${encodeURIComponent(project)}/archive/public/release/${encodeURIComponent(version ?? "")}`
      : `/projects/${encodeURIComponent(project)}/archive/public/release/${encodeURIComponent(version ?? "")}/${encodeURIComponent(file)}`;

  await handleReleaseArchiveRequest(
    {
      method: request.method,
      url: archivePath,
      headers: request.headers,
    },
    {
      status(code) {
        response.status(code);
        return this;
      },
      setHeader(name, value) {
        response.setHeader(name, value);
        return this;
      },
      end(body) {
        response.end(body);
        return this;
      },
      json(body) {
        response.status(response.statusCode || 200).json(body);
        return this;
      },
    },
  );
}
