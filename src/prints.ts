// Printing while no browser is open at the counter. A phone draws the papers and leaves them here. The printing program on
// the counter computer keeps one quiet connection, hears that something came, collects it, prints it and says so.
import { type AppEnv, type Ctx, HttpError, all, arr, audit, can, floor, id, int, one, oneOf, random, save, sha256, stmt, str, strs, tell } from './lib';
import type { Station, StationPrinter } from '../shared/types';

const HOWS = ['windows', 'cable', 'wifi', 'picture', 'bluetooth'] as const, PAPERS = ['80', '76', '58', '44'] as const;
interface Row { id: string; name: string; printers: string; added_by: string; added_at: number }
type Kept = StationPrinter & { target: string; port: number; spare: string };
const mayManage = (c: Ctx) => { if (!can(c, 'settings') && !can(c, 'pay')) throw new HttpError(403, 'You are not allowed to do this. Ask the owner if you need it.'); };
/** For every screen: which printers there are and what they print. How they are connected stays with the station, except an address on the Wi-Fi, which the app on any phone can use directly. */
export async function stations(env: AppEnv): Promise<Station[]> {
  const rows = await all<Row>(env, `SELECT * FROM print_stations WHERE printers != '[]' ORDER BY added_at DESC`), on = rows.length > 1 ? await floor(env).awake(rows.map((r) => r.id)) : [];
  // With more than one computer, the ones that are on come first, because the first that fits is used.
  return rows.sort((a, b) => Number(on.includes(b.id)) - Number(on.includes(a.id))).map((s) => ({ id: s.id, name: s.name, printers: (JSON.parse(s.printers) as Kept[]).map(({ target, port, spare, ...p }) => ({ ...p, direct: p.how === 'wifi' ? { host: target, port: port || 9100 } : spare && p.how !== 'picture' ? { host: spare, port: 9100 } : undefined })) }));
}
export async function list(c: Ctx) {
  const rows = await all<Row>(c.env, 'SELECT * FROM print_stations ORDER BY added_at'), on = rows.length ? await floor(c.env).awake(rows.map((r) => r.id)) : [];
  return rows.map((r) => ({ id: r.id, name: r.name, on: on.includes(r.id), printers: (JSON.parse(r.printers) as Kept[]).map((p) => p.name) }));
}
/** Makes the key for one computer. It opens nothing but that computer's own prints. */
export async function add(c: Ctx) {
  mayManage(c);
  if ((await one<{ n: number }>(c.env, 'SELECT count(*) n FROM print_stations'))!.n >= 20) throw new HttpError(400, 'Remove a computer that is no longer used first');
  const sid = crypto.randomUUID(), token = random(), name = str(c.body.name, 'Name', 40, true);
  // Ones that were never finished (a file that was never opened) do not pile up.
  await save(c.env, [stmt(c.env, `DELETE FROM print_stations WHERE printers = '[]' AND added_at < ?`, Date.now() - 864e5), stmt(c.env, 'INSERT INTO print_stations (id, name, token_hash, added_by, added_at) VALUES (?,?,?,?,?)', sid, name, await sha256(token), c.user.name, Date.now()), audit(c, 'Prepared a computer for printing', name)]);
  return { id: sid, token };
}
export async function setPrinters(c: Ctx) {
  mayManage(c);
  const sid = id(c.params[0]), printers: Kept[] = arr(c.body.printers, 'Printers', 12).map((p) => ({ id: id(p.id), name: str(p.name, 'Name', 60, true), how: oneOf(p.how, HOWS, 'Connection'), paper: oneOf(p.paper, PAPERS, 'Paper'), cut: !!p.cut, drawer: !!p.drawer, duties: strs(p.duties, 'What it prints', 12, 64), target: str(p.target, 'Printer', 400, true), port: int(p.port ?? 0, 'Port', 0, 65535), spare: str(p.spare, 'Wi-Fi address', 60) }));
  const r = await stmt(c.env, 'UPDATE print_stations SET printers = ? WHERE id = ?', JSON.stringify(printers), sid).run();
  if (!r.meta.changes) throw new HttpError(404, 'This computer has to be prepared for printing again');
  tell(c, { t: 'start' });
  return { ok: true };
}
export async function remove(c: Ctx) {
  mayManage(c);
  const sid = id(c.params[0]);
  await save(c.env, [stmt(c.env, 'DELETE FROM prints WHERE station_id = ?', sid), stmt(c.env, 'DELETE FROM print_stations WHERE id = ?', sid), audit(c, 'Removed a computer for printing')]);
  c.later(floor(c.env).drop('station:' + sid)); tell(c, { t: 'start' });
  return { ok: true };
}

