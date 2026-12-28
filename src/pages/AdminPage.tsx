import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownToLine,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CloudUpload,
  Code2,
  Copy,
  File as FileIcon,
  FileImage,
  Folder,
  FolderKanban,
  GitCommitHorizontal,
  ImagePlus,
  LoaderCircle,
  Lock,
  LogOut,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type {
  Language,
  LocalizedText,
  Project,
  ProjectChangelog,
  ProjectContributor,
  ProjectPlatform,
} from "../types/projects";
import { MarkdownContent } from "../components/MarkdownContent";
import { isVideoMedia } from "../components/MediaThumbnail";
import { projectMediaPath } from "../utils/projectSlug";
import "./AdminPage.css";

type TableName = "projects" | "project_changelogs" | "contributors";
type SectionName = "projects" | "changelogs" | "contributors" | "media" | "blog";
type Operation = "insert" | "update" | "delete";
type ProjectRow = Omit<Project, "changelogs"> & {
  has_password?: boolean;
};
type ProjectDraft = Omit<ProjectRow, "id"> & {
  id?: string;
  password?: string | null;
};
type ChangelogDraft = Omit<ProjectChangelog, "id"> & { id?: string };
type ContributorDraft = Omit<ProjectContributor, "id"> & { id?: string };
interface BlogPost {
  id: string;
  slug: string;
  title: LocalizedText;
  excerpt: LocalizedText;
  content: LocalizedText;
  tags: string[];
  cover_image: string | null;
  status: "draft" | "published";
  featured: boolean;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}
type BlogPostDraft = Omit<BlogPost, "id" | "created_at" | "updated_at"> & {
  id?: string;
};
type ContributorReference = {
  project: ProjectRow;
  projectAssigned: boolean;
  changelogs: ProjectChangelog[];
};
type DraftRecord = ProjectDraft | ChangelogDraft | ContributorDraft;

interface ProjectValueOption {
  key: string;
  label: string;
}

interface VisibleRow {
  key: string;
  record: ProjectRow | ProjectChangelog | ProjectContributor | DraftRecord;
  operation?: Operation;
}

function projectValueKey(value: string): string {
  return value.trim().toLowerCase();
}

function buildProjectValueOptions(
  valueGroups: Array<string[] | null | undefined>,
): ProjectValueOption[] {
  const variantsByKey = new Map<string, Map<string, number>>();
  for (const values of valueGroups) {
    for (const value of values ?? []) {
      const label = value.trim();
      const key = projectValueKey(label);
      if (!key) continue;
      const variants = variantsByKey.get(key) ?? new Map<string, number>();
      variants.set(label, (variants.get(label) ?? 0) + 1);
      variantsByKey.set(key, variants);
    }
  }

  return [...variantsByKey].map(([key, variants]) => {
    let label = "";
    let highestCount = -1;
    for (const [variant, count] of variants) {
      if (count > highestCount) {
        label = variant;
        highestCount = count;
      }
    }
    return { key, label };
  }).sort((first, second) =>
    first.label.localeCompare(second.label, undefined, { sensitivity: "base" }),
  );
}

function canonicalizeProjectValues(
  values: string[],
  options: ProjectValueOption[],
): string[] {
  const optionsByKey = new Map(options.map((option) => [option.key, option.label]));
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const key = projectValueKey(value);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(optionsByKey.get(key) ?? value.trim());
  }
  return result;
}

function projectValueTerms(value: string): string[] {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [];
}

function isSimilarProjectValue(left: string, right: string): boolean {
  const leftTerms = projectValueTerms(left);
  const rightTerms = projectValueTerms(right);
  return leftTerms.some((leftTerm) =>
    rightTerms.some((rightTerm) => {
      if (leftTerm === rightTerm) return leftTerm.length >= 3;
      const shorter = leftTerm.length < rightTerm.length ? leftTerm : rightTerm;
      const longer = leftTerm.length < rightTerm.length ? rightTerm : leftTerm;
      return shorter.length >= 3 &&
        longer.startsWith(shorter) &&
        /^\d+$/u.test(longer.slice(shorter.length));
    }),
  );
}

function similarProjectValueOptions(
  value: string,
  options: ProjectValueOption[],
): ProjectValueOption[] {
  const valueKey = projectValueKey(value);
  return options.filter(
    (option) =>
      option.key !== valueKey &&
      isSimilarProjectValue(value, option.label),
  );
}

function createUuid(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi.randomUUID === "function") {
    return cryptoApi.randomUUID();
  }

  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

