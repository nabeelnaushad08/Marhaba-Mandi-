// Backups. Each night the month's orders go to Google Drive as one small file, and the menu, customers and settings as another.
// The month's file is written over until the month ends, so a whole year is only about a dozen files.
// The system asks Google only for "drive.file": it can see and change the files it made itself and nothing else.
import { type AppEnv, type Ctx, HttpError, all, audit, random, sameText, save, setting, settings, stmt, str, today } from './lib';
import { lock, unlock } from './whatsapp';
import { strongOnly } from './auth';

const BASE = ['users', 'pictures', 'categories', 'items', 'option_groups', 'offers', 'dining_tables', 'customers', 'customer_groups', 'group_members', 'shifts', 'reservations', 'day_numbers', 'blocked', 'day_checks'];
const MONTH: Record<string, string> = { orders: 'day LIKE ?', order_lines: 'order_id IN (SELECT id FROM orders WHERE day LIKE ?)', tickets: 'order_id IN (SELECT id FROM orders WHERE day LIKE ?)', payments: 'order_id IN (SELECT id FROM orders WHERE day LIKE ?)', expenses: 'day LIKE ?', deliveries: 'id IN (SELECT id FROM orders WHERE day LIKE ?)' };
/** Passwords, PINs and access keys never leave the database. */
const HIDE: Record<string, string[]> = { users: ['salt', 'hash', 'pin_salt', 'pin_hash'] };

