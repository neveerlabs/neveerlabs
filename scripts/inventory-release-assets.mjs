import fs from "node:fs/promises";
import path from "node:path";

const changelogsPath = path.resolve("backup/api/project_changelogs.json");
const outputPath = path.resolve("backup/release-assets-inventory.json");
const changelogs = JSON.parse(await fs.readFile(changelogsPath, "utf8"));

const supabasePublicPattern =
  /^https?:\/\/[^/]+\/storage\/v1\/object\/public\/project-media(?:\/|$)/i;

function objectPathFromUrl(url) {
  try {
    const parsed = new URL(url);
    const marker = "/storage/v1/object/public/project-media/";
    const index = parsed.pathname.indexOf(marker);
    if (index < 0) return null;
    return decodeURIComponent(parsed.pathname.slice(index + marker.length));
  } catch {
    return null;
  }
}

const inventory = [];
let fileCount = 0;
let totalBytes = 0;

for (const changelog of changelogs) {
  const assets = Array.isArray(changelog.assets) ? changelog.assets : [];
  const supabaseAssets = assets.filter((asset) =>
    typeof asset?.url === "string" && supabasePublicPattern.test(asset.url),
  );
  if (supabaseAssets.length === 0) continue;

  const externalCount = assets.filter((asset) =>
    typeof asset?.url === "string" &&
    !supabasePublicPattern.test(asset.url),
  ).length;

  const inventoryAssets = supabaseAssets.map((asset) => {
    const size = typeof asset.size === "number" ? asset.size : Number(asset.size) || 0;
    fileCount += 1;
    totalBytes += size;
    return {
      name: asset.name,
      url: asset.url,
      size,
      contentType: asset.contentType,
      objectPath: objectPathFromUrl(asset.url),
    };
  });

  inventory.push({
    changelogId: changelog.id,
    projectId: changelog.project_id,
    version: changelog.version,
    title: changelog.title,
    external_count: externalCount,
    assets: inventoryAssets,
  });
}

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, `${JSON.stringify(inventory, null, 2)}\n`);
console.log(`Ringkasan: changelog terdampak ${inventory.length}, file ${fileCount}, total bytes ${totalBytes}`);
