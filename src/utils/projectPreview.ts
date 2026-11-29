import type { Language, Project } from "../types/projects";
import { plainMarkdownText } from "./markdownText";
import { projectMediaPath } from "./projectSlug";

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
