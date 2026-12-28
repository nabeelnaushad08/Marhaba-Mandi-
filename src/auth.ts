// Owners sign in with a username and password, anywhere. Staff pick their name and type a PIN, but only on a tablet or
// computer the owner has trusted, because a short PIN alone would be too weak on the open internet.
// The browser stretches both (PBKDF2) and sends only the result, "key". The server salts and hashes that again.
import { type AppEnv, type Ctx, HttpError, all, audit, floor, id, one, oneOf, random, sameText, save, settings, sha256, stmt, str } from './lib';
import { PERMS, type Perm, ROLES, type Role, type User, permsFor } from '../shared/access';
import { phone } from '../shared/calc';
import { starter } from './starter';

const SESSION = '__Host-mm', DEVICE = '__Host-mmdev';
const read = (req: Request, name: string) => new RegExp(`(?:^|; )${name}=([0-9a-f]{64})`).exec(req.headers.get('cookie') ?? '')?.[1];
const cookie = (name: string, value: string, age: number) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;
const ip = (req: Request) => req.headers.get('cf-connecting-ip') ?? '';
function key(v: unknown): string { if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) throw new HttpError(400, 'Password is not valid'); return v; }
function username(v: unknown): string {
  const u = str(v, 'Username', 40, true).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw new HttpError(400, 'Use at least 3 letters or numbers for the username, with no spaces');
  return u;
}
const secret = async (k: string) => { const salt = random(16); return [salt, await sha256(salt + k)] as const; };
export const person = (u: any): User => ({ id: u.id, name: u.name, role: u.role, perms: permsFor(u.role, JSON.parse(u.own)) });

async function limit(env: AppEnv, keys: string[]) {
  const since = Date.now() - 15 * 60e3;
  for (const k of keys) if ((await one<{ n: number }>(env, 'SELECT count(*) n FROM login_attempts WHERE key = ? AND at > ?', k, since))!.n >= 10) throw new HttpError(429, 'Too many wrong tries. Wait 15 minutes and try again.');
}
const failed = (env: AppEnv, keys: string[]) => env.DB.batch([stmt(env, 'DELETE FROM login_attempts WHERE at < ?', Date.now() - 864e5), ...keys.map((k) => stmt(env, 'INSERT INTO login_attempts (key, at) VALUES (?,?)', k, Date.now()))]);

export async function currentUser(env: AppEnv, req: Request): Promise<{ user: User; strong: boolean } | null> {
  const token = read(req, SESSION);
  const u = token && (await one(env, 'SELECT u.*, s.strong FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1', await sha256(token), Date.now()));
  return u ? { user: person(u), strong: !!u.strong } : null;
}
async function start(env: AppEnv, u: any, strong: boolean, more: string[] = []): Promise<Response> {
  const token = random(), age = strong ? 30 * 86400 : 16 * 3600;
  await env.DB.batch([stmt(env, 'DELETE FROM sessions WHERE expires_at < ?', Date.now()), stmt(env, 'INSERT INTO sessions (token_hash, user_id, expires_at, strong) VALUES (?,?,?,?)', await sha256(token), u.id, Date.now() + age * 1000, strong ? 1 : 0)]);
  const h = new Headers({ 'content-type': 'application/json' });
  for (const x of [cookie(SESSION, token, age), ...more]) h.append('set-cookie', x);
  return new Response(JSON.stringify({ ok: true }), { headers: h });
}
const device = async (env: AppEnv, req: Request) => { const t = read(req, DEVICE); return t ? one<{ id: string; name: string }>(env, 'SELECT id, name FROM devices WHERE token_hash = ?', await sha256(t)) : null; };
const needsSetup = async (env: AppEnv) => !(await one(env, `SELECT 1 FROM users WHERE hash <> '' LIMIT 1`));

/** What the sign-in page needs. Staff names are shown only on trusted devices. */
export async function door(env: AppEnv, req: Request) {
  const [d, s, me] = await Promise.all([device(env, req), settings(env), currentUser(env, req)]);
  const staff = d ? await all(env, `SELECT id, name, role FROM users WHERE active = 1 AND pin_hash <> '' ORDER BY CASE role WHEN 'cashier' THEN 0 WHEN 'waiter' THEN 1 WHEN 'kitchen' THEN 2 ELSE 3 END, name`) : [];
  return { setup: await needsSetup(env), device: d, staff, signed_in: !!me, shop: s.shop };
}

