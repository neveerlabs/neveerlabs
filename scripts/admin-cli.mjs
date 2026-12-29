#!/usr/bin/env node

import { createClient } from "@supabase/supabase-js";
import { readFile, stat } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { extname, basename } from "node:path";
import {
  enqueueCleanup,
  listPendingCleanups,
  processPendingCleanups,
  skipCleanup,
  tryCleanupNow,
} from "../src/server/storage-cleanup-core.mjs";
import { hashProjectPassword } from "../src/server/project-password-core.mjs";
import {
  validateProjectRecord,
  validateChangelogRecord,
  validateContributorRecord,
  validateBlogRecord,
  validateStorageUpload,
} from "../src/server/admin-validation-core.mjs";

const samplePosts = [
  {
    slug: "building-small-reliable-apis",
    title: {
      en: "Building Small, Reliable APIs",
      zh: "构建小而可靠的 API",
    },
    excerpt: {
      en: "A few practical habits for server endpoints that stay predictable as a product grows.",
      zh: "一些实用习惯，让服务端接口在产品成长时依然清晰、可靠。",
    },
    content: {
      en: `## Start with a clear contract

An API is easier to maintain when each endpoint has one obvious job. Keep request and response shapes explicit, validate input at the boundary, and return errors that tell the caller what went wrong.

## Make failure visible

Avoid success-shaped fallbacks. If a database request fails, log the cause on the server and return a clear error response. This keeps operational problems from looking like valid empty data.

## Keep side effects narrow

Separate reads from writes, make writes target a specific record, and use transactions when several database changes must succeed together. Small boundaries make later changes safer.`,
      zh: `## 从清晰的契约开始

当每个接口只负责一件明确的事，API 就更容易维护。明确请求与响应结构，在入口处验证输入，并让错误信息说明问题所在。

## 让失败清晰可见

避免把失败伪装成成功的默认结果。数据库请求失败时，应在服务端记录原因并返回明确错误，避免运维问题看起来像有效的空数据。

## 限制副作用范围

将读取与写入分开，让写操作明确指向目标记录；多个数据库变更必须同时成功时则使用事务。边界越小，后续修改越安全。`,
    },
    tags: ["software engineering", "backend", "reliability"],
    cover_image: "/images/blog/reliable-apis.svg",
    status: "published",
    featured: true,
    published_at: new Date().toISOString(),
  },
  {
    slug: "engineering-bilingual-interfaces",
    title: {
      en: "Engineering Bilingual Interfaces",
      zh: "双语界面的工程实践",
    },
    excerpt: {
      en: "Localization works best when content, routing, and fallback behavior are treated as part of the product model.",
      zh: "把内容、路由与回退行为都纳入产品模型，才能更好地实现本地化。",
    },
    content: {
      en: `A bilingual interface is more than a translated label. Content needs a predictable shape, language-aware routes, and a clear rule for missing translations.

For structured content, keeping each language side by side makes gaps visible during editing. On the public page, prefer the selected language and fall back consistently instead of rendering an empty heading or excerpt.

Treat language as route state too. A link from an English article should stay on that article when switching to Chinese, while list and detail pages should remain distinct destinations.`,
      zh: `双语界面不只是翻译几个标签。内容需要稳定的数据结构、带语言信息的路由，以及明确的缺失翻译处理规则。

对于结构化内容，在编辑界面并列管理不同语言，能让翻译缺口一目了然。公开页面应优先显示当前语言，并采用一致的回退规则，避免标题或摘要意外留空。

语言也应当视为路由状态。从英文文章切换到中文时，仍应停留在同一篇文章；列表页和详情页也应各自保持独立地址。`,
    },
    tags: ["localization", "frontend", "product"],
    cover_image: "/images/blog/bilingual-interfaces.svg",
    status: "published",
    featured: false,
    published_at: new Date().toISOString(),
  },
  {
    slug: "boring-deploys-are-good-deploys",
    title: {
      en: "Boring Deploys Are Good Deploys",
      zh: "平稳的部署才是好部署",
    },
    excerpt: {
      en: "Repeatable migrations, narrow permissions, and observable failures reduce surprises in production.",
      zh: "可重复的迁移、最小化权限与可观察的失败，能减少生产环境中的意外。",
    },
    content: {
      en: `Reliable releases come from making the ordinary path easy to repeat. Keep schema changes in ordered migrations, test the application build, and make deployment configuration explicit.

Use the least privilege needed for each operation. Public reads should expose only published content, while write access stays behind a server-side boundary with trusted credentials.

Finally, verify the behavior that matters: routes return the expected status, database errors are visible in logs, and a rollback or follow-up migration has a clear path.`,
      zh: `可靠发布来自让日常流程可以重复执行。按顺序保存数据库迁移、验证应用构建，并明确部署配置。

每种操作只授予所需的最低权限。公开读取只应暴露已发布内容，写入权限则留在使用可信凭据的服务端边界之后。

最后，验证真正重要的行为：路由返回预期状态、数据库错误能在日志中定位，并且回滚或后续迁移都有清晰路径。`,
    },
    tags: ["deployment", "database", "reliability"],
    cover_image: "/images/blog/reliable-deploys.svg",
    status: "published",
    featured: false,
    published_at: new Date().toISOString(),
  },
];

const usage = `Usage:
  npm run admin:cli -- <projects|changelogs|contributors|blog|storage|status|commit> ...
  npm run admin:cli -- blog seed-samples

Examples:
  npm run admin:cli -- projects list --limit 20
  npm run admin:cli -- projects get --id <uuid>
  npm run admin:cli -- projects create --data '{"name":"New project","visibility":"private"}'
  npm run admin:cli -- projects update --id <uuid> --data '{"visibility":"public"}'
  npm run admin:cli -- projects delete --id <uuid>
  npm run admin:cli -- blog get --slug building-small-reliable-apis
  npm run admin:cli -- blog create --file ./blog-post.json --published-at "2026-12-10T09:30:00Z"
  npm run admin:cli -- blog update --id <uuid> --published-at "2026-12-10 09:30"
  npm run admin:cli -- blog update --id <uuid> --published-at clear
  npm run admin:cli -- blog delete --id <uuid> --yes
  npm run admin:cli -- changelogs list
  npm run admin:cli -- contributors list
  npm run admin:cli -- storage list --target media --prefix admin
  npm run admin:cli -- storage cleanup-pending --dry-run
  npm run admin:cli -- storage cleanup-pending --yes
  npm run admin:cli -- storage upload --target release --file ./file.zip --dry-run
  npm run admin:cli -- commit --file ./changes.json --dry-run
  npm run admin:cli -- status

Deletes require an interactive confirmation, or --yes in non-interactive use.
Blog list/get output includes published_at as an ISO timestamp or null. Use an ISO timestamp or a local YYYY-MM-DD HH:mm value; clear/empty uses the current time when the post is published.
Seed inserts missing sample slugs and updates only cover_image on existing sample slugs.`;

function parseArguments(values) {
  const [resource, second, ...remaining] = values;
  const action = second && !second.startsWith("--") ? second : undefined;
  const rest = action === undefined ? (second === undefined ? [] : [second, ...remaining]) : remaining;
  const options = {};

  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected argument: ${token}`);
    }

    const separator = token.indexOf("=");
    if (separator > 2) {
      options[token.slice(2, separator)] = token.slice(separator + 1);
      continue;
    }

    const key = token.slice(2);
    const next = rest[index + 1];
    if (next !== undefined && !next.startsWith("--")) {
      options[key] = next;
      index += 1;
    } else {
      options[key] = true;
    }
  }

  return { resource, action, options };
}

function parseObject(value, label) {
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(
      `${label} must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return parsed;
}

