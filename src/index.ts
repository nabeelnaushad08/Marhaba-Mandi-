import { type AppEnv, type Ctx, HttpError, all, menu, one, settings } from './lib';
import type { Perm } from '../shared/access';
import type { Start } from '../shared/types';
import * as auth from './auth';
import * as orders from './orders';
import { nextNumber } from './numbers';
import * as money from './money';
import * as M from './menu';
import * as people from './customers';
import * as wa from './whatsapp';
import * as bk from './backup';
import * as web from './online';
import { listen } from './floor';
import * as prints from './prints';
export { Floor } from './floor';

async function start(c: Ctx): Promise<Start> {
  // A rider's phone gets no menu costs, no orders and no customers.
  if (web.little(c)) { const s = await settings(c.env); return { user: c.user, settings: s, categories: [], items: [], groups: [], offers: [], tables: [], orders: [], shift: null, reservations: [], waiting: 0, at: Date.now(), stations: [] }; }
  const [s, m, tables, open, shift, reservations, waiting, stations] = await Promise.all([settings(c.env), menu(c.env), all(c.env, 'SELECT * FROM dining_tables WHERE active = 1 ORDER BY sort'), orders.active(c.env), money.openShift(c.env), people.upcoming(c.env), orders.waiting(c.env), prints.stations(c.env)]);
  // What a dish costs to make is for people who may see profit.
  const items = c.user.perms.includes('menu') || c.user.perms.includes('reports') ? m.items : m.items.map((i) => ({ ...i, portions: i.portions.map(({ cost, ...p }) => p) }));
  return { user: c.user, settings: s, ...m, items, tables, orders: open, shift, reservations, waiting, at: Date.now(), stations };
}