/** A phone leaves a finished paper. The same paper sent twice is one paper. */
export async function send(c: Ctx) {
  const b = c.body, sid = id(b.station), pid = id(b.printer), s = await one<Row>(c.env, 'SELECT * FROM print_stations WHERE id = ?', sid), p = s && (JSON.parse(s.printers) as Kept[]).find((x) => x.id === pid);
  if (!p) throw new HttpError(404, 'That printer was removed. Look in Settings, Printing.');
  const data = p.how === 'picture' ? JSON.stringify({ pictures: strs(b.pictures, 'Paper', 12, 1_300_000), mm: Number(b.mm) || 72 }) : JSON.stringify({ data: str(b.data, 'Paper', 1_400_000, true) }), now = Date.now();
  // A bill is wanted while the customer stands there. A kitchen ticket is still wanted when the computer comes back a little later.
  await save(c.env, [stmt(c.env, 'DELETE FROM prints WHERE at < ?', now - 36e5), stmt(c.env, 'INSERT INTO prints (id, station_id, printer_id, data, at, until) VALUES (?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING', id(b.id), sid, pid, data, now, now + (b.ticket ? 30 : 3) * 60e3)]);
  return { on: await floor(c.env).poke(sid), name: s!.name };
}
/** What became of papers this phone sent. `cancel` takes back the ones that nobody collected yet. */
export async function state(c: Ctx) {
  const ids = JSON.stringify(arr(c.body.ids, 'Prints', 20).map((x) => id(x)));
  const gone = c.body.cancel ? await all<{ id: string }>(c.env, `UPDATE prints SET done_at = ?, error = 'cancelled', data = '' WHERE done_at IS NULL AND taken_at IS NULL AND id IN (SELECT value FROM json_each(?)) RETURNING id`, Date.now(), ids) : [];
  return { cancelled: gone.map((x) => x.id), prints: await all(c.env, 'SELECT id, taken_at, done_at, error FROM prints WHERE id IN (SELECT value FROM json_each(?))', ids) };
}

/** The printing program's own door: it has a key instead of a signed-in person, and can only do these three things. */
export async function program(req: Request, env: AppEnv, path: string): Promise<Response> {
  const key = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('authorization') ?? '')?.[1], s = key ? await one<Row>(env, 'SELECT * FROM print_stations WHERE token_hash = ?', await sha256(key)) : null;
  if (!s) throw new HttpError(401, 'This computer was removed from printing');
  if (path === 'print/live' && req.headers.get('upgrade') === 'websocket') return floor(env).fetch('https://floor/', { headers: { upgrade: 'websocket', 'x-user': 'station:' + s.id, 'x-station': '1' } });
  if (path === 'print/next' && req.method === 'GET') {
    const now = Date.now(), kept = JSON.parse(s.printers) as Kept[];
    // One at a time, oldest first. One that was collected but never answered for is offered again: the program knows which it printed.
    const [p] = await all(env, `UPDATE prints SET taken_at = ?1 WHERE id = (SELECT id FROM prints WHERE station_id = ?2 AND done_at IS NULL AND until > ?1 AND (taken_at IS NULL OR taken_at < ?3) ORDER BY at, rowid LIMIT 1) RETURNING id, printer_id, data`, now, s.id, now - 20e3);
    if (!p) return Response.json({ print: null });
    const to = kept.find((x) => x.id === p.printer_id);
    if (!to) { await stmt(env, `UPDATE prints SET done_at = ?, error = 'That printer was removed', data = '' WHERE id = ?`, now, p.id).run(); return Response.json({ print: { id: p.id, skip: true } }); }
    return Response.json({ print: { id: p.id, how: to.how, target: to.target, port: to.port, spare: to.spare, ...JSON.parse(p.data) } });
  }
  if (path === 'print/done' && req.method === 'POST') {
    const b: any = await req.json().catch(() => ({})), error = str(b.error, 'Message', 300), pid = id(b.id);
    // `again`: nothing reached the printer, so it may be tried again. Anything else would risk printing twice.
    if (error && b.again) await stmt(env, 'UPDATE prints SET taken_at = NULL, error = ? WHERE id = ? AND station_id = ? AND done_at IS NULL', error, pid, s.id).run();
    else await stmt(env, `UPDATE prints SET done_at = ?, error = ?, data = '' WHERE id = ? AND station_id = ? AND done_at IS NULL`, Date.now(), error, pid, s.id).run();
    return Response.json({ ok: true });
  }
  throw new HttpError(404, 'Not found');
}
