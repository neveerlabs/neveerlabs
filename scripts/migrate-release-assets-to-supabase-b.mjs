import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const execute = process.argv.includes("--execute");
const dryRun = !execute;
const outDir = path.resolve("backup/pre-migration");
const snapshotPath = path.join(outDir, "project_changelogs.json");

const aUrl = process.env.SUPABASE_URL;
const aKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const bUrl = process.env.SUPABASE_B_URL;
const bKey = process.env.SUPABASE_B_SERVICE_ROLE_KEY;
const bBucket = process.env.SUPABASE_B_BUCKET || "neverlabs-releases";
if (!aUrl || !aKey) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum di-set.");
if (!bUrl || !bKey) throw new Error("SUPABASE_B_URL / SUPABASE_B_SERVICE_ROLE_KEY belum di-set.");

const supabaseA = createClient(aUrl, aKey, { auth: { persistSession: false } });
const supabaseB = createClient(bUrl, bKey, { auth: { persistSession: false } });

const changelogs = JSON.parse(await fs.readFile(snapshotPath, "utf8"));
const supabaseAPattern =
  /^https?:\/\/[^/]+\/storage\/v1\/object\/public\/project-media(?:\/|$)/i;
const supabaseBPattern =
  /\/storage\/v1\/object\/public\/[^/]+\/release\/legacy\//i;

function objectPathFromUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  const marker = "/storage/v1/object/public/project-media/";
  const index = parsed.pathname.indexOf(marker);
  if (index < 0) return null;
  return decodeURIComponent(parsed.pathname.slice(index + marker.length).replace(/^\/+/, ""));
}

function legacyKey(objectPath) {
  return `release/legacy/${objectPath.split("/").filter(Boolean).map((segment) => segment).join("/")}`;
}

function encodedPublicUrl(key) {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `${bUrl.replace(/\/+$/, "")}/storage/v1/object/public/${encodeURIComponent(bBucket)}/${encodedKey}`;
}

async function headSupabaseB(key) {
  const slash = key.lastIndexOf("/");
  const folder = slash >= 0 ? key.slice(0, slash) : "";
  const name = slash >= 0 ? key.slice(slash + 1) : key;
  const { data, error } = await supabaseB.storage.from(bBucket).list(folder, { limit: 100, search: name });
  if (error) throw error;
  const item = data?.find((entry) => entry.name === name);
  if (!item) return null;
  const metadata = item.metadata;
  return { size: typeof metadata?.size === "number" ? metadata.size : 0 };
}

const retryDelaysMs = [2000, 4000, 8000, 16000, 32000];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withRetries(operation, label) {
  let lastError;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt < retryDelaysMs.length) {
        console.warn(`${label}: attempt ${attempt + 1} failed; retrying in ${retryDelaysMs[attempt] / 1000}s`);
        await sleep(retryDelaysMs[attempt]);
      }
    }
  }
  throw lastError;
}

async function downloadFromSupabaseA(objectPath) {
  return withRetries(async () => {
    const { data, error } = await withTimeout(
      supabaseA.storage.from("project-media").download(objectPath),
      300_000,
      "Supabase A download",
    );
    if (error) throw error;
    if (!data) throw new Error("Supabase A download returned no data.");
    return Buffer.from(await data.arrayBuffer());
  }, `download ${objectPath}`);
}

const plan = [];
const report = [];
let migrated = 0;
let skipped = 0;
let failed = 0;