function storageObjectPath(value: string | null): string | null {
  if (!value) return null;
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

function storagePathsInText(value: string): Set<string> {
  const paths = new Set<string>();
  const urls = value.match(/https?:\/\/[^\s<>"'`)\]]+/g) ?? [];
  for (const rawUrl of urls) {
    const path = storageObjectPath(rawUrl.replace(/[.,!?;:]+$/, ""));
    if (path) paths.add(path);
  }
  return paths;
}

function localizedStoragePaths(value: LocalizedText): Set<string> {
  return new Set(
    Object.values(value).flatMap((text) => [...storagePathsInText(text)]),
  );
}

function removeStorageReferencesFromText(value: string, targetPath: string): string {
  const urls = value.match(/https?:\/\/[^\s<>"'`)\]]+/g) ?? [];
  let next = value;
  for (const rawUrl of urls) {
    const url = rawUrl.replace(/[.,!?;:]+$/, "");
    if (storageObjectPath(url) !== targetPath) continue;
    const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const destination = `(?:<${escapedUrl}>|${escapedUrl})`;
    const title = `(?:\\s+(?:"[^"]*"|'[^']*'))?`;
    const referenceLabels: string[] = [];
    const definition = new RegExp(
      `^\\s*\\[([^\\]]+)\\]:\\s*${destination}${title}\\s*$`,
      "gim",
    );
    next = next.replace(definition, (_match, label: string) => {
      referenceLabels.push(label);
      return "";
    });
    if (referenceLabels.length > 0) {
      const labels = referenceLabels
        .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|");
      next = next
        .replace(new RegExp(`!\\[[^\\]]*\\]\\[(${labels})\\]`, "gi"), "")
        .replace(new RegExp(`\\[([^\\]]+)\\]\\[(${labels})\\]`, "gi"), "$1")
        .replace(new RegExp(`!\\[(${labels})\\]`, "gi"), "")
        .replace(new RegExp(`\\[(${labels})\\]`, "gi"), "$1");
    }
    next = next
      .replace(
        new RegExp(`<img\\b(?=[^>]*\\bsrc\\s*=\\s*(?:"${escapedUrl}"|'${escapedUrl}'|${escapedUrl}))[^>]*>`, "gi"),
        "",
      )
      .replace(
        new RegExp(`!\\[[^\\]]*\\]\\(\\s*${destination}${title}\\s*\\)`, "g"),
        "",
      )
      .replace(
        new RegExp(`\\[([^\\]]+)\\]\\(\\s*${destination}${title}\\s*\\)`, "g"),
        "$1",
      )
      .replace(new RegExp(escapedUrl, "g"), "")
      .replace(/<\s*>/g, "")
      .replace(/!?\[\]\(\s*\)/g, "");
  }
  return next;
}

function removeLocalizedStorageReferences(
  value: LocalizedText,
  targetPath: string,
): LocalizedText {
  return {
    en: removeStorageReferencesFromText(value.en, targetPath),
    zh: removeStorageReferencesFromText(value.zh, targetPath),
  };
}

function projectAttachedStoragePaths(
  project: Pick<ProjectRow, "primary_media" | "media">,
): Set<string> {
  return new Set([
    ...[project.primary_media, ...(project.media ?? [])]
      .map(storageObjectPath)
      .filter((path): path is string => path !== null),
  ]);
}

function projectHasAttachedMediaFile(
  project: Pick<ProjectRow, "primary_media" | "media">,
  targetPath: string,
): boolean {
  const targetName = targetPath.split("/").at(-1);
  return [project.primary_media, ...(project.media ?? [])].some((url) => {
    const path = storageObjectPath(url);
    return path === targetPath || Boolean(targetName && path?.split("/").at(-1) === targetName);
  });
}

function projectStoragePaths(
  project: Pick<ProjectRow, "primary_media" | "media" | "description">,
): Set<string> {
  return new Set([
    ...projectAttachedStoragePaths(project),
    ...localizedStoragePaths(project.description),
  ]);
}

function projectUsesStorageMedia(
  project: Pick<ProjectRow, "primary_media" | "media" | "description"> & { id?: string },
  path: string,
  changelogs: Array<Pick<ProjectChangelog, "project_id" | "description" | "assets">> = [],
): boolean {
  return projectStoragePaths(project).has(path) || (
    Boolean(project.id) &&
    changelogs.some(
      (changelog) =>
        changelog.project_id === project.id &&
        (localizedStoragePaths(changelog.description).has(path) ||
          (changelog.assets ?? []).some((asset) => storageObjectPath(asset.url) === path)),
    )
  );
}

function allProjectStoragePaths(
  projects: Array<Pick<ProjectRow, "primary_media" | "media" | "description">>,
  changelogs: Array<Pick<ProjectChangelog, "description" | "assets">>,
): Set<string> {
  return new Set([
    ...projects.flatMap((project) => [...projectStoragePaths(project)]),
    ...changelogs.flatMap((changelog) => [
      ...localizedStoragePaths(changelog.description),
      ...new Set((changelog.assets ?? []).map((asset) => storageObjectPath(asset.url)).filter(
        (path): path is string => path !== null,
      )),
    ]),
  ]);
}

function removedProjectStoragePaths(
  beforeProjects: Array<Pick<ProjectRow, "primary_media" | "media" | "description">>,
  afterProjects: Array<Pick<ProjectRow, "primary_media" | "media" | "description">>,
  beforeChangelogs: Array<Pick<ProjectChangelog, "description" | "assets">>,
  afterChangelogs: Array<Pick<ProjectChangelog, "description" | "assets">>,
): Set<string> {
  const remaining = allProjectStoragePaths(afterProjects, afterChangelogs);
  return new Set(
    [...allProjectStoragePaths(beforeProjects, beforeChangelogs)]
      .filter((path) => !remaining.has(path)),
  );
}

type DeleteTarget = { table: TableName; row: VisibleRow };

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

interface StagedChange {
  table: TableName;
  operation: Operation;
  key: string;
  id?: string;
  record?: DraftRecord;
  label: string;
}

interface PendingUpload {
  file: File;
  path: string;
  publicUrl: string;
  contentType: string;
  uploaded?: boolean;
}

interface MediaItem {
  name: string;
  path: string;
  type: "folder" | "file";
  size: number | null;
  contentType: string | null;
  publicUrl: string | null;
}

interface MediaResponse {
  items: MediaItem[];
  nextOffset: number | null;
}

type StorageMediaFile = MediaItem & {
  type: "file";
  publicUrl: string;
};

interface BlogImageReference {
  url: string;
  alt: string;
  languages: Language[];
}

interface BlogUploadedMedia {
  name: string;
  path: string;
  url: string;
}

type MediaPickerState = {
  onSelect: (reference: string) => void;
  imagesOnly: boolean;
};

function isBlogImageUrl(value: string): boolean {
  if (!value || /[\u0000-\u001f]/u.test(value)) return false;
  if (safeHttpUrl(value)) return true;
  return value.startsWith("/") && !value.startsWith("//");
}

function isImageMedia(item: Pick<MediaItem, "name" | "contentType">): boolean {
  return Boolean(
    item.contentType?.startsWith("image/") ||
    /\.(?:avif|gif|jpe?g|png|svg|webp)$/i.test(item.name),
  );
}

function blogImageReferences(
  content: LocalizedText,
): BlogImageReference[] {
  const references = new Map<string, BlogImageReference>();
  const addReference = (url: string | undefined, alt: string, language: Language) => {
    const trimmedUrl = url?.trim();
    if (!trimmedUrl || !isBlogImageUrl(trimmedUrl)) return;
    const existing = references.get(trimmedUrl);
    if (existing) {
      if (!existing.languages.includes(language)) existing.languages.push(language);
      if (!existing.alt && alt) existing.alt = alt;
    } else {
      references.set(trimmedUrl, { url: trimmedUrl, alt, languages: [language] });
    }
  };

  for (const language of ["en", "zh"] as const) {
    const markdown = content[language];
    const markdownImage = /!\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g;
    for (const match of markdown.matchAll(markdownImage)) {
      addReference(match[2] ?? match[3], match[1] ?? "", language);
    }
    const htmlImage = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>/gi;
    for (const match of markdown.matchAll(htmlImage)) {
      const tag = match[0];
      const alt = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
      addReference(match[1] ?? match[2] ?? match[3], alt?.[1] ?? alt?.[2] ?? "", language);
    }
  }
  return [...references.values()];
}

function removeBlogImageReference(markdown: string, url: string): string {
  const escapedUrl = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return markdown
    .replace(
      new RegExp(
        `!\\[[^\\]]*\\]\\(\\s*(?:<${escapedUrl}>|${escapedUrl})(?:\\s+["'][^"']*["'])?\\s*\\)`,
        "g",
      ),
      "",
    )
    .replace(
      new RegExp(
        `<img\\b(?=[^>]*\\bsrc\\s*=\\s*(?:"${escapedUrl}"|'${escapedUrl}'|${escapedUrl}))[^>]*>`,
        "gi",
      ),
      "",
    );
}

function blogImageMarkdown(alt: string, url: string): string {
  const safeAlt = alt.replace(/[\[\]\r\n]/g, " ").trim() || "Image";
  const destination = /[\s()]/u.test(url) ? `<${url}>` : url;
  return `![${safeAlt}](${destination})`;
}

function isPreviewableMedia(item: StorageMediaFile): boolean {
  return Boolean(
    item.contentType?.startsWith("image/") ||
    item.contentType?.startsWith("video/") ||
    /\.(?:avif|gif|jpe?g|png|webp|mp4|m4v|mov|webm)$/i.test(item.name),
  );
}

function isVideoMediaFile(item: StorageMediaFile): boolean {
  return Boolean(
    item.contentType?.startsWith("video/") ||
    isVideoMedia(item.publicUrl) ||
    /\.(?:mp4|m4v|mov|webm)$/i.test(item.name),
  );
}

type AdminRequestOptions = Omit<RequestInit, "body"> & { body?: unknown };

const pendingPrefix = "__neverlabs_pending_upload__:";
const acceptedMedia = ".jpg,.jpeg,.png,.gif,.webp,.avif,.mp4,.mov,.m4v,.webm";
const acceptedBlogImageTypes = "image/jpeg,image/png,image/gif,image/webp,image/avif,.jpg,.jpeg,.png,.gif,.webp,.avif";
const platforms: ProjectPlatform[] = [
  "web",
  "mobile application",
  "desktop application",
  "cli",
  "other",
];
const releaseValues: ProjectChangelog["release"][] = [
  "latest",
  "pre-release",
  "none",
];
const releaseContentTypes = new Set([
  "application/zip",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-compressed-tar",
  "application/json",
  "application/x-msdownload",
  "application/octet-stream",
  "application/vnd.debian.binary-package",
]);
const releaseExtensionPattern = /\.(?:zip|gz|gzip|tar|json|exe|deb)$/i;

async function adminRequest<T>(
  path: string,
  options: AdminRequestOptions = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.body);
  }
  const response = await fetch(path, {
    ...options,
    headers,
    body,
    credentials: "same-origin",
  });
  if (response.status === 401) {
    window.dispatchEvent(new CustomEvent("neverlabs-admin-locked"));
  }
  const responseBody = await response.text();
  if (!responseBody.trim()) {
    throw new Error(`Admin API returned an empty response (${response.status}).`);
  }
  let result: { error?: string } & T;
  try {
    result = JSON.parse(responseBody) as { error?: string } & T;
  } catch {
    const contentType = response.headers.get("content-type") ?? "unknown";
    throw new Error(
      `Admin API returned a non-JSON response (${response.status}, ${contentType}). Check the deployment's API routing.`,
    );
  }
  if (!response.ok) {
    throw new Error(result.error ?? `Admin request failed (${response.status}).`);
  }
  return result;
}

async function releaseAdminRequest<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const responseBody = await response.text();
  let result: ({ error?: string } & T) | undefined;
  try {
    result = responseBody.trim() ? JSON.parse(responseBody) as ({ error?: string } & T) : undefined;
  } catch {
    throw new Error(`HTTP ${response.status}: non-JSON response`);
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${result?.error ?? "request failed"}`);
  }
  if (!result) throw new Error(`HTTP ${response.status}: empty response`);
  return result;
}

async function clearAdminSession(): Promise<void> {
  const response = await fetch("/api/admin/logout", {
    method: "POST",
    credentials: "same-origin",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!response.ok) {
    throw new Error(`Unable to lock the admin session (${response.status}).`);
  }
}

async function cleanupPendingProjectUploads(
  uploads: Map<string, PendingUpload>,
): Promise<void> {
  const paths = [...uploads.values()]
    .filter((upload) => upload.uploaded)
    .map((upload) => upload.path);
  if (paths.length === 0) return;
  await adminRequest("/api/admin/media/cleanup", {
    method: "POST",
    body: { paths: [...new Set(paths)] },
  });
}

function isProjectTable(table: TableName): table is "projects" {
  return table === "projects";
}

function compoundKey(table: TableName, key: string): string {
  return `${table}:${key}`;
}

function getDisplayName(
  table: TableName,
  record: ProjectRow | ProjectChangelog | ProjectContributor | DraftRecord,
): string {
  if (isProjectTable(table)) return (record as ProjectRow | ProjectDraft).name || "Untitled project";
  if (table === "contributors") {
    return (record as ProjectContributor | ContributorDraft).name || "Untitled contributor";
  }
  const changelog = record as ProjectChangelog | ChangelogDraft;
  return `${changelog.title || "Untitled changelog"} ${changelog.version ? `· ${changelog.version}` : ""}`.trim();
}

function isPendingReference(value: string): boolean {
  return value.startsWith(pendingPrefix);
}

function mediaUrl(value: string, pendingUploads: Map<string, PendingUpload>): string {
  if (!isPendingReference(value)) return value;
  return pendingUploads.get(value)?.publicUrl ?? value;
}

function copyableProjectMediaUrl(
  value: string,
  projectName: string,
  isPublic: boolean,
  pendingUploads: Map<string, PendingUpload>,
): string {
  const rawUrl = mediaUrl(value, pendingUploads);
  return isPublic && projectName.trim()
    ? new URL(projectMediaPath(projectName, rawUrl), window.location.origin).toString()
    : rawUrl;
}

function publicProjectMediaUrl(projectName: string, value: string): string {
  return new URL(projectMediaPath(projectName, value), window.location.origin).toString();
}

function referenceFromInput(
  value: string,
  pendingUploads: Map<string, PendingUpload>,
): string {
  const trimmed = value.trim();
  for (const [reference, pending] of pendingUploads) {
    if (pending.publicUrl === trimmed) return reference;
  }
  return trimmed;
}

function projectDraft(record?: ProjectRow): ProjectDraft {
  if (record) {
    return {
        ...record,
        description: { ...record.description },
        tech_stack: record.tech_stack,
        keyword: record.keyword,
        contributors: record.contributors,
        media: [...(record.media ?? [])],
      };
  }
  return {
        id: createUuid(),
        name: "",
        visibility: "private",
        platform: ["web"],
        description: { en: "", zh: "" },
        tech_stack: [],
        keyword: [],
        contributors: [],
        primary_media: null,
        media: [],
        url: null,
        created_at: new Date().toISOString(),
        completed_at: null,
        sort_order: 0,
        footer_pin_order: null,
      };
}

function changelogDraft(record?: ProjectChangelog): ChangelogDraft {
  return record
    ? {
        ...record,
        description: { ...record.description },
        contributors: record.contributors,
        media: [...(record.media ?? [])],
        assets: [...(record.assets ?? [])],
      }
    : {
        id: createUuid(),
        project_id: "",
        title: "",
        version: "",
        release: "latest",
        description: { en: "", zh: "" },
        contributors: [],
        media: [],
        assets: [],
        released_at: new Date().toISOString(),
      };
}

function contributorDraft(record?: ProjectContributor): ContributorDraft {
  return record
    ? { ...record }
    : { id: createUuid(), name: "", url: null };
}

function stageKey(change: StagedChange): string {
  return compoundKey(change.table, change.key);
}

function replacePendingReferences<T>(
  value: T,
  uploads: Map<string, PendingUpload>,
): T;
function replacePendingReferences(
  value: unknown,
  uploads: Map<string, PendingUpload>,
): unknown {
  if (typeof value === "string" && isPendingReference(value)) {
    const pending = uploads.get(value);
    if (!pending) throw new Error("A pending media file is no longer available.");
    return pending.publicUrl;
  }
  if (Array.isArray(value)) {
    return value.map((item) => replacePendingReferences(item, uploads));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        replacePendingReferences(item, uploads),
      ]),
    );
  }
  return value;
}

function collectPendingReferences(
  value: unknown,
  uploads: Map<string, PendingUpload>,
  references = new Set<string>(),
): Set<string> {
  if (typeof value === "string") {
    if (isPendingReference(value) && uploads.has(value)) references.add(value);
    for (const [reference, upload] of uploads) {
      if (value.includes(upload.publicUrl)) references.add(reference);
    }
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectPendingReferences(item, uploads, references));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) =>
      collectPendingReferences(item, uploads, references),
    );
  }
  return references;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDateTimeInput(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function parseDateTimeInput(value: string): string | null {
  return value ? new Date(value).toISOString() : null;
}

async function copyMediaUrl(value: string): Promise<void> {
  if (!navigator.clipboard?.writeText) {
    throw new Error("Clipboard access is unavailable in this browser.");
  }
  await navigator.clipboard.writeText(value);
}

function useCopiedItem<TKey>() {
  const [copiedItem, setCopiedItem] = useState<TKey | null>(null);
  const timeout = useRef<number | null>(null);

  useEffect(() => () => {
    if (timeout.current !== null) window.clearTimeout(timeout.current);
  }, []);

  const markCopied = (item: TKey) => {
    setCopiedItem(item);
    if (timeout.current !== null) window.clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => {
      setCopiedItem((current) => current === item ? null : current);
      timeout.current = null;
    }, 1200);
  };

  return { copiedItem, markCopied };
}

function Field({
  label,
  children,
  hint,
  required = false,
  className = "",
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <label className={`admin-field${className ? ` ${className}` : ""}`}>
      <span className="admin-field-label">
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </span>
      {children}
      {hint && <span className="admin-field-hint">{hint}</span>}
    </label>
  );
}

function useDismissOnOutsideClick<T extends HTMLElement>(
  ref: { current: T | null },
  open: boolean,
  onDismiss: () => void,
  additionalRef?: { current: HTMLElement | null },
) {
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !ref.current?.contains(target) &&
        !additionalRef?.current?.contains(target)
      ) {
        onDismiss();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onDismiss, ref, additionalRef]);
}

function ProjectPlatformPicker({
  selected,
  onChange,
}: {
  selected: ProjectPlatform[];
  onChange: (platforms: ProjectPlatform[]) => void;
}) {
  const togglePlatform = (platform: ProjectPlatform, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(platform);
    else next.delete(platform);
    onChange(platforms.filter((option) => next.has(option)));
  };

  return (
    <div className="admin-field">
      <span className="admin-field-label">Platform</span>
      <div className="admin-platform-picker">
        <span className="admin-platform-summary">
          {selected.length ? `${selected.length} selected` : "Select platforms"}
        </span>
        <div aria-label="Available platforms" className="admin-platform-options" role="group">
          {platforms.map((platform) => {
            const isSelected = selected.includes(platform);
            return (
              <button
                aria-pressed={isSelected}
                className={`admin-platform-option${isSelected ? " is-selected" : ""}`}
                key={platform}
                onClick={() => togglePlatform(platform, !isSelected)}
                type="button"
              >
                {platform}
              </button>
            );
          })}
        </div>
      </div>
      <span className="admin-field-hint">
        Select all platforms that apply.
      </span>
    </div>
  );
}

function ProjectValuePicker({
  label,
  itemName,
  selected,
  options,
  onChange,
  onRename,
  onDelete,
  findSimilar,
  onReplaceSimilar,
  onDeleteWithReplacement,
}: {
  label: string;
  itemName: string;
  selected: string[];
  options: ProjectValueOption[];
  onChange: (values: string[]) => void;
  onRename: (oldValue: string, newValue: string) => void;
  onDelete: (value: string) => void;
  findSimilar?: (
    value: string,
    options: ProjectValueOption[],
  ) => ProjectValueOption[];
  onReplaceSimilar?: (existingValue: string, newValue: string) => void;
  onDeleteWithReplacement?: (value: string, replacement: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newValue, setNewValue] = useState("");
  const [editing, setEditing] = useState<ProjectValueOption | null>(null);
  const [editedValue, setEditedValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ProjectValueOption | null>(null);
  const [deleteSimilarOptions, setDeleteSimilarOptions] = useState<
    ProjectValueOption[]
  >([]);
  const [deleteReplacement, setDeleteReplacement] =
    useState<ProjectValueOption | null>(null);
  const [similarValue, setSimilarValue] = useState<{
    value: string;
    matches: ProjectValueOption[];
  } | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const actionDialogRef = useRef<HTMLElement>(null);
  const pickerId = useId();
  const deleteTitleId = `${pickerId}-delete-title`;
  const similarTitleId = `${pickerId}-similar-title`;

  useDismissOnOutsideClick(
    pickerRef,
    open,
    () => setOpen(false),
    actionDialogRef,
  );

  const selectedKeys = new Set(selected.map(projectValueKey));

  const toggleValue = (option: ProjectValueOption) => {
    const next = selectedKeys.has(option.key)
      ? selected.filter((value) => projectValueKey(value) !== option.key)
      : [...selected, option.label];
    onChange(canonicalizeProjectValues(next, options));
  };

  const finishAdd = (value: string) => {
    onChange(canonicalizeProjectValues([...selected, value], options));
    setSimilarValue(null);
    setNewValue("");
    setCreating(false);
  };

  const addValue = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = newValue.trim();
    const key = projectValueKey(trimmed);
    if (!key) return;
    const exactMatch = options.find((option) => option.key === key);
    if (exactMatch) {
      finishAdd(exactMatch.label);
      return;
    }
    const matches = findSimilar?.(trimmed, options) ?? [];
    if (matches.length) {
      setSimilarValue({ value: trimmed, matches });
      setCreating(false);
      return;
    }
    finishAdd(trimmed);
  };

  const useSimilarValue = (option: ProjectValueOption) => {
    finishAdd(option.label);
  };

  const replaceSimilarValue = (option: ProjectValueOption) => {
    if (!similarValue || !onReplaceSimilar) return;
    onReplaceSimilar(option.label, similarValue.value);
    setSimilarValue(null);
    setNewValue("");
    setCreating(false);
  };

  const saveRename = () => {
    const trimmed = editedValue.trim();
    if (!editing || !trimmed) return;
    const key = projectValueKey(trimmed);
    const existing = options.find((option) => option.key === key);
    const canonical = key === editing.key
      ? trimmed
      : existing?.label ?? trimmed;
    onRename(editing.label, canonical);
    setEditing(null);
    setEditedValue("");
  };

  const requestDelete = (option: ProjectValueOption) => {
    const matches = findSimilar?.(option.label, options) ?? [];
    setDeleteTarget(option);
    setDeleteSimilarOptions(matches);
    setDeleteReplacement(matches.length === 1 ? matches[0] : null);
  };

  const cancelDelete = () => {
    setDeleteTarget(null);
    setDeleteSimilarOptions([]);
    setDeleteReplacement(null);
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    if (deleteReplacement && onDeleteWithReplacement) {
      onDeleteWithReplacement(deleteTarget.label, deleteReplacement.label);
    } else {
      onDelete(deleteTarget.label);
    }
    cancelDelete();
  };

  const pluralName = label.toLowerCase();
  const itemNameLowercase = itemName.toLowerCase();
  const itemNameTitlecase =
    itemNameLowercase.charAt(0).toUpperCase() + itemNameLowercase.slice(1);

  return (
    <div className={`admin-field admin-project-value-field${open ? " is-open" : ""}`}>
      <span className="admin-field-label">{label}</span>
      <div className="admin-project-value-picker" ref={pickerRef}>
        <button
          aria-controls={pickerId}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="admin-project-value-picker-trigger"
          onClick={() => setOpen((current) => !current)}
          type="button"
        >
          <span>
            {selected.length ? `${selected.length} selected` : `Select ${pluralName}`}
          </span>
          <ChevronDown aria-hidden="true" size={14} />
        </button>
        {open && (
          <div
            aria-label={`Manage project ${pluralName}`}
            className="admin-project-value-picker-menu"
            id={pickerId}
            role="dialog"
          >
            <div
              aria-label={`Available ${pluralName}`}
              className="admin-project-value-options"
              role="group"
            >
              {options.length ? options.map((option) => (
                <div className="admin-project-value-option" key={option.key}>
                  {editing?.key === option.key ? (
                    <div className="admin-project-value-edit">
                      <input
                        aria-label={`Rename ${itemNameLowercase} ${option.label}`}
                        autoFocus
                        className="admin-input"
                        onChange={(event) => setEditedValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            saveRename();
                          }
                        }}
                        value={editedValue}
                      />
                      <button
                        aria-label={`Save ${itemNameLowercase} name`}
                        className="admin-project-value-action"
                        disabled={!editedValue.trim()}
                        onClick={saveRename}
                        type="button"
                      >
                        <Check aria-hidden="true" size={14} />
                      </button>
                      <button
                        aria-label={`Cancel ${itemNameLowercase} edit`}
                        className="admin-project-value-action"
                        onClick={() => setEditing(null)}
                        type="button"
                      >
                        <X aria-hidden="true" size={14} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <label className="admin-project-value-choice">
                        <input
                          checked={selectedKeys.has(option.key)}
                          onChange={() => toggleValue(option)}
                          type="checkbox"
                        />
                        <span>{option.label}</span>
                      </label>
                      <div className="admin-project-value-actions">
                        <button
                          aria-label={`Edit ${itemNameLowercase} ${option.label}`}
                          className="admin-project-value-action"
                          onClick={() => {
                            setEditing(option);
                            setEditedValue(option.label);
                          }}
                          title={`Edit ${itemNameLowercase}`}
                          type="button"
                        >
                          <Pencil aria-hidden="true" size={13} />
                        </button>
                        <button
                          aria-label={`Delete ${itemNameLowercase} ${option.label}`}
                          className="admin-project-value-action"
                          onClick={() => requestDelete(option)}
                          title={`Delete ${itemNameLowercase}`}
                          type="button"
                        >
                          <Trash2 aria-hidden="true" size={13} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )) : (
                <p className="admin-project-value-empty">No {pluralName} yet.</p>
              )}
            </div>
            {creating ? (
              <form className="admin-project-value-create" onSubmit={addValue}>
                <input
                  aria-label={`New ${itemNameLowercase}`}
                  autoFocus
                  className="admin-input"
                  onChange={(event) => setNewValue(event.target.value)}
                  placeholder={`${itemNameTitlecase} name`}
                  value={newValue}
                />
                <div>
                  <button
                    className="admin-button admin-button-quiet"
                    onClick={() => {
                      setCreating(false);
                      setNewValue("");
                    }}
                    type="button"
                  >
                    Cancel
                  </button>
                  <button
                    className="admin-button admin-button-primary"
                    disabled={!newValue.trim()}
                    type="submit"
                  >
                    Add {itemNameLowercase}
                  </button>
                </div>
              </form>
            ) : (
              <button
                className="admin-project-value-add"
                onClick={() => setCreating(true)}
                type="button"
              >
                <Plus aria-hidden="true" size={14} />
                Add new {itemNameLowercase}
              </button>
            )}
          </div>
        )}
      </div>
      <span className="admin-field-hint">
        Select from the shared {pluralName} list. New {pluralName} are added to this project.
      </span>
      {deleteTarget && createPortal(
        <div
          className="admin-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) cancelDelete();
          }}
          role="presentation"
        >
          <section
            aria-labelledby={deleteTitleId}
            aria-modal="true"
            className="admin-confirm-dialog"
            ref={actionDialogRef}
            role="dialog"
          >
            <h2 id={deleteTitleId}>Delete {itemNameLowercase}?</h2>
            {deleteSimilarOptions.length === 1 ? (
              <p>
                Projects using “{deleteTarget.label}” will be migrated to “{deleteSimilarOptions[0].label}”. The change will be staged and saved when you commit.
              </p>
            ) : deleteSimilarOptions.length > 1 ? (
              <>
                <p>
                  Choose which similar Tech Stack should replace “{deleteTarget.label}” in every project that uses it.
                </p>
                <div
                  aria-label="Tech Stack migration target"
                  className="admin-tech-stack-migration-options"
                  role="radiogroup"
                >
                  {deleteSimilarOptions.map((option) => (
                    <label className="admin-tech-stack-migration-option" key={option.key}>
                      <input
                        checked={deleteReplacement?.key === option.key}
                        name={`${pickerId}-migration-target`}
                        onChange={() => setDeleteReplacement(option)}
                        type="radio"
                      />
                      <span>{option.label}</span>
                    </label>
                  ))}
                </div>
                <p>
                  The selected migration and deletion will be staged until you commit.
                </p>
              </>
            ) : (
              <p>
                “{deleteTarget.label}” will be removed from every project that uses it. The change will be staged and saved when you commit.
              </p>
            )}
            <div className="admin-confirm-actions">
              <button
                className="admin-button admin-button-quiet"
                onClick={cancelDelete}
                type="button"
              >
                Cancel
              </button>
              <button
                className="admin-button admin-button-danger"
                onClick={confirmDelete}
                disabled={
                  deleteSimilarOptions.length > 1 && !deleteReplacement
                }
                type="button"
              >
                {deleteSimilarOptions.length ? "Migrate and delete" : "Stage deletion"}
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
      {similarValue && createPortal(
        <div
          className="admin-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSimilarValue(null);
          }}
          role="presentation"
        >
          <section
            aria-labelledby={similarTitleId}
            aria-modal="true"
            className="admin-confirm-dialog admin-tech-stack-similar-dialog"
            ref={actionDialogRef}
            role="dialog"
          >
            <h2 id={similarTitleId}>Similar Tech Stack items found</h2>
            <p>
              “{similarValue.value}” is similar to these existing tech stacks. Choose how to proceed.
            </p>
            <div className="admin-tech-stack-similar-options">
              {similarValue.matches.map((option) => (
                <div className="admin-tech-stack-similar-option" key={option.key}>
                  <strong>{option.label}</strong>
                  <div className="admin-tech-stack-similar-actions">
                    <button
                      className="admin-button admin-button-quiet"
                      onClick={() => useSimilarValue(option)}
                      type="button"
                    >
                      Use existing
                    </button>
                    <button
                      className="admin-button admin-button-danger"
                      disabled={!onReplaceSimilar}
                      onClick={() => replaceSimilarValue(option)}
                      type="button"
                    >
                      Replace globally
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="admin-confirm-actions">
              <button
                className="admin-button admin-button-quiet"
                onClick={() => setSimilarValue(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="admin-button admin-button-primary"
                onClick={() => finishAdd(similarValue.value)}
                type="button"
              >
                Keep both and add
              </button>
            </div>
          </section>
        </div>,
        document.body,
      )}
    </div>
  );
}

function ContributorPicker({
  selected,
  options,
  allOptions,
  required = false,
  onChange,
  onCreate,
}: {
  selected: ProjectContributor[];
  options: ProjectContributor[];
  allOptions?: ProjectContributor[];
  required?: boolean;
  onChange: (contributors: ProjectContributor[]) => void;
  onCreate: (name: string, url: string | null) => ProjectContributor;
}) {
  const [open, setOpen] = useState(false);
  const [showAllOptions, setShowAllOptions] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [formError, setFormError] = useState("");
  const pickerRef = useRef<HTMLDivElement>(null);

  useDismissOnOutsideClick(pickerRef, open, () => setOpen(false));

  const optionScope = allOptions && showAllOptions ? allOptions : options;
  const displayedOptions = [
    ...optionScope,
    ...selected.filter(
      (contributor) =>
        !optionScope.some((option) => option.id === contributor.id),
    ),
  ];

  const toggle = (contributor: ProjectContributor) => {
    const alreadySelected = selected.some((item) => item.id === contributor.id);
    onChange(
      alreadySelected
        ? selected.filter((item) => item.id !== contributor.id)
        : [...selected, contributor],
    );
  };

  const createContributor = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();
    if (!trimmedName) {
      setFormError("Contributor name is required.");
      return;
    }
    if (trimmedUrl && !safeHttpUrl(trimmedUrl)) {
      setFormError("Enter a valid http or https contact URL.");
      return;
    }
    const contributor = onCreate(trimmedName, trimmedUrl || null);
    if (!selected.some((item) => item.id === contributor.id)) {
      onChange([...selected, contributor]);
    }
    setName("");
    setUrl("");
    setFormError("");
    setCreating(false);
  };

  return (
    <div className="admin-field admin-contributor-field">
      <div className="admin-contributor-picker" ref={pickerRef}>
        <button
          aria-controls="admin-contributor-picker-menu"
          aria-expanded={open}
          aria-label={`Contributors${selected.length ? `, ${selected.length} selected` : ""}`}
          aria-required={required || undefined}
          className="admin-contributor-picker-trigger"
          onClick={() => {
            if (open) {
              setOpen(false);
            } else {
              setShowAllOptions(false);
              setOpen(true);
            }
          }}
          type="button"
        >
          <span>Contributors{required ? " *" : ""}</span>
          {selected.length > 0 && (
            <span className="admin-contributor-selected-count">{selected.length} selected</span>
          )}
          <ChevronDown size={14} />
        </button>
        {open && (
          <div
            className="admin-contributor-picker-menu"
            id="admin-contributor-picker-menu"
          >
            <div aria-label="Select contributors" className="admin-contributor-options" role="group">
              {displayedOptions.length ? displayedOptions.map((contributor) => {
                const isSelected = selected.some((item) => item.id === contributor.id);
                return (
                  <label className="admin-contributor-option" key={contributor.id}>
                    <input
                      checked={isSelected}
                      onChange={() => toggle(contributor)}
                      type="checkbox"
                    />
                    <span>{contributor.name}</span>
                  </label>
                );
              }) : (
                <p className="admin-contributor-empty">No contributors yet.</p>
              )}
            </div>
            {creating ? (
              <form className="admin-contributor-create" onSubmit={createContributor}>
                <input
                  aria-label="New contributor name"
                  autoFocus
                  className="admin-input"
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Name"
                  value={name}
                />
                <input
                  aria-label="New contributor contact URL"
                  className="admin-input"
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="Contact URL (optional)"
                  type="url"
                  value={url}
                />
                {formError && <span className="admin-field-error">{formError}</span>}
                <div>
                  <button
                    className="admin-button admin-button-quiet"
                    onClick={() => {
                      setCreating(false);
                      setFormError("");
                    }}
                    type="button"
                  >
                    Cancel
                  </button>
                  <button className="admin-button admin-button-primary" disabled={!name.trim()} type="submit">
                    Add contributor
                  </button>
                </div>
              </form>
            ) : allOptions && !showAllOptions ? (
              <button
                className="admin-contributor-add-option"
                onClick={() => setShowAllOptions(true)}
                type="button"
              >
                <Users size={14} /> Use other contributors
              </button>
            ) : (
              <>
                {allOptions && showAllOptions && (
                  <button
                    className="admin-contributor-add-option"
                    onClick={() => setShowAllOptions(false)}
                    type="button"
                  >
                    Use project contributors
                  </button>
                )}
                <button
                  className="admin-contributor-add-option"
                  onClick={() => setCreating(true)}
                  type="button"
                >
                  <Plus size={14} /> Add new contributor
                </button>
              </>
            )}
          </div>
        )}
      </div>
      <span className="admin-field-hint">
        {required
          ? "At least one contributor is required for a new project."
          : "Select from the shared contributor list."}
      </span>
    </div>
  );
}

function MediaPreview({
  value,
  pendingUploads,
  contentType,
  projectName,
  isPublic,
}: {
  value: string;
  pendingUploads: Map<string, PendingUpload>;
  contentType?: string | null;
  projectName?: string;
  isPublic?: boolean;
}) {
  const pending = isPendingReference(value) ? pendingUploads.get(value) : undefined;
  const rawUrl = mediaUrl(value, pendingUploads);
  const url = !pending && isPublic && projectName?.trim()
    ? publicProjectMediaUrl(projectName, rawUrl)
    : rawUrl;
  const safeUrl = safeHttpUrl(url);
  const [localUrl, setLocalUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!pending) {
      setLocalUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(pending.file);
    setLocalUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [pending]);

  const source = localUrl ?? safeUrl;
  if (!source) {
    return <span className="admin-media-invalid"><FileImage size={20} />Invalid media URL</span>;
  }
  const isVideo = pending
    ? pending.contentType.startsWith("video/")
    : contentType?.startsWith("video/") || isVideoMedia(source);
  return isVideo
    ? <video controls preload="metadata" src={source} />
    : <img alt="" loading="lazy" src={source} />;
}

function MarkdownEditor({
  value,
  onChange,
}: {
  value: ProjectDraft["description"];
  onChange: (language: Language, next: string) => void;
}) {
  const [language, setLanguage] = useState<Language>("en");
  const [preview, setPreview] = useState(false);

  return (
    <div className="admin-markdown-field">
      <div className="admin-markdown-toolbar">
        <div className="admin-markdown-languages" aria-label="Description language">
          {(["en", "zh"] as const).map((item) => (
            <button
              aria-pressed={language === item}
              className={language === item ? "active" : ""}
              key={item}
              onClick={() => setLanguage(item)}
              type="button"
            >
              {item === "en" ? "English" : "中文"}
            </button>
          ))}
        </div>
        <button
          aria-pressed={preview}
          className="admin-markdown-mode"
          onClick={() => setPreview((current) => !current)}
          type="button"
        >
          {preview ? <Code2 size={14} /> : <Play size={14} />}
          {preview ? "Edit" : "Preview"}
        </button>
      </div>
      {preview ? (
        <div className="admin-markdown-preview">
          {value[language].trim() ? (
            <MarkdownContent source={value[language]} />
          ) : (
            <span className="admin-muted">Nothing to preview yet.</span>
          )}
        </div>
      ) : (
        <textarea
          aria-label={`Description ${language === "en" ? "English" : "Chinese"}`}
          className="admin-markdown-input"
          onChange={(event) => onChange(language, event.target.value)}
          placeholder="Write Markdown…"
          rows={12}
          spellCheck={false}
          value={value[language]}
        />
      )}
    </div>
  );
}

function MediaListEditor({
  label,
  value,
  projectName,
  isPublic,
  pendingUploads,
  onChange,
  onBrowse,
}: {
  label: string;
  value: string[];
  projectName: string;
  isPublic: boolean;
  pendingUploads: Map<string, PendingUpload>;
  onChange: (value: string[]) => void;
  onBrowse: (onPick: (reference: string) => void) => void;
}) {
  const [urlInput, setUrlInput] = useState("");
  const [urlEditorOpen, setUrlEditorOpen] = useState(false);
  const [removeIndex, setRemoveIndex] = useState<number | null>(null);
  const [copyMessage, setCopyMessage] = useState("");
  const { copiedItem: copiedIndex, markCopied } = useCopiedItem<number>();
  const mediaEditorRef = useRef<HTMLDivElement>(null);

  useDismissOnOutsideClick(
    mediaEditorRef,
    urlEditorOpen || removeIndex !== null,
    () => {
      setUrlEditorOpen(false);
      setRemoveIndex(null);
    },
  );

  const addUrl = () => {
    const rawUrl = urlInput.trim();
    if (!safeHttpUrl(rawUrl)) {
      setCopyMessage("Enter a valid raw media URL.");
      return;
    }
    const reference = referenceFromInput(rawUrl, pendingUploads);
    onChange([...value, reference]);
    setUrlInput("");
    setUrlEditorOpen(false);
    setCopyMessage("");
  };
  const browseForMedia = () => {
    onBrowse((reference) => {
      onChange([...value, reference]);
      setUrlInput("");
      setUrlEditorOpen(false);
    });
  };

  return (
    <Field
      label={label}
      hint="Uploads are saved when you commit. Removing a Storage file deletes it after commit only if no other project uses it."
    >
      <div className="admin-media-editor-scope" ref={mediaEditorRef}>
        <div className="admin-media-editor-grid">
          {value.map((item, index) => (
            <div className="admin-media-card" key={`${item}-${index}`}>
              <MediaPreview
                isPublic={isPublic}
                pendingUploads={pendingUploads}
                projectName={projectName}
                value={item}
              />
              <div className="admin-media-card-actions">
                <button
                  aria-label={copiedIndex === index ? "Media URL copied" : "Copy media URL"}
                  onClick={() => {
                    void copyMediaUrl(copyableProjectMediaUrl(item, projectName, isPublic, pendingUploads))
                      .then(() => {
                        setCopyMessage("URL copied");
                        markCopied(index);
                      })
                      .catch(() => setCopyMessage("Unable to copy the URL"));
                  }}
                  title={copiedIndex === index ? "URL copied" : "Copy URL"}
                  type="button"
                >
                  {copiedIndex === index ? <Check size={14} /> : <Copy size={14} />}
                </button>
                <button
                  aria-label="Remove media"
                  onClick={() => setRemoveIndex(index)}
                  title="Remove media"
                  type="button"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              {removeIndex === index && (
                <div className="admin-media-card-confirm">
                  <strong>Remove this media?</strong>
                  <div>
                    <button onClick={() => setRemoveIndex(null)} type="button">Cancel</button>
                    <button
                      onClick={() => {
                        onChange(value.filter((_, itemIndex) => itemIndex !== index));
                        setRemoveIndex(null);
                      }}
                      type="button"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
          <div className="admin-media-empty-slot">
            <span>Add media</span>
            <div>
              <button
                aria-label="Enter media URL"
                onClick={() => {
                  setUrlEditorOpen((open) => !open);
                  setCopyMessage("");
                }}
                title="Enter media URL"
                type="button"
              >
                <Pencil size={15} />
              </button>
              <button
                aria-label="Upload or choose media"
                onClick={browseForMedia}
                title="Upload or choose media"
                type="button"
              >
                <ImagePlus size={16} />
              </button>
            </div>
          </div>
        </div>
        {copyMessage && <span className="admin-field-hint" role="status">{copyMessage}</span>}
        {urlEditorOpen && (
          <div className="admin-media-url-entry">
            <input
              aria-label={`${label} raw media URL`}
              autoFocus
              className="admin-media-url-input"
              onChange={(event) => setUrlInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addUrl();
                }
              }}
              placeholder="https://…/image.png"
              value={urlInput}
            />
            <button aria-label="Add media URL" disabled={!urlInput.trim()} onClick={addUrl} title="Add URL" type="button">
              <Check size={15} />
            </button>
            <button aria-label="Upload media instead" onClick={browseForMedia} title="Upload media" type="button">
              <ImagePlus size={16} />
            </button>
          </div>
        )}
      </div>
    </Field>
  );
}

function SingleMediaEditor({
  label,
  value,
  projectName,
  isPublic,
  pendingUploads,
  onChange,
  onBrowse,
}: {
  label: string;
  value: string | null;
  projectName: string;
  isPublic: boolean;
  pendingUploads: Map<string, PendingUpload>;
  onChange: (value: string | null) => void;
  onBrowse: (onPick: (reference: string) => void) => void;
}) {
  const [urlEditorOpen, setUrlEditorOpen] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [removeConfirm, setRemoveConfirm] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const { copiedItem: copiedValue, markCopied } = useCopiedItem<string>();
  const mediaEditorRef = useRef<HTMLDivElement>(null);

  useDismissOnOutsideClick(
    mediaEditorRef,
    urlEditorOpen || removeConfirm,
    () => {
      setUrlEditorOpen(false);
      setRemoveConfirm(false);
    },
  );

  const addUrl = () => {
    const rawUrl = urlInput.trim();
    if (!safeHttpUrl(rawUrl)) {
      setCopyMessage("Enter a valid raw media URL.");
      return;
    }
    onChange(referenceFromInput(rawUrl, pendingUploads));
    setUrlInput("");
    setUrlEditorOpen(false);
    setCopyMessage("");
  };
  const browseForMedia = () => {
    onBrowse((reference) => {
      onChange(reference);
      setUrlInput("");
      setUrlEditorOpen(false);
    });
  };

  return (
    <Field
      label={label}
      hint="Use a raw file URL or select a file from Storage. Removing it deletes the Storage file after commit only if no other project uses it."
    >
      <div className="admin-media-single-scope" ref={mediaEditorRef}>
        <div className="admin-media-single-preview">
        {value ? (
          <div className="admin-media-card">
            <MediaPreview
              isPublic={isPublic}
              pendingUploads={pendingUploads}
              projectName={projectName}
              value={value}
            />
            <div className="admin-media-card-actions">
              <button
                aria-label={copiedValue === value ? "Media URL copied" : "Copy media URL"}
                onClick={() => {
                  void copyMediaUrl(copyableProjectMediaUrl(value, projectName, isPublic, pendingUploads))
                    .then(() => {
                      setCopyMessage("URL copied");
                      markCopied(value);
                    })
                    .catch(() => setCopyMessage("Unable to copy the URL"));
                }}
                title={copiedValue === value ? "URL copied" : "Copy URL"}
                type="button"
              >
                {copiedValue === value ? <Check size={14} /> : <Copy size={14} />}
              </button>
              <button aria-label="Remove media" onClick={() => setRemoveConfirm(true)} title="Remove media" type="button">
                <Trash2 size={14} />
              </button>
            </div>
            {removeConfirm && (
              <div className="admin-media-card-confirm">
                <strong>Remove this media?</strong>
                <div>
                  <button onClick={() => setRemoveConfirm(false)} type="button">Cancel</button>
                  <button onClick={() => { onChange(null); setRemoveConfirm(false); }} type="button">Remove</button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="admin-media-empty-slot">
            <span>Primary media</span>
            <div>
              <button
                aria-label="Enter primary media URL"
                onClick={() => {
                  setUrlEditorOpen((open) => !open);
                  setCopyMessage("");
                }}
                title="Enter media URL"
                type="button"
              >
                <Pencil size={15} />
              </button>
              <button
                aria-label="Upload or choose primary media"
                onClick={browseForMedia}
                title="Upload or choose media"
                type="button"
              >
                <ImagePlus size={16} />
              </button>
            </div>
          </div>
        )}
        </div>
        {copyMessage && <span className="admin-field-hint" role="status">{copyMessage}</span>}
        {urlEditorOpen && (
          <div className="admin-media-url-entry">
            <input
              aria-label={`${label} raw media URL`}
              autoFocus
              className="admin-media-url-input"
              onChange={(event) => setUrlInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addUrl();
                }
              }}
              placeholder="https://…/image.png"
              value={urlInput}
            />
            <button aria-label="Set media URL" disabled={!urlInput.trim()} onClick={addUrl} title="Use URL" type="button">
              <Check size={15} />
            </button>
            <button aria-label="Upload media instead" onClick={browseForMedia} title="Upload media" type="button">
              <ImagePlus size={16} />
            </button>
          </div>
        )}
      </div>
    </Field>
  );
}

function ProjectEditor({
  initial,
  isNew,
  pendingUploads,
  projects,
  contributors,
  onChange,
  onBrowseMedia,
  onCreateContributor,
  onRenameKeyword,
  onDeleteKeyword,
  onRenameTechStack,
  onDeleteTechStack,
}: {
  initial: ProjectDraft;
  isNew: boolean;
  pendingUploads: Map<string, PendingUpload>;
  projects: ProjectRow[];
  contributors: ProjectContributor[];
  onChange: (record: ProjectDraft) => void;
  onBrowseMedia: (onPick: (reference: string) => void) => void;
  onCreateContributor: (name: string, url: string | null) => ProjectContributor;
  onRenameKeyword: (oldValue: string, newValue: string) => string[];
  onDeleteKeyword: (value: string) => string[];
  onRenameTechStack: (oldValue: string, newValue: string) => string[];
  onDeleteTechStack: (value: string, replacement?: string) => string[];
}) {
  const [record, setRecord] = useState<ProjectDraft>(() => structuredClone(initial));
  const [passwordDirty, setPasswordDirty] = useState(false);
  const [licenseDialogOpen, setLicenseDialogOpen] = useState(false);
  const [licenseNameInput, setLicenseNameInput] = useState(record.license_name ?? "");
  const [licenseTextInput, setLicenseTextInput] = useState("");
  const [licenseFileInput, setLicenseFileInput] = useState<File | null>(null);
  const [licenseSaving, setLicenseSaving] = useState(false);
  const [licenseError, setLicenseError] = useState("");
  const update = (patch: Partial<ProjectDraft>) => {
    const next = { ...record, ...patch };
    setRecord(next);
    onChange(next);
  };
  const updateDescription = (language: Language, value: string) =>
    update({ description: { ...record.description, [language]: value } });
  const saveLicense = async () => {
    if (!licenseNameInput.trim()) {
      setLicenseError("License name is required.");
      return;
    }
    const file = licenseFileInput;
    if (!file && !licenseTextInput.trim()) {
      setLicenseError("Upload a license file or enter license text.");
      return;
    }
    if (file && file.name !== "LICENSE" &&
      !/\.txt$/i.test(file.name)) {
      setLicenseError("License file must be named LICENSE or end in .txt.");
      return;
    }
    setLicenseSaving(true);
    setLicenseError("");
    try {
      const licenseFile = file ?? new File(
        [licenseTextInput],
        "LICENSE",
        { type: "text/plain" },
      );
      const presign = await adminRequest<{
        objectKey: string;
        uploadUrl: string;
        method: string;
        headers: Record<string, string>;
      }>("/api/release/presign", {
        method: "POST",
        body: {
          filename: licenseFile.name,
          contentType: "text/plain",
          sizeBytes: licenseFile.size,
        },
      });
      const upload = await fetch(presign.uploadUrl, {
        method: presign.method,
        headers: presign.headers,
        body: licenseFile,
      });
      if (!upload.ok) throw new Error("License upload failed.");
      const verified = await adminRequest<{
        url: string;
      }>("/api/release/verify", {
        method: "POST",
        body: {
          objectKey: presign.objectKey,
          name: licenseFile.name,
          contentType: "text/plain",
          size: licenseFile.size,
        },
      });
      update({
        license_name: licenseNameInput.trim(),
        license_file_name: licenseFile.name,
        license_url: verified.url,
      });
      setLicenseDialogOpen(false);
    } catch (caught) {
      setLicenseError(caught instanceof Error ? caught.message : "Unable to save license.");
    } finally {
      setLicenseSaving(false);
    }
  };
  const tech_stackOptions = useMemo(
    () => buildProjectValueOptions([
      ...projects
        .filter((project) => project.id !== record.id)
        .map((project) => project.tech_stack),
      record.tech_stack,
    ]),
    [projects, record.tech_stack, record.id],
  );
  const keywordOptions = useMemo(
    () => buildProjectValueOptions([
      ...projects
        .filter((project) => project.id !== record.id)
        .map((project) => project.keyword),
      record.keyword,
    ]),
    [projects, record.id, record.keyword],
  );
  const pinnedOrders = new Set(
    projects
      .filter((project) => project.id !== record.id)
      .map((project) => project.footer_pin_order)
      .filter((order): order is number => order !== null),
  );
  const availablePinOrder = [1, 2, 3, 4, 5].find(
    (order) => !pinnedOrders.has(order),
  );
  const isPinned = record.footer_pin_order !== null;
  const pinHint = isPinned
    ? `Pinned in footer (position ${record.footer_pin_order} of 5).`
    : record.visibility === null
      ? "Projects need public or private visibility to be pinned."
      : availablePinOrder === undefined
        ? "The footer already has 5 pinned projects."
        : "Pin this project in the footer.";

  return (
    <div className="admin-editor">
      <div className="admin-form-section">
        <h3>{isNew ? "New project" : "Project details"}</h3>
        <div className="admin-form-grid admin-editor-grid">
          <Field label="Project name">
            <input className="admin-input" value={record.name} onChange={(event) => update({ name: event.target.value })} autoFocus />
          </Field>
          <Field label="Visibility">
            <select className="admin-input" value={record.visibility ?? ""} onChange={(event) => {
              const visibility = (event.target.value || null) as ProjectDraft["visibility"];
              update({
                visibility,
                password: visibility === "public" ? null : undefined,
                has_password: visibility === "public" ? false : record.has_password,
                footer_pin_order: visibility !== null ? record.footer_pin_order : null,
              });
              setPasswordDirty(false);
            }}>
              <option value="private">Private</option>
              <option value="public">Public</option>
              <option value="">Unset</option>
            </select>
          </Field>
          {record.visibility === "private" && (
            <Field label="Download password / 下载密码">
              <input
                autoComplete="new-password"
                className="admin-input"
                placeholder={record.has_password ? undefined : "Enter password"}
                type="password"
                value={
                  record.has_password && !passwordDirty
                    ? "••••••••••••"
                    : record.password ?? ""
                }
                onFocus={(event) => {
                  if (record.has_password && !passwordDirty) {
                    setPasswordDirty(true);
                    update({ password: undefined });
                    event.currentTarget.select();
                  }
                }}
                onChange={(event) => {
                  setPasswordDirty(true);
                  update({ password: event.target.value || undefined });
                }}
              />
              <span className="admin-field-hint">
                {record.has_password && !passwordDirty
                  ? "Password is already set (hidden). Type a new password to replace it."
                  : record.has_password
                  ? "A new password will replace the existing password."
                  : "Used to download release assets for this private project."}
              </span>
            </Field>
          )}
          <div className="admin-field">
            <span className="admin-field-label">Footer project</span>
            <button
              className="admin-button admin-button-quiet admin-footer-pin-button"
              disabled={!isPinned && (record.visibility === null || availablePinOrder === undefined)}
              onClick={() => update({
                footer_pin_order: isPinned ? null : availablePinOrder ?? null,
              })}
              type="button"
            >
              {isPinned ? "Unpin" : "Pin"}
            </button>
            <span className="admin-field-hint">{pinHint}</span>
          </div>
          <ProjectPlatformPicker
            onChange={(platform) => update({ platform })}
            selected={record.platform ?? []}
          />
          <Field label="Project URL">
            <input className="admin-input" value={record.url ?? ""} onChange={(event) => update({ url: event.target.value || null })} placeholder="https://..." />
          </Field>
          <ProjectValuePicker
            itemName="tech_stack"
            findSimilar={similarProjectValueOptions}
            label="Tech Stack"
            onChange={(tech_stack) => update({ tech_stack })}
            onDelete={(tech_stack) => {
              const nextTechStacks = onDeleteTechStack(tech_stack);
              setRecord((current) => ({ ...current, tech_stack: nextTechStacks }));
            }}
            onDeleteWithReplacement={(tech_stack, replacement) => {
              const nextTechStacks = onDeleteTechStack(tech_stack, replacement);
              setRecord((current) => ({ ...current, tech_stack: nextTechStacks }));
            }}
            onReplaceSimilar={(existingTechStack, newTechStack) => {
              const nextTechStacks = onRenameTechStack(
                existingTechStack,
                newTechStack,
              );
              update({
                tech_stack: canonicalizeProjectValues(
                  [...nextTechStacks, newTechStack],
                  tech_stackOptions,
                ),
              });
            }}
            onRename={(oldValue, newValue) => {
              const nextTechStacks = onRenameTechStack(oldValue, newValue);
              setRecord((current) => ({ ...current, tech_stack: nextTechStacks }));
            }}
            options={tech_stackOptions}
            selected={record.tech_stack ?? []}
          />
          <ProjectValuePicker
            itemName="keyword"
            label="Keywords"
            onChange={(keyword) => update({ keyword })}
            onDelete={(keyword) => {
              const nextKeywords = onDeleteKeyword(keyword);
              setRecord((current) => ({ ...current, keyword: nextKeywords }));
            }}
            onRename={(oldValue, newValue) => {
              const nextKeywords = onRenameKeyword(oldValue, newValue);
              setRecord((current) => ({ ...current, keyword: nextKeywords }));
            }}
            options={keywordOptions}
            selected={record.keyword ?? []}
          />
          <Field label="Created at">
            <input className="admin-input" type="datetime-local" value={formatDateTimeInput(record.created_at)} onChange={(event) => update({ created_at: parseDateTimeInput(event.target.value) ?? record.created_at })} />
          </Field>
          <Field label="Completed at">
            <input className="admin-input" type="datetime-local" value={formatDateTimeInput(record.completed_at)} onChange={(event) => update({ completed_at: parseDateTimeInput(event.target.value) })} />
          </Field>
          <ContributorPicker
            selected={record.contributors ?? []}
            options={contributors}
            required={isNew}
            onChange={(selected) => update({ contributors: selected })}
            onCreate={onCreateContributor}
          />
        </div>
        <Field className="admin-form-full" label="Description">
          <MarkdownEditor value={record.description} onChange={updateDescription} />
        </Field>
      </div>

      <div className="admin-form-section">
        <h3>Media</h3>
        <SingleMediaEditor
          label="Primary media"
          value={record.primary_media}
          projectName={record.name}
          isPublic={record.visibility === "public"}
          pendingUploads={pendingUploads}
          onChange={(primary_media) => update({ primary_media })}
          onBrowse={onBrowseMedia}
        />
        <MediaListEditor
          label="Additional media"
          value={record.media}
          projectName={record.name}
          isPublic={record.visibility === "public"}
          pendingUploads={pendingUploads}
          onChange={(media) => update({ media })}
          onBrowse={onBrowseMedia}
        />
      </div>

      <div className="admin-form-section">
        <h3>License</h3>
        {record.license_name ? (
          <div className="flex items-center gap-2">
            <span className="admin-license-name">{record.license_name}</span>
            <button
              className="admin-button admin-button-quiet"
              onClick={() => setLicenseDialogOpen(true)}
              type="button"
            >
              Change
            </button>
            <button
              className="admin-button admin-button-danger"
              onClick={() => update({
                license_name: null,
                license_file_name: null,
                license_url: null,
              })}
              type="button"
            >
              Remove
            </button>
          </div>
        ) : (
          <button
            className="admin-button admin-button-quiet"
            onClick={() => setLicenseDialogOpen(true)}
            type="button"
          >
            Add license
          </button>
        )}
      </div>

      {licenseDialogOpen && (
        <div
          className="admin-license-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setLicenseDialogOpen(false);
          }}
        >
          <div className="admin-license-dialog" role="dialog" aria-modal="true">
            <h3>Project license</h3>
            <label className="admin-field">
              <span className="admin-field-label">License name</span>
              <input
                className="admin-input"
                value={licenseNameInput}
                onChange={(event) => setLicenseNameInput(event.target.value)}
              />
            </label>
            <label className="admin-field">
              <span className="admin-field-label">Upload LICENSE or .txt</span>
              <input
                accept=".txt,text/plain,LICENSE"
                type="file"
                onChange={(event) => setLicenseFileInput(event.target.files?.[0] ?? null)}
              />
            </label>
            <label className="admin-field">
              <span className="admin-field-label">Or enter license text</span>
              <textarea
                className="admin-input"
                rows={8}
                value={licenseTextInput}
                onChange={(event) => setLicenseTextInput(event.target.value)}
              />
            </label>
            {licenseError && <p className="admin-form-error">{licenseError}</p>}
            <div className="flex justify-end gap-2">
              <button
                className="admin-button admin-button-quiet"
                onClick={() => setLicenseDialogOpen(false)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={licenseSaving}
                onClick={() => void saveLicense()}
                type="button"
              >
                Save license
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

function ChangelogEditor({
  initial,
  isNew,
  projects,
  changelogs,
  contributors,
  onChange,
  onCreateContributor,
  releaseSessionObjectKeys,
  onReleaseSessionKey,
  onReleaseCleanup,
}: {
  initial: ChangelogDraft;
  isNew: boolean;
  projects: ProjectRow[];
  changelogs: ProjectChangelog[];
  contributors: ProjectContributor[];
  onChange: (record: ChangelogDraft) => void;
  onCreateContributor: (name: string, url: string | null) => ProjectContributor;
  releaseSessionObjectKeys: Set<string>;
  onReleaseSessionKey: (objectKey: string) => void;
  onReleaseCleanup: (objectKey: string) => void;
}) {
  const [record, setRecord] = useState<ChangelogDraft>(() => structuredClone(initial));
  const [versionPickerOpen, setVersionPickerOpen] = useState(false);
  const [creatingVersion, setCreatingVersion] = useState(false);
  const [newVersion, setNewVersion] = useState("");
  const [releaseUploadProgress, setReleaseUploadProgress] = useState<Record<string, number>>({});
  const [releaseUploadError, setReleaseUploadError] = useState("");
  const versionPickerRef = useRef<HTMLDivElement>(null);
  const update = (patch: Partial<ChangelogDraft>) => {
    const next = { ...record, ...patch };
    setRecord(next);
    onChange(next);
  };
  const updateDescription = (language: Language, value: string) =>
    update({ description: { ...record.description, [language]: value } });
  useDismissOnOutsideClick(versionPickerRef, versionPickerOpen, () =>
    setVersionPickerOpen(false),
  );
  const existingVersions = Array.from(new Set([
    ...changelogs
      .filter((changelog) => changelog.project_id === record.project_id)
      .sort((first, second) =>
        new Date(second.released_at).getTime() - new Date(first.released_at).getTime(),
      )
      .map((changelog) => changelog.version.trim()),
    record.version.trim(),
  ].filter(Boolean)));
  const versionUsedByAnotherRelease = (version: string) =>
    changelogs.some(
      (changelog) =>
        changelog.project_id === record.project_id &&
        changelog.version.trim() === version &&
        changelog.id !== record.id,
    );
  const createVersion = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const version = newVersion.trim();
    if (!version || versionUsedByAnotherRelease(version)) return;
    update({ version });
    setNewVersion("");
    setCreatingVersion(false);
    setVersionPickerOpen(false);
  };
  const projectContributors =
    projects.find((project) => project.id === record.project_id)?.contributors ?? [];
  const uploadReleaseFiles = async (files: FileList) => {
    setReleaseUploadError("");
    let assets = [...(record.assets ?? [])];

    for (const file of Array.from(files)) {
      try {
        if (file.size < 1 || file.size > 5_000_000_000) {
          throw new Error(`${file.name}: file size must be between 1 byte and 5 GB.`);
        }
        if (file.name.length > 200 || file.name.includes("..") || file.name.includes("/") || file.name.includes("\\") || !releaseExtensionPattern.test(file.name)) {
          throw new Error(`${file.name}: unsupported or unsafe release filename.`);
        }
        const contentType = file.type || "application/octet-stream";
        if (!releaseContentTypes.has(contentType)) {
          throw new Error(`${file.name}: unsupported content type ${contentType || "(empty)"}.`);
        }

        setReleaseUploadProgress((current) => ({ ...current, [file.name]: 0 }));
        let presigned: {
          objectKey: string;
          uploadUrl: string;
          headers: Record<string, string>;
        };
        try {
          presigned = await releaseAdminRequest("/api/release/presign", {
            filename: file.name,
            contentType,
            sizeBytes: file.size,
          });
        } catch (caught) {
          throw new Error(`Presign failed: ${caught instanceof Error ? caught.message : String(caught)}`);
        }

        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("PUT", presigned.uploadUrl);
          xhr.timeout = 30 * 60 * 1000;
          xhr.setRequestHeader("Content-Type", presigned.headers["Content-Type"] ?? contentType);
          xhr.upload.onprogress = (event) => {
            if (!event.lengthComputable) return;
            setReleaseUploadProgress((current) => ({
              ...current,
              [file.name]: Math.round((event.loaded / event.total) * 100),
            }));
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              setReleaseUploadProgress((current) => ({ ...current, [file.name]: 100 }));
              resolve();
              return;
            }
            const details = xhr.responseText.trim().slice(0, 300);
            reject(new Error(`${file.name}: PUT failed (HTTP ${xhr.status})${details ? `: ${details}` : "."}`));
          };
          xhr.onerror = () => reject(new Error(`${file.name}: PUT network error.`));
          xhr.onabort = () => reject(new Error(`${file.name}: PUT aborted.`));
          xhr.upload.onerror = () => reject(new Error(`${file.name}: PUT upload network error.`));
          xhr.upload.onabort = () => reject(new Error(`${file.name}: PUT upload aborted.`));
          xhr.ontimeout = () => reject(new Error(`${file.name}: PUT timed out.`));
          xhr.send(file);
        });

        let verified: {
          name: string;
          url: string;
          size: number;
          contentType: string;
          provider: "supabase-b";
          objectKey: string;
        };
        try {
          verified = await releaseAdminRequest("/api/release/verify", {
            objectKey: presigned.objectKey,
            projectId: record.project_id,
            changelogId: record.id,
            name: file.name,
            contentType,
            size: file.size,
          });
        } catch (caught) {
          void releaseAdminRequest("/api/release/cleanup", { objectKey: presigned.objectKey })
            .catch(() => undefined);
          throw new Error(`Verify failed: ${caught instanceof Error ? caught.message : String(caught)}`);
        }
        const verifiedAsset = {
          name: verified.name,
          url: verified.url,
          size: verified.size,
          contentType: verified.contentType,
          provider: verified.provider,
          objectKey: verified.objectKey,
        };
        const alreadyAdded = assets.some((asset) =>
          asset.url === verifiedAsset.url ||
          (asset.objectKey && asset.objectKey === verifiedAsset.objectKey),
        );
        if (!alreadyAdded) assets = [...assets, verifiedAsset];
        const next = { ...record, assets };
        setRecord(next);
        onChange(next);
        onReleaseSessionKey(verified.objectKey);
        setReleaseUploadProgress((current) => {
          const nextProgress = { ...current };
          delete nextProgress[file.name];
          return nextProgress;
        });
      } catch (caught) {
        setReleaseUploadError(caught instanceof Error ? caught.message : String(caught));
        setReleaseUploadProgress((current) => {
          const nextProgress = { ...current };
          delete nextProgress[file.name];
          return nextProgress;
        });
        break;
      }
    }
  };

  return (
    <div className="admin-editor">
      <div className="admin-form-section">
        <h3>{isNew ? "New changelog" : "Release details"}</h3>
        <div className="admin-form-grid admin-editor-grid">
          <Field label="Project">
            <span>{projects.find((project) => project.id === record.project_id)?.name ?? "Project unavailable"}</span>
          </Field>
          <Field label="Release status">
            <select className="admin-input" value={record.release} onChange={(event) => update({ release: event.target.value as ProjectChangelog["release"] })}>
              {releaseValues.map((release) => <option key={release} value={release}>{release}</option>)}
            </select>
          </Field>
          <Field label="Title" required>
            <input className="admin-input" value={record.title} onChange={(event) => update({ title: event.target.value })} autoFocus required />
          </Field>
          <div className="admin-field">
            <span className="admin-field-label">Version <span aria-hidden="true">*</span></span>
            <div className="admin-version-picker" ref={versionPickerRef}>
              <button
                aria-controls="admin-version-picker-menu"
                aria-expanded={versionPickerOpen}
                aria-label={`Version${record.version ? `: ${record.version}` : ""}`}
                aria-required="true"
                className="admin-version-picker-trigger"
                onClick={() => {
                  setVersionPickerOpen((open) => !open);
                  setCreatingVersion(false);
                }}
                type="button"
              >
                <span>{record.version || "Select version"}</span>
                <ChevronDown size={14} />
              </button>
              {versionPickerOpen && (
                <div className="admin-version-picker-menu" id="admin-version-picker-menu">
                  {creatingVersion ? (
                    <form className="admin-contributor-create" onSubmit={createVersion}>
                      <strong>Create new version</strong>
                      <input
                        aria-label="New version"
                        autoFocus
                        className="admin-input"
                        onChange={(event) => setNewVersion(event.target.value)}
                        placeholder="e.g. v1.2.0"
                        value={newVersion}
                      />
                      {newVersion.trim() && versionUsedByAnotherRelease(newVersion.trim()) && (
                        <span className="admin-field-error">This version is already used by another release.</span>
                      )}
                      <div>
                        <button
                          className="admin-button admin-button-quiet"
                          onClick={() => {
                            setCreatingVersion(false);
                            setNewVersion("");
                          }}
                          type="button"
                        >
                          Cancel
                        </button>
                        <button
                          className="admin-button admin-button-primary"
                          disabled={!newVersion.trim() || versionUsedByAnotherRelease(newVersion.trim())}
                          type="submit"
                        >
                          Create version
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div aria-label="Existing versions" className="admin-version-options" role="listbox">
                        {existingVersions.length > 0 ? existingVersions.map((version) => {
                          const isSelected = record.version === version;
                          const isUsed = versionUsedByAnotherRelease(version);
                          return (
                            <button
                              aria-disabled={isUsed || undefined}
                              aria-selected={isSelected}
                              className="admin-version-option"
                              disabled={isUsed}
                              key={version}
                              onClick={() => {
                                update({ version });
                                setVersionPickerOpen(false);
                              }}
                              role="option"
                              title={isUsed ? "Already used by another release" : version}
                              type="button"
                            >
                              <span>{version}</span>
                              {isSelected && <Check aria-hidden="true" size={14} />}
                            </button>
                          );
                        }) : (
                          <p className="admin-contributor-empty">No versions yet.</p>
                        )}
                      </div>
                      <button
                        className="admin-contributor-add-option"
                        onClick={() => {
                          setNewVersion("");
                          setCreatingVersion(true);
                        }}
                        type="button"
                      >
                        <Plus size={14} />
                        Create new version
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            <span className="admin-field-hint">Versions already used by another release can’t be reused.</span>
          </div>
          <Field label="Released at">
            <input className="admin-input" type="datetime-local" value={formatDateTimeInput(record.released_at)} onChange={(event) => update({ released_at: parseDateTimeInput(event.target.value) ?? record.released_at })} />
          </Field>
          <ContributorPicker
            selected={record.contributors ?? []}
            options={projectContributors}
            allOptions={contributors}
            onChange={(selected) => update({ contributors: selected })}
            onCreate={onCreateContributor}
          />
        </div>
        <Field className="admin-form-full" label="Description">
          <MarkdownEditor value={record.description} onChange={updateDescription} />
        </Field>
        <Field className="admin-form-full" label="Assets" hint="Upload ZIP, TAR.GZ, DEB, or any other release file.">
          <label className="admin-file-upload">
            <input
              accept=""
              multiple
              type="file"
              onChange={async (event) => {
                if (!event.target.files?.length) return;
                await uploadReleaseFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <CloudUpload size={15} />
            Upload assets
          </label>
          {Object.keys(releaseUploadProgress).length > 0 && (
            <div className="admin-pending-uploads">
              {Object.entries(releaseUploadProgress).map(([name, progress]) => (
                <div className="admin-pending-file" key={name}>
                  <span><CloudUpload size={15} /><strong>{name}</strong></span>
                  <span>{progress}%</span>
                </div>
              ))}
            </div>
          )}
          {releaseUploadError && <span className="admin-field-error">{releaseUploadError}</span>}
          {(record.assets?.length ?? 0) > 0 && (
            <div className="admin-pending-uploads">
              {[...(record.assets ?? [])].map((asset, index) => (
                <div className="admin-pending-file" key={`${asset.url}-${index}`}>
                  <span>
                    <CloudUpload size={15} />
                    <strong>{asset.name}</strong>
                  </span>
                  <button
                    className="admin-inline-button"
                    type="button"
                    onClick={() => {
                      if (
                        asset.provider === "supabase-b" &&
                        asset.objectKey &&
                        releaseSessionObjectKeys.has(asset.objectKey)
                      ) {
                        onReleaseCleanup(asset.objectKey);
                      }
                      update({
                        assets: (record.assets ?? []).filter((_, itemIndex) => itemIndex !== index),
                      });
                    }}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </Field>
      </div>
    </div>
  );
}

function ContributorEditor({
  initial,
  isNew,
  projects,
  changelogs,
  onEditProject,
  onEditRelease,
  onChange,
}: {
  initial: ContributorDraft;
  isNew: boolean;
  projects: ProjectRow[];
  changelogs: ProjectChangelog[];
  onEditProject: (projectId: string) => void;
  onEditRelease: (releaseId: string) => void;
  onChange: (record: ContributorDraft) => void;
}) {
  const [record, setRecord] = useState<ContributorDraft>(() => structuredClone(initial));
  const update = (patch: Partial<ContributorDraft>) => {
    const next = { ...record, ...patch };
    setRecord(next);
    onChange(next);
  };
  const references: ContributorReference[] = projects.flatMap((project) => {
    const projectAssigned = project.contributors?.some(
      (contributor) => contributor.id === record.id,
    ) ?? false;
    const assignedChangelogs = changelogs.filter(
      (changelog) =>
        changelog.project_id === project.id &&
        changelog.contributors?.some((contributor) => contributor.id === record.id),
    );
    return projectAssigned || assignedChangelogs.length
      ? [{ project, projectAssigned, changelogs: assignedChangelogs }]
      : [];
  });
  const releaseReferenceCount = references.reduce(
    (count, reference) => count + reference.changelogs.length,
    0,
  );

  return (
    <div className="admin-editor">
      <header className="admin-editor-header">
        <div>
          <span className="admin-eyebrow">Contributor</span>
          <h2>{record.name || (isNew ? "New contributor" : "Untitled contributor")}</h2>
        </div>
      </header>
      <section className="admin-form-section">
        <div className="admin-form-grid admin-contributor-fields">
          <Field label="Name">
            <input
              autoFocus
              className="admin-input"
              onChange={(event) => update({ name: event.target.value })}
              value={record.name}
            />
          </Field>
          <Field label="Contact URL" hint="Optional; use an http or https link.">
            <input
              className="admin-input"
              onChange={(event) => update({ url: event.target.value || null })}
              placeholder="https://..."
              type="url"
              value={record.url ?? ""}
            />
          </Field>
        </div>
        <div className="admin-contributor-usage">
          <div className="admin-contributor-usage-heading">
            <div>
              <h3>Assignments</h3>
              <p>Projects and releases that list this contributor.</p>
            </div>
            <div className="admin-contributor-usage-stats">
              <span>
                {references.length} {references.length === 1 ? "project" : "projects"}
              </span>
              <span>
                {releaseReferenceCount} {releaseReferenceCount === 1 ? "release" : "releases"}
              </span>
            </div>
          </div>
          {references.length ? (
            <div className="admin-contributor-usage-grid">
              {references.map(({ project, projectAssigned, changelogs: releases }) => (
                <article className="admin-contributor-usage-card" key={project.id}>
                  <div className="admin-contributor-usage-project">
                    <button
                      aria-label={`Edit project ${project.name}`}
                      className="admin-contributor-usage-project-name"
                      onClick={() => onEditProject(project.id)}
                      type="button"
                    >
                      <FolderKanban aria-hidden="true" size={15} />
                      <strong>{project.name}</strong>
                    </button>
                    <div className="admin-contributor-usage-badges">
                      {projectAssigned && (
                        <span className="admin-contributor-usage-project-badge">
                          Project contributor
                        </span>
                      )}
                      {releases.length > 0 && (
                        <span>
                          {releases.length} {releases.length === 1 ? "release" : "releases"}
                        </span>
                      )}
                    </div>
                  </div>
                  {releases.length > 0 && (
                    <details className="admin-contributor-usage-releases">
                      <summary>
                        <span>Release contributions</span>
                        <ChevronDown aria-hidden="true" size={14} />
                      </summary>
                      <ul>
                        {releases.map((release) => (
                          <li key={release.id}>
                            <button
                              aria-label={`Edit release ${release.title || release.version}`}
                              className="admin-contributor-usage-release-name"
                              onClick={() => onEditRelease(release.id)}
                              type="button"
                            >
                              <strong>{release.title || release.version}</strong>
                            </button>
                            {release.title && release.title !== release.version && (
                              <span>{release.version}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <p className="admin-contributor-usage-empty">
              This contributor is not assigned to any projects or releases yet.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

function MediaPickerDialog({
  pendingUploads,
  uploadProgress,
  onQueueUpload,
  onSelect,
  onClose,
  imagesOnly = false,
}: {
  pendingUploads: Map<string, PendingUpload>;
  uploadProgress: Record<string, number>;
  onQueueUpload: (files: FileList) => Promise<unknown>;
  onSelect: (reference: string) => void;
  onClose: () => void;
  imagesOnly?: boolean;
}) {
  const [path, setPath] = useState("");
  const [response, setResponse] = useState<MediaResponse>({ items: [], nextOffset: null });
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async (folder: string, offset = 0, append = false) => {
    setLoading(true);
    setError("");
    try {
      const result = await adminRequest<MediaResponse>(
        `/api/admin/media?path=${encodeURIComponent(folder)}&offset=${offset}`,
      );
      setResponse((current) => ({
        items: append ? [...current.items, ...result.items] : result.items,
        nextOffset: result.nextOffset,
      }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load Storage media.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(path);
  }, [load, path]);

  const queueFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError("");
    try {
      await onQueueUpload(files);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to prepare media upload.");
    } finally {
      setUploading(false);
    }
  };

  const matchingItems = response.items.filter((item) =>
    item.name.toLowerCase().includes(search.toLowerCase()) &&
    (!imagesOnly || item.type === "folder" || isImageMedia(item)),
  );

  return (
    <div className="admin-dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="admin-media-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-media-title">
        <header className="admin-dialog-header">
          <div>
            <span className="admin-eyebrow">Storage · project-media</span>
            <h2 id="admin-media-title">Choose media</h2>
          </div>
          <button className="admin-icon-button" type="button" onClick={onClose} aria-label="Close media picker"><X size={18} /></button>
        </header>

        <div className="admin-media-toolbar">
          <div className="admin-media-breadcrumb">
            <button type="button" onClick={() => setPath("")} aria-label="Storage root"><Folder size={15} /></button>
            {path.split("/").filter(Boolean).map((part, index, parts) => {
              const nextPath = parts.slice(0, index + 1).join("/");
              return <span key={nextPath}><ChevronRight size={13} /><button type="button" onClick={() => setPath(nextPath)}>{part}</button></span>;
            })}
          </div>
          {!imagesOnly && (
            <label className="admin-file-upload">
              <input
                type="file"
                multiple
                accept={acceptedMedia}
                onChange={(event) => {
                  void queueFiles(event.target.files);
                  event.target.value = "";
                }}
              />
              {uploading ? <LoaderCircle className="admin-spinning" size={15} /> : <CloudUpload size={15} />}
              Queue files
            </label>
          )}
        </div>

        <div className="admin-media-search">
          <Search size={16} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filter this folder" />
          <button type="button" onClick={() => void load(path)} aria-label="Refresh media"><RefreshCw size={15} /></button>
        </div>

        <div className="admin-media-list">
          {loading && response.items.length === 0 ? (
            <div className="admin-empty-state"><LoaderCircle className="admin-spinning" size={20} />Loading media</div>
          ) : matchingItems.length === 0 ? (
            <div className="admin-empty-state">{search ? "No matching media." : "This folder is empty."}</div>
          ) : matchingItems.map((item) => (
            <div className="admin-media-item" key={item.path}>
              <span className="admin-media-item-icon">
                {item.type === "folder" ? (
                  <Folder size={18} />
                ) : item.contentType?.startsWith("image/") && item.publicUrl ? (
                  <img
                    alt=""
                    height={40}
                    src={item.publicUrl}
                    style={{ height: 40, objectFit: "cover", width: 40 }}
                    width={40}
                  />
                ) : (
                  <FileImage size={18} />
                )}
              </span>
              <span className="admin-media-item-copy">
                <strong>{item.name}</strong>
                <small>{item.type === "folder" ? "Folder" : [item.contentType, formatBytes(item.size)].filter(Boolean).join(" · ")}</small>
              </span>
              {item.type === "folder" ? (
                <button className="admin-inline-button" type="button" onClick={() => { setSearch(""); setPath(item.path); }}>Open <ChevronRight size={14} /></button>
              ) : (
                <button className="admin-inline-button" type="button" onClick={() => item.publicUrl && onSelect(item.publicUrl)}>Use file</button>
              )}
            </div>
          ))}
          {response.nextOffset !== null && (
            <button className="admin-load-more" type="button" disabled={loading} onClick={() => void load(path, response.nextOffset ?? 0, true)}>
              {loading ? "Loading…" : "Load more"}
            </button>
          )}
        </div>

        {!imagesOnly && (
          <div className="admin-pending-uploads">
            <div className="admin-pending-heading">
              <span>Pending uploads</span>
              <span>{pendingUploads.size}</span>
            </div>
            {pendingUploads.size === 0 ? (
              <p>New files are prepared locally and uploaded only when you commit.</p>
            ) : (
              [...pendingUploads.entries()].map(([reference, file]) => (
                <div className="admin-pending-file" key={reference}>
                  <span><CloudUpload size={15} /><strong>{file.file.name}</strong></span>
                  {uploadProgress[file.file.name] !== undefined && (
                    <span>{uploadProgress[file.file.name]}%</span>
                  )}
                  <button className="admin-inline-button" type="button" onClick={() => onSelect(reference)}>Use file</button>
                </div>
              ))
            )}
          </div>
        )}

        {error && <p className="admin-form-error"><CircleAlert size={16} />{error}</p>}
      </section>
    </div>
  );
}

function MediaLibraryDetail({
  asset,
  projects,
  pendingUploads,
}: {
  asset: StorageMediaFile;
  projects: ProjectRow[];
  pendingUploads: Map<string, PendingUpload>;
}) {
  const publicProject = projects.find((project) =>
    project.visibility === "public" &&
    projectHasAttachedMediaFile(project, storageObjectPath(asset.publicUrl) ?? asset.path),
  );

  return (
    <div className="admin-media-library-detail">
      <section
        aria-label={`Preview of ${asset.name}`}
        className="admin-media-library-preview"
      >
        <MediaPreview
          contentType={asset.contentType}
          isPublic={Boolean(publicProject)}
          pendingUploads={pendingUploads}
          projectName={publicProject?.name}
          value={asset.publicUrl}
        />
      </section>
      <section className="admin-media-library-usage">
        <h3>Used by projects</h3>
        {projects.length === 0 ? (
          <p>No projects are using this media.</p>
        ) : (
          <ul>
            {projects.map((project) => <li key={project.id}>{project.name}</li>)}
          </ul>
        )}
      </section>
    </div>
  );
}

function getRowSubtitle(
  section: SectionName,
  record: ProjectRow | ProjectChangelog | ProjectContributor | DraftRecord,
  projects: ProjectRow[],
): string {
  if (section === "contributors") {
    return (record as ProjectContributor | ContributorDraft).url || "No contact URL";
  }
  if (section === "projects") {
    const project = record as ProjectRow | ProjectDraft;
    return [
      project.platform,
      project.visibility ?? "visibility unset",
      `${(project.media?.length ?? 0) + (project.primary_media ? 1 : 0)} media`,
    ].filter(Boolean).join(" · ");
  }
  const changelog = record as ProjectChangelog | ChangelogDraft;
  const projectName = projects.find((project) => project.id === changelog.project_id)?.name;
  return [projectName, changelog.release].filter(Boolean).join(" · ");
}

function blogSlugFromTitle(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function publishedAtToLocalInput(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function localInputToPublishedAt(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Enter a valid publish date and time.");
  }
  return date.toISOString();
}

function formatPublishedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

const ADMIN_WORKSPACE_STORAGE_KEY = "neverlabs-admin-workspace-v1";
const ADMIN_BLOG_DRAFT_STORAGE_KEY = "neverlabs-admin-blog-draft-v1";

interface AdminWorkspaceSnapshot {
  section: SectionName;
  expandedSections: Record<"projects" | "contributors", boolean>;
  expandedMedia: boolean;
  expandedProjects: string[];
  sidebarWidth: number;
  sidebarOpen: boolean;
  selectedKey: string | null;
  selectedMediaPath: string | null;
  search: string;
  staged: Array<[string, StagedChange]>;
  stagedMediaDeletions: string[];
  pendingUploads: Array<{ path: string; publicUrl: string; contentType: string }>;
  editor: EditorState | null;
  panelScrollTop: number;
  blogScrollTop: number;
}

function readSessionJson<T>(key: string): T | null {
  try {
    const value = window.sessionStorage.getItem(key);
    return value ? JSON.parse(value) as T : null;
  } catch {
    return null;
  }
}

function readAdminWorkspaceSnapshot(): AdminWorkspaceSnapshot | null {
  return readSessionJson<AdminWorkspaceSnapshot>(ADMIN_WORKSPACE_STORAGE_KEY);
}

function stripProjectPasswordFromSnapshot(
  snapshot: AdminWorkspaceSnapshot,
): AdminWorkspaceSnapshot {
  const editor = snapshot.editor?.table === "projects"
    ? {
        ...snapshot.editor,
        record: (() => {
          const record = { ...snapshot.editor.record };
          delete record.password;
          return record;
        })(),
      }
    : snapshot.editor;
  const staged = snapshot.staged.map(([key, change]): [string, StagedChange] => {
    if (change.table !== "projects" || !change.record) return [key, change];
    const record = { ...(change.record as ProjectDraft) };
    delete record.password;
    return [key, { ...change, record }];
  });
  return { ...snapshot, editor, staged };
}

function writeAdminWorkspaceSnapshot(snapshot: AdminWorkspaceSnapshot): void {
  try {
    window.sessionStorage.setItem(
      ADMIN_WORKSPACE_STORAGE_KEY,
      JSON.stringify(stripProjectPasswordFromSnapshot(snapshot)),
    );
  } catch {
    // Workspace recovery is best-effort and must never interrupt admin security.
  }
}

function clearAdminWorkspaceState(): void {
  try {
    window.sessionStorage.removeItem(ADMIN_WORKSPACE_STORAGE_KEY);
    window.sessionStorage.removeItem(ADMIN_BLOG_DRAFT_STORAGE_KEY);
  } catch {
    // Security logout must continue even if sessionStorage is unavailable.
  }
}

function clearAdminWorkspaceSnapshot(): void {
  try {
    window.sessionStorage.removeItem(ADMIN_WORKSPACE_STORAGE_KEY);
  } catch {
    // Workspace cleanup is best-effort and must never block a successful commit.
  }
}

function newBlogPostDraft(): BlogPostDraft {
  return {
    slug: "",
    title: { en: "", zh: "" },
    excerpt: { en: "", zh: "" },
    content: { en: "", zh: "" },
    tags: [],
    cover_image: null,
    status: "draft",
    featured: false,
    published_at: null,
  };
}

function BlogImageThumbnail({ url, alt }: { url: string; alt: string }) {
  const [failed, setFailed] = useState(!isBlogImageUrl(url));
  useEffect(() => setFailed(!isBlogImageUrl(url)), [url]);
  return failed || !isBlogImageUrl(url) ? (
    <div className="admin-blog-image-fallback">
      <ImagePlus size={20} />
      <span>Preview unavailable</span>
    </div>
  ) : (
    <img alt={alt} onError={() => setFailed(true)} src={url} />
  );
}

function BlogWorkspace({
  posts,
  loading,
  error,
  search,
  onReload,
  onSaved,
  onDeleted,
  onBrowseMedia,
  onUploadImages,
}: {
  posts: BlogPost[];
  loading: boolean;
  error: string;
  search: string;
  onReload: () => void;
  onSaved: (post: BlogPost) => void;
  onDeleted: (id: string) => void;
  onBrowseMedia: (onPick: (reference: string) => void) => void;
  onUploadImages: (files: FileList) => Promise<BlogUploadedMedia[]>;
}) {
  const restoredBlog = useMemo(
    () => readSessionJson<{
      draft: BlogPostDraft | null;
      language: Language;
      uploadedMedia?: BlogUploadedMedia[];
    }>(
      ADMIN_BLOG_DRAFT_STORAGE_KEY,
    ),
    [],
  );
  const [draft, setDraft] = useState<BlogPostDraft | null>(
    () => restoredBlog?.draft ?? null,
  );
  const [language, setLanguage] = useState<Language>(
    () => restoredBlog?.language === "zh" ? "zh" : "en",
  );
  const [uploadedMedia, setUploadedMedia] = useState<BlogUploadedMedia[]>(
    () => restoredBlog?.uploadedMedia ?? [],
  );
  const [coverUrlInput, setCoverUrlInput] = useState(
    () => restoredBlog?.draft?.cover_image ?? "",
  );
  const [coverUploading, setCoverUploading] = useState(false);
  const [contentUploading, setContentUploading] = useState(false);
  const [mediaMessage, setMediaMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const markdownTextareaRef = useRef<HTMLTextAreaElement>(null);
  const markdownSelectionRef = useRef<{ language: Language; start: number; end: number } | null>(null);
  const coverFileInputRef = useRef<HTMLInputElement>(null);
  const contentFileInputRef = useRef<HTMLInputElement>(null);
  const cleanupInFlightRef = useRef(new Set<string>());
  const searchTerm = search.trim().toLocaleLowerCase();

  useEffect(() => {
    try {
      if (draft) {
        window.sessionStorage.setItem(
          ADMIN_BLOG_DRAFT_STORAGE_KEY,
          JSON.stringify({ draft, language, uploadedMedia }),
        );
      } else {
        window.sessionStorage.removeItem(ADMIN_BLOG_DRAFT_STORAGE_KEY);
      }
    } catch {
      setFormError("Unable to save the blog draft in this tab's session storage.");
    }
  }, [draft, language, uploadedMedia]);

  useEffect(() => {
    if (!draft || uploadedMedia.length === 0) return;
    const referencedPaths = new Set<string>();
    const addPath = (value: string | null) => {
      const path = storageObjectPath(value);
      if (path) referencedPaths.add(path);
    };
    addPath(draft.cover_image);
    for (const image of blogImageReferences(draft.content)) addPath(image.url);
    const unused = uploadedMedia.filter(
      (media) => !referencedPaths.has(media.path) && !cleanupInFlightRef.current.has(media.path),
    );
    if (unused.length === 0) return;
    const paths = unused.map(({ path }) => path);
    paths.forEach((path) => cleanupInFlightRef.current.add(path));
    void adminRequest("/api/admin/media/cleanup", {
      method: "POST",
      body: { paths },
    }).then(() => {
      setUploadedMedia((current) => current.filter((media) => !paths.includes(media.path)));
    }).catch((caught) => {
      setFormError(
        `Unable to clean up unused blog media: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    }).finally(() => {
      paths.forEach((path) => cleanupInFlightRef.current.delete(path));
    });
  }, [draft, uploadedMedia]);

  const cleanupDraftUploads = async (uploads: BlogUploadedMedia[]) => {
    if (uploads.length === 0) return;
    await adminRequest("/api/admin/media/cleanup", {
      method: "POST",
      body: { paths: uploads.map(({ path }) => path) },
    });
  };

  const discardDraft = async () => {
    setFormError("");
    try {
      await cleanupDraftUploads(uploadedMedia);
      setUploadedMedia([]);
      setDraft(null);
      setCoverUrlInput("");
      setMediaMessage("");
    } catch (caught) {
      setFormError(
        `Unable to discard draft media: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    }
  };

  const setCoverImage = (value: string | null) => {
    const trimmed = value?.trim() ?? "";
    if (trimmed && !isBlogImageUrl(trimmed)) {
      setFormError("Enter a valid HTTPS image URL or a local path beginning with /.");
      return;
    }
    setFormError("");
    setCoverUrlInput(trimmed);
    setDraft((current) => current ? { ...current, cover_image: trimmed || null } : current);
  };

  const insertBlogImages = (images: Array<{ url: string; alt: string }>) => {
    if (!draft || images.length === 0) return;
    const validImages = images.filter((image) => isBlogImageUrl(image.url));
    if (validImages.length !== images.length) {
      setFormError("One or more selected image URLs are invalid.");
    }
    if (validImages.length === 0) return;
    const currentText = draft.content[language];
    const selection = markdownSelectionRef.current?.language === language
      ? markdownSelectionRef.current
      : null;
    const start = selection?.start ?? currentText.length;
    const end = selection?.end ?? start;
    const insertion = validImages.map((image) => blogImageMarkdown(image.alt, image.url)).join("\n\n");
    const prefix = start > 0 && currentText[start - 1] !== "\n" ? "\n\n" : "";
    const suffix = end < currentText.length && currentText[end] !== "\n" ? "\n\n" : "";
    const nextText = `${currentText.slice(0, start)}${prefix}${insertion}${suffix}${currentText.slice(end)}`;
    const nextCursor = start + prefix.length + insertion.length;
    markdownSelectionRef.current = {
      language,
      start: nextCursor,
      end: nextCursor,
    };
    setDraft((current) => current ? {
      ...current,
      content: { ...current.content, [language]: nextText },
    } : current);
    window.requestAnimationFrame(() => {
      if (markdownTextareaRef.current) {
        markdownTextareaRef.current.focus();
        markdownTextareaRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const uploadCover = async (files: FileList | null) => {
    if (!files?.length) return;
    setCoverUploading(true);
    setMediaMessage("");
    try {
      const [image] = await onUploadImages(files);
      if (image) {
        setUploadedMedia((current) => [
          ...current.filter((item) => item.path !== image.path),
          image,
        ]);
        setCoverImage(image.url);
        setMediaMessage(`${image.name} uploaded.`);
      }
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Unable to upload cover image.");
    } finally {
      setCoverUploading(false);
    }
  };

  const uploadContentImages = async (files: FileList | null) => {
    if (!files?.length) return;
    setContentUploading(true);
    setMediaMessage("");
    try {
      const images = await onUploadImages(files);
      if (images.length > 0) {
        setUploadedMedia((current) => [
          ...current.filter((item) => !images.some((image) => image.path === item.path)),
          ...images,
        ]);
        insertBlogImages(images.map(({ url, name }) => ({ url, alt: name })));
        setMediaMessage(`${images.length} image${images.length === 1 ? "" : "s"} uploaded and inserted.`);
      }
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Unable to upload blog images.");
    } finally {
      setContentUploading(false);
    }
  };

  const copyBlogImageUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setMediaMessage("Image URL copied.");
    } catch (caught) {
      setFormError(`Unable to copy image URL: ${caught instanceof Error ? caught.message : String(caught)}`);
    }
  };

  const openBlogImage = (url: string) => {
    if (!isBlogImageUrl(url)) {
      setFormError("This image URL is not valid.");
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const removeBlogImage = (url: string) => {
    setDraft((current) => current ? {
      ...current,
      content: {
        en: removeBlogImageReference(current.content.en, url),
        zh: removeBlogImageReference(current.content.zh, url),
      },
    } : current);
  };

  const imagesInDraft = useMemo(
    () => draft ? blogImageReferences(draft.content) : [],
    [draft],
  );
  const filteredPosts = posts.filter((post) =>
    !searchTerm ||
    [
      post.title.en,
      post.title.zh,
      post.slug,
      ...post.tags,
    ].join(" ").toLocaleLowerCase().includes(searchTerm),
  );

  const editPost = (post: BlogPost) => {
    setCoverUrlInput(post.cover_image ?? "");
    setDraft({
      ...post,
      title: { ...post.title },
      excerpt: { ...post.excerpt },
      content: { ...post.content },
      tags: [...post.tags],
      published_at: publishedAtToLocalInput(post.published_at),
    });
    setLanguage("en");
    setFormError("");
  };

  const savePost = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    setFormError("");
    try {
      const { id } = draft;
      const generatedSlug = draft.slug.trim() || blogSlugFromTitle(draft.title.en);
      const body = {
        title: draft.title,
        excerpt: draft.excerpt,
        content: draft.content,
        tags: draft.tags,
        cover_image: draft.cover_image,
        status: draft.status,
        featured: draft.featured,
        published_at: localInputToPublishedAt(draft.published_at),
        ...(generatedSlug ? { slug: generatedSlug } : {}),
      };
      const saved = await adminRequest<BlogPost>(
        id ? `/api/admin/blog?id=${encodeURIComponent(id)}` : "/api/admin/blog",
        {
          method: id ? "PUT" : "POST",
          body,
        },
      );
      onSaved(saved);
      setUploadedMedia([]);
      setDraft(null);
      setCoverUrlInput("");
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Unable to save blog post.");
    } finally {
      setSaving(false);
    }
  };

  const deletePost = async (id: string) => {
    setDeletingId(id);
    setFormError("");
    try {
      await adminRequest<{ deleted: string }>(
        `/api/admin/blog?id=${encodeURIComponent(id)}`,
        { method: "DELETE" },
      );
      onDeleted(id);
      setConfirmDeleteId(null);
      if (draft?.id === id) setDraft(null);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Unable to delete blog post.");
    } finally {
      setDeletingId(null);
    }
  };

  const updateLocalized = (
    field: "title" | "excerpt" | "content",
    value: string,
  ) => {
    setDraft((current) => current
      ? {
          ...current,
          [field]: { ...current[field], [language]: value },
        }
      : current);
  };

  return (
    <div className="admin-blog-workspace">
      <section aria-label="Blog posts" className="admin-blog-list">
        <header className="admin-blog-list-header">
          <div>
            <span className="admin-eyebrow">CONTENT</span>
            <h1>Blog posts</h1>
            <p>{posts.length} post{posts.length === 1 ? "" : "s"}</p>
          </div>
          <div className="admin-heading-actions">
            <button
              aria-label="Refresh blog posts"
              className="admin-icon-button"
              disabled={loading}
              onClick={onReload}
              title="Refresh"
              type="button"
            >
              <RefreshCw className={loading ? "admin-spinning" : ""} size={15} />
            </button>
            <button
              className="admin-button admin-button-primary"
              disabled={saving || coverUploading || contentUploading}
              onClick={() => {
                setDraft(newBlogPostDraft());
                setLanguage("en");
                setCoverUrlInput("");
                setFormError("");
                setMediaMessage("");
              }}
              type="button"
            >
              <Plus size={14} /> New post
            </button>
          </div>
        </header>
        {error && <p className="admin-blog-error" role="alert">{error}</p>}
        {formError && <p className="admin-blog-error" role="alert">{formError}</p>}
        <div className="admin-blog-post-list">
          {loading && posts.length === 0 ? (
            <div className="admin-blog-empty"><LoaderCircle className="admin-spinning" size={18} /> Loading posts</div>
          ) : filteredPosts.length === 0 ? (
            <div className="admin-blog-empty">
              <BookOpen size={20} />
              <strong>{searchTerm ? "No posts match" : "No blog posts yet"}</strong>
              <span>{searchTerm ? "Try another search." : "Create a post to get started."}</span>
            </div>
          ) : filteredPosts.map((post) => (
            <article
              className={`admin-blog-post${draft?.id === post.id ? " selected" : ""}`}
              key={post.id}
            >
              <button
                className="admin-blog-post-main"
                disabled={saving || coverUploading || contentUploading}
                onClick={() => editPost(post)}
                type="button"
              >
                <strong>{post.title.en || post.title.zh || "Untitled post"}</strong>
                <code>/{post.slug}</code>
                <span className="admin-blog-post-badges">
                  <span className={`admin-blog-badge admin-blog-status-${post.status}`}>{post.status}</span>
                  {post.featured && <span className="admin-blog-badge admin-blog-featured">Featured</span>}
                </span>
                {post.tags.length > 0 && (
                  <span className="admin-blog-tags">
                    {post.tags.map((tag) => <span key={tag}>{tag}</span>)}
                  </span>
                )}
                {post.published_at && (
                  <time dateTime={post.published_at}>
                    Publish time · {formatPublishedAt(post.published_at)}
                  </time>
                )}
              </button>
              <div className="admin-blog-post-actions">
                <button
                  aria-label={`Edit ${post.title.en || post.title.zh || post.slug}`}
                  className="admin-icon-button"
                  disabled={saving || coverUploading || contentUploading}
                  onClick={() => editPost(post)}
                  title="Edit post"
                  type="button"
                >
                  <Pencil size={14} />
                </button>
                <button
                  aria-label={`Delete ${post.title.en || post.title.zh || post.slug}`}
                  className="admin-icon-button admin-blog-delete-button"
                  disabled={deletingId === post.id || saving || coverUploading || contentUploading}
                  onClick={() => {
                    setConfirmDeleteId(post.id);
                    setFormError("");
                  }}
                  title="Delete post"
                  type="button"
                >
                  {deletingId === post.id
                    ? <LoaderCircle className="admin-spinning" size={14} />
                    : <Trash2 size={14} />}
                </button>
              </div>
              {confirmDeleteId === post.id && (
                <div className="admin-blog-delete-confirm">
                  <span>Delete this post?</span>
                  <button
                    className="admin-button admin-button-quiet"
                    disabled={deletingId === post.id}
                    onClick={() => setConfirmDeleteId(null)}
                    type="button"
                  >
                    Cancel
                  </button>
                  <button
                    className="admin-button admin-button-danger"
                    disabled={deletingId === post.id}
                    onClick={() => void deletePost(post.id)}
                    type="button"
                  >
                    {deletingId === post.id ? "Deleting…" : "Delete"}
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>

      <section aria-label="Blog post editor" className="admin-blog-editor">
        {draft ? (
          <form onSubmit={(event) => void savePost(event)}>
            <header className="admin-blog-editor-header">
              <div>
                <span className="admin-eyebrow">{draft.id ? "EDIT POST" : "NEW POST"}</span>
                <h2>{draft.title.en || draft.title.zh || "Untitled post"}</h2>
              </div>
              <div className="admin-editor-actions">
                <button
                  className="admin-button admin-button-quiet"
                  disabled={saving || coverUploading || contentUploading}
                  onClick={() => void discardDraft()}
                  type="button"
                >
                  Cancel
                </button>
                <button className="admin-button admin-button-primary" disabled={saving || coverUploading || contentUploading} type="submit">
                  {saving ? <><LoaderCircle className="admin-spinning" size={14} /> Saving…</> : "Save post"}
                </button>
              </div>
            </header>

            <div className="admin-blog-editor-scroll">
              <div className="admin-blog-metadata">
                <label className="admin-field">
                  <span className="admin-field-label">Slug</span>
                  <input
                    className="admin-input"
                    onChange={(event) => setDraft({ ...draft, slug: event.target.value })}
                    placeholder={blogSlugFromTitle(draft.title.en) || "generated-from-english-title"}
                    value={draft.slug}
                  />
                  <small className="admin-field-hint">
                    Leave blank to generate{blogSlugFromTitle(draft.title.en) ? ` “${blogSlugFromTitle(draft.title.en)}”` : " from the English title"}.
                  </small>
                </label>
                <label className="admin-field">
                  <span className="admin-field-label">Status</span>
                  <select
                    className="admin-input"
                    onChange={(event) => setDraft({
                      ...draft,
                      status: event.target.value as BlogPost["status"],
                    })}
                    value={draft.status}
                  >
                    <option value="draft">Draft</option>
                    <option value="published">Published</option>
                  </select>
                </label>
                <div className="admin-field">
                  <label className="admin-field-label" htmlFor="admin-blog-published-at">
                    Publish Date &amp; Time
                  </label>
                  <input
                    className="admin-input"
                    id="admin-blog-published-at"
                    onChange={(event) => setDraft({
                      ...draft,
                      published_at: event.target.value || null,
                    })}
                    type="datetime-local"
                    value={draft.published_at ?? ""}
                  />
                  <small className="admin-field-hint">
                    Uses your local time. Clear it to use the current time when publishing.
                  </small>
                  <button
                    className="admin-button admin-button-quiet"
                    onClick={() => setDraft({ ...draft, published_at: null })}
                    type="button"
                  >
                    Clear / use current time on publish
                  </button>
                </div>
                <div className="admin-field admin-blog-cover-field">
                  <span className="admin-field-label">Cover image</span>
                  <input
                    accept={acceptedBlogImageTypes}
                    className="admin-hidden-file-input"
                    onChange={(event) => {
                      void uploadCover(event.target.files);
                      event.target.value = "";
                    }}
                    ref={coverFileInputRef}
                    type="file"
                  />
                  {draft.cover_image ? (
                    <div className="admin-blog-cover-preview admin-media-single-preview">
                      <div className="admin-media-card">
                        <BlogImageThumbnail alt={draft.title.en || "Blog cover"} url={draft.cover_image} />
                      </div>
                      <div className="admin-blog-media-actions">
                        <button
                          className="admin-button admin-button-quiet"
                          disabled={coverUploading}
                          onClick={() => coverFileInputRef.current?.click()}
                          type="button"
                        >
                          <CloudUpload size={13} /> Replace
                        </button>
                        <button
                          className="admin-button admin-button-quiet"
                          onClick={() => onBrowseMedia((reference) => setCoverImage(reference))}
                          type="button"
                        >
                          <FileImage size={13} /> Library
                        </button>
                        <button
                          aria-label="Open full-size cover image"
                          className="admin-icon-button"
                          onClick={() => openBlogImage(draft.cover_image ?? "")}
                          title="Open image"
                          type="button"
                        >
                          <ArrowUpRight size={14} />
                        </button>
                        <button
                          aria-label="Copy cover image URL"
                          className="admin-icon-button"
                          onClick={() => void copyBlogImageUrl(draft.cover_image ?? "")}
                          title="Copy URL"
                          type="button"
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          aria-label="Clear cover image"
                          className="admin-icon-button admin-blog-media-clear"
                          onClick={() => setCoverImage(null)}
                          title="Clear cover"
                          type="button"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="admin-media-empty-slot admin-blog-cover-empty">
                      {coverUploading ? <LoaderCircle className="admin-spinning" size={18} /> : <ImagePlus size={19} />}
                      <span>{coverUploading ? "Uploading image…" : "No cover image selected"}</span>
                      <div>
                        <button
                          aria-label="Upload cover image"
                          disabled={coverUploading}
                          onClick={() => coverFileInputRef.current?.click()}
                          title="Upload image"
                          type="button"
                        >
                          <CloudUpload size={14} />
                        </button>
                        <button
                          aria-label="Choose cover from Media Library"
                          onClick={() => onBrowseMedia((reference) => setCoverImage(reference))}
                          title="Choose from Media Library"
                          type="button"
                        >
                          <FileImage size={14} />
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="admin-media-url-entry admin-blog-cover-url-entry">
                    <input
                      aria-label="Cover image URL or local path"
                      className="admin-media-url-input"
                      onChange={(event) => setCoverUrlInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          setCoverImage(coverUrlInput);
                        }
                      }}
                      placeholder="HTTPS image URL or /images/blog/…"
                      value={coverUrlInput}
                    />
                    <button
                      aria-label="Apply cover image URL"
                      onClick={() => setCoverImage(coverUrlInput)}
                      title="Use URL"
                      type="button"
                    >
                      <Check size={14} />
                    </button>
                  </div>
                  {coverUploading && <small className="admin-field-hint">Uploading to project-media…</small>}
                </div>
                <label className="admin-field">
                  <span className="admin-field-label">Tags</span>
                  <input
                    className="admin-input"
                    onChange={(event) => setDraft({
                      ...draft,
                      tags: event.target.value.split(",").map((tag) => tag.trim()).filter(Boolean),
                    })}
                    placeholder="design, engineering, updates"
                    value={draft.tags.join(", ")}
                  />
                </label>
                <label className="admin-blog-featured-toggle">
                  <input
                    checked={draft.featured}
                    onChange={(event) => setDraft({ ...draft, featured: event.target.checked })}
                    type="checkbox"
                  />
                  <span>Featured post</span>
                </label>
              </div>

              <div className="admin-blog-language-tabs" role="tablist" aria-label="Post language">
                {(["en", "zh"] as const).map((item) => (
                  <button
                    aria-selected={language === item}
                    className={language === item ? "active" : ""}
                    key={item}
                    onClick={() => setLanguage(item)}
                    role="tab"
                    type="button"
                  >
                    {item === "en" ? "EN" : "ZH"}
                  </button>
                ))}
              </div>

              <div className="admin-blog-language-fields">
                <label className="admin-field">
                  <span className="admin-field-label">Title · {language.toUpperCase()}</span>
                  <input
                    className="admin-input"
                    onChange={(event) => updateLocalized("title", event.target.value)}
                    required={language === "en"}
                    value={draft.title[language]}
                  />
                </label>
                <label className="admin-field">
                  <span className="admin-field-label">Excerpt · {language.toUpperCase()}</span>
                  <textarea
                    className="admin-textarea admin-blog-excerpt"
                    onChange={(event) => updateLocalized("excerpt", event.target.value)}
                    rows={3}
                    value={draft.excerpt[language]}
                  />
                </label>
                <div className="admin-blog-content-grid">
                  <label className="admin-field">
                    <span className="admin-field-label">Content · Markdown · {language.toUpperCase()}</span>
                    <textarea
                      className="admin-textarea admin-blog-content"
                      onChange={(event) => {
                        markdownSelectionRef.current = {
                          language,
                          start: event.currentTarget.selectionStart,
                          end: event.currentTarget.selectionEnd,
                        };
                        updateLocalized("content", event.target.value);
                      }}
                      onSelect={(event) => {
                        markdownSelectionRef.current = {
                          language,
                          start: event.currentTarget.selectionStart,
                          end: event.currentTarget.selectionEnd,
                        };
                      }}
                      placeholder="Write your post in Markdown…"
                      ref={markdownTextareaRef}
                      value={draft.content[language]}
                    />
                  </label>
                  <div className="admin-blog-preview">
                    <span className="admin-field-label">Live preview · {language.toUpperCase()}</span>
                    <div className="admin-blog-preview-content">
                      <MarkdownContent source={draft.content[language]} />
                    </div>
                  </div>
                </div>
                <section aria-label="Post media images" className="admin-blog-post-media">
                  <header className="admin-blog-post-media-header">
                    <div>
                      <span className="admin-field-label">Post Media / Images</span>
                      <small>Images linked in EN or ZH content.</small>
                    </div>
                    <div className="admin-blog-media-actions">
                      <input
                        accept={acceptedBlogImageTypes}
                        className="admin-hidden-file-input"
                        multiple
                        onChange={(event) => {
                          void uploadContentImages(event.target.files);
                          event.target.value = "";
                        }}
                        ref={contentFileInputRef}
                        type="file"
                      />
                      <button
                        className="admin-button admin-button-quiet"
                        disabled={contentUploading}
                        onClick={() => contentFileInputRef.current?.click()}
                        type="button"
                      >
                        {contentUploading
                          ? <LoaderCircle className="admin-spinning" size={13} />
                          : <CloudUpload size={13} />}
                        Upload images
                      </button>
                      <button
                        className="admin-button admin-button-quiet"
                        onClick={() => onBrowseMedia((reference) => {
                          const name = reference.split("/").filter(Boolean).pop() || "Image";
                          insertBlogImages([{ url: reference, alt: name }]);
                        })}
                        type="button"
                      >
                        <FileImage size={13} /> Media Library
                      </button>
                    </div>
                  </header>
                  {imagesInDraft.length > 0 ? (
                    <div className="admin-blog-image-grid">
                      {imagesInDraft.map((image) => (
                        <article className="admin-blog-image-item" key={image.url}>
                          <div className="admin-media-card">
                            <BlogImageThumbnail alt={image.alt} url={image.url} />
                          </div>
                          <div className="admin-blog-image-details">
                            <strong>{image.alt || "Blog image"}</strong>
                            <span>{image.languages.map((item) => item.toUpperCase()).join(" · ")}</span>
                            <small title={image.url}>{image.url}</small>
                          </div>
                          <div className="admin-blog-media-actions">
                            <button
                              aria-label="Open full-size blog image"
                              className="admin-icon-button"
                              onClick={() => openBlogImage(image.url)}
                              title="Open image"
                              type="button"
                            >
                              <ArrowUpRight size={14} />
                            </button>
                            <button
                              aria-label="Copy blog image URL"
                              className="admin-icon-button"
                              onClick={() => void copyBlogImageUrl(image.url)}
                              title="Copy URL"
                              type="button"
                            >
                              <Copy size={13} />
                            </button>
                            <button
                              aria-label="Remove image from article content"
                              className="admin-icon-button admin-blog-media-clear"
                              onClick={() => removeBlogImage(image.url)}
                              title="Remove from content"
                              type="button"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="admin-blog-image-empty">
                      <ImagePlus size={17} />
                      <span>No images in the EN or ZH article content yet.</span>
                    </div>
                  )}
                  {mediaMessage && <small className="admin-blog-media-message" role="status">{mediaMessage}</small>}
                </section>
              </div>
            </div>
          </form>
        ) : (
          <div className="admin-blog-editor-empty">
            <BookOpen size={25} />
            <strong>Select a post to edit</strong>
            <span>Choose an existing post or create a new bilingual Markdown article.</span>
          </div>
        )}
      </section>
    </div>
  );
}

export function AdminPage() {
  const initialWorkspace = useRef(readAdminWorkspaceSnapshot());
  const restored = initialWorkspace.current;
  const [section, setSection] = useState<SectionName>(restored?.section ?? "projects");
  const [expandedSections, setExpandedSections] = useState<Record<"projects" | "contributors", boolean>>(
    restored?.expandedSections ?? { projects: true, contributors: true },
  );
  const [expandedMedia, setExpandedMedia] = useState(restored?.expandedMedia ?? false);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(
    new Set(restored?.expandedProjects ?? []),
  );
  const [draggingProjectKey, setDraggingProjectKey] = useState<string | null>(null);
  const [projectDropTarget, setProjectDropTarget] = useState<{
    key: string;
    after: boolean;
  } | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(restored?.sidebarWidth ?? 272);
  const [sidebarOpen, setSidebarOpen] = useState(restored?.sidebarOpen ?? true);
  const [authenticated, setAuthenticated] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [dataLoading, setDataLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [toastCopied, setToastCopied] = useState(false);
  const [projects, setProjects] = useState<ProjectRow[]>([]);
  const [changelogs, setChangelogs] = useState<ProjectChangelog[]>([]);
  const [contributors, setContributors] = useState<ProjectContributor[]>([]);
  const [blogPosts, setBlogPosts] = useState<BlogPost[]>([]);
  const [blogLoading, setBlogLoading] = useState(false);
  const [blogError, setBlogError] = useState("");
  const [staged, setStaged] = useState<Map<string, StagedChange>>(
    new Map(restored?.staged ?? []),
  );
  const [pendingUploads, setPendingUploads] = useState<Map<string, PendingUpload>>(new Map());
  const [mediaUploadProgress, setMediaUploadProgress] = useState<Record<string, number>>({});
  const [releaseSessionObjectKeys, setReleaseSessionObjectKeys] = useState<Set<string>>(new Set());
  const [mediaAssets, setMediaAssets] = useState<StorageMediaFile[] | null>(null);
  const [mediaLibraryLoading, setMediaLibraryLoading] = useState(false);
  const [mediaLibraryError, setMediaLibraryError] = useState("");
  const [selectedMediaPath, setSelectedMediaPath] = useState<string | null>(
    restored?.selectedMediaPath ?? null,
  );
  const { copiedItem: copiedMediaPath, markCopied: markMediaPathCopied } =
    useCopiedItem<string>();
  const [mediaDeleteTarget, setMediaDeleteTarget] = useState<StorageMediaFile | null>(null);
  const [stagedMediaDeletions, setStagedMediaDeletions] = useState<Set<string>>(
    new Set(restored?.stagedMediaDeletions ?? []),
  );
  const [retryMediaDeletions, setRetryMediaDeletions] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState(restored?.search ?? "");
  const [selectedKey, setSelectedKey] = useState<string | null>(restored?.selectedKey ?? null);
  const [editor, setEditor] = useState<EditorState | null>(restored?.editor ?? null);
  const previousEditorRef = useRef<EditorState | null>(null);
  useEffect(() => {
    if (previousEditorRef.current && !editor && releaseSessionObjectKeys.size > 0) {
      void releaseAdminRequest("/api/release/cleanup", {
        objectKeys: [...releaseSessionObjectKeys],
      }).catch(() => undefined);
      setReleaseSessionObjectKeys(new Set());
    }
    previousEditorRef.current = editor;
  }, [editor, releaseSessionObjectKeys]);
  const [mediaPicker, setMediaPicker] = useState<MediaPickerState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigation | null>(null);
  const [commitPromptOpen, setCommitPromptOpen] = useState(false);
  const [commitOutcomeUnknown, setCommitOutcomeUnknown] = useState(false);
  const changeReviewRef = useRef<HTMLDetailsElement>(null);
  const toastCopyTimer = useRef<number | null>(null);
  const restoredLocalUploadCount = restored?.pendingUploads.length ?? 0;
  const [uploadReSelectionNoticeShown, setUploadReSelectionNoticeShown] = useState(
    restoredLocalUploadCount > 0,
  );
  const latestWorkspaceRef = useRef({
    section,
    expandedSections,
    expandedMedia,
    expandedProjects,
    sidebarWidth,
    sidebarOpen,
    selectedKey,
    selectedMediaPath,
    search,
    staged,
    stagedMediaDeletions,
    pendingUploads,
    editor,
  });

  useEffect(() => {
    latestWorkspaceRef.current = {
      section,
      expandedSections,
      expandedMedia,
      expandedProjects,
      sidebarWidth,
      sidebarOpen,
      selectedKey,
      selectedMediaPath,
      search,
      staged,
      stagedMediaDeletions,
      pendingUploads,
      editor,
    };
  }, [
    section,
    expandedSections,
    expandedMedia,
    expandedProjects,
    sidebarWidth,
    sidebarOpen,
    selectedKey,
    selectedMediaPath,
    search,
    staged,
    stagedMediaDeletions,
    pendingUploads,
    editor,
  ]);

  const saveAdminWorkspaceSnapshot = useCallback(() => {
    const current = latestWorkspaceRef.current;
    writeAdminWorkspaceSnapshot({
      section: current.section,
      expandedSections: current.expandedSections,
      expandedMedia: current.expandedMedia,
      expandedProjects: [...current.expandedProjects],
      sidebarWidth: current.sidebarWidth,
      sidebarOpen: current.sidebarOpen,
      selectedKey: current.selectedKey,
      selectedMediaPath: current.selectedMediaPath,
      search: current.search,
      staged: [...current.staged.entries()],
      stagedMediaDeletions: [...current.stagedMediaDeletions],
      pendingUploads: [...current.pendingUploads.values()].map((upload) => ({
        path: upload.path,
        publicUrl: upload.publicUrl,
        contentType: upload.contentType,
      })),
      editor: current.editor,
      panelScrollTop: document.querySelector(".admin-detail-panel")?.scrollTop ?? 0,
      blogScrollTop: document.querySelector(".admin-blog-editor-scroll")?.scrollTop ?? 0,
    });
  }, []);

  useEffect(() => {
    saveAdminWorkspaceSnapshot();
  }, [
    section,
    expandedSections,
    expandedMedia,
    expandedProjects,
    sidebarWidth,
    sidebarOpen,
    selectedKey,
    selectedMediaPath,
    search,
    staged,
    stagedMediaDeletions,
    pendingUploads,
    editor,
    saveAdminWorkspaceSnapshot,
  ]);

  useEffect(() => {
    if (!restored) return;
    window.requestAnimationFrame(() => {
      const panel = document.querySelector<HTMLElement>(".admin-detail-panel");
      if (panel) panel.scrollTop = restored.panelScrollTop ?? 0;
      const blogScroll = document.querySelector<HTMLElement>(".admin-blog-editor-scroll");
      if (blogScroll) blogScroll.scrollTop = restored.blogScrollTop ?? 0;
    });
  }, [restored]);

  useEffect(() => {
    if (!uploadReSelectionNoticeShown) return;
    setNotice(
      "Local upload files were not kept after locking. Select them again before committing.",
    );
    setUploadReSelectionNoticeShown(false);
  }, [uploadReSelectionNoticeShown]);
  const toastMessage = (error || notice)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?…]+$/u, "");

  useEffect(() => {
    setToastCopied(false);
    return () => {
      if (toastCopyTimer.current !== null) {
        window.clearTimeout(toastCopyTimer.current);
        toastCopyTimer.current = null;
      }
    };
  }, [toastMessage]);

  useEffect(() => {
    if (!notice || error || notice.startsWith("Uploading ")) return;
    const timer = window.setTimeout(() => {
      setNotice((current) => current === notice ? "" : current);
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [error, notice]);

  const copyToastMessage = async () => {
    if (!toastMessage) return;
    try {
      await copyMediaUrl(toastMessage);
      setToastCopied(true);
      if (toastCopyTimer.current !== null) {
        window.clearTimeout(toastCopyTimer.current);
      }
      toastCopyTimer.current = window.setTimeout(() => {
        setToastCopied(false);
        toastCopyTimer.current = null;
      }, 1200);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to copy error");
    }
  };

  const loadBlogPosts = useCallback(async () => {
    setBlogLoading(true);
    setBlogError("");
    try {
      setBlogPosts(await adminRequest<BlogPost[]>("/api/admin/blog"));
    } catch (caught) {
      setBlogError(caught instanceof Error ? caught.message : "Could not load blog posts.");
    } finally {
      setBlogLoading(false);
    }
  }, []);

  const loadMediaLibrary = useCallback(async () => {
    setMediaLibraryLoading(true);
    setMediaLibraryError("");
    try {
      const folders = [""];
      const visitedFolders = new Set<string>();
      const files: StorageMediaFile[] = [];
      while (folders.length > 0) {
        const folder = folders.pop();
        if (folder === undefined || visitedFolders.has(folder)) continue;
        visitedFolders.add(folder);
        let offset = 0;
        while (true) {
          const response = await adminRequest<MediaResponse>(
            `/api/admin/media?path=${encodeURIComponent(folder)}&offset=${offset}`,
          );
          for (const item of response.items) {
            if (item.type === "folder") {
              folders.push(item.path);
            } else if (item.publicUrl) {
              files.push({ ...item, type: "file", publicUrl: item.publicUrl });
            }
          }
          if (response.nextOffset === null) break;
          offset = response.nextOffset;
        }
      }
      setMediaAssets(files.sort((first, second) => first.path.localeCompare(second.path)));
    } catch (caught) {
      setMediaAssets(null);
      setMediaLibraryError(
        caught instanceof Error ? caught.message : "Unable to load Storage media.",
      );
    } finally {
      setMediaLibraryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (
      authenticated &&
      expandedMedia &&
      mediaAssets === null &&
      !mediaLibraryLoading &&
      !mediaLibraryError
    ) {
      void loadMediaLibrary();
    }
  }, [
    authenticated,
    expandedMedia,
    loadMediaLibrary,
    mediaAssets,
    mediaLibraryError,
    mediaLibraryLoading,
  ]);

  const openMediaSection = () => {
    setSection("media");
    setError("");
    setNotice("");
  };

  useDismissOnOutsideClick(
    changeReviewRef,
    sidebarOpen && authenticated && staged.size > 0,
    () => {
      if (changeReviewRef.current) changeReviewRef.current.open = false;
    },
  );

  useEffect(() => {
    document.title = "Admin — neverlabs";
    document.documentElement.lang = "en";
    if (window.location.pathname === "/admin") {
      window.history.replaceState(null, "", `/admin/${window.location.search}${window.location.hash}`);
    }
    let active = true;
    void clearAdminSession()
      .then(() => {
        if (active) setInitializing(false);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        setLoginError(caught instanceof Error ? caught.message : "Unable to initialize the admin session.");
        setInitializing(false);
      });
    const handleForcedLock = () => {
        saveAdminWorkspaceSnapshot();
      setAuthenticated(false);
      setPassword("");
      setLoginError("Session expired. Enter the password again.");
      setMediaDeleteTarget(null);
    };
    window.addEventListener("neverlabs-admin-locked", handleForcedLock);
    return () => {
      active = false;
      window.removeEventListener("neverlabs-admin-locked", handleForcedLock);
    };
  }, [saveAdminWorkspaceSnapshot]);

  useEffect(() => {
    if (!authenticated) return;
    let locking = false;
    const lockWhenHidden = () => {
      if (document.visibilityState !== "hidden" || locking) return;
      locking = true;
      saveAdminWorkspaceSnapshot();
      setAuthenticated(false);
      setPassword("");
      setLoginError("This tab was hidden. Enter the password again to continue.");
      setMediaPicker(null);
      setMediaDeleteTarget(null);
      setInitializing(true);
      setNotice("");
      void clearAdminSession()
        .then(() => setInitializing(false))
        .catch((caught: unknown) => {
          setLoginError(caught instanceof Error ? caught.message : "Unable to lock the admin session.");
          setInitializing(false);
        });
    };
    document.addEventListener("visibilitychange", lockWhenHidden);
    return () => document.removeEventListener("visibilitychange", lockWhenHidden);
  }, [authenticated, saveAdminWorkspaceSnapshot]);

  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    setDataLoading(true);
    setError("");
    void Promise.all([
      adminRequest<ProjectRow[]>("/api/admin/projects"),
      adminRequest<ProjectChangelog[]>("/api/admin/changelogs"),
      adminRequest<ProjectContributor[]>("/api/admin/contributors"),
    ])
      .then(([projectRows, changelogRows, contributorRows]) => {
        if (!active) return;
        setProjects(projectRows);
        setChangelogs(changelogRows);
        setContributors(contributorRows);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : "Could not load admin data");
      })
      .finally(() => {
        if (active) setDataLoading(false);
      });
    return () => {
      active = false;
    };
  }, [authenticated]);

  useEffect(() => {
    if (authenticated) void loadBlogPosts();
  }, [authenticated, loadBlogPosts]);

  useEffect(() => {
    if (staged.size === 0) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [staged.size]);

  const visibleProjects = useMemo(() => {
    const rows: VisibleRow[] = [];
    for (const record of projects) {
      const change = staged.get(compoundKey("projects", record.id));
      if (change?.operation === "delete") continue;
      rows.push({
        key: record.id,
        record: change?.record ?? record,
        operation: change?.operation,
      });
    }
    for (const change of staged.values()) {
      if (change.table === "projects" && change.operation === "insert" && change.record) {
        rows.push({ key: change.key, record: change.record, operation: "insert" });
      }
    }
    return rows
      .map((row, position) => ({ row, position }))
      .sort((first, second) => {
        const firstOrder = (first.row.record as ProjectRow | ProjectDraft).sort_order;
        const secondOrder = (second.row.record as ProjectRow | ProjectDraft).sort_order;
        return firstOrder - secondOrder || first.position - second.position;
      })
      .map(({ row }) => row);
  }, [projects, staged]);

  const deletedProjectIds = useMemo(
    () =>
      new Set(
        [...staged.values()]
          .filter((change) => change.table === "projects" && change.operation === "delete")
          .map((change) => change.id)
          .filter((id): id is string => Boolean(id)),
      ),
    [staged],
  );

  const visibleChangelogs = useMemo(() => {
    const rows: VisibleRow[] = [];
    for (const record of changelogs) {
      if (deletedProjectIds.has(record.project_id)) continue;
      const change = staged.get(compoundKey("project_changelogs", record.id));
      if (change?.operation === "delete") continue;
      const nextRecord = change?.record ?? record;
      if (deletedProjectIds.has((nextRecord as ProjectChangelog).project_id)) continue;
      rows.push({
        key: record.id,
        record: nextRecord,
        operation: change?.operation,
      });
    }
    for (const change of staged.values()) {
      if (change.table === "project_changelogs" && change.operation === "insert" && change.record) {
        const record = change.record as ChangelogDraft;
        if (!deletedProjectIds.has(record.project_id)) {
          rows.push({ key: change.key, record, operation: "insert" });
        }
      }
    }
    return rows;
  }, [changelogs, deletedProjectIds, staged]);

  const visibleContributors = useMemo(() => {
    const rows: VisibleRow[] = [];
    for (const record of contributors) {
      const change = staged.get(compoundKey("contributors", record.id));
      if (change?.operation === "delete") continue;
      rows.push({
        key: record.id,
        record: change?.record ?? record,
        operation: change?.operation,
      });
    }
    for (const change of staged.values()) {
      if (change.table === "contributors" && change.operation === "insert" && change.record) {
        rows.push({ key: change.key, record: change.record, operation: "insert" });
      }
    }
    return rows;
  }, [contributors, staged]);

  const rows = section === "projects"
    ? visibleProjects
    : section === "changelogs"
      ? visibleChangelogs
      : section === "contributors"
        ? visibleContributors
        : [];
  const activeProjectId = editor?.table === "projects"
    ? editor.record.id ?? null
    : editor?.table === "project_changelogs"
      ? editor.record.project_id || null
      : null;
  const availableProjects = visibleProjects
    .map((row) => row.record as ProjectRow)
    .filter((project) => project.id);
  const availableChangelogs = visibleChangelogs
    .map((row) => row.record as ProjectChangelog)
    .filter((changelog) => changelog.id);
  const availableContributors = visibleContributors
    .map((row) => row.record as ProjectContributor)
    .filter((contributor) => contributor.id);
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const availableMediaAssets = (mediaAssets ?? []).filter(
    (item) => !stagedMediaDeletions.has(item.path),
  );
  const mediaTreeRows = availableMediaAssets.filter((item) =>
    !normalizedSearch || `${item.name} ${item.path}`.toLocaleLowerCase().includes(normalizedSearch),
  );
  const selectedMedia = availableMediaAssets.find((item) => item.path === selectedMediaPath) ?? null;
  const selectedMediaProjects = selectedMedia
    ? availableProjects.filter((project) =>
        projectUsesStorageMedia(project, selectedMedia.path, availableChangelogs),
      )
    : [];
  const matchesRecord = (table: TableName, row: VisibleRow) => {
    if (!normalizedSearch) return true;
    const recordSection: SectionName = table === "projects"
      ? "projects"
      : table === "project_changelogs"
        ? "changelogs"
        : "contributors";
    const searchableText = [
      getDisplayName(table, row.record),
      getRowSubtitle(recordSection, row.record, availableProjects),
    ].join(" ").toLocaleLowerCase();
    return searchableText.includes(normalizedSearch);
  };
  const selectedTable: TableName | null = section === "projects"
    ? "projects"
    : section === "changelogs"
      ? "project_changelogs"
      : section === "contributors"
        ? "contributors"
        : null;
  const matchingRows = selectedTable
    ? rows.filter((row) => matchesRecord(selectedTable, row))
    : [];
  const projectTreeRows = visibleProjects.filter((row) => {
    const projectId = (row.record as ProjectRow | ProjectDraft).id;
    return matchesRecord("projects", row) || visibleChangelogs.some(
      (changelog) =>
        (changelog.record as ProjectChangelog | ChangelogDraft).project_id === projectId &&
        matchesRecord("project_changelogs", changelog),
    );
  });
  const changelogsForProject = (projectId: string) =>
    visibleChangelogs.filter(
      (row) =>
        (row.record as ProjectChangelog | ChangelogDraft).project_id === projectId &&
        matchesRecord("project_changelogs", row),
    );
  const contributorTreeRows = visibleContributors.filter((row) =>
    matchesRecord("contributors", row),
  );
  const stagedCount = staged.size;
  const pendingMediaDeletionPaths = new Set([
    ...stagedMediaDeletions,
    ...retryMediaDeletions,
  ]);
  const pendingActionCount = stagedCount + pendingMediaDeletionPaths.size;

  const openEditor = (nextEditor: EditorState, preserveFeedback = false) => {
    const nextSection: SectionName = nextEditor.table === "projects"
      ? "projects"
      : nextEditor.table === "project_changelogs"
        ? "changelogs"
        : "contributors";
    if (editor?.table === nextEditor.table && editor.key === nextEditor.key) {
      setSection(nextSection);
      setSelectedKey(nextEditor.key);
      setEditor(nextEditor);
      return;
    }
    setSection(nextSection);
    const rootSection = nextSection === "contributors" ? "contributors" : "projects";
    setExpandedSections((current) => ({ ...current, [rootSection]: true }));
    if (nextEditor.table === "project_changelogs") {
      setExpandedProjects((current) => new Set(current).add(nextEditor.record.project_id));
    }
    setSelectedKey(nextEditor.key);
    setEditor(nextEditor);
    setMediaPicker(null);
    if (!preserveFeedback) {
      setError("");
      setNotice("");
    }
  };

  const requestEditorNavigation = (nextEditor: EditorState) => {
    if (editor?.table === nextEditor.table && editor.key === nextEditor.key) {
      setSection(nextEditor.table === "projects"
        ? "projects"
        : nextEditor.table === "project_changelogs"
          ? "changelogs"
          : "contributors");
      setSelectedKey(nextEditor.key);
      setEditor(nextEditor);
      return;
    }
    if (actionBusy) return;
    if (staged.size > 0) {
      setError("");
      setPendingNavigation(nextEditor);
      return;
    }
    openEditor(nextEditor);
  };

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoginBusy(true);
    setLoginError("");
    try {
      await adminRequest("/api/admin/login", {
        method: "POST",
        body: { password },
      });
      setPassword("");
      setAuthenticated(true);
    } catch (caught) {
      setLoginError(caught instanceof Error ? caught.message : "Unable to sign in.");
    } finally {
      setLoginBusy(false);
    }
  };

  const logout = () => {
    const savedBlogMedia = readSessionJson<{ uploadedMedia?: BlogUploadedMedia[] }>(
      ADMIN_BLOG_DRAFT_STORAGE_KEY,
    )?.uploadedMedia ?? [];
    const blogMediaPaths = savedBlogMedia
      .filter((media) => media && typeof media.path === "string")
      .map(({ path }) => path);
    if (blogMediaPaths.length > 0) {
      void adminRequest("/api/admin/media/cleanup", {
        method: "POST",
        body: { paths: blogMediaPaths },
      }).catch((caught) => {
        setLoginError(
          `Unable to clean up unsaved blog media: ${caught instanceof Error ? caught.message : String(caught)}`,
        );
      });
    }
    if (releaseSessionObjectKeys.size > 0) {
      void releaseAdminRequest("/api/release/cleanup", {
        objectKeys: [...releaseSessionObjectKeys],
      }).catch(() => undefined);
      setReleaseSessionObjectKeys(new Set());
    }
    void cleanupPendingProjectUploads(pendingUploads).catch((caught) => {
      setLoginError(
        `Unable to clean up unsaved project media: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    });
    clearAdminWorkspaceState();
    setAuthenticated(false);
    setPassword("");
    setLoginError("");
    setMediaPicker(null);
    setMediaDeleteTarget(null);
    setInitializing(true);
    setNotice("");
    void clearAdminSession()
      .then(() => setInitializing(false))
      .catch((caught: unknown) => {
        setLoginError(caught instanceof Error ? caught.message : "Unable to lock the admin session.");
        setInitializing(false);
      });
  };

  const refresh = async () => {
    setDataLoading(true);
    setError("");
    try {
      const [projectRows, changelogRows, contributorRows] = await Promise.all([
        adminRequest<ProjectRow[]>("/api/admin/projects"),
        adminRequest<ProjectChangelog[]>("/api/admin/changelogs"),
        adminRequest<ProjectContributor[]>("/api/admin/contributors"),
      ]);
      setProjects(projectRows);
      setChangelogs(changelogRows);
      setContributors(contributorRows);
      setNotice(commitOutcomeUnknown
        ? "Data refreshed — verify Supabase before retrying"
        : "Data refreshed");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not refresh data");
    } finally {
      setDataLoading(false);
    }
  };

  const startNewRecord = (table: TableName, projectId?: string) => {
    const key = `new:${createUuid()}`;
    if (table === "projects") {
      const draft = projectDraft();
      draft.sort_order = visibleProjects.reduce(
        (order, row) =>
          Math.max(order, (row.record as ProjectRow | ProjectDraft).sort_order),
        visibleProjects.length - 1,
      ) + 1;
      requestEditorNavigation({ table, key, operation: "insert", record: draft });
    } else if (table === "project_changelogs") {
      const draft = changelogDraft();
      if (projectId !== undefined) draft.project_id = projectId;
      else if (activeProjectId) draft.project_id = activeProjectId;
      requestEditorNavigation({ table, key, operation: "insert", record: draft });
    } else {
      requestEditorNavigation({ table, key, operation: "insert", record: contributorDraft() });
    }
  };

  const startEditRecord = (table: TableName, row: VisibleRow) => {
    const operation = row.operation === "insert" ? "insert" : "update";
    if (table === "projects") {
      requestEditorNavigation({
          table,
          key: row.key,
          operation,
          record: projectDraft(row.record as ProjectRow),
        });
    } else if (table === "project_changelogs") {
      requestEditorNavigation({
          table,
          key: row.key,
          operation,
          record: changelogDraft(row.record as ProjectChangelog),
        });
    } else {
      requestEditorNavigation({
        table,
        key: row.key,
        operation,
        record: contributorDraft(row.record as ProjectContributor),
      });
    }
  };

  const editProjectFromContributor = (projectId: string) => {
    const row = visibleProjects.find(
      (candidate) => (candidate.record as ProjectRow | ProjectDraft).id === projectId,
    );
    if (!row) {
      setError("This project is no longer available. Refresh admin data and try again.");
      return;
    }
    startEditRecord("projects", row);
  };

  const editReleaseFromContributor = (releaseId: string) => {
    const row = visibleChangelogs.find(
      (candidate) => (candidate.record as ProjectChangelog | ChangelogDraft).id === releaseId,
    );
    if (!row) {
      setError("This release is no longer available. Refresh admin data and try again.");
      return;
    }
    startEditRecord("project_changelogs", row);
  };

  const stageRecordChange = (
    changes: Map<string, StagedChange>,
    table: TableName,
    key: string,
    operation: Operation,
    record: DraftRecord,
  ) => {
    const index = compoundKey(table, key);
    const existing = changes.get(index);
    const isNew = operation === "insert" || existing?.operation === "insert";
    const serverRecord = table === "projects"
      ? projects.find((item) => item.id === key)
      : table === "project_changelogs"
        ? changelogs.find((item) => item.id === key)
        : contributors.find((item) => item.id === key);
    if (!isNew && serverRecord && JSON.stringify(serverRecord) === JSON.stringify(record)) {
      changes.delete(index);
    } else {
      changes.set(index, {
        table,
        operation: isNew ? "insert" : "update",
        key,
        id: isNew ? undefined : key,
        record,
        label: getDisplayName(table, record),
      });
    }
  };

  const saveRecord = (table: TableName, key: string, operation: Operation, record: DraftRecord) => {
    const stagedProject = table === "projects"
      ? staged.get(compoundKey("projects", key))?.record as ProjectDraft | undefined
      : undefined;
    const nextRecord = table === "projects" && stagedProject
      ? { ...record as ProjectDraft, sort_order: stagedProject.sort_order }
      : record;
    setStaged((current) => {
      const next = new Map(current);
      stageRecordChange(next, table, key, operation, nextRecord);
      return next;
    });
    setEditor((current) => {
      if (!current || current.table !== table || current.key !== key) return current;
      return { ...current, record: nextRecord } as EditorState;
    });
    setSelectedKey(key);
    setError("");
    setNotice("");
  };

  const updateProjectValueAssignments = (
    field: "keyword" | "tech_stack",
    transform: (values: string[]) => string[],
  ): string[] => {
    const next = new Map(staged);
    const activeProjectKey =
      editor?.table === "projects" ? editor.key : null;
    let activeProjectRecord: ProjectDraft | null = null;

    for (const row of visibleProjects) {
      const project = row.record as ProjectRow | ProjectDraft;
      const currentValues = project[field] ?? [];
      const nextValues = transform(currentValues);
      const changed =
        currentValues.length !== nextValues.length ||
        currentValues.some((value, index) => value !== nextValues[index]);
      const updatedProject = changed
        ? { ...project, [field]: nextValues }
        : project;

      if (changed) {
        stageRecordChange(
          next,
          "projects",
          row.key,
          row.operation ?? "update",
          updatedProject,
        );
      }
      if (row.key === activeProjectKey) {
        activeProjectRecord = updatedProject;
      }
    }

    setStaged(next);
    if (activeProjectRecord) {
      setEditor((current) => {
        if (
          !current ||
          current.table !== "projects" ||
          current.key !== activeProjectKey
        ) {
          return current;
        }
        return { ...current, record: activeProjectRecord as ProjectDraft };
      });
    }
    setError("");
    setNotice("");
    return activeProjectRecord?.[field] ?? [];
  };

  const renameProjectValue = (
    field: "keyword" | "tech_stack",
    oldValue: string,
    newValue: string,
  ): string[] => {
    const oldKey = projectValueKey(oldValue);
    const newKey = projectValueKey(newValue);
    const trimmedNewValue = newValue.trim();
    if (!oldKey || !newKey || !trimmedNewValue) {
      return editor?.table === "projects"
        ? editor.record[field] ?? []
        : [];
    }

    const existingTarget = buildProjectValueOptions(
      availableProjects.map((project) => project[field]),
    ).find((option) => option.key === newKey);
    const canonicalTarget = oldKey === newKey
      ? trimmedNewValue
      : existingTarget?.label ?? trimmedNewValue;

    return updateProjectValueAssignments(field, (values) => {
      if (!values.some((value) => projectValueKey(value) === oldKey)) {
        return values;
      }
      const result: string[] = [];
      let targetAdded = false;
      for (const value of values) {
        const key = projectValueKey(value);
        if (key === oldKey || key === newKey) {
          if (!targetAdded) {
            result.push(canonicalTarget);
            targetAdded = true;
          }
        } else {
          result.push(value);
        }
      }
      return result;
    });
  };

  const deleteProjectValue = (
    field: "keyword" | "tech_stack",
    value: string,
  ): string[] => {
    const key = projectValueKey(value);
    if (!key) {
      return editor?.table === "projects"
        ? editor.record[field] ?? []
        : [];
    }
    return updateProjectValueAssignments(field, (values) =>
      values.filter((item) => projectValueKey(item) !== key),
    );
  };

  const renameProjectKeyword = (oldValue: string, newValue: string) =>
    renameProjectValue("keyword", oldValue, newValue);
  const deleteProjectKeyword = (value: string) =>
    deleteProjectValue("keyword", value);
  const renameProjectTechStack = (oldValue: string, newValue: string) =>
    renameProjectValue("tech_stack", oldValue, newValue);
  const deleteProjectTechStack = (value: string, replacement?: string) =>
    replacement
      ? renameProjectValue("tech_stack", value, replacement)
      : deleteProjectValue("tech_stack", value);

  const reorderProjects = (
    draggedKey: string,
    targetKey: string,
    after: boolean,
  ) => {
    if (draggedKey === targetKey || actionBusy || normalizedSearch) return;
    const reordered = [...visibleProjects];
    const draggedIndex = reordered.findIndex((row) => row.key === draggedKey);
    if (draggedIndex < 0) return;
    const [dragged] = reordered.splice(draggedIndex, 1);
    const targetIndex = reordered.findIndex((row) => row.key === targetKey);
    if (!dragged || targetIndex < 0) return;
    reordered.splice(targetIndex + Number(after), 0, dragged);

    const next = new Map(staged);
    reordered.forEach((row, sortOrder) => {
      const project = row.record as ProjectRow | ProjectDraft;
      if (project.sort_order === sortOrder) return;
      stageRecordChange(
        next,
        "projects",
        row.key,
        row.operation ?? "update",
        { ...project, sort_order: sortOrder },
      );
    });
    setStaged(next);
    setError("");
    setNotice("Project order staged. Commit changes to save.");
  };

  const requestDeleteRecord = (table: TableName, row: VisibleRow) => {
    setDeleteTarget({ table, row });
  };

  const confirmMediaDelete = () => {
    if (!mediaDeleteTarget) return;
    const next = new Map(staged);
    for (const row of visibleProjects) {
      const project = row.record as ProjectDraft;
      const description = removeLocalizedStorageReferences(
        project.description,
        mediaDeleteTarget.path,
      );
      if (
        !projectStoragePaths(project).has(mediaDeleteTarget.path) &&
        JSON.stringify(description) === JSON.stringify(project.description)
      ) continue;
      const updatedProject: ProjectDraft = {
        ...project,
        primary_media:
          storageObjectPath(project.primary_media) === mediaDeleteTarget.path
            ? null
            : project.primary_media,
        media: (project.media ?? []).filter(
          (url) => storageObjectPath(url) !== mediaDeleteTarget.path,
        ),
        description,
      };
      stageRecordChange(
        next,
        "projects",
        row.key,
        row.operation ?? "update",
        updatedProject,
      );
    }
    for (const row of visibleChangelogs) {
      const changelog = row.record as ProjectChangelog | ChangelogDraft;
      const description = removeLocalizedStorageReferences(
        changelog.description,
        mediaDeleteTarget.path,
      );
      const assets = (changelog.assets ?? []).filter(
        (asset) => storageObjectPath(asset.url) !== mediaDeleteTarget.path,
      );
      if (
        JSON.stringify(description) === JSON.stringify(changelog.description) &&
        JSON.stringify(assets) === JSON.stringify(changelog.assets ?? [])
      ) continue;
      stageRecordChange(
        next,
        "project_changelogs",
        row.key,
        row.operation ?? "update",
        { ...changelog, description, assets },
      );
    }
    setStaged(next);
    setStagedMediaDeletions((current) => new Set(current).add(mediaDeleteTarget.path));
    if (selectedMediaPath === mediaDeleteTarget.path) {
      setSelectedMediaPath(null);
    }
    setMediaDeleteTarget(null);
    setError("");
    setNotice(`Deletion queued: ${mediaDeleteTarget.name}`);
  };

  const createContributor = (name: string, url: string | null): ProjectContributor => {
    const existing = availableContributors.find(
      (item) =>
        item.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase() &&
        (item.url ?? null) === (url ?? null),
    );
    if (existing) return existing;
    const contributor = { id: createUuid(), name, url };
    saveRecord("contributors", contributor.id, "insert", contributorDraft(contributor));
    return contributor;
  };

  const hasStagedContributorAssignments = (
    changes: Map<string, StagedChange>,
    contributorId: string,
  ) =>
    [...changes.values()].some((change) => {
      if (
        (change.table !== "projects" && change.table !== "project_changelogs") ||
        !change.record ||
        change.operation === "delete"
      ) {
        return false;
      }
      const record = change.record as ProjectDraft | ChangelogDraft;
      return record.contributors?.some((contributor) => contributor.id === contributorId) ?? false;
    });

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const { table, row } = deleteTarget;
    const label = getDisplayName(table, row.record);
    const next = new Map(staged);
    const key = compoundKey(table, row.key);
    const current = next.get(key);
    if (
      table === "contributors" &&
      current?.operation === "insert" &&
      current.record &&
      hasStagedContributorAssignments(next, (current.record as ContributorDraft).id ?? "")
    ) {
      setError("Remove contributor assignments before discarding");
      setDeleteTarget(null);
      return;
    }
    if (current?.operation === "insert") {
      next.delete(key);
    } else {
      next.set(key, {
        table,
        operation: "delete",
        key: row.key,
        id: row.key,
        label,
      });
    }
    if (table === "projects") {
      const projectId = (row.record as ProjectRow | ProjectDraft).id;
      for (const [changeKey, change] of next) {
        if (
          change.table === "project_changelogs" &&
          change.operation === "insert" &&
          (change.record as ChangelogDraft | undefined)?.project_id === projectId
        ) {
          next.delete(changeKey);
        }
      }
    }
    setStaged(next);
    if (editor?.table === table && editor.key === row.key) {
      setSelectedKey(null);
      setEditor(null);
    }
    setDeleteTarget(null);
    setNotice(current?.operation === "insert"
      ? "New record and related releases discarded"
      : "Deletion staged");
  };

  const removeStagedChange = (change: StagedChange) => {
    const next = new Map(staged);
    if (
      change.table === "contributors" &&
      change.operation === "insert" &&
      change.record &&
      hasStagedContributorAssignments(next, (change.record as ContributorDraft).id ?? "")
    ) {
      setError("Remove contributor assignments before discarding");
      return;
    }
    next.delete(stageKey(change));
    setStaged(next);
    if (selectedKey === change.key) {
      setSelectedKey(null);
      setEditor(null);
    }
  };

  const prepareUploads = async (files: FileList) => {
    const prepared = new Map(pendingUploads);
    const references: Array<{
      reference: string;
      name: string;
      size: number;
      contentType: string;
    }> = [];
    for (const file of Array.from(files)) {
      const result = await adminRequest<{
        path: string;
        publicUrl: string;
        contentType: string;
      }>("/api/admin/media/prepare", {
        method: "POST",
        body: { name: file.name },
      });
      const reference = `${pendingPrefix}${createUuid()}`;
      prepared.set(reference, {
        file,
        path: result.path,
        publicUrl: result.publicUrl,
        contentType: result.contentType,
      });
      setMediaUploadProgress((current) => ({ ...current, [file.name]: 0 }));
      const signed = await adminRequest<{
        signedUrl?: string;
        contentType: string;
        alreadyUploaded?: boolean;
      }>("/api/admin/media/upload-url", {
        method: "POST",
        body: { path: result.path },
      });
      if (!signed.signedUrl && !signed.alreadyUploaded) {
        throw new Error(`Storage did not return an upload URL for ${file.name}.`);
      }
      if (!signed.alreadyUploaded) {
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("PUT", signed.signedUrl!);
          xhr.timeout = 30 * 60 * 1000;
          xhr.setRequestHeader("Content-Type", signed.contentType);
          xhr.setRequestHeader("Cache-Control", "max-age=3600");
          xhr.setRequestHeader("x-upsert", "false");
          xhr.upload.onprogress = (event) => {
            if (!event.lengthComputable) return;
            setMediaUploadProgress((current) => ({
              ...current,
              [file.name]: Math.round((event.loaded / event.total) * 100),
            }));
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              setMediaUploadProgress((current) => ({ ...current, [file.name]: 100 }));
              resolve();
              return;
            }
            reject(new Error(`${file.name}: upload failed (HTTP ${xhr.status}).`));
          };
          xhr.onerror = () => reject(new Error(`${file.name}: upload network error.`));
          xhr.onabort = () => reject(new Error(`${file.name}: upload aborted.`));
          xhr.ontimeout = () => reject(new Error(`${file.name}: upload timed out.`));
          xhr.send(file);
        });
      }
      prepared.set(reference, {
        file,
        path: result.path,
        publicUrl: result.publicUrl,
        contentType: result.contentType,
        uploaded: true,
      });
      references.push({
        reference,
        name: file.name,
        size: file.size,
        contentType: result.contentType,
      });
    }
    setPendingUploads(prepared);
    setNotice("Files uploaded");
    return references;
  };

  const uploadPendingFiles = async (
    references: Set<string>,
    uploads: Map<string, PendingUpload> = pendingUploads,
    cleanupOnFailure = true,
  ): Promise<string[]> => {
    const entries = [...references].map((reference) => {
      const upload = uploads.get(reference);
      if (!upload) throw new Error("A pending media file is no longer available.");
      return upload;
    });
    const uploadedPaths = new Set<string>();
    const attemptedPaths = new Set<string>();
    const failures: string[] = [];
    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < entries.length) {
        const upload = entries[nextIndex];
        nextIndex += 1;
        try {
          if (upload.uploaded) {
            uploadedPaths.add(upload.path);
            continue;
          }
          const signed = await adminRequest<{
            signedUrl?: string;
            contentType: string;
            alreadyUploaded?: boolean;
          }>("/api/admin/media/upload-url", {
            method: "POST",
            body: { path: upload.path },
          });
          if (signed.alreadyUploaded) continue;
          if (!signed.signedUrl) {
            throw new Error(`Storage did not return an upload URL for ${upload.file.name}.`);
          }
          attemptedPaths.add(upload.path);
          const response = await fetch(signed.signedUrl, {
            method: "PUT",
            headers: {
              "Content-Type": signed.contentType,
              "Cache-Control": "max-age=3600",
              "x-upsert": "false",
            },
            body: upload.file,
          });
          if (!response.ok) {
            const details = (await response.text()).trim().slice(0, 500);
            throw new Error(
              `Storage upload failed (${response.status}) for ${upload.file.name}${details ? `: ${details}` : "."}`,
            );
          }
          uploadedPaths.add(upload.path);
        } catch (caught) {
          failures.push(caught instanceof Error ? caught.message : String(caught));
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(3, entries.length) }, () => worker()),
    );
    if (failures.length > 0) {
      if (cleanupOnFailure && attemptedPaths.size > 0) {
        try {
          await adminRequest("/api/admin/media/cleanup", {
            method: "POST",
            body: { paths: [...attemptedPaths] },
          });
        } catch (cleanupError) {
          failures.push(
            `Storage cleanup failed: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
          );
        }
      }
      throw new Error(failures.join("\n"));
    }
    return [...uploadedPaths];
  };

  const uploadBlogImages = async (files: FileList): Promise<BlogUploadedMedia[]> => {
    const uploads = new Map<string, PendingUpload>();
    const uploadedMedia: BlogUploadedMedia[] = [];
    try {
      for (const file of Array.from(files)) {
        if (!/\.(?:avif|gif|jpe?g|png|webp)$/i.test(file.name)) {
          throw new Error(`${file.name} is not a supported blog image. Use JPG, PNG, GIF, WebP, or AVIF.`);
        }
        const prepared = await adminRequest<{
          path: string;
          publicUrl: string;
          contentType: string;
        }>("/api/admin/media/prepare", {
          method: "POST",
          body: { name: file.name },
        });
        const reference = `${pendingPrefix}${createUuid()}`;
        uploads.set(reference, {
          file,
          path: prepared.path,
          publicUrl: prepared.publicUrl,
          contentType: prepared.contentType,
        });
        uploadedMedia.push({
          name: file.name,
          path: prepared.path,
          url: prepared.publicUrl,
        });
      }
      if (uploads.size > 0) {
        await uploadPendingFiles(new Set(uploads.keys()), uploads, false);
      }
      return uploadedMedia;
    } catch (caught) {
      const paths = [...uploads.values()].map(({ path }) => path);
      if (paths.length > 0) {
        try {
          await adminRequest("/api/admin/media/cleanup", {
            method: "POST",
            body: { paths },
          });
        } catch (cleanupError) {
          throw new Error(
            `${caught instanceof Error ? caught.message : String(caught)}\nStorage cleanup failed: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
          );
        }
      }
      throw caught;
    }
  };

  const commit = async (): Promise<boolean> => {
    if (
      (staged.size === 0 &&
        stagedMediaDeletions.size === 0 &&
        retryMediaDeletions.size === 0) ||
      commitOutcomeUnknown ||
      actionBusy
    ) return false;
    if (staged.size > 500) {
      setError("Commit limit is 500 changes");
      return false;
    }
    const remainingProjects = visibleProjects.map(
      (row) => row.record as ProjectRow | ProjectDraft,
    );
    const remainingChangelogs = visibleChangelogs.map(
      (row) => row.record as ProjectChangelog | ChangelogDraft,
    );
    const stillReferencedMedia = new Set([
      ...stagedMediaDeletions,
      ...retryMediaDeletions,
    ]);
    const referencedPaths = [...stillReferencedMedia].filter((path) =>
      remainingProjects.some((project) =>
        projectUsesStorageMedia(project, path, remainingChangelogs),
      ) ||
      remainingChangelogs.some((changelog) =>
        localizedStoragePaths(changelog.description).has(path),
      ),
    );
    if (referencedPaths.length > 0) {
      setError(
        `Media still used by a project: ${referencedPaths.map((path) => path.split("/").at(-1)).join(", ")}`,
      );
      return false;
    }
    const duplicateVersionChange = [...staged.values()].find((change) => {
      if (
        change.table !== "project_changelogs" ||
        change.operation === "delete" ||
        !change.record
      ) {
        return false;
      }
      const release = change.record as ChangelogDraft;
      const version = release.version.trim().toLowerCase();
      return Boolean(
        version &&
          remainingChangelogs.some(
            (candidate) =>
              candidate.id !== release.id &&
              candidate.project_id === release.project_id &&
              candidate.version.trim().toLowerCase() === version,
          ),
      );
    });
    if (duplicateVersionChange) {
      const release = duplicateVersionChange.record as ChangelogDraft;
      setError(
        `Version "${release.version.trim()}" already exists in this project`,
      );
      return false;
    }
    const invalidChange = [...staged.values()].find((change) => {
      if (change.operation === "delete" || !change.record) return false;
      if (
        change.table === "projects" &&
        change.operation === "update" &&
        (change.record as ProjectDraft).visibility === "private" &&
        (change.record as ProjectDraft).password === undefined
      ) {
        const projectId = change.id ?? (change.record as ProjectDraft).id;
        const previousProject = projects.find((project) => project.id === projectId);
        if (
          previousProject?.visibility !== "private" ||
          (previousProject.visibility === "private" &&
            previousProject.has_password === false)
        ) return true;
      }
      if (
        change.table === "projects" &&
        change.operation === "insert" &&
        (change.record as ProjectDraft).visibility === "private" &&
        (typeof (change.record as ProjectDraft).password !== "string" ||
          (change.record as ProjectDraft).password?.length === 0)
      ) {
        return true;
      }
      if (
        change.table === "projects" &&
        change.operation === "insert" &&
        !(change.record as ProjectDraft).contributors?.length
      ) {
        return true;
      }
      if ("name" in change.record) {
        return !change.record.name.trim() ||
          (change.table === "contributors" &&
            change.record.url !== null &&
            typeof change.record.url === "string" &&
            !safeHttpUrl(change.record.url));
      }
      return !change.record.project_id || !change.record.title.trim() || !change.record.version.trim();
    });
    if (invalidChange) {
      const invalidProjectRecord = invalidChange.table === "projects"
        ? invalidChange.record as ProjectDraft
        : null;
      const invalidPreviousProject = invalidProjectRecord
        ? projects.find((project) =>
            project.id === (invalidChange.id ?? invalidProjectRecord.id),
          )
        : undefined;
      const missingPrivateUpdatePassword = Boolean(
        invalidProjectRecord &&
          invalidChange.operation === "update" &&
          invalidProjectRecord.visibility === "private" &&
          invalidProjectRecord.password === undefined &&
          (
            invalidPreviousProject?.visibility !== "private" ||
            (
              invalidPreviousProject?.visibility === "private" &&
              invalidPreviousProject.has_password === false
            )
          ),
      );
      setError(invalidChange.table === "projects"
        ? missingPrivateUpdatePassword
          ? "Private projects need a download password"
          : invalidChange.operation === "insert" &&
          (invalidChange.record as ProjectDraft).visibility === "private" &&
          (typeof (invalidChange.record as ProjectDraft).password !== "string" ||
            (invalidChange.record as ProjectDraft).password?.length === 0)
          ? "Private projects need a download password"
          : invalidChange.operation === "insert" &&
          !(invalidChange.record as ProjectDraft | undefined)?.contributors?.length
          ? "New projects need a contributor"
          : "Project name is required"
        : invalidChange.table === "contributors"
          ? "Enter a contributor name and valid URL"
        : "Release needs a project, title, and version");
      return false;
    }
    setActionBusy(true);
    setError("");
    setNotice("");
    const changes = [...staged.values()].map((change) => {
      if (change.table !== "projects" || !change.record) return change;
      const record = { ...(change.record as ProjectDraft) };
      delete record.has_password;
      return { ...change, record };
    });
    const pathsRemovedFromProjects = removedProjectStoragePaths(
      projects,
      remainingProjects,
      changelogs,
      remainingChangelogs,
    );
    const pathsHandledByProjectDeletes = new Set(
      [...staged.values()]
        .filter((change) => change.table === "projects" && change.operation === "delete")
        .flatMap((change) => {
          const project = projects.find((item) => item.id === change.id);
          return project ? [...projectAttachedStoragePaths(project)] : [];
        }),
    );
    const mediaPathsToDelete = new Set([
      ...stagedMediaDeletions,
      ...retryMediaDeletions,
      ...[...pathsRemovedFromProjects].filter(
        (path) => !pathsHandledByProjectDeletes.has(path),
      ),
    ]);
    const uploadReferences = collectPendingReferences(changes, pendingUploads);
    let uploadedPaths: string[] = [];
    try {
      if (uploadReferences.size > 0) {
        setNotice(`Uploading ${uploadReferences.size} file${uploadReferences.size === 1 ? "" : "s"}`);
        uploadedPaths = await uploadPendingFiles(uploadReferences);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Media upload failed");
      setActionBusy(false);
      return false;
    }

    const payload = changes.map((change) => {
      if (change.operation === "delete") {
        return { table: change.table, operation: "delete", id: change.id };
      }
      const record = replacePendingReferences(change.record, pendingUploads);
      if (change.table === "projects" || change.table === "project_changelogs") {
        const row = record as ProjectDraft | ChangelogDraft;
        return {
          table: change.table,
          operation: change.operation,
          record: {
            ...row,
            contributors: (row.contributors ?? []).map((contributor) => contributor.id),
          },
        };
      }
      return { table: change.table, operation: change.operation, record };
    });

    let commitMediaCleanup: {
      cleanedStorage?: Array<{ target: string; objectKey: string }>;
      queued?: Array<{ target: string; objectKey: string }>;
      warnings?: Array<{ target: string; objectKey: string; error: string }>;
    } | null = null;
    if (changes.length > 0) {
      let response: Response;
      try {
        response = await fetch("/api/admin/commit", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            changes: payload,
            mediaPathsToDelete: [...mediaPathsToDelete],
          }),
        });
      } catch {
        setCommitOutcomeUnknown(true);
        setError("Commit status unknown — verify Supabase before retrying");
        setActionBusy(false);
        return false;
      }

      let result: {
        error?: string;
        cleanedStorage?: Array<{ target: string; objectKey: string }>;
        queued?: Array<{ target: string; objectKey: string }>;
        warnings?: Array<{ target: string; objectKey: string; error: string }>;
      };
      try {
        result = await response.json() as { error?: string };
      } catch {
        setCommitOutcomeUnknown(true);
        setError("Commit status unknown — verify Supabase before retrying");
        setActionBusy(false);
        return false;
      }

      if (!response.ok) {
        let cleanupMessage = "";
        if (uploadedPaths.length > 0) {
          try {
            await adminRequest("/api/admin/media/cleanup", {
              method: "POST",
              body: { paths: uploadedPaths },
            });
          } catch (cleanupError) {
            cleanupMessage = ` Uploaded files could not be cleaned up: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`;
          }
        }
        setError(`${result.error ?? "Database commit failed"}${cleanupMessage}`);
        setActionBusy(false);
        return false;
      }

      commitMediaCleanup = result;
      setStaged(new Map());
      setStagedMediaDeletions(new Set());
      setPendingUploads(new Map());
      setReleaseSessionObjectKeys(new Set());
      clearAdminWorkspaceSnapshot();
      const activeEditorChange = editor
        ? changes.find(
            (change) =>
              change.table === editor.table && change.key === editor.key,
          )
        : undefined;
      if (editor && activeEditorChange?.operation === "delete") {
        setEditor(null);
        setSelectedKey(null);
      } else if (
        editor &&
        activeEditorChange?.operation === "insert" &&
        activeEditorChange.record
      ) {
        const key = activeEditorChange.record.id ?? activeEditorChange.key;
        if (editor.table === "projects") {
          setEditor({
            table: "projects",
            key,
            operation: "update",
            record: activeEditorChange.record as ProjectDraft,
          });
        } else if (editor.table === "project_changelogs") {
          setEditor({
            table: "project_changelogs",
            key,
            operation: "update",
            record: activeEditorChange.record as ChangelogDraft,
          });
        } else {
          setEditor({
            table: "contributors",
            key,
            operation: "update",
            record: activeEditorChange.record as ContributorDraft,
          });
        }
        setSelectedKey(key);
      }
    }
    if (changes.length === 0) setStagedMediaDeletions(new Set());

    let mediaCleanupError = "";
    const failedMediaPaths = new Set<string>();
    const deletedMediaPaths = new Set<string>();
    if (changes.length > 0 && commitMediaCleanup) {
      for (const item of commitMediaCleanup.cleanedStorage ?? []) {
        if (item.target === "media") deletedMediaPaths.add(item.objectKey);
      }
      const queuedPaths = new Set(
        (commitMediaCleanup.queued ?? [])
          .filter((item) => item.target === "media")
          .map((item) => item.objectKey),
      );
      const skippedPaths = new Set(
        (commitMediaCleanup.warnings ?? [])
          .filter((item) => item.target === "media" && !queuedPaths.has(item.objectKey))
          .map((item) => item.objectKey),
      );
      queuedPaths.forEach((path) => deletedMediaPaths.add(path));
      skippedPaths.forEach((path) => failedMediaPaths.add(path));
      setRetryMediaDeletions(new Set([...queuedPaths, ...skippedPaths]));
      setMediaAssets((current) =>
        current?.filter((item) => !deletedMediaPaths.has(item.path)) ?? null,
      );
      if (selectedMediaPath && deletedMediaPaths.has(selectedMediaPath)) {
        setSelectedMediaPath(null);
      }
      if (queuedPaths.size > 0) {
        mediaCleanupError = "Some media cleanup was queued for background retry.";
      }
      if (skippedPaths.size > 0) {
        mediaCleanupError = "Some media files remain referenced and were not deleted.";
      }
    } else if (mediaPathsToDelete.size > 0) {
      const paths = [...mediaPathsToDelete];
      const cleanupErrors: string[] = [];
      for (let offset = 0; offset < paths.length; offset += 1000) {
        const batch = paths.slice(offset, offset + 1000);
        try {
          await adminRequest("/api/admin/media/delete", {
            method: "POST",
            body: { paths: batch },
          });
          batch.forEach((path) => deletedMediaPaths.add(path));
        } catch (caught) {
          batch.forEach((path) => failedMediaPaths.add(path));
          cleanupErrors.push(caught instanceof Error ? caught.message : String(caught));
        }
      }
      setRetryMediaDeletions(failedMediaPaths);
      setMediaAssets((current) =>
        current?.filter((item) => !deletedMediaPaths.has(item.path)) ?? null,
      );
      if (selectedMediaPath && deletedMediaPaths.has(selectedMediaPath)) {
        setSelectedMediaPath(null);
      }
      if (cleanupErrors.length > 0) mediaCleanupError = cleanupErrors.join("; ");
    }

    if (changes.length > 0) await refresh();
    if (mediaCleanupError) {
      const names = [...failedMediaPaths]
        .map((path) => path.split("/").at(-1))
        .join(", ");
      if (failedMediaPaths.size > 0) {
        setError(
          `${changes.length > 0 ? "Changes committed, but " : ""}Media cleanup needs attention: ${names} — ${mediaCleanupError}`,
        );
      } else {
        setNotice(mediaCleanupError);
      }
    } else {
      setNotice(changes.length > 0
        ? "Changes committed"
        : "Media deleted");
    }
    setActionBusy(false);
    return !mediaCleanupError;
  };

  const commitAndContinue = async () => {
    if (!pendingNavigation || actionBusy) return;
    if (commitOutcomeUnknown) {
      setError("Commit status unknown — verify Supabase before retrying");
      return;
    }
    const target = pendingNavigation;
    const uploads = pendingUploads;
    if (!await commit()) return;
    setPendingNavigation(null);
    const record = replacePendingReferences(target.record, uploads);
    if (target.operation === "insert" && !record.id) {
      setError("Saved record has no ID — refresh before editing");
      setEditor(null);
      setSelectedKey(null);
      return;
    }
    if (target.table === "projects") {
      openEditor({
        table: "projects",
        key: record.id ?? target.key,
        operation: target.operation === "insert" ? "update" : target.operation,
        record: record as ProjectDraft,
      }, true);
    } else if (target.table === "project_changelogs") {
      openEditor({
        table: "project_changelogs",
        key: record.id ?? target.key,
        operation: target.operation === "insert" ? "update" : target.operation,
        record: record as ChangelogDraft,
      }, true);
    } else {
      openEditor({
        table: "contributors",
        key: record.id ?? target.key,
        operation: target.operation === "insert" ? "update" : target.operation,
        record: record as ContributorDraft,
      }, true);
    }
  };

  const discardAndContinue = () => {
    if (!pendingNavigation || actionBusy) return;
    if (releaseSessionObjectKeys.size > 0) {
      void releaseAdminRequest("/api/release/cleanup", { objectKeys: [...releaseSessionObjectKeys] }).catch(() => undefined);
      setReleaseSessionObjectKeys(new Set());
    }
    void cleanupPendingProjectUploads(pendingUploads).catch((caught) => {
      setError(`Unable to clean up discarded project media: ${caught instanceof Error ? caught.message : String(caught)}`);
    });
    const target = pendingNavigation;
    const targetChange = staged.get(compoundKey(target.table, target.key));
    let targetEditor = target;
    if (targetChange?.operation === "insert") {
      const key = `new:${createUuid()}`;
      targetEditor = target.table === "projects"
        ? { table: "projects", key, operation: "insert", record: projectDraft() }
        : target.table === "project_changelogs"
          ? { table: "project_changelogs", key, operation: "insert", record: changelogDraft() }
          : { table: "contributors", key, operation: "insert", record: contributorDraft() };
    } else if (target.table === "projects" && target.operation !== "insert") {
      const record = projects.find((project) => project.id === target.key);
      if (record) {
        targetEditor = { table: "projects", key: record.id, operation: "update", record: projectDraft(record) };
      }
    } else if (target.table === "project_changelogs" && target.operation !== "insert") {
      const record = changelogs.find((changelog) => changelog.id === target.key);
      if (record) {
        targetEditor = {
          table: "project_changelogs",
          key: record.id,
          operation: "update",
          record: changelogDraft(record),
        };
      }
    } else if (target.table === "contributors" && target.operation !== "insert") {
      const record = contributors.find((contributor) => contributor.id === target.key);
      if (record) {
        targetEditor = {
          table: "contributors",
          key: record.id,
          operation: "update",
          record: contributorDraft(record),
        };
      }
    }
    setStaged(new Map());
    setPendingUploads(new Map());
    setPendingNavigation(null);
    setError("");
    setNotice("Changes discarded");
    openEditor(targetEditor, true);
  };

  const discardAll = () => {
    if (staged.size === 0 && stagedMediaDeletions.size === 0) return;
    if (!window.confirm("Discard every staged database change and uncommitted media deletion?")) return;
    if (releaseSessionObjectKeys.size > 0) {
      void releaseAdminRequest("/api/release/cleanup", { objectKeys: [...releaseSessionObjectKeys] }).catch(() => undefined);
      setReleaseSessionObjectKeys(new Set());
    }
    void cleanupPendingProjectUploads(pendingUploads).catch((caught) => {
      setError(`Unable to clean up discarded project media: ${caught instanceof Error ? caught.message : String(caught)}`);
    });
    setStaged(new Map());
    setStagedMediaDeletions(new Set());
    setPendingUploads(new Map());
    setEditor(null);
    setSelectedKey(null);
    setNotice("Changes discarded");
    setError("");
  };

  const allowCommitRetry = () => {
    if (!commitOutcomeUnknown) return;
    if (!window.confirm("Only continue if you have verified in Supabase that the previous commit did not apply. If it succeeded, discard the staged changes instead.")) return;
    setCommitOutcomeUnknown(false);
    setError("");
    setNotice("Retry enabled");
  };

  const stageDescription = (change: StagedChange) =>
    `${change.table === "projects" ? "Project" : change.table === "contributors" ? "Contributor" : "Changelog"} · ${
      change.operation === "insert" ? "New" : change.operation === "update" ? "Edited" : "Delete"
    } · ${change.label}`;
  const pendingTargetIsInsert = pendingNavigation
    ? staged.get(compoundKey(pendingNavigation.table, pendingNavigation.key))?.operation === "insert"
    : false;

  return (
    <main
      className="admin-app"
      style={{
        gridTemplateColumns: sidebarOpen ? `${sidebarWidth}px minmax(0, 1fr)` : "minmax(0, 1fr)",
      }}
    >
      {sidebarOpen && (
        <aside className="admin-sidebar">
          <div className="admin-sidebar-header">
            <a className="admin-brand" href="/admin/" aria-label="Neverlabs admin home">
              <img src="/images/logo.png" alt="neverlabs" />
            </a>
            <div className="admin-sidebar-header-actions">
              {authenticated && (
                <button
                  aria-label="Lock workspace"
                  className="admin-sidebar-lock"
                  onClick={logout}
                  title="Lock workspace"
                  type="button"
                >
                  <Lock size={15} />
                </button>
              )}
              <button
                aria-label="Close sidebar"
                className="admin-sidebar-close"
                onClick={() => setSidebarOpen(false)}
                title="Close sidebar"
                type="button"
              >
                <LogOut size={16} />
              </button>
            </div>
          </div>
          <div className="admin-sidebar-tools">
            <div className="admin-list-toolbar">
              <Search size={15} />
              <input
                aria-label="Search records"
                disabled={!authenticated}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Find a record…"
                value={search}
              />
              {search && <button aria-label="Clear search" onClick={() => setSearch("")} type="button"><X size={14} /></button>}
            </div>
          </div>
          <nav className="admin-tree" aria-label="Database tables">
            <div className={`admin-tree-group${section === "media" ? " current" : ""}`}>
              <div className="admin-tree-table-row">
                <button
                  aria-expanded={expandedMedia}
                  aria-current={section === "media" ? "page" : undefined}
                  className="admin-tree-table"
                  onClick={() => {
                    openMediaSection();
                    setExpandedMedia((current) => !current);
                  }}
                  type="button"
                >
                  {expandedMedia ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <FileImage size={15} />
                  <span>Media</span>
                  {authenticated && mediaAssets && <small>{availableMediaAssets.length}</small>}
                </button>
                <button
                  aria-label="Refresh media"
                  className="admin-tree-add"
                  disabled={!authenticated || mediaLibraryLoading}
                  onClick={() => void loadMediaLibrary()}
                  title="Refresh media"
                  type="button"
                >
                  {mediaLibraryLoading
                    ? <LoaderCircle className="admin-spinning" size={14} />
                    : <RefreshCw size={14} />}
                </button>
              </div>
              {expandedMedia && authenticated && (
                <div className="admin-tree-media">
                  {mediaAssets === null && mediaLibraryError ? (
                    <span className="admin-tree-empty" role="alert">{mediaLibraryError}</span>
                  ) : mediaAssets === null ? (
                    <span className="admin-tree-empty"><LoaderCircle className="admin-spinning" size={12} /> Loading media</span>
                  ) : mediaTreeRows.length === 0 ? (
                    <span className="admin-tree-empty">{search ? "No matches" : "No media files"}</span>
                  ) : mediaTreeRows.map((item) => (
                    <div
                      className={`admin-tree-media-row${section === "media" && selectedMediaPath === item.path ? " selected" : ""}`}
                      key={item.path}
                    >
                      <button
                        className="admin-tree-media-select"
                        onClick={() => {
                          setSelectedMediaPath(item.path);
                          openMediaSection();
                        }}
                        title={item.path}
                        type="button"
                      >
                        {isPreviewableMedia(item) ? (
                          <span aria-hidden="true" className="admin-tree-media-thumbnail">
                            {isVideoMediaFile(item) ? (
                              <video
                                className="admin-tree-media-thumbnail-content"
                                muted
                                playsInline
                                preload="metadata"
                                src={`${item.publicUrl}#t=0.5`}
                              />
                            ) : (
                              <img
                                alt=""
                                className="admin-tree-media-thumbnail-content"
                                loading="lazy"
                                src={item.publicUrl}
                              />
                            )}
                          </span>
                        ) : (
                          <FileIcon aria-hidden="true" className="admin-tree-media-file-icon" />
                        )}
                        <span className="admin-tree-record-copy">
                          <strong>{item.name}</strong>
                          {item.path.includes("/") && <small>{item.path.slice(0, item.path.lastIndexOf("/"))}</small>}
                        </span>
                      </button>
                      <div className="admin-tree-media-actions">
                        <button
                          aria-label={copiedMediaPath === item.path
                            ? `Copied URL for ${item.name}`
                            : `Copy URL for ${item.name}`}
                          disabled={actionBusy}
                          onClick={() => {
                            const publicProject = availableProjects.find((project) =>
                              project.visibility === "public" &&
                              projectHasAttachedMediaFile(project, item.path),
                            );
                            const copyUrl = publicProject
                              ? publicProjectMediaUrl(publicProject.name, item.publicUrl)
                              : item.publicUrl;
                            void copyMediaUrl(copyUrl)
                              .then(() => {
                                setNotice("URL copied");
                                markMediaPathCopied(item.path);
                              })
                              .catch((caught: unknown) => setError(
                                caught instanceof Error ? caught.message : "Unable to copy media URL",
                              ));
                          }}
                          title={copiedMediaPath === item.path
                            ? "URL copied"
                            : availableProjects.some((project) =>
                                project.visibility === "public" &&
                                projectHasAttachedMediaFile(project, item.path),
                              )
                              ? "Copy public URL"
                              : "Copy raw URL"}
                          type="button"
                        >
                          {copiedMediaPath === item.path
                            ? <Check size={13} />
                            : <Copy size={13} />}
                        </button>
                        <button
                          aria-label={`Delete ${item.name} from Storage`}
                          disabled={actionBusy}
                          onClick={() => setMediaDeleteTarget(item)}
                          title="Delete media"
                          type="button"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className={`admin-tree-group${section === "projects" || section === "changelogs" ? " current" : ""}`}>
              <div className="admin-tree-table-row">
                <button
                  aria-expanded={expandedSections.projects}
                  className="admin-tree-table"
                  onClick={() => setExpandedSections((current) => ({
                    ...current,
                    projects: !current.projects,
                  }))}
                  type="button"
                >
                  {expandedSections.projects ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <FolderKanban size={15} />
                  <span>Projects</span>
                  {authenticated && <small>{visibleProjects.length}</small>}
                </button>
                <button
                  aria-label="Add project"
                  className="admin-tree-add"
                  disabled={!authenticated || actionBusy}
                  onClick={() => startNewRecord("projects")}
                  title="Add project"
                  type="button"
                >
                  <Plus size={15} />
                </button>
              </div>
              {expandedSections.projects && authenticated && (
                <div className="admin-tree-projects">
                  {projectTreeRows.length === 0 ? (
                    <span className="admin-tree-empty">{search ? "No matches" : "No projects"}</span>
                  ) : projectTreeRows.map((row) => {
                    const project = row.record as ProjectRow | ProjectDraft;
                    const projectId = project.id ?? row.key;
                    const projectChangelogs = project.id ? changelogsForProject(project.id) : [];
                    const projectExpanded = expandedProjects.has(projectId);
                    return (
                      <div className="admin-tree-project-group" key={row.key}>
                        <div
                          className={[
                            "admin-tree-project-row",
                            section === "projects" && editor?.table === "projects" && selectedKey === row.key && "selected",
                            draggingProjectKey === row.key && "dragging",
                            projectDropTarget?.key === row.key &&
                              (projectDropTarget.after ? "drop-after" : "drop-before"),
                          ].filter(Boolean).join(" ")}
                          onDragOver={(event) => {
                            if (!draggingProjectKey || draggingProjectKey === row.key || normalizedSearch) return;
                            event.preventDefault();
                            event.dataTransfer.dropEffect = "move";
                            const bounds = event.currentTarget.getBoundingClientRect();
                            const after = event.clientY >= bounds.top + bounds.height / 2;
                            setProjectDropTarget((current) =>
                              current?.key === row.key && current.after === after
                                ? current
                                : { key: row.key, after },
                            );
                          }}
                          onDrop={(event) => {
                            event.preventDefault();
                            const draggedKey = event.dataTransfer.getData("text/plain") || draggingProjectKey;
                            const bounds = event.currentTarget.getBoundingClientRect();
                            const after = event.clientY >= bounds.top + bounds.height / 2;
                            if (draggedKey) reorderProjects(draggedKey, row.key, after);
                            setDraggingProjectKey(null);
                            setProjectDropTarget(null);
                          }}
                        >
                          {projectChangelogs.length > 0 ? (
                            <button
                              aria-expanded={projectExpanded}
                              aria-label={`${projectExpanded ? "Collapse" : "Expand"} changelogs for ${project.name}`}
                              className="admin-tree-project-toggle"
                              onClick={() => setExpandedProjects((current) => {
                                const next = new Set(current);
                                if (next.has(projectId)) next.delete(projectId);
                                else next.add(projectId);
                                return next;
                              })}
                              type="button"
                            >
                              {projectExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                            </button>
                          ) : (
                            <span className="admin-tree-project-toggle-placeholder" />
                          )}
                          <button
                            className="admin-tree-project-select"
                            draggable={!actionBusy && !normalizedSearch}
                            onDragEnd={() => {
                              setDraggingProjectKey(null);
                              setProjectDropTarget(null);
                            }}
                            onDragStart={(event) => {
                              if (normalizedSearch || actionBusy) {
                                event.preventDefault();
                                return;
                              }
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", row.key);
                              setDraggingProjectKey(row.key);
                            }}
                            onKeyDown={(event) => {
                              if (
                                normalizedSearch ||
                                !event.altKey ||
                                (event.key !== "ArrowUp" && event.key !== "ArrowDown")
                              ) return;
                              event.preventDefault();
                              const index = visibleProjects.findIndex((item) => item.key === row.key);
                              const target = visibleProjects[index + (event.key === "ArrowUp" ? -1 : 1)];
                              if (target) {
                                reorderProjects(row.key, target.key, event.key === "ArrowDown");
                              }
                            }}
                            onClick={() => startEditRecord("projects", row)}
                            title={normalizedSearch ? "Clear search to reorder projects" : "Drag to reorder projects"}
                            type="button"
                          >
                            <span className="admin-tree-record-copy">
                              <strong>{getDisplayName("projects", row.record)}</strong>
                              <small>{getRowSubtitle("projects", row.record, availableProjects)}</small>
                            </span>
                            {row.operation && <span className={`admin-row-state admin-row-${row.operation}`}>{row.operation === "insert" ? "new" : row.operation}</span>}
                          </button>
                          <button
                            aria-label={`Add changelog for ${project.name}`}
                            className="admin-tree-add admin-tree-add-child"
                            disabled={!authenticated || actionBusy}
                            onClick={() => startNewRecord("project_changelogs", project.id ?? row.key)}
                            title={`Add changelog for ${project.name}`}
                            type="button"
                          >
                            <Plus size={14} />
                          </button>
                          <button
                            aria-label={`Stage delete ${getDisplayName("projects", row.record)}`}
                            className="admin-tree-delete"
                            disabled={actionBusy}
                            onClick={() => requestDeleteRecord("projects", row)}
                            title="Stage delete"
                            type="button"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                        {projectExpanded && projectChangelogs.length > 0 && (
                          <div className="admin-tree-changelog-list">
                            {projectChangelogs.map((changelog) => (
                              <div
                                className={`admin-tree-changelog-row${section === "changelogs" && editor?.table === "project_changelogs" && selectedKey === changelog.key ? " selected" : ""}`}
                                key={changelog.key}
                              >
                                <button
                                  className="admin-tree-changelog-select"
                                  onClick={() => startEditRecord("project_changelogs", changelog)}
                                  type="button"
                                >
                                  <span className="admin-tree-record-copy">
                                    <strong>{getDisplayName("project_changelogs", changelog.record)}</strong>
                                    <small>{(changelog.record as ProjectChangelog | ChangelogDraft).release}</small>
                                  </span>
                                  {changelog.operation && <span className={`admin-row-state admin-row-${changelog.operation}`}>{changelog.operation === "insert" ? "new" : changelog.operation}</span>}
                                </button>
                                <button
                                  aria-label={`Stage delete ${getDisplayName("project_changelogs", changelog.record)}`}
                                  className="admin-tree-delete"
                                  disabled={actionBusy}
                                  onClick={() => requestDeleteRecord("project_changelogs", changelog)}
                                  title="Stage delete"
                                  type="button"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className={`admin-tree-group${section === "contributors" ? " current" : ""}`}>
              <div className="admin-tree-table-row">
                <button
                  aria-expanded={expandedSections.contributors}
                  className="admin-tree-table"
                  onClick={() => setExpandedSections((current) => ({
                    ...current,
                    contributors: !current.contributors,
                  }))}
                  type="button"
                >
                  {expandedSections.contributors ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <Users size={15} />
                  <span>Contributors</span>
                  {authenticated && <small>{visibleContributors.length}</small>}
                </button>
                <button
                  aria-label="Add contributor"
                  className="admin-tree-add"
                  disabled={!authenticated || actionBusy}
                  onClick={() => startNewRecord("contributors")}
                  title="Add contributor"
                  type="button"
                >
                  <Plus size={15} />
                </button>
              </div>
              {expandedSections.contributors && authenticated && (
                <div className="admin-tree-contributors">
                  {contributorTreeRows.length === 0 ? (
                    <span className="admin-tree-empty">{search ? "No matches" : "No contributors"}</span>
                  ) : contributorTreeRows.map((row) => (
                    <div className={`admin-tree-contributor-row${section === "contributors" && editor?.table === "contributors" && selectedKey === row.key ? " selected" : ""}`} key={row.key}>
                      <button
                        className="admin-tree-contributor-select"
                        onClick={() => startEditRecord("contributors", row)}
                        type="button"
                      >
                        <span className="admin-tree-record-copy">
                          <strong>{getDisplayName("contributors", row.record)}</strong>
                          <small>{getRowSubtitle("contributors", row.record, availableProjects)}</small>
                        </span>
                        {row.operation && <span className={`admin-row-state admin-row-${row.operation}`}>{row.operation === "insert" ? "new" : row.operation}</span>}
                      </button>
                      <button
                        aria-label={`Stage delete ${getDisplayName("contributors", row.record)}`}
                        className="admin-tree-delete"
                        disabled={actionBusy}
                        onClick={() => requestDeleteRecord("contributors", row)}
                        title="Stage delete"
                        type="button"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className={`admin-tree-group${section === "blog" ? " current" : ""}`}>
              <div className="admin-tree-table-row">
                <button
                  aria-current={section === "blog" ? "page" : undefined}
                  className="admin-tree-table"
                  onClick={() => {
                    setSection("blog");
                    setError("");
                    setNotice("");
                  }}
                  type="button"
                >
                  <BookOpen size={15} />
                  <span>Blog</span>
                  {authenticated && <small>{blogPosts.length}</small>}
                </button>
              </div>
            </div>

          </nav>
          <div className="admin-sidebar-footer">
            <a href="/" target="_blank" rel="noreferrer"><ArrowUpRight size={15} /> Open website</a>
            <div className="admin-sidebar-footer-actions">
              {authenticated && pendingActionCount > 0 && (
                <>
                  <details className="admin-change-review" ref={changeReviewRef}>
                    <summary aria-label={`Review ${pendingActionCount} pending changes`}>Changes {pendingActionCount}</summary>
                    <div className="admin-change-review-list">
                      {[...staged.values()].map((change) => (
                        <div key={stageKey(change)}>
                          <span>{stageDescription(change)}</span>
                          <button type="button" onClick={() => removeStagedChange(change)} aria-label={`Discard ${change.label}`}><X size={15} /></button>
                        </div>
                      ))}
                      {[...stagedMediaDeletions].map((path) => (
                        <div key={`media-delete:${path}`}>
                          <span>Storage media · Delete · {path.split("/").at(-1)}</span>
                          <button
                            aria-label={`Discard deletion of ${path.split("/").at(-1)}`}
                            onClick={() => setStagedMediaDeletions((current) => {
                              const next = new Set(current);
                              next.delete(path);
                              return next;
                            })}
                            type="button"
                          >
                            <X size={15} />
                          </button>
                        </div>
                      ))}
                      {[...retryMediaDeletions]
                        .filter((path) => !stagedMediaDeletions.has(path))
                        .map((path) => (
                          <div key={`media-retry:${path}`}>
                            <span>Storage media · Retry delete · {path.split("/").at(-1)}</span>
                            <button
                              aria-label={`Cancel retry for ${path.split("/").at(-1)}`}
                              onClick={() => setRetryMediaDeletions((current) => {
                                const next = new Set(current);
                                next.delete(path);
                                return next;
                              })}
                              type="button"
                            >
                              <X size={15} />
                            </button>
                          </div>
                        ))}
                    </div>
                  </details>
                  {(stagedCount > 0 || stagedMediaDeletions.size > 0) && (
                    <button
                      aria-label="Discard all staged changes"
                      className="admin-sidebar-action"
                      onClick={discardAll}
                      title="Discard all staged changes"
                      type="button"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </>
              )}
              {authenticated && (
                <button
                  aria-label={actionBusy ? "Committing changes" : commitOutcomeUnknown ? "Review uncertain commit" : pendingActionCount ? "Commit changes" : "No pending changes"}
                  className="admin-sidebar-action"
                  disabled={!pendingActionCount || actionBusy}
                  onClick={() => commitOutcomeUnknown ? allowCommitRetry() : setCommitPromptOpen(true)}
                  title={actionBusy ? "Committing changes" : commitOutcomeUnknown ? "Review uncertain commit" : pendingActionCount ? "Commit changes" : "No pending changes"}
                  type="button"
                >
                  {actionBusy ? <LoaderCircle className="admin-spinning" size={16} /> : <GitCommitHorizontal size={16} />}
                </button>
              )}
            </div>
          </div>
          <button
            aria-label="Resize sidebar"
            aria-orientation="vertical"
            aria-valuemax={480}
            aria-valuemin={220}
            aria-valuenow={sidebarWidth}
            className="admin-sidebar-resize"
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft") setSidebarWidth((width) => Math.max(220, width - 16));
              if (event.key === "ArrowRight") setSidebarWidth((width) => Math.min(480, width + 16));
            }}
            onPointerDown={(event) => {
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (event.buttons !== 1) return;
              setSidebarWidth(Math.min(480, Math.max(220, event.clientX)));
            }}
            onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)}
            role="separator"
            tabIndex={0}
            title="Drag to resize sidebar"
            type="button"
          />
        </aside>
      )}

      <section className="admin-workspace">
        {!sidebarOpen && (
          <div className="admin-sidebar-open-row">
            <button
              aria-label="Open sidebar"
              className="admin-sidebar-open"
              onClick={() => setSidebarOpen(true)}
              title="Open sidebar"
              type="button"
            >
              <FolderKanban size={16} />
            </button>
            {authenticated && (
              <button
                aria-label={actionBusy ? "Committing changes" : commitOutcomeUnknown ? "Review uncertain commit" : pendingActionCount ? "Commit changes" : "No pending changes"}
                className="admin-sidebar-action"
                disabled={!pendingActionCount || actionBusy}
                onClick={() => commitOutcomeUnknown ? allowCommitRetry() : setCommitPromptOpen(true)}
                title={actionBusy ? "Committing changes" : commitOutcomeUnknown ? "Review uncertain commit" : pendingActionCount ? "Commit changes" : "No pending changes"}
                type="button"
              >
                {actionBusy ? <LoaderCircle className="admin-spinning" size={16} /> : <GitCommitHorizontal size={16} />}
              </button>
            )}
          </div>
        )}
        {!authenticated ? (
          <div className="admin-auth-wrap">
            <form className="admin-auth-card" onSubmit={(event) => void login(event)}>
              <h1>Welcome back</h1>
              <p>Enter the admin password to access the {section} workspace.</p>
              <label className="admin-field">
                <span className="admin-field-label">Admin password</span>
                <input
                  className="admin-input"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  autoFocus={!initializing}
                  required
                  disabled={initializing || loginBusy}
                />
              </label>
              {loginError && <p className="admin-form-error">{loginError}</p>}
              <button className="admin-button admin-button-primary admin-auth-submit" type="submit" disabled={initializing || loginBusy || !password}>
                {initializing ? "Preparing secure session…" : loginBusy ? "Checking…" : "Unlock workspace"}
              </button>
              {!initializing && loginError.includes("ADMIN_PASSWORD") && (
                <p className="admin-env-help">Set <code>ADMIN_PASSWORD</code> in the root <code>.env</code> file, then restart the dev server.</p>
              )}
            </form>
          </div>
        ) : (
          <>
            <section className="admin-panel admin-detail-panel">
              {dataLoading ? (
                <div className="admin-detail-empty"><LoaderCircle className="admin-spinning" size={22} /><strong>Loading records</strong></div>
              ) : section === "blog" ? (
                <BlogWorkspace
                  posts={blogPosts}
                  loading={blogLoading}
                  error={blogError}
                  search={search}
                  onReload={() => void loadBlogPosts()}
                  onSaved={(post) => {
                    setBlogPosts((current) => [
                      post,
                      ...current.filter((item) => item.id !== post.id),
                    ]);
                    setNotice("Blog post saved");
                  }}
                  onDeleted={(id) => {
                    setBlogPosts((current) => current.filter((post) => post.id !== id));
                    setNotice("Blog post deleted");
                  }}
                  onBrowseMedia={(onPick) => setMediaPicker({ onSelect: onPick, imagesOnly: true })}
                  onUploadImages={uploadBlogImages}
                />
              ) : section === "media" ? (
                selectedMedia ? (
                  <MediaLibraryDetail
                    asset={selectedMedia}
                    projects={selectedMediaProjects}
                    pendingUploads={pendingUploads}
                  />
                ) : (
                  <div className="admin-detail-empty">
                    <div>{mediaLibraryLoading ? <LoaderCircle className="admin-spinning" size={21} /> : <FileImage size={21} />}</div>
                    <strong>{mediaLibraryLoading ? "Loading media" : mediaLibraryError ? "Unable to load media" : "Choose a media file"}</strong>
                    <span>{mediaLibraryError || "Select a file in the sidebar to preview it and see the projects that use it."}</span>
                  </div>
                )
              ) : editor?.table === "projects" ? (
                  <ProjectEditor
                    key={editor.key}
                    initial={editor.record}
                    isNew={editor.operation === "insert"}
                    pendingUploads={pendingUploads}
                    projects={availableProjects}
                    contributors={availableContributors}
                    onCreateContributor={createContributor}
                    onChange={(record) => saveRecord("projects", editor.key, editor.operation, record)}
                    onBrowseMedia={(onPick) => setMediaPicker({ onSelect: onPick, imagesOnly: false })}
                    onRenameKeyword={renameProjectKeyword}
                    onDeleteKeyword={deleteProjectKeyword}
                    onRenameTechStack={renameProjectTechStack}
                    onDeleteTechStack={deleteProjectTechStack}
                  />
                ) : editor?.table === "project_changelogs" ? (
                  <ChangelogEditor
                    key={editor.key}
                    initial={editor.record}
                    isNew={editor.operation === "insert"}
                    projects={availableProjects}
                    changelogs={availableChangelogs}
                    contributors={availableContributors}
                    onCreateContributor={createContributor}
                    onChange={(record) => saveRecord("project_changelogs", editor.key, editor.operation, record)}
                    releaseSessionObjectKeys={releaseSessionObjectKeys}
                    onReleaseSessionKey={(objectKey) => setReleaseSessionObjectKeys((current) => new Set(current).add(objectKey))}
                    onReleaseCleanup={(objectKey) => {
                      void releaseAdminRequest("/api/release/cleanup", { objectKey }).catch(() => undefined);
                      setReleaseSessionObjectKeys((current) => {
                        const next = new Set(current);
                        next.delete(objectKey);
                        return next;
                      });
                    }}
                  />
                ) : editor?.table === "contributors" ? (
                  <ContributorEditor
                    key={editor.key}
                    initial={editor.record}
                    isNew={editor.operation === "insert"}
                    projects={availableProjects}
                    changelogs={availableChangelogs}
                    onEditProject={editProjectFromContributor}
                    onEditRelease={editReleaseFromContributor}
                    onChange={(record) => saveRecord("contributors", editor.key, editor.operation, record)}
                  />
                ) : (
                  <div className="admin-detail-empty">
                    <div><ArrowDownToLine size={21} /></div>
                      <strong>{matchingRows.length ? "Choose a record to edit" : search ? "No records match" : "No records yet"}</strong>
                      <span>{matchingRows.length ? "Select a file in the sidebar to open its editor." : search ? "Try a different search." : "Add a record with the plus button beside its table."}</span>
                  </div>
                )}
            </section>

          </>
        )}
      </section>

      {authenticated && commitPromptOpen && (
        <div
          className="admin-dialog-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !actionBusy) {
              setCommitPromptOpen(false);
            }
          }}
        >
          <section
            aria-labelledby="admin-commit-title"
            aria-modal="true"
            className="admin-confirm-dialog"
            role="dialog"
          >
            <h2 id="admin-commit-title">Commit changes?</h2>
            {stagedCount > 0 && (
              <p>
                Commit {stagedCount} staged database change{stagedCount === 1 ? "" : "s"} in one transaction.
              </p>
            )}
            {pendingMediaDeletionPaths.size > 0 && (
              <p>
                Delete or retry deletion of {pendingMediaDeletionPaths.size} media file{pendingMediaDeletionPaths.size === 1 ? "" : "s"} from Storage after confirming no project uses them.
              </p>
            )}
            <div className="admin-confirm-actions">
              <button
                className="admin-button admin-button-quiet"
                disabled={actionBusy}
                onClick={() => setCommitPromptOpen(false)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={actionBusy}
                onClick={() => {
                  setCommitPromptOpen(false);
                  void commit();
                }}
                type="button"
              >
                Commit changes
              </button>
            </div>
          </section>
        </div>
      )}

      {authenticated && deleteTarget && (
        <div className="admin-dialog-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setDeleteTarget(null);
        }}>
          <section aria-labelledby="admin-delete-title" aria-modal="true" className="admin-confirm-dialog" role="dialog">
            <h2 id="admin-delete-title">Stage this deletion?</h2>
            <p>
              “{getDisplayName(deleteTarget.table, deleteTarget.row.record)}” will be marked for deletion. It will not be removed from the database until you commit.
              {deleteTarget.table === "contributors" && (() => {
                const contributorId = (deleteTarget.row.record as ProjectContributor).id;
                const projectCount = projects.filter((project) =>
                  project.contributors?.some((contributor) => contributor.id === contributorId),
                ).length;
                const changelogCount = changelogs.filter((changelog) =>
                  changelog.contributors?.some((contributor) => contributor.id === contributorId),
                ).length;
                return (
                  <> Its project and changelog assignments ({projectCount} projects, {changelogCount} changelogs) will also be removed.</>
                );
              })()}
            </p>
            <div className="admin-confirm-actions">
              <button className="admin-button admin-button-quiet" onClick={() => setDeleteTarget(null)} type="button">Cancel</button>
              <button className="admin-button admin-button-danger" onClick={confirmDelete} type="button">Stage removal</button>
            </div>
          </section>
        </div>
      )}

      {authenticated && mediaDeleteTarget && (
        <div
          className="admin-dialog-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !actionBusy) {
              setMediaDeleteTarget(null);
            }
          }}
        >
          <section
            aria-labelledby="admin-media-delete-title"
            aria-modal="true"
            className="admin-confirm-dialog"
            role="dialog"
          >
            <h2 id="admin-media-delete-title">Delete this media?</h2>
            <p>
              “{mediaDeleteTarget.name}” will be removed from Storage and unlinked from{" "}
              {availableProjects.filter((project) =>
                projectUsesStorageMedia(
                  project,
                  mediaDeleteTarget.path,
                  availableChangelogs,
                ),
              ).length}{" "}
              project(s). The removal is staged and takes effect when you commit.
            </p>
            <div className="admin-confirm-actions">
              <button
                className="admin-button admin-button-quiet"
                disabled={actionBusy}
                onClick={() => setMediaDeleteTarget(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="admin-button admin-button-danger"
                disabled={actionBusy}
                onClick={confirmMediaDelete}
                type="button"
              >
                Stage deletion
              </button>
            </div>
          </section>
        </div>
      )}

      {authenticated && pendingNavigation && (
        <div
          className="admin-dialog-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !actionBusy) {
              setPendingNavigation(null);
              setError("");
            }
          }}
        >
          <section
            aria-labelledby="admin-navigation-title"
            aria-modal="true"
            className="admin-confirm-dialog admin-navigation-dialog"
            role="dialog"
          >
            <h2 id="admin-navigation-title">Save changes before leaving?</h2>
            {pendingTargetIsInsert ? (
              <p>
                The selected new record is part of these {stagedCount} staged change{stagedCount === 1 ? "" : "s"}. Discarding will remove it and open a fresh blank form instead.
              </p>
            ) : (
              <p>
                You have {stagedCount} staged change{stagedCount === 1 ? "" : "s"}. Commit them before opening{" "}
                <strong>{pendingNavigation.operation === "insert"
                  ? pendingNavigation.table === "projects"
                    ? "a new project"
                    : pendingNavigation.table === "project_changelogs"
                      ? "a new changelog"
                      : "a new contributor"
                  : getDisplayName(pendingNavigation.table, pendingNavigation.record)}</strong>,
                or discard them and continue.
              </p>
            )}
            {commitOutcomeUnknown && (
              <p className="admin-navigation-warning">
                The previous commit outcome is unknown. Refresh and verify it before committing again.
              </p>
            )}
            <div className="admin-confirm-actions">
              <button
                className="admin-button admin-button-quiet"
                disabled={actionBusy}
                onClick={() => {
                  setPendingNavigation(null);
                  setError("");
                }}
                type="button"
              >
                Stay here
              </button>
              <button
                className="admin-button admin-button-danger"
                disabled={actionBusy}
                onClick={discardAndContinue}
                type="button"
              >
                Discard &amp; continue
              </button>
              <button
                className="admin-button admin-button-primary"
                disabled={actionBusy || commitOutcomeUnknown}
                onClick={() => void commitAndContinue()}
                type="button"
              >
                {actionBusy ? "Committing…" : "Commit & continue"}
              </button>
            </div>
          </section>
        </div>
      )}

      {mediaPicker && (
        <MediaPickerDialog
          pendingUploads={pendingUploads}
            uploadProgress={mediaUploadProgress}
          onQueueUpload={prepareUploads}
          onSelect={(reference) => {
            mediaPicker.onSelect(reference);
            setMediaPicker(null);
          }}
          onClose={() => setMediaPicker(null)}
          imagesOnly={mediaPicker.imagesOnly}
        />
      )}
      {authenticated && toastMessage && createPortal(
        <div
          aria-atomic="true"
          aria-live={error ? "assertive" : "polite"}
          className={`admin-toast ${error ? "admin-toast-error" : "admin-toast-notice"}`}
          role={error ? "alert" : "status"}
        >
          <span>{toastMessage}</span>
          {error && commitOutcomeUnknown && (
            <button
              className="admin-toast-action"
              onClick={allowCommitRetry}
              type="button"
            >
              Allow retry
            </button>
          )}
          {error && (
            <button
              aria-label={toastCopied ? "Error copied" : "Copy error message"}
              className="admin-toast-icon-button"
              onClick={() => void copyToastMessage()}
              type="button"
            >
              {toastCopied ? <Check size={15} /> : <Copy size={14} />}
            </button>
          )}
        </div>,
        document.body,
      )}
    </main>
  );
}

type EditorState =
  | {
      table: "projects";
      key: string;
      operation: Operation;
      record: ProjectDraft;
    }
  | {
      table: "project_changelogs";
      key: string;
      operation: Operation;
      record: ChangelogDraft;
    }
  | {
      table: "contributors";
      key: string;
      operation: Operation;
      record: ContributorDraft;
    };

type PendingNavigation = EditorState;