async function getData(options) {
  if (options.data !== undefined && options.file !== undefined) {
    throw new Error("Choose either --data or --file, not both.");
  }
  if (typeof options.data === "string") {
    return parseObject(options.data, "--data");
  }
  if (typeof options.file === "string") {
    return parseObject(await readFile(options.file, "utf8"), "--file contents");
  }
  throw new Error("Provide record fields with --data '{...}' or --file path.");
}

function normalizePublishedAt(value) {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new Error("--published-at / published_at must be a timestamp, clear, or empty.");
  }
  const input = value.trim();
  if (!input || /^(?:clear|null)$/i.test(input)) return null;

  const localMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(input);
  let date;
  if (localMatch) {
    date = new Date(input.replace(" ", "T"));
    const expected = localMatch.slice(1, 7).map((part) => Number(part ?? 0));
    if (
      Number.isNaN(date.getTime()) ||
      date.getFullYear() !== expected[0] ||
      date.getMonth() + 1 !== expected[1] ||
      date.getDate() !== expected[2] ||
      date.getHours() !== expected[3] ||
      date.getMinutes() !== expected[4] ||
      date.getSeconds() !== expected[5]
    ) {
      throw new Error("published_at must be a valid ISO timestamp or local date/time.");
    }
  } else if (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(input)
  ) {
    date = new Date(input);
    const datePart = input.slice(0, 10);
    const dateOnly = new Date(`${datePart}T00:00:00.000Z`);
    if (
      Number.isNaN(date.getTime()) ||
      Number.isNaN(dateOnly.getTime()) ||
      dateOnly.toISOString().slice(0, 10) !== datePart
    ) {
      throw new Error("published_at must be a valid ISO timestamp or local date/time.");
    }
  } else {
    throw new Error("published_at must be an ISO timestamp or local YYYY-MM-DD HH:mm value.");
  }
  return date.toISOString();
}

function prepareBlogPublishedAt(values, options, action) {
  if (options["published-at"] !== undefined) {
    if (!["create", "update"].includes(action)) {
      throw new Error("--published-at is only valid for blog create/update.");
    }
    if ("published_at" in values) {
      throw new Error("Set published_at in either --data/--file or --published-at, not both.");
    }
    values.published_at = normalizePublishedAt(options["published-at"]);
  } else if ("published_at" in values) {
    values.published_at = normalizePublishedAt(values.published_at);
  }
}

function printJson(value) {
  console.log(JSON.stringify(value, null, 2));
}

function stripProjectPassword(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const stripped = { ...value };
  const hasPassword = typeof stripped.password === "string" &&
    stripped.password.length > 0;
  const hasLicenseContent = typeof stripped.license_content === "string" &&
    stripped.license_content.length > 0;
  delete stripped.password;
  delete stripped.license_content;
  delete stripped.license_file_name;
  delete stripped.license_url;
  return hasPassword
    ? {
        ...stripped,
        has_password: true,
        password: "********",
        has_license_content: hasLicenseContent,
      }
    : {
        ...stripped,
        has_password: false,
        has_license_content: hasLicenseContent,
      };
}

function isPasswordSentinel(value) {
  return typeof value === "string" &&
    ["********", "••••••••", "••••••••••••", "[set]"].includes(value);
}

function throwMappedCommitError(error) {
  if (
    error &&
    typeof error === "object" &&
    typeof error.message === "string" &&
    error.message.includes("Private projects need a download password")
  ) {
    throw new Error("Private projects need a download password");
  }
  if (error && typeof error === "object" && typeof error.message === "string") {
    const message = error.message;
    if (/license_name|license_content|License/i.test(message)) {
      throw new Error("License data is invalid. Provide a valid license name and text.");
    }
    if (/PGRST202|apply_projects_commit/i.test(message)) {
      throw new Error("Apply-projects commit function is unavailable. Run supabase/commit_manager.sql in Supabase SQL Editor.");
    }
    if (/duplicate|version.*exist|already exists/i.test(message)) {
      throw new Error("A release version is duplicated for this project.");
    }
    if (/platform/i.test(message)) throw new Error("Project platform is invalid.");
    if (/tech_stack/i.test(message)) throw new Error("Tech stack must be an array of strings.");
    if (/keyword/i.test(message)) throw new Error("Keyword must be an array of strings.");
    if (/sort_order/i.test(message)) throw new Error("Project sort order is invalid.");
    if (/footer_pin_order/i.test(message)) throw new Error("Footer pin order is invalid.");
  }
  throw error;
}

function redactProjectPassword(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const redacted = { ...value };
  if ("password" in redacted) redacted.password = "***";
  if ("license_content" in redacted) {
    redacted.license_content =
      typeof redacted.license_content === "string" && redacted.license_content.length > 0
        ? "[redacted]"
        : redacted.license_content;
  }
  return redacted;
}