export async function dump(env: AppEnv, month: string): Promise<string> {
  const out: string[] = [];
  const add = async (t: string, where: string, ...b: string[]) => {
    const cols = (await all(env, `SELECT name, type FROM pragma_table_info('${t}')`)).filter((x) => !HIDE[t]?.includes(x.name));
    // The database writes the JSON itself, so a busy month costs the server almost nothing.
    const pairs = cols.map((x) => `'${x.name}', ${x.type === 'BLOB' ? `hex(${x.name})` : x.name}`).join(', '), rows: string[] = [];
    for (let at = 0; ; at += 2000) { const r = await all<{ j: string }>(env, `SELECT json_object(${pairs}) j FROM ${t} WHERE ${where} LIMIT 2000 OFFSET ${at}`, ...b); rows.push(...r.map((x) => x.j)); if (r.length < 2000) break; }
    out.push(`"${t}":[${rows.join(',\n')}]`);
  };
  if (month === 'base') {
    for (const t of BASE) await add(t, '1');
    out.push(`"settings":[${JSON.stringify({ key: 'main', value: JSON.stringify(await setting(env, 'main') ?? {}) })}]`);
  } else for (const [t, w] of Object.entries(MONTH)) await add(t, w, month + '%');
  return `{"marhaba":1,"part":"${month}",\n${out.join(',\n')}}`;
}
export async function download(c: Ctx) {
  strongOnly(c);
  const part = c.params[0];
  if (part !== 'base' && !/^\d{4}-\d{2}$/.test(part)) throw new HttpError(400, 'Month is not valid');
  return new Response(await dump(c.env, part), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="marhaba-${part}.json"`, 'cache-control': 'no-store' } });
}

interface Box { client: string; secret: string; refresh: string; email: string; folder: string }
const G = (env: AppEnv, real: string) => env.TEST_GOOGLE ?? real;
async function token(env: AppEnv, b: Box, form: Record<string, string>) {
  const r = await fetch(G(env, 'https://oauth2.googleapis.com') + '/token', { method: 'POST', body: new URLSearchParams({ client_id: b.client, client_secret: b.secret, ...form }) }), d = (await r.json().catch(() => ({}))) as any;
  if (d.error === 'invalid_grant') throw new HttpError(400, 'Google has ended this connection. Connect Google Drive again.');
  if (!r.ok || !d.access_token) throw new HttpError(502, `Google did not accept this (${d.error ?? r.status}). Check the client ID and secret.`);
  return d as { access_token: string; refresh_token?: string };
}
async function drive(env: AppEnv, access: string, path: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(G(env, 'https://www.googleapis.com') + path, { ...init, headers: { authorization: `Bearer ${access}`, ...init.headers } }), d: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new HttpError(502, `Google Drive said: ${String(d.error?.message ?? r.status).slice(0, 200)}`);
  return d;
}
const J = { 'content-type': 'application/json' };
async function put(env: AppEnv, access: string, folder: string, name: string, text: string) {
  const have = (await drive(env, access, `/drive/v3/files?${new URLSearchParams({ q: `name = '${name}' and '${folder}' in parents and trashed = false`, fields: 'files(id)' })}`)).files?.[0]?.id;
  const zip = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob(), edge = 'b' + random(12), meta = JSON.stringify(have ? { name } : { name, parents: [folder] });
  const body = new Blob([`--${edge}\r\ncontent-type: application/json\r\n\r\n${meta}\r\n--${edge}\r\ncontent-type: application/gzip\r\n\r\n`, zip, `\r\n--${edge}--`]);
  await drive(env, access, `/upload/drive/v3/files${have ? '/' + have : ''}?uploadType=multipart&fields=id`, { method: have ? 'PATCH' : 'POST', headers: { 'content-type': `multipart/related; boundary=${edge}` }, body });
}
export async function backup(env: AppEnv): Promise<void> {
  const b = env.VAULT_KEY ? await unlock<Box>(env, '_drive') : null;
  if (!b?.refresh) return;
  try {
    const access = (await token(env, b, { grant_type: 'refresh_token', refresh_token: b.refresh })).access_token, day = today(await settings(env), Date.now() - 6 * 36e5);
    const alive = b.folder && (await drive(env, access, `/drive/v3/files/${b.folder}?fields=trashed`).catch(() => null))?.trashed === false;
    if (!alive) { b.folder = (await drive(env, access, '/drive/v3/files?fields=id', { method: 'POST', headers: J, body: JSON.stringify({ name: 'Marhaba Mandi backups', mimeType: 'application/vnd.google-apps.folder' }) })).id; await (await lock(env, '_drive', b)).run(); }
    await put(env, access, b.folder, 'Marhaba menu customers settings.json.gz', await dump(env, 'base'));
    // This month, and any earlier month in which a bill was corrected lately.
    const months = new Set([day.slice(0, 7), ...(await all<{ m: string }>(env, 'SELECT DISTINCT substr(o.day, 1, 7) m FROM audit a JOIN orders o ON o.id = a.order_id WHERE a.at > ? ORDER BY m DESC LIMIT 6', Date.now() - 3 * 864e5)).map((x) => x.m)]);
    for (const m of months) await put(env, access, b.folder, `Marhaba orders ${m}.json.gz`, await dump(env, m));
    await note(env, { at: Date.now(), ok: true, why: '' });
  } catch (e) { await note(env, { at: Date.now(), ok: false, why: e instanceof HttpError ? e.message : 'Something went wrong' }); throw e; }
}
const note = (env: AppEnv, v: unknown) => stmt(env, `INSERT INTO settings (key, value) VALUES ('_backup', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify(v)).run();

const back = (c: Ctx) => `${c.url.origin}/api/drive/callback`;
export async function driveState(c: Ctx) { const b = c.env.VAULT_KEY ? await unlock<Box>(c.env, '_drive') : null; return { ready: !!c.env.VAULT_KEY, email: b?.refresh ? b.email : '', redirect: back(c), last: await setting(c.env, '_backup') }; }
export async function connectDrive(c: Ctx) {
  strongOnly(c);
  const client = str(c.body.client, 'Client ID', 200, true), secret = str(c.body.secret, 'Client secret', 200, true), state = random(24);
  if (!client.endsWith('.apps.googleusercontent.com')) throw new HttpError(400, 'The client ID should end with .apps.googleusercontent.com');
  await save(c.env, [await lock(c.env, '_drive', { client, secret, refresh: '', email: '', folder: '' }), stmt(c.env, `INSERT INTO settings (key, value) VALUES ('_drive_state', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`, JSON.stringify({ state, until: Date.now() + 15 * 60e3 }))]);
  return { url: `${G(c.env, 'https://accounts.google.com')}/o/oauth2/v2/auth?${new URLSearchParams({ client_id: client, redirect_uri: back(c), response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file', access_type: 'offline', prompt: 'consent select_account', state })}` };
}
export async function driveCallback(c: Ctx): Promise<Response> {
  const home = (m: string) => new Response(null, { status: 302, headers: { location: `/settings/backup?${new URLSearchParams({ said: m })}` } }), p = c.url.searchParams;
  try {
    strongOnly(c);
    const w = await setting<{ state: string; until: number }>(c.env, '_drive_state'), b = await unlock<Box>(c.env, '_drive');
    if (!b || !w || w.until < Date.now() || !sameText(w.state, p.get('state') ?? '')) return home('That took too long. Press Connect again.');
    if (!p.get('code')) return home('Google Drive was not connected');
    const t = await token(c.env, b, { grant_type: 'authorization_code', code: p.get('code')!, redirect_uri: back(c) });
    if (!t.refresh_token) return home('Google did not give lasting access. Press Connect again.');
    const email = (await drive(c.env, t.access_token, '/drive/v3/about?fields=user(emailAddress)')).user.emailAddress as string;
    await save(c.env, [await lock(c.env, '_drive', { ...b, refresh: t.refresh_token, email }), stmt(c.env, `DELETE FROM settings WHERE key = '_drive_state'`), audit(c, 'Connected Google Drive', email)]);
    return home(`Connected to ${email}`);
  } catch (e) { return home(e instanceof HttpError ? e.message : 'Google Drive was not connected. Try again.'); }
}
export async function disconnectDrive(c: Ctx) { strongOnly(c); await save(c.env, [stmt(c.env, `DELETE FROM settings WHERE key = '_drive'`), audit(c, 'Disconnected Google Drive')]); return { ok: true }; }
export async function backupNow(c: Ctx) { strongOnly(c); if (!(await setting(c.env, '_drive'))) throw new HttpError(400, 'Connect Google Drive first'); await backup(c.env); return { ok: true }; }