export async function setup(env: AppEnv, req: Request, body: any): Promise<Response> {
  const keys = ['setup:' + ip(req)];
  await limit(env, keys);
  if (!env.SETUP_CODE) throw new HttpError(403, 'The set-up code has not been set on the server');
  if (!sameText(await sha256(str(body.code, 'Set-up code').toUpperCase()), await sha256(env.SETUP_CODE.toUpperCase()))) { await failed(env, keys); throw new HttpError(403, 'That set-up code is not right'); }
  const [salt, hash] = await secret(key(body.key)), u = { id: crypto.randomUUID() };
  const r = await stmt(env, `INSERT INTO users (id, username, name, role, salt, hash) SELECT ?,?,?,'owner',?,? WHERE NOT EXISTS (SELECT 1 FROM users WHERE hash <> '')`, u.id, username(body.username), str(body.name, 'Your name', 60, true), salt, hash).run();
  if (!r.meta.changes) throw new HttpError(409, 'The system is already set up. Sign in instead.');
  if (body.starter && !(await one(env, 'SELECT 1 FROM items LIMIT 1'))) await env.DB.batch(starter(env));
  return start(env, u, true, [await trust(env, 'Main counter', str(body.name, 'Name', 60))]);
}
export async function login(env: AppEnv, req: Request, body: any): Promise<Response> {
  const name = str(body.username, 'Username', 40, true).toLowerCase(), keys = ['user:' + name, 'ip:' + ip(req)];
  await limit(env, keys);
  const u = await one(env, `SELECT * FROM users WHERE username = ? AND active = 1 AND hash <> ''`, name), hash = await sha256((u?.salt ?? 'none') + key(body.key));
  if (!u || !sameText(hash, u.hash)) { await failed(env, keys); throw new HttpError(401, 'Wrong username or password'); }
  return start(env, u, true);
}
async function checkPin(env: AppEnv, where: string, uid: string, k: unknown) {
  const keys = [`pin:${uid}:${where}`, `pins:${where}`];
  await limit(env, keys.slice(0, 1));
  const u = await one(env, `SELECT * FROM users WHERE id = ? AND active = 1 AND pin_hash <> ''`, uid), hash = await sha256((u?.pin_salt ?? 'none') + key(k));
  if (!u || !sameText(hash, u.pin_hash)) { await failed(env, keys.slice(0, 1)); throw new HttpError(401, 'That PIN is not right'); }
  return u;
}
export async function pinLogin(env: AppEnv, req: Request, body: any): Promise<Response> {
  const d = await device(env, req);
  if (!d) throw new HttpError(403, 'This device is not set up for staff yet. Ask the owner for a code.');
  return start(env, await checkPin(env, d.id, id(body.user_id), body.key), false);
}
export async function logout(env: AppEnv, req: Request): Promise<Response> {
  const token = read(req, SESSION);
  if (token) await stmt(env, 'DELETE FROM sessions WHERE token_hash = ?', await sha256(token)).run();
  return Response.json({ ok: true }, { headers: { 'set-cookie': cookie(SESSION, '', 0) } });
}

/** Lets a manager allow one thing on someone else's screen by typing their PIN. Gives back who allowed it. */
export async function allowed(c: Ctx, perm: Perm): Promise<string> {
  if (c.user.perms.includes(perm)) return '';
  const a = c.body.approval as { user_id?: string; key?: string } | undefined;
  if (!a) throw new HttpError(403, `A manager has to allow this: ${PERMS[perm].toLowerCase()}`, 'approval');
  const u = person(await checkPin(c.env, 'ok:' + c.user.id, id(a.user_id), a.key));
  if (!u.perms.includes(perm)) throw new HttpError(403, `${u.name} cannot allow this either`, 'approval');
  return u.name;
}
export const approvers = async (c: Ctx) => (await all(c.env, `SELECT * FROM users WHERE active = 1 AND pin_hash <> '' ORDER BY name`)).map(person).filter((u) => u.perms.includes(c.params[0] as Perm)).map(({ id, name }) => ({ id, name }));

