#!/usr/bin/env node

import { createClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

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
  npm run admin:cli -- <projects|blog> <list|get|create|update|delete>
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

Deletes require an interactive confirmation, or --yes in non-interactive use.
Blog list/get output includes published_at as an ISO timestamp or null. Use an ISO timestamp or a local YYYY-MM-DD HH:mm value; clear/empty uses the current time when the post is published.
Seed inserts missing sample slugs and updates only cover_image on existing sample slugs.`;

function parseArguments(values) {
  const [resource, action, ...rest] = values;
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
    printJson(data ?? []);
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
    printJson(data);
    return;
  }

  if (action === "create") {
    const values = await getData(options);
    if ("id" in values) {
      throw new Error("Do not provide id; the database generates it.");
    }
    if (table === "blog_posts") {
      prepareBlogPublishedAt(values, options, action);
      if (values.status === "published" && values.published_at == null) {
        values.published_at = new Date().toISOString();
      }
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

  if (await confirmDelete(resource, id, options)) {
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
  if (error && typeof error === "object" && "code" in error &&
    typeof error.code === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(error.code)) {
    console.error(`Supabase request failed (${error.code}).`);
    process.exitCode = 1;
    return;
  }

  let message = error instanceof Error ? error.message : "Admin CLI failed.";
  for (const name of [
    "SUPABASE_SERVICE_ROLE_KEY",
    "ADMIN_PASSWORD",
    "ADMIN_SESSION_SECRET",
    "CRON_SECRET",
    "SUPABASE_URL",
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