for (const changelog of changelogs) {
  if (!Array.isArray(changelog.assets)) continue;
  const nextAssets = [...changelog.assets];
  let rowChanged = false;

  for (let index = 0; index < nextAssets.length; index += 1) {
    const item = nextAssets[index];
    if (!item || typeof item !== "object" || typeof item.url !== "string") continue;
    if (item.provider === "supabase-b" || supabaseBPattern.test(item.url)) {
      skipped += 1;
      report.push({ status: "skipped", changelogId: changelog.id, oldUrl: item.url, reason: "already Supabase B" });
      continue;
    }
    if (!supabaseAPattern.test(item.url)) {
      skipped += 1;
      report.push({ status: "skipped", changelogId: changelog.id, oldUrl: item.url, reason: "external/non-Supabase-A" });
      continue;
    }

    let objectPath;
    let key;
    try {
      objectPath = objectPathFromUrl(item.url);
      if (!objectPath) throw new Error("Cannot extract Supabase A object path.");
      key = legacyKey(objectPath);
      if (execute) {
        const existingBeforeDownload = await headSupabaseB(key);
        const expectedSize = typeof item.size === "number" ? item.size : Number(item.size) || 0;
        if (existingBeforeDownload && (!expectedSize || existingBeforeDownload.size === expectedSize)) {
          nextAssets[index] = {
            ...item,
            url: encodedPublicUrl(key),
            size: existingBeforeDownload.size,
            contentType: item.contentType,
            provider: "supabase-b",
            objectKey: key,
          };
          rowChanged = true;
          migrated += 1;
          report.push({
            status: "migrated",
            changelogId: changelog.id,
            oldUrl: item.url,
            newUrl: encodedPublicUrl(key),
            newKey: key,
            size: existingBeforeDownload.size,
          });
          continue;
        }
      }
      let sourceBuffer;
      let digest;
      if (dryRun) {
        const headResponse = await fetch(item.url, { method: "HEAD", signal: AbortSignal.timeout(30_000) });
        if (!headResponse.ok) throw new Error(`Supabase A HEAD failed (${headResponse.status}).`);
        const headerSize = Number(headResponse.headers.get("content-length")) || Number(item.size) || 0;
        sourceBuffer = Buffer.alloc(headerSize);
      } else {
        sourceBuffer = await downloadFromSupabaseA(objectPath);
        digest = crypto.createHash("sha256").update(sourceBuffer).digest("hex");
      }

      const existing = await headSupabaseB(key);
      if (existing && existing.size === sourceBuffer.length) {
        plan.push({ action: "skip-existing", changelogId: changelog.id, oldUrl: item.url, newKey: key, size: sourceBuffer.length });
        if (execute) {
          nextAssets[index] = {
            ...item,
            url: encodedPublicUrl(key),
            size: sourceBuffer.length,
            contentType: item.contentType,
            provider: "supabase-b",
            objectKey: key,
          };
          rowChanged = true;
          migrated += 1;
          report.push({ status: "migrated", changelogId: changelog.id, oldUrl: item.url, newUrl: encodedPublicUrl(key), newKey: key, sha256: digest, size: sourceBuffer.length });
        } else {
          skipped += 1;
          report.push({ status: "skipped", changelogId: changelog.id, oldUrl: item.url, newKey: key, reason: "already exists in B", sha256: digest, size: sourceBuffer.length });
        }
        continue;
      }

      plan.push({ action: execute ? "upload" : "would-upload", changelogId: changelog.id, oldUrl: item.url, newKey: key, size: sourceBuffer.length });
      if (!execute) {
        skipped += 1;
        report.push({ status: "skipped", changelogId: changelog.id, oldUrl: item.url, newKey: key, reason: "dry-run", sha256: digest, size: sourceBuffer.length });
        continue;
      }

      const contentType = typeof item.contentType === "string" ? item.contentType : "application/octet-stream";
      await withRetries(async () => {
        const { error: uploadError } = await withTimeout(
          supabaseB.storage
            .from(bBucket)
            .upload(key, sourceBuffer, { contentType, upsert: true }),
          300_000,
          "Supabase B upload",
        );
        if (uploadError) throw uploadError;
      }, `upload ${key}`);
      const verified = await headSupabaseB(key);
      if (!verified || verified.size !== sourceBuffer.length) {
        throw new Error(`B verification failed (expected ${sourceBuffer.length}, got ${verified?.size ?? 0}).`);
      }
      nextAssets[index] = {
        ...item,
        url: encodedPublicUrl(key),
        size: sourceBuffer.length,
        contentType,
        provider: "supabase-b",
        objectKey: key,
      };
      rowChanged = true;
      migrated += 1;
      report.push({ status: "migrated", changelogId: changelog.id, oldUrl: item.url, newUrl: encodedPublicUrl(key), newKey: key, sha256: digest, size: sourceBuffer.length });
    } catch (error) {
      failed += 1;
      report.push({
        status: "failed",
        changelogId: changelog.id,
        oldUrl: item.url,
        newKey: key,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (execute && rowChanged) {
    const stillSupabaseA = nextAssets.some((asset) =>
      asset && typeof asset === "object" &&
      typeof asset.url === "string" && supabaseAPattern.test(asset.url),
    );
    if (!stillSupabaseA && nextAssets.some((asset) =>
      asset && typeof asset === "object" && asset.provider === "supabase-b",
    )) {
      const { error } = await supabaseA
        .from("project_changelogs")
        .update({
          assets: nextAssets,
          assets_provider: "supabase-b",
          assets_migrated_at: new Date().toISOString(),
        })
        .eq("id", changelog.id);
      if (error) {
        report.push({ status: "failed", changelogId: changelog.id, error: `DB update failed: ${error.message}` });
        failed += 1;
      }
    } else if (stillSupabaseA) {
      report.push({ status: "failed", changelogId: changelog.id, reason: "mixed/remaining Supabase A assets; provider not set" });
    }
  }
}

await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, dryRun ? "migration-plan.json" : "migration-report.json"), `${JSON.stringify(dryRun ? plan : report, null, 2)}\n`);
console.log(`${dryRun ? "DRY-RUN" : "EXECUTE"}: migrated ${migrated}, skipped ${skipped}, failed ${failed}, plan/report ${dryRun ? "migration-plan.json" : "migration-report.json"}`);