type Handler = (c: Ctx) => Promise<unknown>;
/** Who may use each address. An empty text means anyone who is signed in. */
const ROUTES: [method: string, path: string, who: Perm | Perm[] | '', run: Handler][] = [
  ['GET', 'start', '', start], ['GET', 'live', '', listen],
  ['POST', 'orders', 'order', orders.create], ['GET', 'orders/:id', ['order', 'pay', 'reports'], orders.single], ['POST', 'orders/:id/add', 'order', orders.add], ['POST', 'orders/:id/edit', 'order', orders.edit],
  ['POST', 'orders/:id/cancel', 'order', orders.cancelLines], ['POST', 'orders/:id/pay', 'pay', orders.pay], ['POST', 'orders/:id/refund', 'pay', orders.refund], ['POST', 'orders/:id/split', 'order', orders.split],
  ['POST', 'orders/:id/join', 'order', orders.join], ['POST', 'orders/:id/print', 'order', orders.printBill], ['POST', 'tickets/:id', '', orders.ticket],
  ['POST', 'jobs/take', '', orders.takeJobs], ['POST', 'jobs/end', '', orders.endJobs], ['POST', 'jobs/left', '', orders.leftJobs], ['POST', 'orders/:id/reopen', 'order', orders.reopen], ['POST', 'orders/:id/payments', 'pay', orders.changePayments], ['GET', 'orders/:id/history', ['pay', 'reports'], orders.story],
  ['GET', 'stations', '', prints.list], ['POST', 'stations', '', prints.add], ['PUT', 'stations/:id', '', prints.setPrinters], ['DELETE', 'stations/:id', '', prints.remove], ['POST', 'prints', ['order', 'pay', 'online'], prints.send], ['POST', 'prints/state', ['order', 'pay', 'online'], prints.state],
  ['POST', 'numbers', 'settings', nextNumber], ['GET', 'bills', ['pay', 'reports'], orders.bills],
  ['GET', 'till', 'till', money.till], ['GET', 'till/:id', 'till', money.shift], ['POST', 'till/open', 'till', money.openTill], ['POST', 'till/move', 'till', money.moveCash], ['POST', 'till/close', 'till', money.closeTill],
  ['GET', 'expenses', 'expenses', money.expenses], ['POST', 'expenses', 'expenses', money.addExpense], ['DELETE', 'expenses/:id', 'reports', money.removeExpense], ['GET', 'report', 'reports', money.report],
  ['POST', 'pictures', 'menu', M.savePicture], ['PUT', 'items/:id', 'menu', M.saveItem], ['DELETE', 'items/:id', 'menu', M.removeItem], ['POST', 'items/:id/stock', 'soldout', M.stock],
  ['PUT', 'categories', 'menu', M.saveCategories], ['PUT', 'groups/:id', 'menu', M.saveGroup], ['DELETE', 'groups/:id', 'menu', M.removeGroup], ['PUT', 'offers/:id', 'menu', M.saveOffer], ['DELETE', 'offers/:id', 'menu', M.removeOffer],
  ['PUT', 'tables', 'settings', M.saveTables], ['PUT', 'settings', 'settings', M.saveSettings], ['GET', 'history', 'settings', M.history],
  ['GET', 'online', 'online', web.board], ['POST', 'online/pause', 'online', web.pause], ['POST', 'online/:id/accept', 'online', web.accept], ['POST', 'online/:id/decline', 'online', web.decline], ['POST', 'online/:id/paid', 'online', web.paid], ['POST', 'online/:id/refuse', 'online', web.refuseSlip], ['POST', 'online/:id/slip', 'online', web.staffSlip],
  ['POST', 'online/:id/plan', 'online', web.plan], ['POST', 'online/:id/rider', 'online', web.assign], ['POST', 'online/:id/step', 'online', web.step], ['GET', 'slips/:id', 'online', web.slip], ['POST', 'riders/:id/cash', 'pay', web.handover],
  ['GET', 'checks', 'pay', web.checks], ['POST', 'checks', 'pay', web.countDay], ['POST', 'checks/:id', 'pay', web.tick], ['GET', 'rides', 'deliver', web.rides], ['POST', 'rides/at', 'deliver', web.rideAt], ['POST', 'rides/:id', 'deliver', web.rideStep],
  ['GET', 'customers', 'customers', people.customers], ['GET', 'customers/find', 'order', people.find], ['GET', 'customers/:id', 'customers', people.customer], ['PUT', 'customers/:id', 'customers', people.saveCustomer], ['DELETE', 'customers/:id', 'messages', people.removeCustomer],
  ['PUT', 'customer-groups/:id', 'customers', people.saveGroup], ['DELETE', 'customer-groups/:id', 'customers', people.removeGroup], ['PUT', 'reservations/:id', 'reserve', people.reserve],
  ['GET', 'messages', 'messages', wa.messages], ['POST', 'messages/count', 'messages', wa.count], ['GET', 'messages/:id', 'messages', wa.message], ['POST', 'messages/:id', 'messages', wa.startMessage], ['POST', 'messages/:id/stop', 'messages', wa.stopMessage], ['POST', 'sends/:id', 'messages', wa.sentByHand],
  ['GET', 'whatsapp', 'messages', wa.connection], ['POST', 'whatsapp', 'settings', wa.connect], ['DELETE', 'whatsapp', 'settings', wa.disconnect],
  ['GET', 'staff', 'settings', auth.staff], ['PUT', 'staff/:id', 'settings', auth.saveStaff], ['GET', 'approvers/:id', '', auth.approvers],
  ['GET', 'devices', 'settings', auth.devices], ['DELETE', 'devices/:id', 'settings', auth.removeDevice], ['POST', 'devices/code', 'settings', auth.pairCode], ['POST', 'devices/this', 'settings', auth.trustThis],
  ['GET', 'backup/:id', 'settings', bk.download], ['GET', 'drive', 'settings', bk.driveState], ['POST', 'drive', 'settings', bk.connectDrive], ['DELETE', 'drive', 'settings', bk.disconnectDrive], ['POST', 'drive/now', 'settings', bk.backupNow], ['GET', 'drive/callback', 'settings', bk.driveCallback],
];
const TABLE = ROUTES.map(([method, path, who, run]) => ({ method, who, run, re: new RegExp('^' + path.replace(/:id/g, '([A-Za-z0-9_-]{1,64})') + '$') }));

