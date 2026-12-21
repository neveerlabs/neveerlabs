import { createClient } from "@supabase/supabase-js";
import fs from "node:fs/promises";
import path from "node:path";

const deleteSafe = process.argv.includes("--delete-safe");
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum di-set.");

const supabase = createClient(url, key, { auth: { persistSession: false } });
const bucket = "project-media";

async function listRecursively(folder = "", limit = 1000) {
  const objects = [];
  let offset = 0;
  while (true) {
    const { data, error } = await supabase.storage.from(bucket).list(folder, {
      limit,
      offset,
      sortBy: { column: "name", order: "asc" },
    });
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const entry of data) {
      const entryPath = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.id === null && entry.metadata === null) {
        objects.push(...await listRecursively(entryPath, limit));
      } else if (entry.id !== null) {
        objects.push({ path: entryPath, size: entry.metadata?.size ?? 0 });
      }
    }
    if (data.length < limit) break;
    offset += limit;
  }
  return objects;
}

async function fetchAll(table, columns) {
  const rows = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase.from(table).select(columns).range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows;
}

function normalizeProjectMediaPath(raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value) return null;
  try {
    value = new URL(value).pathname;
  } catch {}
  value = value.split(/[?#]/, 1)[0];
  const markers = ["/storage/v1/object/public/project-media/", "/project-media/"];
  for (const marker of markers) {
    const index = value.indexOf(marker);
    if (index >= 0) {
      try {
        return decodeURIComponent(value.slice(index + marker.length).replace(/^\/+/, ""));
      } catch {
        return value.slice(index + marker.length).replace(/^\/+/, "");
      }
    }
  }
  return null;
}

function collectStrings(value, output = []) {
  if (typeof value === "string") {
    output.push(value);
    return output;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, output);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectStrings(item, output);
  }
  return output;
}

function activePathsFromRows(rows) {
  const paths = new Set();
  for (const row of rows) {
    for (const text of collectStrings(row)) {
      const direct = normalizeProjectMediaPath(text);
      if (direct) paths.add(direct);
      const regex = /\/(?:storage\/v1\/object\/public\/)?project-media\/[^"'\s)\]}]+/gi;
      for (const match of text.matchAll(regex)) {
        const normalized = normalizeProjectMediaPath(match[0]);
        if (normalized) paths.add(normalized);
      }
    }
  }
  return paths;
}

const [objects, projects, blogs, changelogs] = await Promise.all([
  listRecursively(),
  fetchAll("projects", "primary_media,media,description"),
  fetchAll("blog_posts", "cover_image,content"),
  fetchAll("project_changelogs", "assets,media,description"),
]);

const activeRows = [
  ...projects,
  ...blogs,
  ...changelogs,
];
const activePaths = activePathsFromRows(activeRows);

let migrationReport = [];
try {
  migrationReport = JSON.parse(await fs.readFile(
    path.resolve("backup/pre-migration/migration-report.json"),
    "utf8",
  ));
} catch {
  migrationReport = [];
}
const migratedLegacyPaths = new Set();
for (const entry of migrationReport) {
  if (entry.status !== "migrated" || typeof entry.oldUrl !== "string") continue;
  const normalized = normalizeProjectMediaPath(entry.oldUrl);
  if (normalized) migratedLegacyPaths.add(normalized);
}

const audit = {
  generatedAt: new Date().toISOString(),
  bucket,
  KEEP_ACTIVE_MEDIA: [],
  LEGACY_MIGRATED: [],
  ORPHAN_UNREFERENCED: [],
};

for (const object of objects) {
  if (activePaths.has(object.path)) {
    audit.KEEP_ACTIVE_MEDIA.push(object);
  } else if (migratedLegacyPaths.has(object.path)) {
    audit.LEGACY_MIGRATED.push(object);
  } else {
    audit.ORPHAN_UNREFERENCED.push(object);
  }
}

const bytes = (items) => items.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
const summary = {
  KEEP_ACTIVE_MEDIA: { count: audit.KEEP_ACTIVE_MEDIA.length, bytes: bytes(audit.KEEP_ACTIVE_MEDIA) },
  LEGACY_MIGRATED: { count: audit.LEGACY_MIGRATED.length, bytes: bytes(audit.LEGACY_MIGRATED) },
  ORPHAN_UNREFERENCED: { count: audit.ORPHAN_UNREFERENCED.length, bytes: bytes(audit.ORPHAN_UNREFERENCED) },
};

if (deleteSafe) {
  const [freshProjects, freshBlogs, freshChangelogs] = await Promise.all([
    fetchAll("projects", "primary_media,media,description"),
    fetchAll("blog_posts", "cover_image,content"),
    fetchAll("project_changelogs", "assets,media,description"),
  ]);
  const freshActivePaths = activePathsFromRows([
    ...freshProjects,
    ...freshBlogs,
    ...freshChangelogs,
  ]);
  const candidates = [
    ...audit.LEGACY_MIGRATED,
    ...audit.ORPHAN_UNREFERENCED,
  ].filter((item) => !freshActivePaths.has(item.path));

  for (let index = 0; index < candidates.length; index += 100) {
    const batch = candidates.slice(index, index + 100);
    const { error } = await supabase.storage
      .from(bucket)
      .remove(batch.map((item) => item.path));
    if (error) throw error;
  }
  audit.deletedSafe = candidates.map((item) => item.path);
  audit.deleteSafeVerifiedActiveCount = freshActivePaths.size;
}

const outPath = path.resolve("backup/pre-migration/supabase-a-storage-audit.json");
await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, `${JSON.stringify({ ...audit, summary }, null, 2)}\n`);
console.log(JSON.stringify({ mode: deleteSafe ? "delete-safe" : "dry-run", summary, output: outPath }, null, 2));
