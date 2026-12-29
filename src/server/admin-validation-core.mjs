const projectFields = new Set([
  "id", "name", "visibility", "platform", "description", "tech_stack",
  "keyword", "contributors", "primary_media", "media", "url", "password",
  "license_name", "license_content", "created_at", "completed_at",
  "sort_order", "footer_pin_order",
]);

const changelogFields = new Set([
  "id", "project_id", "title", "version", "release", "description",
  "media", "assets", "contributors", "released_at", "assets_provider",
  "assets_migrated_at",
]);

const contributorFields = new Set(["id", "name", "url"]);

const blogFields = new Set([
  "slug", "title", "excerpt", "content", "tags", "cover_image",
  "status", "featured", "published_at",
]);

function controlChars(value) {
  return /[\u0000-\u001f\u007f]/.test(value);
}

function isUuid(value) {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isTimestamp(value) {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    Number.isFinite(Date.parse(value));
}

export function isSafeWebUrl(value, allowLocalPath = false, httpsOnly = false) {
  if (typeof value !== "string" || value.length > 2048 || /[\u0000-\u0020\u007f]/.test(value)) {
    return false;
  }
  if (allowLocalPath && value.startsWith("/")) {
    if (value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value)) {
      return false;
    }
    const path = value.split(/[?#]/, 1)[0];
    return path.split("/").every((segment) => {
      if (!segment || segment === "." || segment === "..") return segment === "";
      try {
        const decoded = decodeURIComponent(segment);
        return decoded !== "." && decoded !== ".." && !decoded.includes("/") && !decoded.includes("\\");
      } catch {
        return false;
      }
    });
  }
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || (!httpsOnly && url.protocol === "http:")) &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

function isStringArray(value, maxItems, maxLength) {
  return Array.isArray(value) &&
    value.length <= maxItems &&
    value.every((item) =>
      typeof item === "string" &&
      item.trim().length <= maxLength &&
      !controlChars(item),
    );
}

function isLocalizedText(value, maxLength = 150_000) {
  return Boolean(value) &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => key === "en" || key === "zh") &&
    typeof value.en === "string" &&
    typeof value.zh === "string" &&
    value.en.length <= maxLength &&
    value.zh.length <= maxLength;
}

function normalizeLicense(record) {
  const normalized = { ...record };
  delete normalized.license_file_name;
  delete normalized.license_url;
  const name = normalized.license_name;
  const content = normalized.license_content;
  if (typeof name === "string") {
    normalized.license_name = name.trim();
  } else if (name === null || name === undefined || name === "") {
    normalized.license_name = null;
  } else {
    throw new Error("License name must be a string or null.");
  }
  if (typeof content === "string") {
    normalized.license_content = content;
  } else if (content === null || content === undefined) {
    normalized.license_content = null;
  } else {
    throw new Error("License content must be a string or null.");
  }
  if (
    normalized.license_name === null ||
    typeof normalized.license_content !== "string" ||
    normalized.license_content.length === 0
  ) {
    normalized.license_name = null;
    normalized.license_content = null;
  }
  return normalized;
}

export function validateProjectRecord(input, operation = "update") {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Project record must be an object.");
  }
  const record = normalizeLicense(input);
  const unexpected = Object.keys(record).find((key) => !projectFields.has(key));
  if (unexpected) throw new Error(`Unknown project field: ${unexpected}.`);
  if ("id" in record && record.id !== undefined && !isUuid(record.id)) {
    throw new Error("Project id must be a valid UUID.");
  }
  if (operation === "insert" && (typeof record.name !== "string" || !record.name.trim())) {
    throw new Error("Project name is required.");
  }
  if ("name" in record &&
    (typeof record.name !== "string" ||
      !record.name.trim() ||
      record.name.length > 160 ||
      controlChars(record.name))) {
    throw new Error("Project name must be a non-empty string up to 160 characters.");
  }
  if ("visibility" in record &&
    record.visibility !== null &&
    !["public", "private"].includes(record.visibility)) {
    throw new Error("Project visibility must be public, private, or null.");
  }
  if ("platform" in record &&
    record.platform !== null &&
    !(
      typeof record.platform === "string" &&
      ["web", "mobile application", "desktop application", "cli", "other"].includes(record.platform)
    ) &&
    !(
      Array.isArray(record.platform) &&
      record.platform.length <= 5 &&
      record.platform.every((item) =>
        typeof item === "string" &&
        ["web", "mobile application", "desktop application", "cli", "other"].includes(item),
      )
    )) {
    throw new Error("Project platform is invalid.");
  }
  if ("description" in record &&
    record.description !== null &&
    !isLocalizedText(record.description)) {
    throw new Error("Project description must contain English and Chinese strings.");
  }
  if ("tech_stack" in record &&
    record.tech_stack !== null &&
    !isStringArray(record.tech_stack, 50, 100)) {
    throw new Error("Tech stack must be an array of strings.");
  }
  if ("keyword" in record &&
    record.keyword !== null &&
    !isStringArray(record.keyword, 50, 100)) {
    throw new Error("Keyword must be an array of strings.");
  }
  if ("primary_media" in record &&
    record.primary_media !== null &&
    !isSafeWebUrl(record.primary_media, true, true)) {
    throw new Error("Project primary media must be a safe HTTPS URL or local path.");
  }
  if ("media" in record &&
    record.media !== null &&
    (!Array.isArray(record.media) ||
      record.media.length > 100 ||
      !record.media.every((item) => isSafeWebUrl(item, true, true)))) {
    throw new Error("Project media must contain only safe URLs or local paths.");
  }
  if ("url" in record &&
    record.url !== null &&
    !isSafeWebUrl(record.url, false, false)) {
    throw new Error("Project URL must be a valid HTTP or HTTPS URL.");
  }
  if ("license_name" in record &&
    record.license_name !== null &&
    (typeof record.license_name !== "string" ||
      !record.license_name.trim() ||
      record.license_name.length > 160 ||
      controlChars(record.license_name))) {
    throw new Error("License name must be a string up to 160 characters.");
  }
  if ("license_content" in record &&
    record.license_content !== null &&
    (typeof record.license_content !== "string" ||
      record.license_content.length > 500_000 ||
      record.license_content.includes("\u0000"))) {
    throw new Error("License content must be text up to 500000 characters without null bytes.");
  }
  if ("password" in record &&
    record.password !== null &&
    typeof record.password !== "string") {
    throw new Error("Project password must be a string or null.");
  }
  if ("created_at" in record &&
    record.created_at !== null &&
    record.created_at !== undefined &&
    !isTimestamp(record.created_at)) {
    throw new Error("Project created_at must be a valid timestamp.");
  }
  if ("completed_at" in record &&
    record.completed_at !== null &&
    record.completed_at !== undefined &&
    !isTimestamp(record.completed_at)) {
    throw new Error("Project completed_at must be a valid timestamp.");
  }
  if ("sort_order" in record &&
    (typeof record.sort_order !== "number" ||
      !Number.isSafeInteger(record.sort_order) ||
      Math.abs(record.sort_order) > 1_000_000)) {
    throw new Error("Project sort_order must be a safe integer.");
  }
  if ("footer_pin_order" in record &&
    record.footer_pin_order !== null &&
    (!Number.isInteger(record.footer_pin_order) ||
      record.footer_pin_order < 1 ||
      record.footer_pin_order > 5)) {
    throw new Error("Footer pin order must be null or an integer from 1 to 5.");
  }
  if ("contributors" in record &&
    (!Array.isArray(record.contributors) ||
      record.contributors.length > 100 ||
      !record.contributors.every((item) => typeof item === "string" && isUuid(item)))) {
    throw new Error("Project contributors must be an array of contributor UUIDs.");
  }
  return record;
}