async function api(req: Request, env: AppEnv, url: URL, ctx: ExecutionContext): Promise<Response> {
  const path = url.pathname.slice(5), change = req.method !== 'GET';
  if (path.startsWith('print/')) return prints.program(req, env, path);
  // Another website cannot make a signed-in browser change anything here.
  if (change && req.headers.get('origin') !== url.origin) throw new HttpError(403, 'Request refused');
  if (path === 'health') return Response.json({ ok: true });
  if (path === 'door') return Response.json(await auth.door(env, req));
  if (Number(req.headers.get('content-length') ?? 0) > 1_500_000) throw new HttpError(413, 'That is too large');
  const body = change && req.headers.get('content-type')?.startsWith('application/json') ? await req.json().catch(() => { throw new HttpError(400, 'Request is not valid'); }) : {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Request is not valid');
  const open: Record<string, (e: AppEnv, r: Request, b: any) => Promise<Response>> = { setup: auth.setup, login: auth.login, pin: auth.pinLogin, logout: auth.logout, pair: auth.pair };
  if (req.method === 'POST' && Object.hasOwn(open, path)) return open[path](env, req, body);
  const me = await auth.currentUser(env, req);
  if (!me) throw new HttpError(401, 'Please sign in');
  const hit = TABLE.find((t) => t.method === req.method && t.re.test(path));
  if (!hit) throw new HttpError(404, 'Not found');
  if (hit.who && ![hit.who].flat().some((p) => me.user.perms.includes(p))) throw new HttpError(403, 'You are not allowed to do this. Ask the owner if you need it.');
  const out = await hit.run({ env, req, url, params: hit.re.exec(path)!.slice(1), body: body as Ctx['body'], ...me, later: (p) => ctx.waitUntil(p) });
  return out instanceof Response ? out : Response.json(out);
}

/** The bill a customer opens from WhatsApp. The address holds a long random code, and the page shows no phone number. */
async function publicBill(env: AppEnv, token: string): Promise<Response> {
  const o = /^[0-9a-f]{24}$/.test(token) ? (await orders.load(env, 'token = ?1', token))[0] : undefined;
  if (!o || o.status === 'cancelled') return Response.json({ error: 'This bill could not be found' }, { status: 404 });
  const s = await settings(env);
  return Response.json({ shop: s.shop, receipt: s.receipt, sales: { methods: s.sales.methods }, order: { ...o, customer_phone: '', address: '', customer_id: null, token: '', note: '' } }, { headers: { 'x-robots-tag': 'noindex', 'cache-control': 'no-store' } });
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/hook/whatsapp') return await wa.hook(env, req, url);
      if (url.pathname.startsWith('/pic/')) {
        const p = await one(env, 'SELECT mime, data FROM pictures WHERE id = ?', url.pathname.slice(5));
        return p ? new Response(new Uint8Array(p.data), { headers: { 'content-type': p.mime, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } }) : new Response('Not found', { status: 404 });
      }
      if (url.pathname.startsWith('/r/')) return url.searchParams.has('data') ? await publicBill(env, url.pathname.slice(3)) : env.ASSETS.fetch(new Request(url.origin + '/', { headers: req.headers }));
      if (url.pathname.startsWith('/shop/')) { const r = await web.shop(req, env, url, (p) => ctx.waitUntil(p)), h = new Headers(r.headers); h.set('cache-control', 'no-store'); return new Response(r.body, { status: r.status, headers: h }); }
      if (url.pathname.startsWith('/api/')) { const r = await api(req, env, url, ctx); if (r.status !== 101 && !r.headers.has('cache-control')) { const h = new Headers(r.headers); h.set('cache-control', 'no-store'); return new Response(r.body, { status: r.status, headers: h }); } return r; }
      return env.ASSETS.fetch(req);
    } catch (e) {
      if (e instanceof HttpError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
      console.error('Request failed', url.pathname, e instanceof Error ? e.stack : String(e));
      return Response.json({ error: 'Something went wrong on the server. Try again.' }, { status: 500 });
    }
  },
  async scheduled(ev, env, ctx) {
    const night = ev.cron === '0 23 * * *';
    for (const job of [web.tidy(env, night, (p) => ctx.waitUntil(p)), night ? bk.backup(env) : wa.work(env)]) ctx.waitUntil(job.catch((e) => console.error('Request failed schedule', String(e))));
  },
} satisfies ExportedHandler<AppEnv>;
