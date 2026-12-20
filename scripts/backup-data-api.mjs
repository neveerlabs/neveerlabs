import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs/promises';
import path from 'node:path';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum di-set di .env');
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });
const tables = [
  'projects',
  'project_changelogs',
  'blog_posts',
  'contributors',
  'project_contributors',
  'changelog_contributors',
];

const outDir = path.resolve('backup/api');
await fs.mkdir(outDir, { recursive: true });

for (const table of tables) {
  const rows = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .range(from, from + pageSize - 1);
    if (error) {
      console.error(`Gagal ${table}:`, error.message);
      process.exit(1);
    }
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  const file = path.join(outDir, `${table}.json`);
  await fs.writeFile(file, JSON.stringify(rows, null, 2));
  console.log(`${table}: ${rows.length} baris -> ${file}`);
}

console.log('Selesai. Backup data ada di backup/api/');