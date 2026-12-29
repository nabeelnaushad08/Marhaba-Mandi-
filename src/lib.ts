import type { Perm, User } from '../shared/access';
import { type Settings, withDefaults } from '../shared/settings';
import { type Category, type Group, type Item, type Offer, type Rules, dayOf } from '../shared/calc';

export type AppEnv = Env & { SETUP_CODE?: string; VAULT_KEY?: string; TEST_GRAPH?: string; TEST_GOOGLE?: string };
export class HttpError extends Error { constructor(public status: number, message: string, public code = '') { super(message); } }
export interface Ctx { env: AppEnv; req: Request; url: URL; params: string[]; body: Record<string, any>; user: User; strong: boolean; later: (p: Promise<unknown>) => void }

export const stmt = (env: AppEnv, sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);
export const all = async <T = any>(env: AppEnv, sql: string, ...binds: unknown[]): Promise<T[]> => (await stmt(env, sql, ...binds).all<T>()).results;
export const one = <T = any>(env: AppEnv, sql: string, ...binds: unknown[]) => stmt(env, sql, ...binds).first<T>();
export const marks = (n: number) => Array(n).fill('?').join(',');

const bad = (what: string): never => { throw new HttpError(400, what); };
export function str(v: unknown, name: string, max = 200, required = false): string {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') return bad(`${name} is not valid`);
  const t = v.trim();
  if (required && !t) bad(`${name} is needed`);
  if (t.length > max) bad(`${name} is too long`);
  return t;
}
export function int(v: unknown, name: string, min = 0, max = 1e11): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) return bad(`${name} is not valid`);
  return v;
}
export const optInt = (v: unknown, name: string, min = 0, max = 1e11) => (v === null || v === undefined || v === '' ? null : int(v, name, min, max));
export const flag = (v: unknown) => (v ? 1 : 0);
export function oneOf<T extends string>(v: unknown, list: readonly T[], name: string): T { return list.includes(v as T) ? (v as T) : bad(`${name} is not valid`); }
export function arr(v: unknown, name: string, max = 200): any[] { return Array.isArray(v) && v.length <= max ? v : bad(`${name} is not valid`); }
export const strs = (v: unknown, name: string, max = 60, each = 120) => arr(v, name, max).map((x) => str(x, name, each, true));
export function id(v: unknown, name = 'Record'): string { return typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : bad(`${name} is not valid`); }
export const optId = (v: unknown, name?: string) => (v ? id(v, name) : null);
export function date(v: unknown, name: string): string { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) ? v : bad(`${name} is not a valid date`); }

export const can = (c: { user: User }, p: Perm) => c.user.perms.includes(p);
export const audit = (c: Ctx, action: string, detail = '', order: string | null = null) => stmt(c.env, 'INSERT INTO audit (at, user_name, action, detail, order_id) VALUES (?,?,?,?,?)', Date.now(), c.user.name, action, detail, order);

/** Runs the statements as one unit: either everything is saved or nothing is. */
export async function save(env: AppEnv, list: D1PreparedStatement[]) {
  try { return await env.DB.batch(list); } catch (e) {
    const m = String(e);
    if (m.includes('settings.value')) throw new HttpError(409, 'Someone else changed this at the same moment. Look at it again, then try once more.', 'changed');
    if (/CHECK.*left/.test(m)) throw new HttpError(409, 'There are not enough plates left of one of these dishes.', 'left');
    if (m.includes('one_open_shift')) throw new HttpError(409, 'The cash drawer is already open');
    if (m.includes('customer_groups.name')) throw new HttpError(409, 'There is already a group with that name');
    if (m.includes('users.username')) throw new HttpError(409, 'That username is taken');
    if (m.includes('customers.phone')) throw new HttpError(409, 'Another customer already has that phone number');
    if (m.includes('orders.number')) throw new HttpError(409, 'That bill number is already used', 'number');
    if (m.includes('UNIQUE')) throw new HttpError(409, 'This is already saved', 'twice');
    if (m.includes('FOREIGN KEY')) throw new HttpError(400, 'Something this belongs to no longer exists. Refresh and try again.');
    throw e;
  }
}
/** Goes right after an UPDATE: if that changed nothing (someone else saved first), the whole save is undone. */
export const mustHaveChanged = (env: AppEnv) => stmt(env, `INSERT INTO settings (key, value) SELECT '_conflict', NULL WHERE changes() = 0`);

export const setting = async <T>(env: AppEnv, key: string): Promise<T | null> => { const r = await one<{ value: string }>(env, 'SELECT value FROM settings WHERE key = ?', key); return r ? JSON.parse(r.value) : null; };
export const keep = (env: AppEnv, key: string, value: unknown) => stmt(env, 'INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
export const settings = async (env: AppEnv): Promise<Settings> => withDefaults(await setting(env, 'main'));
export const rulesOf = (s: Settings, offers: Offer[]): Rules => ({ offers, charges: s.sales.charges, round: s.sales.round, startHour: s.sales.start_hour });
export const paused = async (env: AppEnv) => (await setting<number>(env, '_paused')) ?? 0;
export const today = (s: Settings, at = Date.now()) => dayOf(at, s.sales.start_hour);

export interface Menu { categories: Category[]; items: Item[]; groups: Group[]; offers: Offer[] }
const itemOf = (r: any): Item => ({ ...r, portions: JSON.parse(r.portions), groups: JSON.parse(r.groups), tags: JSON.parse(r.tags) });
export async function menu(env: AppEnv): Promise<Menu> {
  const [c, i, g, o] = await env.DB.batch<any>([
    env.DB.prepare('SELECT * FROM categories WHERE active = 1 ORDER BY sort, name'), env.DB.prepare('SELECT * FROM items WHERE active = 1 ORDER BY sort, name'),
    env.DB.prepare('SELECT * FROM option_groups ORDER BY name'), env.DB.prepare('SELECT * FROM offers'),
  ]);
  return { categories: c.results, items: i.results.map(itemOf), groups: g.results.map((x) => ({ ...x, options: JSON.parse(x.options) })), offers: o.results.map((x) => ({ ...JSON.parse(x.data), id: x.id, active: x.active })) };
}

export const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const random = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
export function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Tells every open screen that something changed. */
export type News = { t: 'order'; order: unknown; waiting: number } | { t: 'jobs' } | { t: 'start' } | { t: 'till' } | { t: 'trips' };
/** Riders hear only that something changed. They never get other people's orders. */
export const seesOrders = (u: User) => (['order', 'pay', 'kitchen', 'reports', 'online'] as Perm[]).some((p) => u.perms.includes(p));
export const floor = (env: AppEnv) => env.FLOOR.get(env.FLOOR.idFromName('floor')) as unknown as { fetch: (u: string, i: RequestInit) => Promise<Response>; tell: (m: string, little: boolean) => Promise<void>; drop: (user: string) => Promise<void>; poke: (station: string) => Promise<boolean>; awake: (stations: string[]) => Promise<string[]> };
export const tell = (c: { env: AppEnv; later: Ctx['later'] }, n: News) => c.later(floor(c.env).tell(JSON.stringify(n), n.t === 'trips' || n.t === 'start').catch((e) => console.error('Request failed floor', e)));