async function trust(env: AppEnv, name: string, by: string) {
  const token = random();
  await stmt(env, 'INSERT INTO devices (id, name, token_hash, added_by, added_at) VALUES (?,?,?,?,?)', crypto.randomUUID(), name, await sha256(token), by, Date.now()).run();
  return cookie(DEVICE, token, 400 * 86400);
}
export function strongOnly(c: Ctx) { if (!c.strong) throw new HttpError(403, 'Sign in with your username and password to do this. A PIN is not enough.', 'strong'); }
export async function trustThis(c: Ctx) {
  strongOnly(c);
  return Response.json({ ok: true }, { headers: { 'set-cookie': await trust(c.env, str(c.body.name, 'Name', 40, true), c.user.name) } });
}
export const devices = (c: Ctx) => all(c.env, 'SELECT id, name, added_by, added_at FROM devices ORDER BY added_at DESC');
export async function removeDevice(c: Ctx) { strongOnly(c); await save(c.env, [stmt(c.env, 'DELETE FROM devices WHERE id = ?', id(c.params[0])), audit(c, 'Removed a device')]); return { ok: true }; }
export async function pairCode(c: Ctx) {
  strongOnly(c);
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', code = [...crypto.getRandomValues(new Uint8Array(8))].map((x) => letters[x % letters.length]).join('');
  await c.env.DB.batch([stmt(c.env, 'DELETE FROM pairing WHERE expires_at < ?', Date.now()), stmt(c.env, 'INSERT INTO pairing (code_hash, name, expires_at, added_by) VALUES (?,?,?,?)', await sha256(code), str(c.body.name, 'Name of the device', 40, true), Date.now() + 15 * 60e3, c.user.name)]);
  return { code: `${code.slice(0, 4)}-${code.slice(4)}` };
}
export async function pair(env: AppEnv, req: Request, body: any): Promise<Response> {
  const keys = ['pair:' + ip(req)];
  await limit(env, keys);
  const p = await one(env, 'DELETE FROM pairing WHERE code_hash = ? AND expires_at > ? RETURNING *', await sha256(str(body.code, 'Code', 20).toUpperCase().replace(/[^A-Z0-9]/g, '')), Date.now());
  if (!p) { await failed(env, keys); throw new HttpError(403, 'That code is not right, or it is older than 15 minutes'); }
  return Response.json({ ok: true }, { headers: { 'set-cookie': await trust(env, p.name, p.added_by) } });
}

export const staff = async (c: Ctx) => (await all(c.env, 'SELECT * FROM users ORDER BY active DESC, name')).map((u) => ({ id: u.id, name: u.name, username: u.username ?? '', phone: u.phone, role: u.role, own: JSON.parse(u.own), active: u.active, has_pin: u.pin_hash ? 1 : 0, has_password: u.hash ? 1 : 0 }));
export async function saveStaff(c: Ctx) {
  strongOnly(c);
  const uid = id(c.params[0]), b = c.body, old = await one(c.env, 'SELECT * FROM users WHERE id = ?', uid);
  const role = oneOf(b.role, Object.keys(ROLES) as Role[], 'Kind of login'), name = str(b.name, 'Name', 60, true), active = b.active === 0 ? 0 : 1;
  if (c.user.role !== 'owner' && (role === 'owner' || old?.role === 'owner')) throw new HttpError(403, 'Only an owner can add or change owners');
  if (uid === c.user.id && (role !== c.user.role || !active)) throw new HttpError(400, 'You cannot take away your own access');
  const own = Object.fromEntries(Object.entries(b.own ?? {}).filter(([k, v]) => k in PERMS && (v === 0 || v === 1)));
  const list = [
    stmt(c.env, `INSERT INTO users (id, name, username, role, own, active) VALUES (?1,?2,?3,?4,?5,?6) ON CONFLICT (id) DO UPDATE SET name = ?2, username = ?3, role = ?4, own = ?5, active = ?6`, uid, name, b.username ? username(b.username) : old?.username ?? null, role, JSON.stringify(own), active),
    audit(c, old ? 'Changed staff' : 'Added staff', `${name}, ${ROLES[role].name}${active ? '' : ', switched off'}`),
  ];
  if (b.phone !== undefined) { const p = str(b.phone, 'Phone', 30); if (p && !phone(p)) throw new HttpError(400, 'That phone number is not complete'); list.push(stmt(c.env, 'UPDATE users SET phone = ? WHERE id = ?', phone(p), uid)); }
  if (b.pin_key) list.push(stmt(c.env, 'UPDATE users SET pin_salt = ?, pin_hash = ? WHERE id = ?', ...(await secret(key(b.pin_key))), uid));
  if (b.key) { if (!b.username && !old?.username) throw new HttpError(400, 'A password needs a username too'); list.push(stmt(c.env, 'UPDATE users SET salt = ?, hash = ? WHERE id = ?', ...(await secret(key(b.key))), uid)); }
  if (!old && !b.pin_key && !b.key) throw new HttpError(400, 'Give this person a PIN or a password');
  // Someone whose access changed signs in again, except the person doing it.
  if (old && uid !== c.user.id) list.push(stmt(c.env, 'DELETE FROM sessions WHERE user_id = ?', uid));
  await save(c.env, list);
  if (old && uid !== c.user.id) c.later(floor(c.env).drop(uid));
  return { ok: true };
}