function normalizeProjectLicense(record) {
  const normalized = { ...record };
  delete normalized.license_file_name;
  delete normalized.license_url;
  const name = normalized.license_name;
  const content = normalized.license_content;
  if (
    typeof name === "string"
      ? name.trim().length > 0
      : false
  ) {
    const trimmedName = name.trim();
    if (trimmedName.length > 160) {
      throw new Error("License name exceeds 160 characters.");
    }
    if (/[\u0000-\u001f\u007f]/.test(trimmedName)) {
      throw new Error("License name cannot contain control characters.");
    }
    normalized.license_name = trimmedName;
  } else if (name === null || name === undefined || name === "") {
    normalized.license_name = null;
  } else {
    throw new Error("License name must be a string or null.");
  }

  if (
    typeof content === "string"
  ) {
    if (content.includes("\u0000")) {
      throw new Error("License content cannot contain null bytes.");
    }
    if (content.length > 500_000) {
      throw new Error("License content exceeds 500000 characters.");
    }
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

async function normalizeProjectPassword(record, operation) {
  const normalized = { ...record };
  const password = normalized.password;
  if (normalized.visibility === "public" || normalized.visibility === null) {
    normalized.password = null;
  } else if (normalized.visibility === "private") {
    if (isPasswordSentinel(password)) {
      if (operation === "insert") {
        throw new Error("A private project requires a download password.");
      }
      delete normalized.password;
    } else if (typeof password === "string" && password.length > 0) {
      normalized.password = await hashProjectPassword(password);
    } else if (password === null) {
      if (operation === "insert") {
        throw new Error("A private project requires a download password.");
      }
      normalized.password = null;
    } else if (operation === "insert") {
      throw new Error("A private project requires a download password.");
    } else {
      delete normalized.password;
    }
  } else if (isPasswordSentinel(password)) {
    if (operation !== "insert") delete normalized.password;
  } else if (typeof password === "string" && password.length > 0) {
    normalized.password = await hashProjectPassword(password);
  } else if (password === null) {
    normalized.password = null;
  } else if (operation !== "insert") {
    delete normalized.password;
  }
  return normalized;
}

async function normalizeProjectChanges(changes) {
  return Promise.all(changes.map(async (change) => {
    if (change.table !== "projects" || change.operation === "delete") return change;
    let record = await normalizeProjectPassword(change.record, change.operation);
    record = normalizeProjectLicense(record);
    record = validateProjectRecord(record, change.operation);
    return { ...change, record };
  }));
}

function createSupabaseClient() {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (
    !rawUrl ||
    !serviceRoleKey ||
    serviceRoleKey.length > 4096 ||
    /\s/.test(serviceRoleKey)
  ) {
    throw new Error("Set valid Supabase server credentials in the environment.");
  }

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("SUPABASE_URL must be a valid HTTPS URL.");
  }

  const localHttpAllowed =
    process.env.NODE_ENV !== "production" &&
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !localHttpAllowed) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    throw new Error("SUPABASE_URL must be a valid HTTPS URL.");
  }

  return createClient(url.origin, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function createSupabaseBClient() {
  const rawUrl = process.env.SUPABASE_B_URL?.trim();
  const key = process.env.SUPABASE_B_SERVICE_ROLE_KEY?.trim();
  if (!rawUrl || !key) throw new Error("Set SUPABASE_B_URL and SUPABASE_B_SERVICE_ROLE_KEY.");
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("SUPABASE_B_URL must be a valid URL.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("SUPABASE_B_URL must be a valid HTTPS URL.");
  }
  return createClient(url.origin, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

function safeName(filename) {
  const base = basename(filename).trim();
  const safe = base.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!safe || safe.includes("..") || safe.length > 200) throw new Error("Invalid filename.");
  return safe;
}

function defaultKey(target, filename) {
  const year = new Date().getUTCFullYear();
  const safe = safeName(filename);
  return `${target === "release" ? "release" : "admin"}/${year}/${randomUUID()}-${safe}`;
}

function contentTypeFromName(filename) {
  const extension = extname(filename).toLowerCase();
  const types = {
    ".zip": "application/zip",
    ".gz": "application/gzip",
    ".tar": "application/x-tar",
    ".json": "application/json",
    ".exe": "application/x-msdownload",
    ".deb": "application/vnd.debian.binary-package",
  };
  return types[extension] ?? "application/octet-stream";
}

async function listStorageRecursive(supabase, bucket, prefix = "") {
  const objects = [];
  async function visit(folder) {
    let offset = 0;
    while (true) {
      const { data, error } = await supabase.storage.from(bucket).list(folder, {
        limit: 1000,
        offset,
        sortBy: { column: "name", order: "asc" },
      });
      if (error) throw error;
      if (!data?.length) break;
      for (const entry of data) {
        const objectPath = folder ? `${folder}/${entry.name}` : entry.name;
        if (entry.id === null && entry.metadata === null) await visit(objectPath);
        else if (entry.id !== null) objects.push({
          path: objectPath,
          size: entry.metadata?.size ?? 0,
          updated_at: entry.updated_at ?? null,
        });
      }
      if (data.length < 1000) break;
      offset += 1000;
    }
  }
  await visit(prefix);
  return objects;
}

function publicUrlForSupabase(url, bucket, objectKey) {
  const encoded = objectKey.split("/").map(encodeURIComponent).join("/");
  return `${url.replace(/\/+$/, "")}/storage/v1/object/public/${encodeURIComponent(bucket)}/${encoded}`;
}

function supabaseMediaObjectKey(coverImage) {
  const rawSupabaseUrl = process.env.SUPABASE_URL?.trim();
  if (typeof coverImage !== "string" || !rawSupabaseUrl) return null;

  try {
    const url = new URL(coverImage);
    const supabaseUrl = new URL(rawSupabaseUrl);
    const prefix = "/storage/v1/object/public/project-media/";
    if (
      url.origin !== supabaseUrl.origin ||
      url.username ||
      url.password ||
      !url.pathname.startsWith(prefix)
    ) {
      return null;
    }

    const encodedKey = url.pathname.slice(prefix.length);
    return encodedKey ? decodeURIComponent(encodedKey) : null;
  } catch {
    return null;
  }
}

async function resolveContributorReferences(supabase, contributors) {
  if (!Array.isArray(contributors)) return contributors;
  const ids = [];
  for (const item of contributors) {
    if (typeof item === "string") {
      ids.push(item);
      continue;
    }
    if (!item || typeof item !== "object" || typeof item.name !== "string" || !item.name.trim()) {
      throw new Error("Contributor objects require name and optional url.");
    }
    const name = item.name.trim();
    const url = item.url ?? null;
    let query = supabase.from("contributors").select("id").ilike("name", name).limit(1);
    if (url === null) query = query.is("url", null);
    else query = query.eq("url", url);
    const { data: existing, error: lookupError } = await query.maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    const { data: inserted, error } = await supabase
      .from("contributors")
      .insert({ name, url })
      .select("id")
      .single();
    if (error) throw error;
    ids.push(inserted.id);
  }
  return ids;
}

async function confirmDelete(resource, id, options) {
  if (options.yes === true) return true;
  if (!stdin.isTTY || !stdout.isTTY) {
    throw new Error("Delete requires an interactive confirmation or the explicit --yes flag.");
  }

  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const answer = await prompt.question(
      `Delete ${resource} row ${id}? This cannot be undone. Type "yes" to continue: `,
    );
    return answer.trim().toLowerCase() === "yes";
  } finally {
    prompt.close();
  }
}

async function seedBlogSamples(supabase) {
  const slugs = samplePosts.map((post) => post.slug);
  const { data: existing, error: lookupError } = await supabase
    .from("blog_posts")
    .select("slug,cover_image")
    .in("slug", slugs);
  if (lookupError) throw lookupError;

  const existingPosts = new Map((existing ?? []).map((post) => [post.slug, post]));
  const inserted = [];
  const updated = [];
  const unchanged = [];
  const skipped = [];

  for (const post of samplePosts) {
    const existingPost = existingPosts.get(post.slug);
    if (existingPost) {
      if (existingPost.cover_image === post.cover_image) {
        unchanged.push(post.slug);
        continue;
      }

      const { data, error } = await supabase
        .from("blog_posts")
        .update({ cover_image: post.cover_image })
        .eq("slug", post.slug)
        .select("slug,cover_image")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error(`Sample post "${post.slug}" disappeared before its image could be updated.`);
      updated.push(data);
      continue;
    }

    const { data, error } = await supabase
      .from("blog_posts")
      .insert(post)
      .select("id,slug")
      .single();
    if (error?.code === "23505") {
      skipped.push(post.slug);
      continue;
    }
    if (error) throw error;
    inserted.push(data);
  }

  printJson({ inserted, updated, unchanged, skipped });
}

async function handleStatus() {
  const supabaseA = createSupabaseClient();
  const supabaseB = createSupabaseBClient();
  const bBucket = process.env.SUPABASE_B_BUCKET?.trim() || "neverlabs-releases";
  const components = {};
  for (const [name, table] of [
    ["projects", "projects"],
    ["changelogs", "project_changelogs"],
    ["blog", "blog_posts"],
    ["contributors", "contributors"],
  ]) {
    const { count, error } = await supabaseA.from(table).select("id", { count: "exact", head: true });
    components[name] = error ? { ok: false, error: "database query failed" } : { ok: true, count: count ?? 0 };
  }
  const media = await supabaseA.storage.from("project-media").list("", { limit: 1 });
  components.mediaBucket = media.error ? { ok: false, error: "bucket check failed" } : { ok: true };
  const release = await supabaseB.storage.from(bBucket).list("", { limit: 1 });
  components.releaseBucket = release.error ? { ok: false, error: "bucket check failed" } : { ok: true };
  const ok = Object.values(components).every((component) => component.ok);
  printJson({ ok, components });
  if (!ok) process.exitCode = 1;
}

async function handleStorage(resource, action, options) {
  if (action === "cleanup-pending") {
    const supabaseA = createSupabaseClient();
    const limit = options.limit === undefined ? 100 : Number(options.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new Error("--limit must be an integer between 1 and 1000.");
    }
    if (options.yes !== true || options["dry-run"] === true) {
      const pending = await listPendingCleanups(supabaseA, { limit });
      printJson({ dryRun: true, pending });
      return;
    }
    const summary = await processPendingCleanups(supabaseA, {
      env: process.env,
      limit,
    });
    const pending = await listPendingCleanups(supabaseA, { limit });
    printJson({ ...summary, pending });
    if (summary.failed > 0) process.exitCode = 1;
    return;
  }

  const target = options.target;
  if (target !== "media" && target !== "release") throw new Error("--target media|release is required.");
  const supabase = target === "media" ? createSupabaseClient() : createSupabaseBClient();
  const bucket = target === "media" ? "project-media" : (process.env.SUPABASE_B_BUCKET?.trim() || "neverlabs-releases");
  if (action === "list") {
    const objects = await listStorageRecursive(supabase, bucket, typeof options.prefix === "string" ? options.prefix.replace(/^\/+|\/+$/g, "") : "");
    const limit = options.limit === undefined ? 1000 : Number(options.limit);
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("--limit must be a positive integer.");
    printJson(objects.slice(0, limit));
    return;
  }
  if (action === "upload") {
    if (typeof options.file !== "string") throw new Error("--file is required.");
    const file = options.file;
    const info = await stat(file);
    const contentType = typeof options["content-type"] === "string"
      ? options["content-type"]
      : contentTypeFromName(typeof options.name === "string" ? options.name : basename(file));
    const name = typeof options.name === "string" ? safeName(options.name) : safeName(basename(file));
    const objectKey = typeof options.key === "string" ? options.key.replace(/^\/+/, "") : defaultKey(target, name);
    validateStorageUpload({
      target,
      fileName: name,
      size: info.size,
      contentType,
      key: objectKey,
    });
    if (options["dry-run"] === true) {
      printJson({ dryRun: true, target, bucket, path: objectKey, name, size: info.size, contentType });
      return;
    }
    const bytes = await readFile(file);
    const { error } = await supabase.storage.from(bucket).upload(objectKey, bytes, {
      contentType,
      upsert: options.overwrite === true,
    });
    if (error) throw error;
    const url = publicUrlForSupabase(
      target === "media" ? process.env.SUPABASE_URL : process.env.SUPABASE_B_URL,
      bucket,
      objectKey,
    );
    printJson(target === "media"
      ? { target, bucket, path: objectKey, url, size: info.size, contentType }
      : { target, bucket, objectKey, url, name, size: info.size, contentType, provider: "supabase-b" });
    return;
  }
  if (action === "delete") {
    if (options["dry-run"] !== true && options.yes !== true) throw new Error("Delete requires --yes.");
    let objectKey = typeof options.path === "string" ? options.path.replace(/^\/+/, "") : null;
    if (!objectKey && typeof options.url === "string") {
      const marker = `/storage/v1/object/public/${encodeURIComponent(bucket)}/`;
      const index = options.url.indexOf(marker);
      const alternate = `/storage/v1/object/public/${bucket}/`;
      const altIndex = options.url.indexOf(alternate);
      const start = index >= 0 ? index + marker.length : altIndex >= 0 ? altIndex + alternate.length : -1;
      if (start >= 0) objectKey = decodeURIComponent(options.url.slice(start).split(/[?#]/, 1)[0]);
    }
    if (!objectKey) throw new Error("Provide --path or --url.");
    if (target === "media") {
      if (options.force !== true) {
        throw new Error("Media delete requires --force and reference verification.");
      }
      const [{ data: projects, error: projectError }, { data: changelogs, error: changelogError }] =
        await Promise.all([
          supabase.from("projects").select("primary_media,media,description"),
          supabase.from("project_changelogs").select("media,description,assets"),
        ]);
      if (projectError) throw projectError;
      if (changelogError) throw changelogError;
      const referenced =
        (projects ?? []).some((row) => JSON.stringify(row).includes(objectKey)) ||
        (changelogs ?? []).some((row) => JSON.stringify(row).includes(objectKey));
      if (referenced) {
        throw new Error("Media file is still referenced by a project or changelog.");
      }
    }
    if (options["dry-run"] === true) {
      printJson({ dryRun: true, target, bucket, path: objectKey });
      return;
    }
    const { error } = await supabase.storage.from(bucket).remove([objectKey]);
    if (error) throw error;
    printJson({ deleted: true, target, bucket, path: objectKey });
    return;
  }
  throw new Error(`Unknown storage action "${action}".`);
}

async function handleChangelogs(action, options) {
  const supabase = createSupabaseClient();
  for (const change of changes) {
    if (
      change.table === "project_changelogs" &&
      change.operation !== "delete" &&
      change.record &&
      typeof change.record === "object"
    ) {
      validateChangelogRecord(change.record, change.operation);
      if (typeof change.record.project_id === "string" &&
        typeof change.record.version === "string") {
        let duplicateQuery = supabase
          .from("project_changelogs")
          .select("id")
          .eq("project_id", change.record.project_id)
          .eq("version", change.record.version.trim());
        const recordId =
          change.operation === "update"
            ? (change.id ?? change.record.id)
            : null;
        if (typeof recordId === "string") {
          duplicateQuery = duplicateQuery.neq("id", recordId);
        }
        const { data: duplicates, error: duplicateError } = await duplicateQuery.limit(1);
        if (duplicateError) throw duplicateError;
        if ((duplicates ?? []).length > 0) {
          throw new Error(
            `Version "${change.record.version.trim()}" already exists in this project.`,
          );
        }
      }
    }
  }
  const aliases = new Set(["changelogs", "releases", "project_changelogs", "release"]);
  if (action === "list") {
    const limit = options.limit === undefined ? 100 : Number(options.limit);
    const { data, error } = await supabase.from("project_changelogs").select("*").order("released_at", { ascending: false }).limit(limit);
    if (error) throw error;
    printJson(data ?? []);
    return;
  }
  if (action === "get") {
    if (!options.id) throw new Error("--id is required.");
    const { data, error } = await supabase.from("project_changelogs").select("*").eq("id", options.id).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Changelog record not found.");
    printJson(data);
    return;
  }
  if (action === "create" || action === "update") {
    const values = await getData(options);
    if (table === "contributors") {
      validateContributorRecord(values, action);
    }
    let oldAssetKeys = [];
    if (action === "update") {
      if (!options.id) throw new Error("--id is required.");
      const { data: current, error } = await supabase.from("project_changelogs").select("*").eq("id", options.id).maybeSingle();
      if (error) throw error;
      if (!current) throw new Error("Changelog record not found.");
      oldAssetKeys = collectB2KeysFromAssets(current.assets);
      Object.assign(current, values);
      values.id = options.id;
      values.project_id = current.project_id;
      values.title = current.title;
      values.version = current.version;
      values.release = current.release;
      values.description = current.description;
      values.media = current.media;
      values.assets = current.assets;
      values.contributors = current.contributors ?? [];
      values.released_at = current.released_at;
    } else {
      if (!options["project-id"] && !values.project_id) throw new Error("--project-id or project_id is required.");
      if (options["project-id"]) values.project_id = options["project-id"];
    }
    if (values.contributors !== undefined) {
      values.contributors = await resolveContributorReferences(supabase, values.contributors);
    }
    validateChangelogRecord(values, action);
    if (typeof values.project_id === "string" && typeof values.version === "string") {
      let duplicateQuery = supabase
        .from("project_changelogs")
        .select("id")
        .eq("project_id", values.project_id)
        .eq("version", values.version.trim());
      if (action === "update" && typeof values.id === "string") {
        duplicateQuery = duplicateQuery.neq("id", values.id);
      }
      const { data: duplicates, error: duplicateError } = await duplicateQuery.limit(1);
      if (duplicateError) throw duplicateError;
      if ((duplicates ?? []).length > 0) {
        throw new Error(`Version "${values.version.trim()}" already exists in this project.`);
      }
    }
    if (options["dry-run"] === true) {
      printJson({ dryRun: true, change: { table: "project_changelogs", operation: action === "create" ? "insert" : "update", record: values } });
      return;
    }
    const newAssetKeys = new Set(collectB2KeysFromAssets(values.assets));
    const removedKeys = action === "update"
      ? oldAssetKeys.filter((key) => !newAssetKeys.has(key))
      : [];
    const cleanupRequests = releaseCleanupRequests(removedKeys, "asset_remove");
    const newlyQueued = await enqueueCliCleanupRequests(supabase, cleanupRequests);
    const { data, error } = await supabase.rpc("apply_projects_commit", {
      p_changes: [{ table: "project_changelogs", operation: action === "create" ? "insert" : "update", record: values }],
    });
    if (error) {
      await cancelCliCleanupRequests(supabase, newlyQueued);
      throw error;
    }
    if (action === "update") {
      const cleanup = await runCliCleanupRequests(supabase, cleanupRequests);
      printJson({ applied: data, ...cleanup });
      if (cleanup.warnings.length > 0) process.exitCode = 1;
    } else {
      printJson(data);
    }
    return;
  }
  if (action === "delete") {
    if (!options.id) throw new Error("--id is required.");
    if (options["dry-run"] !== true && options.yes !== true) throw new Error("Delete requires --yes.");
    const { data: changelog, error: readError } = await supabase
      .from("project_changelogs").select("assets").eq("id", options.id).maybeSingle();
    if (readError) throw readError;
    if (!changelog) throw new Error("Changelog record not found.");
    const keys = collectB2KeysFromAssets(changelog.assets);
    if (options["dry-run"] === true) {
      printJson({ dryRun: true, change: { table: "project_changelogs", operation: "delete", id: options.id }, cleanupKeys: keys });
      return;
    }
    const cleanupRequests = releaseCleanupRequests(keys, "changelog_delete");
    const newlyQueued = await enqueueCliCleanupRequests(supabase, cleanupRequests);
    const { data, error } = await supabase.rpc("apply_projects_commit", {
      p_changes: [{ table: "project_changelogs", operation: "delete", id: options.id }],
    });
    if (error) {
      await cancelCliCleanupRequests(supabase, newlyQueued);
      throw error;
    }
    const cleanup = await runCliCleanupRequests(supabase, cleanupRequests);
    printJson({ applied: data, ...cleanup });
    if (cleanup.warnings.length > 0) process.exitCode = 1;
    return;
  }
  if (action === "add-asset") {
    if (!options.id || !options.file) throw new Error("--id and --file are required.");
    const { data: changelog, error: readError } = await supabase
      .from("project_changelogs").select("*").eq("id", options.id).maybeSingle();
    if (readError) throw readError;
    if (!changelog) throw new Error("Changelog record not found.");
    const file = options.file;
    const info = await stat(file);
    const name = typeof options.name === "string" ? safeName(options.name) : safeName(basename(file));
    const contentType = typeof options["content-type"] === "string"
      ? options["content-type"]
      : contentTypeFromName(name);
    const objectKey = defaultKey("release", name);
    validateStorageUpload({
      target: "release",
      fileName: name,
      size: info.size,
      contentType,
      key: objectKey,
    });
    if (options["dry-run"] === true) {
      printJson({ dryRun: true, changelogId: options.id, objectKey, name, size: info.size, contentType });
      return;
    }
    const supabaseB = createSupabaseBClient();
    const bBucket = process.env.SUPABASE_B_BUCKET?.trim() || "neverlabs-releases";
    const { error: uploadError } = await supabaseB.storage.from(bBucket).upload(objectKey, await readFile(file), {
      contentType,
      upsert: false,
    });
    if (uploadError) throw uploadError;
    const url = publicUrlForSupabase(process.env.SUPABASE_B_URL, bBucket, objectKey);
    const assets = [...(changelog.assets ?? []), {
      name, url, size: info.size, contentType, provider: "supabase-b", objectKey,
    }];
    const record = { ...changelog, assets };
    const { data, error } = await supabase.rpc("apply_projects_commit", {
      p_changes: [{ table: "project_changelogs", operation: "update", record }],
    });
    if (error) {
      await supabaseB.storage.from(bBucket).remove([objectKey]);
      throw error;
    }
    printJson({ applied: data, asset: { name, url, size: info.size, contentType, provider: "supabase-b", objectKey } });
    return;
  }
  if (action === "remove-asset") {
    if (!options.id) throw new Error("--id is required.");
    if (options["dry-run"] !== true && options.yes !== true) throw new Error("Remove asset requires --yes.");
    const { data: changelog, error: readError } = await supabase
      .from("project_changelogs").select("*").eq("id", options.id).maybeSingle();
    if (readError) throw readError;
    if (!changelog) throw new Error("Changelog record not found.");
    const assets = Array.isArray(changelog.assets) ? changelog.assets : [];
    const removed = assets.filter((asset) =>
      (typeof options["object-key"] === "string" && asset.objectKey === options["object-key"]) ||
      (typeof options.url === "string" && asset.url === options.url) ||
      (typeof options.name === "string" && asset.name === options.name),
    );
    if (removed.length === 0) throw new Error("No matching asset found.");
    if (options["dry-run"] === true) {
      printJson({ dryRun: true, changelogId: options.id, removed });
      return;
    }
    const remaining = assets.filter((asset) => !removed.includes(asset));
    const keys = removed.map((asset) => asset.objectKey).filter(Boolean);
    const cleanupRequests = releaseCleanupRequests(keys, "asset_remove");
    const newlyQueued = await enqueueCliCleanupRequests(supabase, cleanupRequests);
    const { data, error } = await supabase.rpc("apply_projects_commit", {
      p_changes: [{ table: "project_changelogs", operation: "update", record: { ...changelog, assets: remaining } }],
    });
    if (error) {
      await cancelCliCleanupRequests(supabase, newlyQueued);
      throw error;
    }
    const cleanup = await runCliCleanupRequests(supabase, cleanupRequests);
    printJson({ applied: data, ...cleanup });
    if (cleanup.warnings.length > 0) process.exitCode = 1;
    return;
  }
  throw new Error(`Unknown changelog action "${action}".`);
}

async function handleContributors(action, options) {
  const supabase = createSupabaseClient();
  if (action === "list") {
    const { data, error } = await supabase.from("contributors").select("*").order("name").limit(options.limit ? Number(options.limit) : 100);
    if (error) throw error;
    printJson(data ?? []);
    return;
  }
  if (action === "get") {
    if (!options.id) throw new Error("--id is required.");
    const { data, error } = await supabase.from("contributors").select("*").eq("id", options.id).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Contributor record not found.");
    printJson(data);
    return;
  }
  if (action === "create" || action === "update") {
    const values = await getData(options);
    if (action === "update") {
      if (!options.id) throw new Error("--id is required.");
      const { data: current, error } = await supabase
        .from("contributors").select("*").eq("id", options.id).maybeSingle();
      if (error) throw error;
      if (!current) throw new Error("Contributor record not found.");
      values.id = options.id;
      values.name = values.name ?? current.name;
      values.url = values.url === undefined ? current.url : values.url;
    }
    if (options["dry-run"] === true) {
      printJson({ dryRun: true, change: { table: "contributors", operation: action === "create" ? "insert" : "update", record: values } });
      return;
    }
    const { data, error } = await supabase.rpc("apply_projects_commit", {
      p_changes: [{ table: "contributors", operation: action === "create" ? "insert" : "update", record: values }],
    });
    if (error) throw error;
    printJson(data);
    return;
  }
  if (action === "delete") {
    if (!options.id) throw new Error("--id is required.");
    if (options["dry-run"] !== true && options.yes !== true) throw new Error("Delete requires --yes.");
    if (options["dry-run"] === true) {
      printJson({ dryRun: true, change: { table: "contributors", operation: "delete", id: options.id } });
      return;
    }
    const { data, error } = await supabase.rpc("apply_projects_commit", {
      p_changes: [{ table: "contributors", operation: "delete", id: options.id }],
    });
    if (error) throw error;
    printJson(data);
    return;
  }
  throw new Error(`Unknown contributors action "${action}".`);
}

async function handleCommit(options) {
  let changes;
  if (options.data !== undefined) changes = JSON.parse(options.data);
  else if (options.file !== undefined) {
    const source = options.file === "-" ? await new Promise((resolve, reject) => {
      let input = "";
      stdin.setEncoding("utf8");
      stdin.on("data", (chunk) => { input += chunk; });
      stdin.on("end", () => resolve(input));
      stdin.on("error", reject);
    }) : await readFile(options.file, "utf8");
    changes = JSON.parse(source);
  } else throw new Error("Provide --file or --data.");
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > 500) {
    throw new Error("Commit data must contain 1-500 changes.");
  }
  for (const change of changes) {
    if (!change || typeof change !== "object" || !["projects", "project_changelogs", "contributors"].includes(change.table) ||
      !["insert", "update", "delete"].includes(change.operation)) {
      throw new Error("Invalid commit change.");
    }
    if (change.operation === "update" && typeof change.id === "string" && change.record && typeof change.record === "object") {
      change.record.id = change.id;
    }
    if (change.operation !== "delete" && change.record && typeof change.record === "object") {
      if (change.table === "project_changelogs") {
        validateChangelogRecord(change.record, change.operation);
      } else if (change.table === "contributors") {
        validateContributorRecord(change.record, change.operation);
      }
    }
  }
  changes = await normalizeProjectChanges(changes);
  if (options["dry-run"] === true) {
    printJson({
      dryRun: true,
      changes: changes.map((change) =>
        change.table === "projects"
          ? { ...change, record: redactProjectPassword(change.record) }
          : change,
      ),
      summary: { count: changes.length },
    });
    return;
  }
  const supabase = createSupabaseClient();
  for (const change of changes) {
    if (
      change.table === "project_changelogs" &&
      change.operation !== "delete" &&
      change.record &&
      typeof change.record === "object"
    ) {
      validateChangelogRecord(change.record, change.operation);
      if (typeof change.record.project_id === "string" &&
        typeof change.record.version === "string") {
        let duplicateQuery = supabase
          .from("project_changelogs")
          .select("id")
          .eq("project_id", change.record.project_id)
          .eq("version", change.record.version.trim());
        const recordId = change.operation === "update"
          ? (change.id ?? change.record.id)
          : null;
        if (typeof recordId === "string") {
          duplicateQuery = duplicateQuery.neq("id", recordId);
        }
        const { data: duplicates, error: duplicateError } = await duplicateQuery.limit(1);
        if (duplicateError) throw duplicateError;
        if ((duplicates ?? []).length > 0) {
          throw new Error(`Version "${change.record.version.trim()}" already exists in this project.`);
        }
      }
    }
  }
  const oldKeys = new Set();
  const retainedKeys = new Set();
  for (const change of changes) {
    if (change.table === "project_changelogs" && change.operation !== "delete" &&
      change.record?.assets && Array.isArray(change.record.assets)) {
      for (const asset of change.record.assets) {
        if (asset.provider === "supabase-b" && typeof asset.objectKey === "string") retainedKeys.add(asset.objectKey);
      }
    }
  }
  const changelogIds = changes
    .filter((change) => change.table === "project_changelogs" && change.operation !== "insert")
    .map((change) => change.id ?? change.record?.id)
    .filter(Boolean);
  if (changelogIds.length > 0) {
    const { data: oldChangelogs, error } = await supabase
      .from("project_changelogs").select("assets").in("id", changelogIds);
    if (error) throw error;
    for (const changelog of oldChangelogs ?? []) {
      for (const asset of Array.isArray(changelog.assets) ? changelog.assets : []) {
        if (asset.provider === "supabase-b" && typeof asset.objectKey === "string") oldKeys.add(asset.objectKey);
      }
    }
  }
  const projectIds = changes
    .filter((change) => change.table === "projects" && change.operation === "delete")
    .map((change) => change.id)
    .filter(Boolean);
  if (projectIds.length > 0) {
    const { data: projectChangelogs, error } = await supabase
      .from("project_changelogs").select("assets").in("project_id", projectIds);
    if (error) throw error;
    for (const changelog of projectChangelogs ?? []) {
      for (const asset of Array.isArray(changelog.assets) ? changelog.assets : []) {
        if (asset.provider === "supabase-b" && typeof asset.objectKey === "string") oldKeys.add(asset.objectKey);
      }
    }
  }
  const removedKeys = [...oldKeys].filter((key) => !retainedKeys.has(key));
  const cleanedStorage = [];
  const queued = [];
  const skippedStorage = [];
  const warnings = [];
  const bucket = process.env.SUPABASE_B_BUCKET?.trim() || "neverlabs-releases";
  const cleanupRequests = removedKeys.map((objectKey) => ({
    target: "release",
    bucket,
    objectKey,
    reason: "asset_remove",
  }));
  const newlyQueued = [];
  try {
    for (const request of cleanupRequests) {
      const result = await enqueueCleanup(supabase, request);
      if (!result.alreadyQueued) newlyQueued.push(request);
    }
  } catch (error) {
    for (const request of newlyQueued) {
      try {
        await skipCleanup(supabase, request, "Cleanup enqueue failed; storage retained.");
      } catch {
        console.error("Could not cancel pending release cleanup; the object was not removed.");
      }
    }
    throwMappedCommitError(error);
  }
  const { data, error } = await supabase.rpc("apply_projects_commit", { p_changes: changes });
  if (error) {
    for (const request of newlyQueued) {
      try {
        await skipCleanup(supabase, request);
      } catch {
        console.error("Could not cancel pending release cleanup; the object was not removed.");
      }
    }
    throwMappedCommitError(error);
  }
  for (const request of cleanupRequests) {
    let result;
    try {
      result = await tryCleanupNow(supabase, request, { env: process.env });
    } catch {
      result = { status: "pending", error: "Storage cleanup deferred." };
    }
    if (result.status === "resolved") {
      cleanedStorage.push({ target: request.target, bucket: request.bucket, objectKey: request.objectKey });
    } else if (result.status === "skipped") {
      skippedStorage.push({ target: request.target, bucket: request.bucket, objectKey: request.objectKey });
      warnings.push({ objectKey: request.objectKey, error: "Object remains referenced." });
    } else {
      queued.push({ target: request.target, bucket: request.bucket, objectKey: request.objectKey });
      warnings.push({ objectKey: request.objectKey, error: result.error });
    }
  }
  printJson({ applied: data, cleanedStorage, queued, skippedStorage, warnings });
  if (warnings.length > 0) process.exitCode = 1;
}

function collectSupabaseBKeysFromAssets(assets) {
  if (!Array.isArray(assets)) return [];
  return [...new Set(assets
    .filter((asset) => asset && typeof asset === "object" &&
      asset.provider === "supabase-b" &&
      typeof asset.objectKey === "string" &&
      asset.objectKey.length > 0)
    .map((asset) => asset.objectKey))];
}

const collectB2KeysFromAssets = collectSupabaseBKeysFromAssets;

function releaseCleanupRequests(keys, reason) {
  const bucket = process.env.SUPABASE_B_BUCKET?.trim() || "neverlabs-releases";
  return [...new Set(keys.filter((key) => typeof key === "string" && key.length > 0))]
    .map((objectKey) => ({ target: "release", bucket, objectKey, reason }));
}

async function enqueueCliCleanupRequests(supabase, requests) {
  const newlyQueued = [];
  try {
    for (const request of requests) {
      const result = await enqueueCleanup(supabase, request);
      if (!result.alreadyQueued) newlyQueued.push(request);
    }
  } catch (error) {
    await cancelCliCleanupRequests(supabase, newlyQueued);
    throw error;
  }
  return newlyQueued;
}

async function cancelCliCleanupRequests(supabase, requests) {
  for (const request of requests) {
    try {
      await skipCleanup(supabase, request);
    } catch {
      console.error("Could not cancel pending storage cleanup; the object was not removed.");
    }
  }
}

async function runCliCleanupRequests(supabase, requests) {
  const cleanedStorage = [];
  const queued = [];
  const skippedStorage = [];
  const warnings = [];
  for (const request of requests) {
    let result;
    try {
      result = await tryCleanupNow(supabase, request, { env: process.env });
    } catch {
      result = { status: "pending", error: "Storage cleanup deferred." };
    }
    if (result.status === "resolved") {
      cleanedStorage.push({ target: request.target, bucket: request.bucket, objectKey: request.objectKey });
    } else if (result.status === "skipped") {
      skippedStorage.push({ target: request.target, bucket: request.bucket, objectKey: request.objectKey });
      warnings.push({ objectKey: request.objectKey, error: "Object remains referenced." });
    } else {
      queued.push({ target: request.target, bucket: request.bucket, objectKey: request.objectKey });
      warnings.push({ objectKey: request.objectKey, error: result.error });
    }
  }
  return { cleanedStorage, queued, skippedStorage, warnings };
}

async function main() {
  if (process.argv.slice(2).some((argument) => argument === "-h" || argument === "--help")) {
    console.log(usage);
    return;
  }
  const { resource, action, options } = parseArguments(process.argv.slice(2));
  if (!resource || resource === "help" || options.help === true) {
    console.log(usage);
    return;
  }

  if (resource === "status" || resource === "doctor") {
    await handleStatus();
    return;
  }
  if (resource === "storage") {
    await handleStorage(resource, action, options);
    return;
  }
  if (resource === "commit") {
    await handleCommit(options);
    return;
  }
  if (["changelogs", "releases", "project_changelogs", "release"].includes(resource)) {
    await handleChangelogs(action, options);
    return;
  }
  if (resource === "contributors") {
    await handleContributors(action, options);
    return;
  }

  const table = resource === "projects"
    ? "projects"
    : resource === "blog" || resource === "blog_posts"
      ? "blog_posts"
      : null;
  if (!table) throw new Error(`Unknown resource "${resource}".\n\n${usage}`);

  if (table === "blog_posts" && action === "seed-samples") {
    const supabase = createSupabaseClient();
    await seedBlogSamples(supabase);
    return;
  }

  if (!["list", "get", "create", "update", "delete"].includes(action)) {
    throw new Error(`Unknown action "${action}".\n\n${usage}`);
  }
  if (
    options["published-at"] !== undefined &&
    (table !== "blog_posts" || !["create", "update"].includes(action))
  ) {
    throw new Error("--published-at is only valid for blog create/update.");
  }

  const supabase = createSupabaseClient();

  if (action === "list") {
    const limit = options.limit === undefined ? 100 : Number(options.limit);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new Error("--limit must be an integer between 1 and 1000.");
    }
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    printJson(table === "projects"
      ? (data ?? []).map(stripProjectPassword)
      : data ?? []);
    return;
  }

  if (action === "get") {
    let query = supabase.from(table).select("*");
    if (table === "blog_posts" && typeof options.slug === "string") {
      query = query.eq("slug", options.slug);
    } else if (typeof options.id === "string") {
      query = query.eq("id", options.id);
    } else {
      throw new Error(table === "blog_posts"
        ? "Provide --id or --slug for blog get."
        : "Provide --id for project get.");
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    if (!data) throw new Error(`${resource} record not found.`);
    printJson(table === "projects" ? stripProjectPassword(data) : data);
    return;
  }

  if (action === "create") {
    const values = await getData(options);
    if ("id" in values) {
      throw new Error("Do not provide id; the database generates it.");
    }
    if (table === "blog_posts") {
      validateBlogRecord(values);
      prepareBlogPublishedAt(values, options, action);
      if (values.status === "published" && values.published_at == null) {
        values.published_at = new Date().toISOString();
      }
    }
    if (table === "projects") {
      if (typeof options["license-file"] === "string") {
        values.license_content = await readFile(options["license-file"], "utf8");
      }
      values = await normalizeProjectPassword(values, "insert");
      values = normalizeProjectLicense(values);
      values = validateProjectRecord(values, "insert");
      if (values.contributors !== undefined) {
        values.contributors = await resolveContributorReferences(supabase, values.contributors);
      }
      if (options["dry-run"] === true) {
        printJson({
          dryRun: true,
          change: {
            table: "projects",
            operation: "insert",
            record: redactProjectPassword(values),
          },
        });
        return;
      }
      const { data, error } = await supabase.rpc("apply_projects_commit", {
        p_changes: [{ table: "projects", operation: "insert", record: values }],
      });
      if (error) throwMappedCommitError(error);
      printJson(data);
      return;
    }
    const { data, error } = await supabase
      .from(table)
      .insert(values)
      .select("*")
      .single();
    if (error) throw error;
    printJson(data);
    return;
  }

  const id = options.id;
  if (typeof id !== "string" || !id.trim()) {
    throw new Error(`Provide --id for ${resource} ${action}.`);
  }

  if (action === "update") {
    const values = options.data !== undefined || options.file !== undefined
      ? await getData(options)
      : table === "blog_posts" && options["published-at"] !== undefined
        ? {}
        : await getData(options);
    if (table === "blog_posts") {
      validateBlogRecord(values);
      prepareBlogPublishedAt(values, options, action);
      if (
        values.status !== "draft" &&
        (values.published_at === undefined || values.published_at === null)
      ) {
        const { data: current, error: currentError } = await supabase
          .from(table)
          .select("status,published_at")
          .eq("id", id)
          .maybeSingle();
        if (currentError) throw currentError;
        if (!current) throw new Error("blog record not found; no row was updated.");
        const status = values.status ?? current.status;
        const publishedAt = values.published_at === undefined
          ? current.published_at
          : values.published_at;
        if (status === "published" && publishedAt === null) {
          values.published_at = new Date().toISOString();
        }
      }
    }
    if (Object.keys(values).length === 0 || "id" in values) {
      throw new Error("Update data must contain fields and must not include id.");
    }
    if (table === "projects") {
      const { data: current, error: currentError } = await supabase
        .from("projects").select("*").eq("id", id).maybeSingle();
      if (currentError) throw currentError;
      if (!current) throw new Error("Project record not found.");
      const { data: assignments, error: assignmentError } = await supabase
        .from("project_contributors").select("contributor_id").eq("project_id", id).order("position");
      if (assignmentError) throw assignmentError;
      const normalizedValues = await normalizeProjectPassword(values, "update");
      if (typeof options["license-file"] === "string") {
        normalizedValues.license_content = await readFile(options["license-file"], "utf8");
      }
      const record = {
        ...current,
        ...normalizedValues,
        contributors: (assignments ?? []).map((item) => item.contributor_id),
      };
      const normalizedRecord = normalizeProjectLicense(record);
      const validatedRecord = validateProjectRecord(normalizedRecord, "update");
      if (values.contributors !== undefined) {
        validatedRecord.contributors = await resolveContributorReferences(supabase, validatedRecord.contributors);
      }
      if (options["dry-run"] === true) {
        printJson({
          dryRun: true,
          change: {
            table: "projects",
            operation: "update",
            record: redactProjectPassword(validatedRecord),
          },
        });
        return;
      }
      const { data, error } = await supabase.rpc("apply_projects_commit", {
        p_changes: [{ table: "projects", operation: "update", record: validatedRecord }],
      });
      if (error) throwMappedCommitError(error);
      printJson(data);
      return;
    }
    const { data, error } = await supabase
      .from(table)
      .update(values)
      .eq("id", id)
      .select("*")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error(`${resource} record not found; no row was updated.`);
    printJson(data);
    return;
  }

  if (options["dry-run"] === true) {
    if (table === "projects") {
      const { data: changelogs, error } = await supabase
        .from("project_changelogs").select("assets").eq("project_id", id);
      if (error) throw error;
      const keys = [...new Set((changelogs ?? []).flatMap((changelog) =>
        collectB2KeysFromAssets(changelog.assets)))];
      printJson({ dryRun: true, change: { table: "projects", operation: "delete", id }, cleanupKeys: keys });
      return;
    }
    if (table === "blog_posts") {
      const { data: post, error } = await supabase
        .from(table).select("cover_image").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!post) throw new Error("blog record not found; no row was deleted.");
      const coverKey = supabaseMediaObjectKey(post.cover_image);
      printJson({
        dryRun: true,
        change: { table, operation: "delete", id },
        cleanupKeys: coverKey ? [coverKey] : [],
      });
      return;
    }
    printJson({ dryRun: true, change: table === "blog_posts"
      ? { table: "blog_posts", operation: "delete", id }
      : { table, operation: "delete", id } });
    return;
  }
  if (await confirmDelete(resource, id, options)) {
    if (table === "projects") {
      if (options["dry-run"] === true) {
        printJson({ dryRun: true, change: { table: "projects", operation: "delete", id } });
        return;
      }
      const { data: changelogs, error: changelogError } = await supabase
        .from("project_changelogs").select("assets").eq("project_id", id);
      if (changelogError) throw changelogError;
      const keys = [...new Set((changelogs ?? []).flatMap((changelog) =>
        collectB2KeysFromAssets(changelog.assets)))];
      const cleanupRequests = releaseCleanupRequests(keys, "project_delete");
      const newlyQueued = await enqueueCliCleanupRequests(supabase, cleanupRequests);
      const { data, error } = await supabase.rpc("apply_projects_commit", {
        p_changes: [{ table: "projects", operation: "delete", id }],
      });
      if (error) {
        await cancelCliCleanupRequests(supabase, newlyQueued);
        throw error;
      }
      const cleanup = await runCliCleanupRequests(supabase, cleanupRequests);
      printJson({ applied: data, deleted: id, ...cleanup });
      if (cleanup.warnings.length > 0) process.exitCode = 1;
      return;
    }
    if (table === "blog_posts") {
      const { data: post, error: readError } = await supabase
        .from(table).select("cover_image").eq("id", id).maybeSingle();
      if (readError) throw readError;
      if (!post) throw new Error("blog record not found; no row was deleted.");

      const coverKey = supabaseMediaObjectKey(post.cover_image);
      const cleanupRequest = coverKey
        ? { target: "media", bucket: "project-media", objectKey: coverKey, reason: "blog_delete" }
        : null;
      if (cleanupRequest) await enqueueCleanup(supabase, cleanupRequest);
      const { data, error } = await supabase
        .from(table)
        .delete()
        .eq("id", id)
        .select("id")
        .maybeSingle();
      if (error || !data) {
        if (cleanupRequest) {
          try {
            await skipCleanup(supabase, cleanupRequest);
          } catch {
            console.error("Could not cancel pending cover cleanup; the object was not removed.");
          }
        }
        if (error) throw error;
        throw new Error(`${resource} record not found; no row was deleted.`);
      }

      const cleanedStorage = [];
      const queued = [];
      const skippedStorage = [];
      const warnings = [];
      if (cleanupRequest) {
        let result;
        try {
          result = await tryCleanupNow(supabase, cleanupRequest, { env: process.env });
        } catch {
          result = { status: "pending", error: "Storage cleanup deferred." };
        }
        if (result.status === "resolved") {
          cleanedStorage.push({ target: "media", bucket: cleanupRequest.bucket, objectKey: coverKey });
        } else if (result.status === "skipped") {
          skippedStorage.push({ target: "media", bucket: cleanupRequest.bucket, objectKey: coverKey });
          warnings.push({ objectKey: coverKey, error: "Object remains referenced." });
        } else {
          queued.push({ target: "media", bucket: cleanupRequest.bucket, objectKey: coverKey });
          warnings.push({ objectKey: coverKey, error: result.error });
        }
      }
      printJson({ deleted: data.id, cleanedStorage, queued, skippedStorage, warnings });
      if (warnings.length > 0) process.exitCode = 1;
      return;
    }
    const { data, error } = await supabase
      .from(table)
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error(`${resource} record not found; no row was deleted.`);
    printJson({ deleted: data.id });
  } else {
    console.log("Delete cancelled; no data was changed.");
  }
}

main().catch((error) => {
  let mappedError = error;
  try {
    throwMappedCommitError(error);
  } catch (caught) {
    mappedError = caught;
  }
  if (error && typeof error === "object" && "code" in error &&
    typeof error.code === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(error.code)) {
    const mappedMessage =
      mappedError instanceof Error ? mappedError.message : "Supabase request failed.";
    console.error(
      mappedMessage === (error instanceof Error ? error.message : "")
        ? `Supabase request failed (${error.code}).`
        : mappedMessage,
    );
    process.exitCode = 1;
    return;
  }

  let message =
    mappedError instanceof Error ? mappedError.message : "Admin CLI failed.";
  for (const name of [
    "SUPABASE_SERVICE_ROLE_KEY",
    "ADMIN_PASSWORD",
    "ADMIN_SESSION_SECRET",
    "CRON_SECRET",
    "SUPABASE_URL",
    "SUPABASE_B_URL",
    "SUPABASE_B_SERVICE_ROLE_KEY",
  ]) {
    const secret = process.env[name];
    if (secret) message = message.replaceAll(secret, "[redacted]");
  }
  message = message
    .replace(/Bearer\s+[^\s]+/gi, "Bearer [redacted]")
    .replace(/([?&](?:apikey|token|secret|key)=)[^&\s]*/gi, "$1[redacted]");
  console.error(message);
  process.exitCode = 1;
});