export function validateContributorRecord(input, operation = "update") {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Contributor record must be an object.");
  }
  const unexpected = Object.keys(input).find((key) => !contributorFields.has(key));
  if (unexpected) throw new Error(`Unknown contributor field: ${unexpected}.`);
  if ("id" in input && input.id !== undefined && !isUuid(input.id)) {
    throw new Error("Contributor id must be a valid UUID.");
  }
  if (operation === "insert" && (typeof input.name !== "string" || !input.name.trim())) {
    throw new Error("Contributor name is required.");
  }
  if ("name" in input &&
    (typeof input.name !== "string" ||
      !input.name.trim() ||
      input.name.length > 160 ||
      controlChars(input.name))) {
    throw new Error("Contributor name must be a non-empty string up to 160 characters.");
  }
  if ("url" in input &&
    input.url !== null &&
    (typeof input.url !== "string" ||
      !isSafeWebUrl(input.url, false, false))) {
    throw new Error("Contributor URL must be a valid HTTP or HTTPS URL.");
  }
  return input;
}

export function validateChangelogRecord(input, operation = "update") {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Changelog record must be an object.");
  }
  const unexpected = Object.keys(input).find((key) => !changelogFields.has(key));
  if (unexpected) throw new Error(`Unknown changelog field: ${unexpected}.`);
  if ("id" in input && input.id !== undefined && !isUuid(input.id)) {
    throw new Error("Changelog id must be a valid UUID.");
  }
  if ("project_id" in input && input.project_id !== null && !isUuid(input.project_id)) {
    throw new Error("Changelog project_id must be a valid UUID.");
  }
  if (operation === "insert" && (typeof input.project_id !== "string" || !isUuid(input.project_id))) {
    throw new Error("Changelog project_id is required.");
  }
  if ("title" in input &&
    (typeof input.title !== "string" || !input.title.trim() || input.title.length > 250 || controlChars(input.title))) {
    throw new Error("Changelog title must be a non-empty string up to 250 characters.");
  }
  if ("version" in input &&
    (typeof input.version !== "string" ||
      !input.version.trim() ||
      input.version.length > 80 ||
      /[\/\\\u0000-\u001f\u007f]/.test(input.version))) {
    throw new Error("Changelog version must be a non-empty safe string up to 80 characters.");
  }
  if ("release" in input &&
    !["latest", "pre-release", "none"].includes(input.release)) {
    throw new Error("Changelog release must be latest, pre-release, or none.");
  }
  if ("description" in input &&
    input.description !== null &&
    !isLocalizedText(input.description, 150_000)) {
    throw new Error("Changelog description must contain English and Chinese strings.");
  }
  if ("media" in input &&
    input.media !== null &&
    (!Array.isArray(input.media) ||
      input.media.length > 100 ||
      !input.media.every((item) => isSafeWebUrl(item, true, true)))) {
    throw new Error("Changelog media must contain only safe URLs or local paths.");
  }
  if ("assets" in input &&
    input.assets !== null &&
    (!Array.isArray(input.assets) ||
      input.assets.length > 100 ||
      !input.assets.every((asset) => {
        if (!asset || typeof asset !== "object" || Array.isArray(asset)) return false;
        const keys = Object.keys(asset);
        if (keys.some((key) => !["name", "url", "size", "contentType", "provider", "objectKey"].includes(key))) return false;
        return typeof asset.name === "string" &&
          asset.name.trim().length > 0 &&
          asset.name.length <= 255 &&
          !/[\/\\\u0000-\u001f\u007f]/.test(asset.name) &&
          isSafeWebUrl(asset.url, false, true) &&
          (asset.size === undefined || asset.size === null ||
            (Number.isSafeInteger(asset.size) && asset.size >= 0)) &&
          (asset.contentType === undefined || asset.contentType === null ||
            typeof asset.contentType === "string" &&
              /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(asset.contentType)) &&
          (asset.provider === undefined || asset.provider === null ||
            ["b2", "supabase", "supabase-b"].includes(asset.provider)) &&
          (asset.objectKey === undefined || asset.objectKey === null ||
            (typeof asset.objectKey === "string" &&
              asset.objectKey.length > 0 &&
              asset.objectKey.length <= 1024 &&
              !asset.objectKey.startsWith("/") &&
              !asset.objectKey.includes("..") &&
              !asset.objectKey.includes("\\")));
      }))) {
    throw new Error("Changelog assets are invalid.");
  }
  if ("contributors" in input &&
    (!Array.isArray(input.contributors) ||
      input.contributors.length > 100 ||
      !input.contributors.every((item) => typeof item === "string" && isUuid(item)))) {
    throw new Error("Changelog contributors must be an array of contributor UUIDs.");
  }
  if ("released_at" in input &&
    input.released_at !== null &&
    !isTimestamp(input.released_at)) {
    throw new Error("Changelog released_at must be a valid timestamp.");
  }
  if ("assets_provider" in input &&
    input.assets_provider !== null &&
    typeof input.assets_provider !== "string") {
    throw new Error("Changelog assets_provider must be a string or null.");
  }
  if ("assets_migrated_at" in input &&
    input.assets_migrated_at !== null &&
    !isTimestamp(input.assets_migrated_at)) {
    throw new Error("Changelog assets_migrated_at must be a valid timestamp.");
  }
  return input;
}

