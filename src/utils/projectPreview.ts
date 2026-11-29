import type { Language, Project } from "../types/projects.js";
import { plainMarkdownText } from "./markdownText.js";
import { projectMediaPath, projectSlug } from "./projectSlug.js";

export type ProjectPreviewSource = Pick<
  Project,
  "name" | "description" | "primary_media"
>;

const descriptionLimit = 200;

export function projectPreviewTitle(project: ProjectPreviewSource): string {
  return `neverlabs - ${project.name}`;
}

export function projectPreviewDescription(
  project: ProjectPreviewSource,
  language: Language,
): string {
  const description =
    project.description?.[language] || project.description?.en || "";
  const plainDescription = plainMarkdownText(description, project.name);
  if (plainDescription.length <= descriptionLimit) return plainDescription;

  const excerpt = plainDescription.slice(0, descriptionLimit).trimEnd();
  const lastWordBoundary = excerpt.lastIndexOf(" ");
  const endIndex = lastWordBoundary > 140 ? lastWordBoundary : excerpt.length;
  return `${excerpt.slice(0, endIndex)}…`;
}

export function projectPreviewImage(project: ProjectPreviewSource): string | null {
  if (
    !project.primary_media ||
    /\.(mp4|webm|mov|m4v)(?:[?#]|$)/i.test(project.primary_media)
  ) {
    return null;
  }
  return projectMediaPath(project.name, project.primary_media);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/'/g, "&#39;");
}

export function renderProjectPreviewHtml(
  project: ProjectPreviewSource,
  language: Language,
  origin: string,
): string {
  const title = projectPreviewTitle(project);
  const description = projectPreviewDescription(project, language);
  const canonicalUrl = `${origin}/${language}/projects/${encodeURIComponent(projectSlug(project.name))}`;
  const imagePath = projectPreviewImage(project) ?? "/images/og-preview.png";
  const imageUrl = new URL(imagePath, origin).href;
  const escapedTitle = escapeHtml(title);
  const escapedDescription = escapeHtml(description);
  const escapedCanonicalUrl = escapeHtml(canonicalUrl);
  const escapedImageUrl = escapeHtml(imageUrl);

  return `<!doctype html>
<html lang="${language === "zh" ? "zh-CN" : "en"}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="${escapedDescription}" />
    <link rel="canonical" href="${escapedCanonicalUrl}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Neverlabs" />
    <meta property="og:url" content="${escapedCanonicalUrl}" />
    <meta property="og:title" content="${escapedTitle}" />
    <meta property="og:description" content="${escapedDescription}" />
    <meta property="og:image" content="${escapedImageUrl}" />
    <meta property="og:image:secure_url" content="${escapedImageUrl}" />
    <meta property="og:image:alt" content="${escapedTitle}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapedTitle}" />
    <meta name="twitter:description" content="${escapedDescription}" />
    <meta name="twitter:image" content="${escapedImageUrl}" />
    <title>${escapedTitle}</title>
  </head>
  <body>
    <main>
      <h1>${escapedTitle}</h1>
      <p>${escapedDescription}</p>
      <img src="${escapedImageUrl}" alt="${escapedTitle}" />
    </main>
  </body>
</html>`;
}
