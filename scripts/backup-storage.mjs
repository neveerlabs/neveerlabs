import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum di-set di .env");
  process.exit(1);
}

const bucket = "project-media";
const pageSize = 1000;
const backupDir = path.resolve("backup/storage");
const manifestPath = path.resolve("backup/storage-manifest.json");

const supabase = createClient(url, key, { auth: { persistSession: false } });
await fs.mkdir(backupDir, { recursive: true });

async function listRecursively(folder = "") {
  const objects = [];
  let offset = 0;

  while (true) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list(folder, { limit: pageSize, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`Gagal list ${folder || "(root)"}: ${error.message}`);
    if (!data || data.length === 0) break;

    for (const entry of data) {
      const entryPath = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.id === null && entry.metadata === null) {
        objects.push(...await listRecursively(entryPath));
      } else if (entry.id !== null) {
        objects.push(entryPath);
      }
    }

    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return objects;
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

let previousManifest = [];
try {
  previousManifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
} catch {
  previousManifest = [];
}
const previousByPath = new Map(
  Array.isArray(previousManifest)
    ? previousManifest.filter((entry) => entry.path).map((entry) => [entry.path, entry])
    : [],
);

let objects;
try {
  objects = [...new Set(await listRecursively())].sort();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

console.log(`Total file ditemukan: ${objects.length}`);

const manifest = [];
let completed = 0;
let failed = 0;
let totalBytes = 0;

for (const objectPath of objects) {
  const localPath = path.resolve(backupDir, objectPath);
  if (localPath !== backupDir && !localPath.startsWith(`${backupDir}${path.sep}`)) {
    manifest.push({
      path: objectPath,
      downloaded_at: new Date().toISOString(),
      error: "Object path escapes backup directory.",
    });
    failed += 1;
    continue;
  }

  try {
    let buffer;
    let shouldDownload = true;

    try {
      const existing = await fs.readFile(localPath);
      const previous = previousByPath.get(objectPath);
      if (previous?.sha256 && sha256(existing) === previous.sha256) {
        manifest.push({
          path: objectPath,
          size: existing.length,
          sha256: previous.sha256,
          downloaded_at: previous.downloaded_at ?? new Date().toISOString(),
        });
        totalBytes += existing.length;
        completed += 1;
        shouldDownload = false;
        console.log(`Selesai ${completed}/${objects.length}: ${objectPath} (skip, checksum cocok)`);
      } else {
        buffer = existing;
      }
    } catch {
      buffer = undefined;
    }

    if (shouldDownload) {
      const { data, error } = await supabase.storage
        .from(bucket)
        .download(objectPath);
      if (error) throw error;
      if (!data) throw new Error("Storage download returned no data.");
      buffer = Buffer.from(await data.arrayBuffer());

      await fs.mkdir(path.dirname(localPath), { recursive: true });
      await fs.writeFile(localPath, buffer);
    }

    if (shouldDownload) {
      const digest = sha256(buffer);
      manifest.push({
        path: objectPath,
        size: buffer.length,
        sha256: digest,
        downloaded_at: new Date().toISOString(),
      });
      totalBytes += buffer.length;
      completed += 1;
      console.log(`Selesai ${completed}/${objects.length}: ${objectPath}`);
    }
  } catch (error) {
    failed += 1;
    manifest.push({
      path: objectPath,
      downloaded_at: new Date().toISOString(),
      error: error instanceof Error ? error.message : String(error),
    });
    console.error(`Gagal ${objectPath}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Ringkasan: total file ${objects.length}, selesai ${completed}, total bytes ${totalBytes}, gagal ${failed}`);