export function validateBlogRecord(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Blog record must be an object.");
  }
  const unexpected = Object.keys(input).find((key) => !blogFields.has(key));
  if (unexpected) throw new Error(`Unknown blog field: ${unexpected}.`);
  for (const key of ["title", "excerpt", "content"]) {
    if (key in input && (
      !input[key] ||
      typeof input[key] !== "object" ||
      Array.isArray(input[key]) ||
      typeof input[key].en !== "string" ||
      typeof input[key].zh !== "string"
    )) {
      throw new Error(`Blog ${key} must contain English and Chinese strings.`);
    }
  }
  if (typeof input.title?.en === "string" &&
    (input.title.en.length > 500 || input.title.zh.length > 500)) {
    throw new Error("Blog title must not exceed 500 characters per language.");
  }
  if (typeof input.excerpt?.en === "string" &&
    (input.excerpt.en.length > 5000 || input.excerpt.zh.length > 5000)) {
    throw new Error("Blog excerpt must not exceed 5000 characters per language.");
  }
  if ("slug" in input &&
    (typeof input.slug !== "string" ||
      input.slug.length > 120 ||
      (input.slug.trim() !== "" &&
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input.slug)))) {
    throw new Error("Blog slug must be lowercase and URL-safe.");
  }
  if ("tags" in input &&
    (!Array.isArray(input.tags) ||
      input.tags.length > 30 ||
      !input.tags.every((tag) =>
        typeof tag === "string" &&
        tag.trim().length <= 50 &&
        !controlChars(tag),
      ))) {
    throw new Error("Blog tags must be an array of safe strings.");
  }
  if ("cover_image" in input &&
    input.cover_image !== null &&
    input.cover_image !== "" &&
    (!isSafeWebUrl(input.cover_image, true, false))) {
    throw new Error("Blog cover_image must be a safe HTTPS URL or local path.");
  }
  if ("status" in input && !["draft", "published"].includes(input.status)) {
    throw new Error("Blog status must be draft or published.");
  }
  if ("featured" in input && typeof input.featured !== "boolean") {
    throw new Error("Blog featured must be a boolean.");
  }
  if ("published_at" in input &&
    input.published_at !== null &&
    input.published_at !== undefined &&
    !isTimestamp(input.published_at)) {
    throw new Error("Blog published_at must be a valid timestamp or null.");
  }
  return input;
}

