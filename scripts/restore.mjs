// Turns backup files from Google Drive (or from Settings, Backup) into one SQL file for a new, empty database.
// node scripts/restore.mjs restore.sql "Marhaba menu customers settings.json.gz" "Marhaba orders 2026-12.json.gz" ...
// npx wrangler d1 migrations apply DB --remote      then      npx wrangler d1 execute DB --remote --file restore.sql
// Passwords and PINs are never in a backup. Afterwards the owner sets up again with the set-up code and gives staff new PINs.
import fs from 'node:fs';
import zlib from 'node:zlib';
const [out, ...files] = process.argv.slice(2);
if (!out || !files.length) { console.error('Use: node scripts/restore.mjs restore.sql <backup files>'); process.exit(1); }
const parts = files.map((f) => { const b = fs.readFileSync(f), d = JSON.parse((b[0] === 0x1f ? zlib.gunzipSync(b) : b).toString()); if (d.marhaba !== 1) throw new Error(`${f} is not a Marhaba backup`); return d; });
const q = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`), sql = ['PRAGMA defer_foreign_keys = on;'];
for (const d of parts.sort((a) => (a.part === 'base' ? -1 : 1))) for (const [table, rows] of Object.entries(d)) {
  if (!Array.isArray(rows)) continue;
  if (!/^[a-z_]+$/.test(table)) throw new Error('Unexpected table name');
  for (const r of rows) { const cols = Object.keys(r); if (!cols.every((c) => /^[a-z0-9_]+$/.test(c))) throw new Error('Unexpected column name'); sql.push(`INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => (table === 'pictures' && c === 'data' ? `X'${r[c].replace(/[^0-9A-Fa-f]/g, '')}'` : q(r[c]))).join(', ')});`); }
}
fs.writeFileSync(out, sql.join('\n') + '\n'); console.log(`${sql.length - 1} rows written to ${out}`);
