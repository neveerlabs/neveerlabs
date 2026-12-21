import { createClient } from "@supabase/supabase-js";
import fs from "node:fs/promises";
import path from "node:path";

const deleteExplicit = process.argv.includes("--delete");
const reportPath = path.resolve("backup/pre-migration/migration-report.json");
const report = JSON.parse(await fs.readFile(reportPath, "utf8"));
const oldUrls = [...new Set(report
  .filter((entry) => entry.status === "migrated" && typeof entry.oldUrl === "string")
  .map((entry) => entry.oldUrl))];

if (!deleteExplicit) {
  console.log(`DRY-RUN: ${oldUrls.length} successfully migrated legacy Supabase A URLs would be eligible for cleanup.`);
  for (const url of oldUrls) console.log(url);
  console.log("No files deleted. Re-run with --delete only after explicit approval.");
  process.exit(0);
}

const aUrl = process.env.SUPABASE_URL;
const aKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!aUrl || !aKey) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum di-set.");
const supabaseA = createClient(aUrl, aKey, { auth: { persistSession: false } });
const marker = "/storage/v1/object/public/project-media/";
const paths = oldUrls.map((url) => {
  const parsed = new URL(url);
  const index = parsed.pathname.indexOf(marker);
  return index >= 0 ? decodeURIComponent(parsed.pathname.slice(index + marker.length)) : null;
}).filter(Boolean);

const bucket = "project-media";
const { error } = await supabaseA.storage.from(bucket).remove(paths);
if (error) {
  console.error(`Cleanup failed: ${error.message}`);
  process.exit(1);
}
console.log(`Deleted ${paths.length} legacy objects explicitly.`);