export function validateStorageUpload({
  target,
  fileName,
  size,
  contentType,
  key,
}) {
  if (target !== "media" && target !== "release") {
    throw new Error("Storage target must be media or release.");
  }
  if (typeof fileName !== "string" ||
    fileName.length > (target === "release" ? 200 : 255) ||
    fileName.trim() !== fileName ||
    fileName.includes("..") ||
    fileName.includes("/") ||
    fileName.includes("\\") ||
    controlChars(fileName) ||
    !/^[A-Za-z0-9._-]+$/.test(fileName)) {
    throw new Error("Storage file name is invalid.");
  }
  if (!Number.isSafeInteger(size) ||
    size < 1 ||
    size > (target === "release" ? 5_000_000_000 : 500_000_000)) {
    throw new Error(
      target === "release"
        ? "Release file exceeds the 5 GB limit."
        : "Media file exceeds the 500 MB limit.",
    );
  }
  const releaseTypes = new Set([
    "application/zip",
    "application/gzip",
    "application/x-gzip",
    "application/x-tar",
    "application/x-compressed-tar",
    "application/json",
    "application/x-msdownload",
    "application/octet-stream",
    "application/vnd.debian.binary-package",
    "text/plain",
  ]);
  const mediaTypes = new Set([
    "image/avif", "image/gif", "image/jpeg", "image/png", "image/webp",
    "video/x-m4v", "video/quicktime", "video/mp4", "video/webm",
  ]);
  if (target === "release" && !releaseTypes.has(contentType)) {
    throw new Error("Release content type is not allowed.");
  }
  if (target === "media" && !mediaTypes.has(contentType)) {
    throw new Error("Media content type is not allowed.");
  }
  if (typeof key === "string") {
    if (
      key.startsWith("/") ||
      key.includes("..") ||
      key.includes("\\") ||
      controlChars(key)
    ) {
      throw new Error("Storage key is unsafe.");
    }
    const prefix = target === "release" ? "release/" : "admin/";
    if (!key.startsWith(prefix)) {
      throw new Error(`Storage key must be inside ${prefix}.`);
    }
  }
  return true;
}
