export function projectSlug(name: string): string {
  return name
    .normalize("NFKC")
    .trim()
    .replace(/[\s_]+/gu, "-")
    .replace(/[^\p{L}\p{N}-]/gu, "")
    .replace(/-+/gu, "-")
    .replace(/^-|-$/gu, "");
}

export function releaseVersionPath(version: string): string {
  return encodeURIComponent(version).replace(/%2B/gi, "+");
}

export function releaseAssetPath(
  projectName: string,
  version: string,
  fileName: string,
): string {
  return `/archive/projects/${encodeURIComponent(projectSlug(projectName))}/releases/${releaseVersionPath(version)}/download/${encodeURIComponent(fileName)}`;
}

export function releaseAllAssetsPath(
  projectName: string,
  version: string,
): string {
  return `/archive/projects/${encodeURIComponent(projectSlug(projectName))}/releases/${releaseVersionPath(version)}/download/`;
}

export function projectMediaPath(projectName: string, mediaUrl: string): string {
  let fileName = "";
  try {
    fileName = decodeURIComponent(new URL(mediaUrl).pathname.split("/").filter(Boolean).at(-1) ?? "");
  } catch {
    fileName = mediaUrl.split("/").filter(Boolean).at(-1) ?? "";
  }
  return `/projects/${encodeURIComponent(projectSlug(projectName))}/archive/public/media/${encodeURIComponent(fileName)}`;
}

