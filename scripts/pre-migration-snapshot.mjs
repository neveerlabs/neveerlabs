import { createClient } from "@supabase/supabase-js";
import fs from "node:fs/promises";
import path from "node:path";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum di-set.");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });
const outDir = path.resolve("backup/pre-migration");
await fs.mkdir(outDir, { recursive: true });

const rows = [];
const pageSize = 1000;
for (let from = 0; ; from += pageSize) {
  const { data, error } = await supabase
    .from("project_changelogs")
    .select("*")
    .range(from, from + pageSize - 1);
  if (error) {
    console.error(`Gagal snapshot project_changelogs: ${error.message}`);
    process.exit(1);
  }
  if (!data || data.length === 0) break;
  rows.push(...data);
  if (data.length < pageSize) break;
}

await fs.writeFile(
  path.join(outDir, "project_changelogs.json"),
  `${JSON.stringify(rows, null, 2)}\n`,
);

const supabaseAPattern =
  /^https?:\/\/[^/]+\/storage\/v1\/object\/public\/project-media(?:\/|$)/i;
const inventory = [];
let assetCount = 0;
let totalBytes = 0;

function objectPathFromUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const marker = "/storage/v1/object/public/project-media/";
    const index = parsed.pathname.indexOf(marker);
    if (index < 0) return null;
    return decodeURIComponent(parsed.pathname.slice(index + marker.length));
  } catch {
    return null;
  }
}

for (const changelog of rows) {
  if (!Array.isArray(changelog.assets)) continue;
  for (const asset of changelog.assets) {
    if (typeof asset?.url !== "string" || !supabaseAPattern.test(asset.url)) continue;
    const size = typeof asset.size === "number" ? asset.size : Number(asset.size) || 0;
    assetCount += 1;
    totalBytes += size;
    inventory.push({
      changelogId: changelog.id,
      projectId: changelog.project_id,
      version: changelog.version,
      title: changelog.title,
      asset: {
        name: asset.name,
        url: asset.url,
        size,
        contentType: asset.contentType,
      },
      objectPath: objectPathFromUrl(asset.url),
    });
  }
}

await fs.writeFile(
  path.join(outDir, "release-assets-inventory.json"),
  `${JSON.stringify(inventory, null, 2)}\n`,
);
console.log(`Snapshot: ${rows.length} changelog, ${assetCount} aset Supabase A, ${totalBytes} bytes`);
