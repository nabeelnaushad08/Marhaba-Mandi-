// Orders, from the first dish to the paid bill. The server works out every bill itself and never trusts a total from a screen.
import { type AppEnv, type Ctx, HttpError, all, arr, audit, can, flag, id, int, menu, mustHaveChanged, one, oneOf, optId, optInt, random, rulesOf, save, settings, stmt, str, strs, tell, today } from './lib';
import { type Billable, type Line, type Manual, type OrderType, type Pick, TYPES, offlineNumber, owing, phone, priced, rs, totals } from '../shared/calc';
import type { Job, Order, Ticket } from '../shared/types';
import type { Settings } from '../shared/settings';
import { allowed } from './auth';
import { saveNumbered } from './numbers';
import { sendReceipt } from './whatsapp';

const order = (r: any): Order => ({ ...r, offers: JSON.parse(r.offers), manual: JSON.parse(r.manual), charges: JSON.parse(r.charges), lines: [], tickets: [], payments: [] });
/** Orders with everything in them. `where` picks from the orders table. */
export async function load(env: AppEnv, where: string, ...b: unknown[]): Promise<Order[]> {
  const pick = `SELECT id FROM orders WHERE ${where}`, q = (sql: string) => stmt(env, sql, ...b);
  const [o, l, t, p] = await env.DB.batch<any>([q(`SELECT * FROM orders WHERE ${where} ORDER BY opened_at`), q(`SELECT * FROM order_lines WHERE order_id IN (${pick}) ORDER BY rowid`), q(`SELECT * FROM tickets WHERE order_id IN (${pick}) ORDER BY seq`), q(`SELECT * FROM payments WHERE order_id IN (${pick}) ORDER BY at`)]);
  const out = o.results.map(order), by = new Map(out.map((x) => [x.id, x]));
  for (const { order_id, cost, cancel_reason, ...x } of l.results) by.get(order_id)?.lines.push({ ...x, extras: JSON.parse(x.extras) });
  for (const { order_id, ...x } of t.results) by.get(order_id)?.tickets.push(x);
  for (const { order_id, day, shift_id, ...x } of p.results) by.get(order_id)?.payments.push(x);
  return out;
}
export const get = async (env: AppEnv, oid: string) => { const o = (await load(env, 'id = ?1', oid))[0]; if (!o) throw new HttpError(404, 'That order no longer exists'); return o; };
/** What the counter and the kitchen are busy with: unpaid orders, and paid ones still being cooked. */
export const active = (env: AppEnv) => load(env, `status = 'open' OR id IN (SELECT order_id FROM tickets WHERE state <> 'served' AND at > ${Date.now() - 12 * 36e5})`);
export const waiting = async (env: AppEnv) => (await one<{ n: number }>(env, 'SELECT count(*) n FROM print_jobs WHERE done = 0 AND at > ? AND (station <> \'receipt\' OR at > ?)', Date.now() - LATE, Date.now() - LATE_BILL))!.n;
/** Older papers no longer come out by themselves: nobody wants the tickets of an hour ago when a printer comes back. */
const LATE = 30 * 60e3;
/** A bill is only wanted while the customer stands there. */
const LATE_BILL = 3 * 60e3;

export async function shown(c: Ctx, oid: string): Promise<Order> {
  const [o, w] = await Promise.all([get(c.env, oid), waiting(c.env)]);
  tell(c, { t: 'order', order: o, waiting: w });
  if (o.type === 'deliver' || o.web) tell(c, { t: 'trips' });
  return o;
}
const picks = (v: unknown): Pick[] => arr(v, 'Dishes', 100).map((p) => ({ id: id(p.id), item_id: id(p.item_id), portion_id: id(p.portion_id), options: arr(p.options ?? [], 'Choices', 30).map((x) => id(x)), qty: int(p.qty, 'Quantity', 1, 500), note: str(p.note, 'Note', 200), ...(p.own ? { own: { name: str(p.own.name, 'Name of the dish', 80, true), price: int(p.own.price, 'Price', 0, 1e9), station: id(p.own.station, 'Station') } } : {}) }));

interface Base { id: string; type: OrderType; manual: Manual | null; delivery_fee: number; fixed?: number; opened_at?: number }
/** A bill that is being corrected keeps the offers of the time it was made. */
async function reckon(c: Ctx, s: Settings, o: Base, lines: Billable[], offers: Parameters<typeof rulesOf>[1], at = o.fixed ? o.opened_at! : Date.now()) { return totals(lines, o.type, o.manual, o.delivery_fee, rulesOf(s, offers), at); }
const sums = (t: ReturnType<typeof totals>) => [t.subtotal, JSON.stringify(t.offers), t.offerTotal, t.manual, JSON.stringify(t.charges), t.rounding, t.total];
const SUMS = 'subtotal = ?, offers = ?, offer_total = ?, manual_total = ?, charges = ?, rounding = ?, total = ?';
/** Saves new totals only if nobody changed the order since it was read. */
const update = (env: AppEnv, o: Order, t: ReturnType<typeof totals>, more = '', ...b: unknown[]) => [stmt(env, `UPDATE orders SET rev = rev + 1, ${SUMS}${more} WHERE id = ? AND rev = ? AND status = ?`, ...sums(t), ...b, o.id, o.rev, o.status), mustHaveChanged(env)];
const line = (env: AppEnv, oid: string, l: Omit<Line, 'cancelled'>, cost: number | null, cancelled = 0, reason = '') => stmt(env, 'INSERT INTO order_lines (id, order_id, ticket_id, item_id, category_id, name, name2, portion, price, cost, extras, qty, note, station, cancelled, cancel_reason) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', l.id, oid, l.ticket_id, l.item_id, l.category_id, l.name, l.name2, l.portion, l.price, cost, JSON.stringify(l.extras), l.qty, l.note, l.station, cancelled, reason);
const isOpen = (o: Order) => { if (o.status !== 'open') throw new HttpError(409, o.status === 'paid' ? 'This order is already paid' : 'This order was cancelled', 'closed'); };

interface Sent { lines: Line[]; list: D1PreparedStatement[]; jobs: string[] }
/** New dishes for the kitchen: one ticket for each station, and a printing job for each ticket. */
function send(c: Ctx, s: Settings, m: Awaited<ReturnType<typeof menu>>, oid: string, wanted: Pick[], seq: number, { offline = false, quiet = false } = {}): Sent {
  const out: Sent = { lines: [], list: [], jobs: [] }, tickets = new Map<string, string>();
  for (const p of wanted) {
    const l = priced(p, m), item = m.items.find((i) => i.id === p.item_id);
    if (typeof l === 'string') throw new HttpError(409, l, 'menu');
    if (p.own && !can(c, 'pay')) throw new HttpError(403, 'Only the cashier can add something that is not on the menu');
    if (p.own && !s.kitchen.stations.some((k) => k.id === l.station)) throw new HttpError(400, 'Choose where it is made');
    if (item && !item.available && !offline) throw new HttpError(409, `${item.name} is sold out`, 'left');
    if (!tickets.has(l.station)) tickets.set(l.station, crypto.randomUUID());
    const full = { ...l, ticket_id: tickets.get(l.station)! };
    out.lines.push(full);
    out.list.push(line(c.env, oid, full, item?.portions.find((x) => x.id === p.portion_id)!.cost ?? null));
    if (item && item.left !== null) out.list.push(stmt(c.env, `UPDATE items SET left = ${offline ? 'max(0, left - ?)' : 'left - ?'} WHERE id = ? AND left IS NOT NULL`, p.qty, p.item_id));
  }
  const k = cook(c, s, oid, tickets, seq, { offline, quiet }); out.list.push(...k.list); out.jobs = k.jobs;
  return out;
}
/** Tickets for the kitchen, by station. `quiet`: the dishes were already served and only missing on the bill. */
function cook(c: Ctx, s: Settings, oid: string, tickets: Map<string, string>, seq: number, { offline = false, quiet = false } = {}) {
  const list: D1PreparedStatement[] = [], jobs: string[] = [], at = Date.now(), here = arr(c.body.prints ?? [], 'Printers', 10).map((x) => id(x));
  for (const [station, tid] of tickets) {
    list.push(stmt(c.env, 'INSERT INTO tickets (id, order_id, seq, station, state, at, by_name) VALUES (?,?,?,?,?,?,?)', tid, oid, seq, station, s.kitchen.use_screen && !quiet ? 'new' : 'served', at, c.user.name));
    // One printed at the counter without internet is already on paper.
    if (s.kitchen.print_tickets && !offline && !quiet) { const jid = crypto.randomUUID(); list.push(job(c.env, jid, 'ticket', station, oid, tid, {}, here.includes(station))); if (here.includes(station)) jobs.push(jid); }
  }
  return { list, jobs };
}
const nextSeq = (o: Order) => Math.max(0, ...o.tickets.map((t) => t.seq)) + 1;
const job = (env: AppEnv, jid: string, kind: string, station: string, oid: string, tid: string, extra: unknown, taken: boolean) => stmt(env, 'INSERT INTO print_jobs (id, kind, station, order_id, ticket_id, extra, at, taken_at) VALUES (?,?,?,?,?,?,?,?)', jid, kind, station, oid, tid, JSON.stringify(extra), Date.now(), taken ? Date.now() : null);

async function customer(c: Ctx, v: any): Promise<{ id: string | null; name: string; phone: string; address: string; list: D1PreparedStatement[] }> {
  const name = str(v?.name, 'Customer name', 80), raw = str(v?.phone, 'Phone', 30), p = phone(raw), address = str(v?.address, 'Address', 200);
  if (raw && !p) throw new HttpError(400, 'That phone number is not complete');
  if (!p) return { id: null, name, phone: '', address, list: [] };
  const old = await one(c.env, 'SELECT id, name, address FROM customers WHERE phone = ?', p), cid = old?.id ?? crypto.randomUUID();
  return { id: cid, name: name || old?.name || '', phone: p, address: address || old?.address || '', list: [stmt(c.env, `INSERT INTO customers (id, name, phone, address, offers_ok, added_at) VALUES (?1,?2,?3,?4,?5,?6)
    ON CONFLICT (phone) DO UPDATE SET name = CASE WHEN ?2 <> '' THEN ?2 ELSE name END, address = CASE WHEN ?4 <> '' THEN ?4 ELSE address END, offers_ok = CASE WHEN ?7 THEN ?5 ELSE offers_ok END`, cid, name, p, address, flag(v.offers_ok), Date.now(), v.offers_ok === undefined ? 0 : 1)] };
}
async function byHand(c: Ctx, s: Settings, v: any, net: number): Promise<{ manual: Manual | null; by: string }> {
  if (!v) return { manual: null, by: '' };
  const kind = oneOf(v.kind, ['percent', 'amount'] as const, 'Discount'), manual = { kind, value: int(v.value, 'Discount', 1, kind === 'percent' ? 10000 : 1e10) };
  const bp = kind === 'percent' ? manual.value : net ? Math.round((manual.value * 10000) / net) : 10000;
  return { manual, by: can(c, 'pay') && bp <= s.sales.free_discount ? '' : await allowed(c, 'discount') };
}
const place = async (c: Ctx, v: any, type: OrderType) => {
  const tid = type === 'dine' ? optId(v.table_id, 'Table') : null, t = tid ? await one(c.env, 'SELECT name FROM dining_tables WHERE id = ?', tid) : null;
  return { table_id: t ? tid : null, table_name: (t?.name as string) ?? '', guests: optInt(v.guests, 'Guests', 0, 500) ?? 0 };
};

/** A delivery the staff wrote down, usually from a phone call. It is followed on the same board as online orders. */
function phoneTrip(c: Ctx, oid: string, at: number, v: any) {
  const lat = spot(v?.lat, 90), lng = spot(v?.lng, 180), pay = v?.pay === undefined ? null : oneOf(v.pay, ['cash', 'card', 'bank'] as const, 'Payment way');
  return stmt(c.env, `INSERT INTO deliveries (id, source, type, token, code, state, pay, lat, lng, at, accepted_at) VALUES (?1,'phone','deliver',?2,?3,'accepted',coalesce(?4,'cash'),?5,?6,?7,?7)
    ON CONFLICT (id) DO UPDATE SET pay = coalesce(?4, pay), lat = CASE WHEN ?8 THEN ?5 ELSE lat END, lng = CASE WHEN ?8 THEN ?6 ELSE lng END`, oid, random(16), code(), pay, lat, lng, at, v && 'lat' in v ? 1 : 0);
}
export const spot = (v: unknown, most: number) => (typeof v === 'number' && Math.abs(v) <= most ? Math.round(v * 1e6) / 1e6 : null);
/** A few letters to say on the phone and to write on a bank transfer. */
export const code = () => [...crypto.getRandomValues(new Uint8Array(5))].map((x) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[x % 31]).join('');

/** An order the customer made on the website, once the restaurant accepts it. Its price is the one the customer agreed to. */
export interface Agreed { at: number; total: number; more: D1PreparedStatement[] }
export const create = (c: Ctx) => make(c, c.body);
export async function make(c: Ctx, b: Record<string, any>, web?: Agreed): Promise<{ order: Order; jobs: Job[]; bill_job?: string }> {
  const oid = id(b.id), again = await one(c.env, 'SELECT id FROM orders WHERE id = ?', oid);
  // The same order sent twice (a slow connection, a second press) is one order.
  if (again) return { order: await get(c.env, oid), jobs: [] };
  const [s, m] = await Promise.all([settings(c.env), menu(c.env)]), offline = b.offline as { no: string; at: number } | undefined;
  const type = oneOf(b.type, Object.keys(TYPES) as OrderType[], 'Kind of order'), wanted = picks(b.picks);
  if (!wanted.length) throw new HttpError(400, 'Add at least one dish');
  if (offline && !can(c, 'pay')) throw new HttpError(403, 'You are not allowed to do this');
  const at = offline ? int(offline.at, 'Time', Date.now() - 7 * 864e5, Date.now() + 6e5) : Date.now(), day = today(s, at), who = await customer(c, b.customer), where = await place(c, b, type);
  const sent = send(c, s, m, oid, wanted, 1, { offline: !!offline }), via = type === 'take' ? str(b.via, 'Kind of delivery', 24) : '', fee = type === 'deliver' ? optInt(b.delivery_fee, 'Delivery fee') ?? s.sales.delivery_fee : via ? optInt(b.delivery_fee, 'Delivery charge') ?? 0 : 0;
  const net = totals(sent.lines, type, null, fee, rulesOf(s, m.offers), at), hand = offline ? { manual: b.manual ?? null, by: '' } : await byHand(c, s, b.manual, net.subtotal - net.offerTotal);
  const t = await reckon(c, s, { id: oid, type, manual: hand.manual, delivery_fee: fee }, sent.lines, m.offers, web?.at ?? at), expect = web ? web.total : optInt(b.expect, 'Total');
  if ((offline || web) && expect !== null && expect !== t.total) { t.rounding += expect - t.total; t.total = expect; } // The customer already paid this. The history says it differed.
  else if (expect !== null && expect !== t.total) throw new HttpError(409, `The total is now ${rs(t.total)}. A price or an offer changed. Look at the bill again.`, 'total');
  const list: D1PreparedStatement[] = [...who.list], no = offline ? str(offline.no, 'Number', 12, true) : null;
  if (no && !/^[A-Z0-9]{2}-\d{1,4}$/.test(no)) throw new HttpError(400, 'Number is not valid');
  const cols = 'id, day, type, table_id, table_name, guests, customer_id, customer_name, customer_phone, address, note, token, manual, manual_reason, delivery_fee, opened_by, opened_by_id, opened_at, subtotal, offers, offer_total, manual_total, charges, rounding, total';
  const vals = [oid, day, type, where.table_id, where.table_name, where.guests, who.id, who.name, who.phone, who.address, str(b.note, 'Note', 300), random(12), JSON.stringify(hand.manual), str(b.manual_reason, 'Reason', 100), fee, c.user.name, c.user.id, at, ...sums(t)];
  const rest = [...sent.list];
  if (via) rest.push(stmt(c.env, 'UPDATE orders SET via = ? WHERE id = ?', via, oid));
  if (hand.manual) rest.push(audit(c, 'Discount by hand', `${rs(t.manual)}${hand.by ? `, allowed by ${hand.by}` : ''}`, oid));
  if (offline && t.rounding) rest.push(audit(c, 'Bill made without internet', `${no}: the total differed by ${rs(t.rounding)}`, oid));
  if (web) rest.push(stmt(c.env, 'UPDATE orders SET web = 1 WHERE id = ?', oid), ...web.more);
  else if (type === 'deliver') rest.push(phoneTrip(c, oid, at, b.trip));
  if (b.pay) rest.push(...(await payment(c, s, { id: oid, total: t.total, paid: 0, number: '' }, b.pay, at, !!offline)));
  const bill = b.pay && !offline ? along(c, oid, b.bill) : null; if (bill) rest.push(bill.job);
  const marks = vals.map(() => '?').join(',');
  if (no) await save(c.env, [...list, stmt(c.env, `INSERT INTO orders (no, number, ${cols}) VALUES (?,?,${marks})`, no, offlineNumber(s.sales.prefix, day, no), ...vals), ...rest]);
  else await saveNumbered(c.env, s, day, (n) => [...list, stmt(c.env, `INSERT INTO orders (no, number, ${cols}) SELECT ${n.columns}, ${marks} ${n.from}`, ...n.values, ...vals, n.key), ...rest]);
  const o = await shown(c, oid);
  if (m.items.some((i) => i.left !== null && wanted.some((w) => w.item_id === i.id))) tell(c, { t: 'start' });
  after(c, s, o);
  return { order: o, jobs: await jobs(c.env, sent.jobs), ...(bill ? { bill_job: bill.id } : {}) };
}
/** The bill of a sale finished on a phone, printed at the counter in the same moment as its kitchen ticket. */
function along(c: Ctx, oid: string, v: any): { id: string; job: D1PreparedStatement } | null {
  if (!v) return null;
  const jid = crypto.randomUUID(); return { id: jid, job: job(c.env, jid, 'sale', 'receipt', oid, '', { n: optInt(v.n, 'Copies', 1, 9) ?? 1, kick: !!v.kick }, false) };
}

export async function add(c: Ctx) {
  const [o, s, m] = await Promise.all([get(c.env, id(c.params[0])), settings(c.env), menu(c.env)]), wanted = picks(c.body.picks);
  if (wanted.length && o.lines.some((l) => l.id === wanted[0].id)) return { order: o, jobs: [] };
  isOpen(o);
  if (!wanted.length) throw new HttpError(400, 'Add at least one dish');
  const sent = send(c, s, m, o.id, wanted, nextSeq(o), { quiet: !!o.fixed && !!c.body.quiet }), t = await reckon(c, s, o, [...o.lines, ...sent.lines], m.offers);
  // A bill already on the table is out of date once something is added.
  await save(c.env, [...update(c.env, o, t, ', bill_at = NULL'), ...sent.list, ...(o.fixed ? [audit(c, 'Added dishes to a bill', `${o.number}: ${sent.lines.map((l) => `${l.qty} ${l.name}`).join(', ')}`, o.id)] : [])]);
  if (m.items.some((i) => i.left !== null && wanted.some((w) => w.item_id === i.id))) tell(c, { t: 'start' });
  return { order: await shown(c, o.id), jobs: await jobs(c.env, sent.jobs) };
}

export async function edit(c: Ctx) {
  const [o, s, m] = await Promise.all([get(c.env, id(c.params[0])), settings(c.env), menu(c.env)]), b = c.body;
  if (o.status === 'paid' && b.customer && Object.keys(b).length === 1) { // Who the bill was for can be filled in later. The money stays as it is.
    if (!can(c, 'pay')) throw new HttpError(403, 'You are not allowed to do this');
    const w = await customer(c, b.customer);
    await save(c.env, [...w.list, stmt(c.env, 'UPDATE orders SET customer_id = ?, customer_name = ?, customer_phone = ?, address = ?, rev = rev + 1 WHERE id = ? AND rev = ?', w.id, w.name, w.phone, w.address, o.id, o.rev), mustHaveChanged(c.env)]);
    return { order: await shown(c, o.id) };
  }
  isOpen(o);
  const type = b.type === undefined ? o.type : oneOf(b.type, Object.keys(TYPES) as OrderType[], 'Kind of order');
  const where = b.table_id === undefined && b.type === undefined && b.guests === undefined ? { table_id: o.table_id, table_name: o.table_name, guests: o.guests } : await place(c, { table_id: b.table_id === undefined ? o.table_id : b.table_id, guests: b.guests ?? o.guests }, type);
  const who = b.customer === undefined ? { id: o.customer_id, name: o.customer_name, phone: o.customer_phone, address: o.address, list: [] } : await customer(c, b.customer);
  const via = type !== 'take' ? '' : b.via === undefined ? o.via : str(b.via, 'Kind of delivery', 24);
  const fee = type === 'take' ? (!via ? 0 : b.delivery_fee === undefined ? (o.type === 'take' ? o.delivery_fee : 0) : int(b.delivery_fee, 'Delivery charge')) : type !== 'deliver' ? 0 : b.delivery_fee === undefined ? (o.type === 'deliver' ? o.delivery_fee : s.sales.delivery_fee) : int(b.delivery_fee, 'Delivery fee');
  const hand = b.manual === undefined ? { manual: o.manual, by: '' } : await byHand(c, s, b.manual, o.subtotal - o.offer_total), reason = b.manual === undefined ? o.manual_reason : str(b.manual_reason, 'Reason', 100);
  const t = await reckon(c, s, { ...o, type, manual: hand.manual, delivery_fee: fee }, o.lines, m.offers);
  const list = [...who.list, ...(type === 'deliver' ? [phoneTrip(c, o.id, Date.now(), b.trip)] : [stmt(c.env, `DELETE FROM deliveries WHERE id = ? AND source = 'phone' AND state = 'accepted' AND money <> 'rider' AND NOT EXISTS (SELECT 1 FROM slips WHERE delivery_id = deliveries.id)`, o.id)]), ...update(c.env, o, t, ', type = ?, table_id = ?, table_name = ?, guests = ?, customer_id = ?, customer_name = ?, customer_phone = ?, address = ?, note = ?, delivery_fee = ?, via = ?, manual = ?, manual_reason = ?', type, where.table_id, where.table_name, where.guests, who.id, who.name, who.phone, who.address, b.note === undefined ? o.note : str(b.note, 'Note', 300), fee, via, JSON.stringify(hand.manual), hand.manual ? reason : '')];
  if (b.manual !== undefined) list.push(audit(c, hand.manual ? 'Discount by hand' : 'Discount taken off', `${o.number}: ${rs(t.manual)}${reason ? `, ${reason}` : ''}${hand.by ? `, allowed by ${hand.by}` : ''}`, o.id));
  await save(c.env, list);
  return { order: await shown(c, o.id) };
}
const enough = (total: number, o: Order) => { if (o.paid - o.refunded > total) throw new HttpError(409, `The customer already paid ${rs(o.paid - o.refunded)}, which is more than the new total. Take fewer dishes, or give money back first.`); };

/** Takes dishes off after they went to the kitchen. The kitchen gets a ticket saying so. */
export async function cancelLines(c: Ctx) {
  const [o, s, m] = await Promise.all([get(c.env, id(c.params[0])), settings(c.env), menu(c.env)]), paid = o.status === 'paid', held = o.paid - o.refunded, reason = str(c.body.reason, 'Reason', 100, true);
  if (!paid) isOpen(o);
  // Whoever allowed the correction already allowed what goes with it.
  const by = !paid && o.fixed && can(c, 'pay') ? '' : await allowed(c, paid || held ? 'refund' : 'cancel');
  const list: D1PreparedStatement[] = [], off: Line[] = [], here = arr(c.body.prints ?? [], 'Printers', 10).map((x) => id(x)), mine: string[] = [];
  let lines = o.lines;
  for (const w of arr(c.body.lines, 'Dishes', 100)) {
    const l = lines.find((x) => x.id === w.id && !x.cancelled), qty = int(w.qty, 'Quantity', 1, 500);
    if (!l || qty > l.qty) throw new HttpError(409, 'That dish changed meanwhile. Look at the order again.', 'changed');
    off.push({ ...l, qty });
    if (qty === l.qty) { lines = lines.map((x) => (x === l ? { ...x, cancelled: 1 } : x)); list.push(stmt(c.env, 'UPDATE order_lines SET cancelled = 1, cancel_reason = ? WHERE id = ?', reason, l.id)); }
    else { lines = lines.map((x) => (x === l ? { ...x, qty: x.qty - qty } : x)); list.push(stmt(c.env, 'UPDATE order_lines SET qty = qty - ? WHERE id = ?', qty, l.id), stmt(c.env, `INSERT INTO order_lines (id, order_id, ticket_id, item_id, category_id, name, name2, portion, price, cost, extras, qty, note, station, cancelled, cancel_reason) SELECT ?, order_id, ticket_id, item_id, category_id, name, name2, portion, price, cost, extras, ?, note, station, 1, ? FROM order_lines WHERE id = ?`, crypto.randomUUID(), qty, reason, l.id)); }
    list.push(stmt(c.env, 'UPDATE items SET left = left + ? WHERE id = ? AND left IS NOT NULL', qty, l.item_id));
  }
  if (!off.length) throw new HttpError(400, 'Choose the dishes to cancel');
  const t = await reckon(c, s, o, lines, m.offers), empty = !lines.some((l) => !l.cancelled), money = empty && held > 0;
  if (paid && !empty) throw new HttpError(409, 'This bill is paid. Correct the bill first, then take dishes off.', 'closed');
  if (money) list.push(...(await handBack(c, s, o, held, c.body.give_back, reason)));
  list.unshift(...update(c.env, o, t, empty ? `, bill_at = NULL, status = 'cancelled', closed_at = ?, closed_by = ?, cancel_reason = ?, let_go = 0, refunded = refunded + ?` : ', bill_at = NULL', ...(empty ? [Date.now(), c.user.name, reason, money ? held : 0] : [])));
  // A ticket with nothing left on it leaves the kitchen screen.
  list.push(stmt(c.env, `UPDATE tickets SET state = 'served' WHERE order_id = ? AND NOT EXISTS (SELECT 1 FROM order_lines l WHERE l.ticket_id = tickets.id AND l.cancelled = 0)`, o.id));
  if (s.kitchen.print_tickets && !c.body.quiet) for (const st of new Set(off.map((l) => l.station))) { const jid = crypto.randomUUID(), there = here.includes(st); list.push(job(c.env, jid, 'cancel', st, o.id, '', { lines: off.filter((l) => l.station === st), reason }, there)); if (there) mine.push(jid); }
  list.push(audit(c, paid ? 'Cancelled a paid bill' : empty ? 'Cancelled an order' : 'Cancelled dishes', `${o.number}: ${off.map((l) => `${l.qty} ${l.name}`).join(', ')}. ${reason}${money ? `. Gave back ${rs(held)}` : ''}${by ? `. Allowed by ${by}` : ''}`, o.id));
  await save(c.env, list);
  if (m.items.some((i) => i.left !== null && off.some((l) => l.item_id === i.id))) tell(c, { t: 'start' });
  if (paid || money) tell(c, { t: 'till' });
  return { order: await shown(c, o.id), jobs: await jobs(c.env, mine) };
}

type Due = { id: string; total: number; paid: number; number: string };
/** `rider`: a rider writes down a card payment at the door. */
export async function payment(c: Ctx, s: Settings, o: Due, v: any, at = Date.now(), offline = false, rider = false): Promise<D1PreparedStatement[]> {
  if (!can(c, 'pay') && !rider) throw new HttpError(403, 'You are not allowed to take payments');
  const rows = arr(v, 'Payments', 10).map((p) => ({ id: id(p.id), method: id(p.method, 'Payment way'), amount: int(p.amount, 'Amount', 0), given: int(p.given ?? 0, 'Amount given'), ref: str(p.ref, 'Slip number', 40) }));
  if (rows.some((r) => !s.sales.methods.some((m) => m.id === r.method && (m.on || offline)) && r.amount)) throw new HttpError(400, 'That way of paying is switched off');
  const sum = rows.reduce((n, r) => n + r.amount, 0), due = o.total - o.paid;
  if (sum > due) throw new HttpError(409, `Only ${rs(due)} is left to pay on this bill`, 'total');
  if (!sum && due) throw new HttpError(400, 'Enter an amount');
  const shift = await one(c.env, 'SELECT id FROM shifts WHERE closed_at IS NULL');
  if (!shift && !offline && rows.some((r) => r.method === 'cash' && r.amount)) throw new HttpError(409, 'Open the cash drawer first', 'till');
  const day = today(s, at), list = rows.filter((r) => r.amount).map((r) => stmt(c.env, 'INSERT INTO payments (id, order_id, day, shift_id, at, method, amount, given, by_name, ref) VALUES (?,?,?,?,?,?,?,?,?,?)', r.id, o.id, day, shift?.id ?? null, at, r.method, r.amount, Math.max(r.given, r.amount), c.user.name, r.ref));
  list.push(stmt(c.env, `UPDATE orders SET paid = paid + ?1, rev = rev + 1, status = CASE WHEN ?2 THEN 'paid' ELSE status END, closed_at = CASE WHEN ?2 THEN coalesce(closed_at, ?3) ELSE closed_at END, closed_by = CASE WHEN ?2 THEN ?4 ELSE '' END WHERE id = ?5`, sum, sum === due ? 1 : 0, at, c.user.name, o.id));
  return list;
}
export async function pay(c: Ctx) {
  const [o, s] = await Promise.all([get(c.env, id(c.params[0])), settings(c.env)]), rows = arr(c.body.payments, 'Payments', 10);
  if (rows.length && o.payments.some((p) => p.id === rows[0].id)) return { order: o };
  isOpen(o);
  const due = owing(o);
  if (int(c.body.expect, 'Total') !== o.total) throw new HttpError(409, `The total is now ${rs(o.total)}. Look at the bill again.`, 'total');
  const who = c.body.customer ? await customer(c, c.body.customer) : null;
  const list = [stmt(c.env, 'UPDATE orders SET rev = rev WHERE id = ? AND rev = ?', o.id, o.rev), mustHaveChanged(c.env), ...(due < 0 ? [...(await handBack(c, s, o, -due, c.body.give_back, 'The bill was corrected')), stmt(c.env, `UPDATE orders SET refunded = refunded + ?, status = 'paid', closed_at = coalesce(closed_at, ?), closed_by = ?, rev = rev + 1 WHERE id = ?`, -due, Date.now(), c.user.name, o.id)] : await payment(c, s, { ...o, paid: o.total - due }, rows))];
  if (o.fixed) list.push(audit(c, 'Finished correcting a bill', `${o.number}: ${o.was === null || o.was === o.total ? rs(o.total) : `${rs(o.was)} before, ${rs(o.total)} now`}${due < 0 ? `, gave back ${rs(-due)}` : ''}`, o.id));
  if (who?.id) list.push(...who.list, stmt(c.env, 'UPDATE orders SET customer_id = ?, customer_name = ?, customer_phone = ? WHERE id = ?', who.id, who.name, who.phone, o.id));
  const bill = along(c, o.id, c.body.bill); if (bill) list.push(bill.job);
  await save(c.env, list);
  const now = await shown(c, o.id);
  after(c, s, now);
  return { order: now, ...(bill ? { bill_job: bill.id } : {}) };
}
/** Things that follow by themselves once a bill is paid. */
export function after(c: Ctx, s: Settings, o: Order) {
  if (o.status !== 'paid') return;
  tell(c, { t: 'till' });
  if (s.messages.auto_receipt && o.customer_phone && !o.fixed) c.later(sendReceipt(c.env, s, o, c.url.origin).catch((e) => console.error('Request failed receipt message', String(e))));
}

/** Money going back to the customer. The order itself is changed by whoever calls this. */
async function handBack(c: Ctx, s: Settings, o: Order, amount: number, v: any, reason: string): Promise<D1PreparedStatement[]> {
  if (!v) throw new HttpError(409, `Choose how to give back ${rs(amount)}`, 'giveback');
  const method = id(v.method, 'Payment way'), shift = await one(c.env, 'SELECT id FROM shifts WHERE closed_at IS NULL');
  if (!s.sales.methods.some((m) => m.id === method)) throw new HttpError(400, 'Payment way is not valid');
  if (!shift && method === 'cash') throw new HttpError(409, 'Open the cash drawer first', 'till');
  return [stmt(c.env, 'INSERT INTO payments (id, order_id, day, shift_id, at, method, amount, by_name, reason) VALUES (?,?,?,?,?,?,?,?,?)', id(v.id), o.id, today(s), shift?.id ?? null, Date.now(), method, -amount, c.user.name, reason)];
}
/** Opens a paid bill again so it can be corrected, or brings back a cancelled order. What was paid stays on it. */
export async function reopen(c: Ctx) {
  const by = await allowed(c, 'correct'), [o, s, m] = await Promise.all([get(c.env, id(c.params[0])), settings(c.env), menu(c.env)]), reason = str(c.body.reason, 'Reason', 100, true), said = `${o.number}. ${reason}${by ? `. Allowed by ${by}` : ''}`;
  if (o.status === 'open') return { order: o, jobs: [] };
  if (o.status === 'paid') {
    await save(c.env, [stmt(c.env, `UPDATE orders SET status = 'open', fixed = fixed + 1, was = total, rev = rev + 1 WHERE id = ? AND rev = ? AND status = 'paid'`, o.id, o.rev), mustHaveChanged(c.env), audit(c, 'Opened a paid bill to correct it', said, o.id)]);
    tell(c, { t: 'till' });
    return { order: await shown(c, o.id), jobs: [] };
  }
  const gone = new Set((await all(c.env, 'SELECT id FROM order_lines WHERE order_id = ? AND cancelled = 1 AND cancel_reason = ?', o.id, o.cancel_reason)).map((x) => x.id)), again = o.lines.filter((l) => gone.has(l.id)), list: D1PreparedStatement[] = [];
  if (!again.length) throw new HttpError(409, 'The dishes of this order are on another order now');
  const tickets = new Map<string, string>();
  for (const l of again) {
    if (!tickets.has(l.station)) tickets.set(l.station, crypto.randomUUID());
    list.push(stmt(c.env, `UPDATE order_lines SET cancelled = 0, cancel_reason = '', ticket_id = ? WHERE id = ?`, tickets.get(l.station)!, l.id), stmt(c.env, 'UPDATE items SET left = max(0, left - ?) WHERE id = ? AND left IS NOT NULL', l.qty, l.item_id));
  }
  const k = cook(c, s, o.id, tickets, nextSeq(o), { quiet: !c.body.kitchen }), t = await reckon(c, s, { ...o, fixed: 1 }, o.lines.map((l) => (gone.has(l.id) ? { ...l, cancelled: 0 } : l)), m.offers);
  await save(c.env, [...update(c.env, o, t, `, status = 'open', fixed = fixed + 1, was = NULL, closed_at = NULL, closed_by = '', cancel_reason = '', bill_at = NULL`), ...k.list, ...list, audit(c, 'Brought back a cancelled order', said, o.id)]);
  if (m.items.some((i) => i.left !== null && again.some((l) => l.item_id === i.id))) tell(c, { t: 'start' });
  return { order: await shown(c, o.id), jobs: await jobs(c.env, k.jobs) };
}

/** Puts right how a bill was paid: another way, other amounts, or a payment that never came. The drawer it went into follows, also one that is already counted. */
export async function changePayments(c: Ctx) {
  const by = await allowed(c, 'correct'), [o, s] = await Promise.all([get(c.env, id(c.params[0])), settings(c.env)]), old = await all(c.env, 'SELECT * FROM payments WHERE order_id = ? ORDER BY at', o.id), reason = str(c.body.reason, 'Reason', 100, true);
  if (o.status === 'cancelled') throw new HttpError(409, 'This order was cancelled', 'closed');
  const first = old.find((p) => p.amount > 0), name = (m: string) => s.sales.methods.find((x) => x.id === m)?.name ?? m;
  if (!first) throw new HttpError(409, 'Nothing was paid on this order yet');
  const open = await one(c.env, 'SELECT id FROM shifts WHERE closed_at IS NULL'), shifts = new Map<string, number>(), move = (shift: string | null, n: number) => { if (shift && n) shifts.set(shift, (shifts.get(shift) ?? 0) + n); }, list: D1PreparedStatement[] = [];
  const rows = arr(c.body.payments, 'Payments', 20).map((p) => {
    const pid = id(p.id), was = old.find((x) => x.id === pid), method = id(p.method, 'Payment way'), amount = int(p.amount, 'Amount', -1e11);
    if (!s.sales.methods.some((m) => m.id === method)) throw new HttpError(400, 'Payment way is not valid');
    if (was && was.amount < 0 ? amount !== was.amount : amount < 1) throw new HttpError(400, 'Enter an amount');
    const shift = (was ?? first).shift_id ?? (method === 'cash' ? open?.id ?? null : null);
    if (method === 'cash' && !shift) throw new HttpError(409, 'Open the cash drawer first', 'till');
    return { id: pid, was, method, amount, shift: shift as string | null };
  });
  if (new Set(rows.map((r) => r.id)).size !== rows.length || old.some((p) => p.amount < 0 && !rows.some((r) => r.id === p.id))) throw new HttpError(400, 'Money that was given back has to stay on the list');
  const sum = rows.reduce((n, r) => n + Math.max(0, r.amount), 0);
  if (o.status === 'paid' && sum !== o.paid) throw new HttpError(400, `The amounts have to add up to ${rs(o.paid)}. If the customer paid something else, correct the bill first.`);
  if (sum < o.refunded) throw new HttpError(400, `${rs(o.refunded)} was already given back, so it cannot be less than that`);
  for (const p of old) { if (p.method === 'cash') move(p.shift_id, -p.amount); if (!rows.some((r) => r.id === p.id)) list.push(stmt(c.env, 'DELETE FROM payments WHERE id = ?', p.id)); }
  for (const r of rows) {
    if (r.method === 'cash') move(r.shift, r.amount);
    if (!r.was) list.push(stmt(c.env, 'INSERT INTO payments (id, order_id, day, shift_id, at, method, amount, given, by_name) VALUES (?,?,?,?,?,?,?,?,?)', r.id, o.id, first.day, r.shift, first.at, r.method, r.amount, r.amount, c.user.name));
    else if (r.was.method !== r.method || r.was.amount !== r.amount) list.push(stmt(c.env, `UPDATE payments SET method = ?, amount = ?, given = ?, shift_id = ?, checked_at = NULL, checked_by = '' WHERE id = ?`, r.method, r.amount, Math.max(0, r.amount), r.shift, r.id));
  }
  if (!list.length) return { order: o };
  for (const [shift, n] of shifts) if (n) list.push(stmt(c.env, 'UPDATE shifts SET expected = expected + ? WHERE id = ? AND closed_at IS NOT NULL', n, shift));
  const say = (l: { method: string; amount: number }[]) => l.map((p) => `${name(p.method)} ${rs(p.amount)}`).join(' and ') || 'nothing';
  await save(c.env, [stmt(c.env, 'UPDATE orders SET paid = ?, rev = rev + 1 WHERE id = ? AND rev = ?', sum, o.id, o.rev), mustHaveChanged(c.env), ...list, audit(c, 'Changed how a bill was paid', `${o.number}: ${say(old as any)} before, ${say(rows)} now. ${reason}${by ? `. Allowed by ${by}` : ''}`, o.id)]);
  tell(c, { t: 'till' });
  return { order: await shown(c, o.id) };
}
export const story = (c: Ctx) => all(c.env, 'SELECT at, user_name, action, detail FROM audit WHERE order_id = ? ORDER BY id', id(c.params[0]));

export async function refund(c: Ctx) {
  const by = await allowed(c, 'refund'), [o, s] = await Promise.all([get(c.env, id(c.params[0])), settings(c.env)]), amount = int(c.body.amount, 'Amount', 1), method = id(c.body.method, 'Payment way'), reason = str(c.body.reason, 'Reason', 100, true);
  if (amount > o.paid - o.refunded) throw new HttpError(400, `At most ${rs(o.paid - o.refunded)} can be given back on this bill`);
  await save(c.env, [
    stmt(c.env, `UPDATE orders SET refunded = refunded + ?1, let_go = let_go + CASE WHEN status = 'paid' THEN ?1 ELSE 0 END, rev = rev + 1 WHERE id = ?2 AND rev = ?3`, amount, o.id, o.rev), mustHaveChanged(c.env),
    ...(await handBack(c, s, o, amount, { id: c.body.id, method }, reason)),
    audit(c, 'Gave money back', `${o.number}: ${rs(amount)}. ${reason}${by ? `. Allowed by ${by}` : ''}`, o.id),
  ]);
  tell(c, { t: 'till' });
  return { order: await shown(c, o.id) };
}

/** Moves some dishes to a bill of their own, so friends can pay separately. */
export async function split(c: Ctx) {
  const [o, s, m] = await Promise.all([get(c.env, id(c.params[0])), settings(c.env), menu(c.env)]), nid = id(c.body.id), day = today(s);
  isOpen(o);
  if (await one(c.env, 'SELECT 1 FROM orders WHERE id = ?', nid)) return { order: await get(c.env, nid) };
  let stay = o.lines; const go: Line[] = [], list: D1PreparedStatement[] = [], tickets = new Map<string, Ticket & { nid: string }>();
  const moveTicket = (tid: string) => { if (!tickets.has(tid)) tickets.set(tid, { ...o.tickets.find((t) => t.id === tid)!, nid: crypto.randomUUID() }); return tickets.get(tid)!.nid; };
  for (const w of arr(c.body.lines, 'Dishes', 100)) {
    const l = stay.find((x) => x.id === w.id && !x.cancelled), qty = int(w.qty, 'Quantity', 1, 500);
    if (!l || qty > l.qty) throw new HttpError(409, 'That dish changed meanwhile. Look at the order again.', 'changed');
    const tid = moveTicket(l.ticket_id); go.push({ ...l, qty });
    if (qty === l.qty) { stay = stay.filter((x) => x !== l); list.push(stmt(c.env, 'UPDATE order_lines SET order_id = ?, ticket_id = ? WHERE id = ?', nid, tid, l.id)); }
    else { stay = stay.map((x) => (x === l ? { ...x, qty: x.qty - qty } : x)); list.push(stmt(c.env, 'UPDATE order_lines SET qty = qty - ? WHERE id = ?', qty, l.id), stmt(c.env, `INSERT INTO order_lines (id, order_id, ticket_id, item_id, category_id, name, name2, portion, price, cost, extras, qty, note, station) SELECT ?, ?, ?, item_id, category_id, name, name2, portion, price, cost, extras, ?, note, station FROM order_lines WHERE id = ?`, crypto.randomUUID(), nid, tid, qty, l.id)); }
  }
  if (!go.length || !stay.some((l) => !l.cancelled)) throw new HttpError(400, 'Leave at least one dish on each bill');
  // An amount taken off by hand stays on the first bill. A percentage goes with both.
  const hand = o.manual?.kind === 'percent' ? o.manual : null, a = await reckon(c, s, o, stay, m.offers), b = await reckon(c, s, { id: nid, type: o.type, manual: hand, delivery_fee: 0 }, go, m.offers);
  enough(a.total, o);
  await saveNumbered(c.env, s, day, (n) => [
    ...update(c.env, o, a, ', bill_at = NULL'),
    stmt(c.env, `INSERT INTO orders (no, number, id, day, type, table_id, table_name, guests, token, note, manual, manual_reason, opened_by, opened_by_id, opened_at, subtotal, offers, offer_total, manual_total, charges, rounding, total) SELECT ${n.columns}, ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? ${n.from}`,
      ...n.values, nid, day, o.type, o.table_id, o.table_name, 0, random(12), `Split from order ${o.no}`, JSON.stringify(hand), hand ? o.manual_reason : '', o.opened_by, o.opened_by_id, Date.now(), ...sums(b), n.key),
    ...[...tickets.values()].map((t) => stmt(c.env, 'INSERT INTO tickets (id, order_id, seq, station, state, at, ready_at, by_name) VALUES (?,?,?,?,?,?,?,?)', t.nid, nid, t.seq, t.station, t.state, t.at, t.ready_at, t.by_name)),
    ...list, stmt(c.env, `UPDATE tickets SET state = 'served' WHERE order_id = ? AND NOT EXISTS (SELECT 1 FROM order_lines l WHERE l.ticket_id = tickets.id AND l.cancelled = 0)`, o.id),
    audit(c, 'Split a bill', o.number, o.id),
  ]);
  await shown(c, o.id);
  return { order: await shown(c, nid) };
}
/** Puts everything of one order onto another. */
export async function join(c: Ctx) {
  const [a, b, s, m] = await Promise.all([get(c.env, id(c.params[0])), get(c.env, id(c.body.into)), settings(c.env), menu(c.env)]);
  isOpen(a); isOpen(b);
  if (a.id === b.id) throw new HttpError(400, 'Choose another order to join with');
  const t = await reckon(c, s, b, [...b.lines, ...a.lines], m.offers), none = await reckon(c, s, { ...a, manual: null, delivery_fee: 0, type: 'dine' }, [], []), seq = Math.max(0, ...b.tickets.map((x) => x.seq));
  await save(c.env, [
    ...update(c.env, b, t, ', bill_at = NULL, paid = paid + ?, refunded = refunded + ?, let_go = let_go + ?, guests = guests + ?', a.paid, a.refunded, a.let_go, a.guests),
    ...update(c.env, a, none, `, status = 'cancelled', paid = 0, refunded = 0, let_go = 0, closed_at = ?, closed_by = ?, cancel_reason = ?`, Date.now(), c.user.name, `Joined with order ${b.no}`),
    stmt(c.env, 'UPDATE order_lines SET order_id = ? WHERE order_id = ?', b.id, a.id), stmt(c.env, 'UPDATE tickets SET order_id = ?, seq = seq + ? WHERE order_id = ?', b.id, seq, a.id),
    stmt(c.env, 'UPDATE payments SET order_id = ? WHERE order_id = ?', b.id, a.id), stmt(c.env, 'UPDATE print_jobs SET order_id = ? WHERE order_id = ?', b.id, a.id), audit(c, 'Joined orders', `${a.number} into ${b.number}`, b.id),
  ]);
  await shown(c, a.id);
  return { order: await shown(c, b.id) };
}

export async function ticket(c: Ctx) {
  const state = oneOf(c.body.state, ['new', 'cooking', 'ready', 'served'] as const, 'State');
  if (!can(c, 'kitchen') && !can(c, 'order')) throw new HttpError(403, 'You are not allowed to do this');
  const t = await one(c.env, `UPDATE tickets SET state = ?1, ready_at = CASE WHEN ?1 = 'ready' THEN ?2 WHEN ?1 IN ('new','cooking') THEN NULL ELSE ready_at END WHERE id = ?3 RETURNING order_id`, state, Date.now(), id(c.params[0]));
  if (!t) throw new HttpError(404, 'That ticket no longer exists');
  return { order: await shown(c, t.order_id) };
}

/** Prints the bill to show the customer, a bill just paid, a paid one again, or the kitchen tickets again: here, or on the counter's printer when this device has none. */
export async function printBill(c: Ctx) {
  const o = await get(c.env, id(c.params[0])), b = c.body, tickets = b.what === 'tickets', kind = tickets ? 'ticket' : o.status !== 'paid' ? 'bill' : b.what === 'sale' ? 'sale' : 'receipt';
  if ((kind === 'receipt' || kind === 'sale') && !can(c, 'pay')) throw new HttpError(403, 'Only the cashier can print a paid bill');
  const list: D1PreparedStatement[] = [], ids: string[] = [], add = (k: string, station: string, ticket: string, extra: object) => { const jid = crypto.randomUUID(); ids.push(jid); list.push(job(c.env, jid, k, station, o.id, ticket, extra, false)); };
  if (kind === 'bill' && !o.bill_at) list.push(stmt(c.env, 'UPDATE orders SET bill_at = ? WHERE id = ?', Date.now(), o.id));
  if (kind === 'receipt') list.push(audit(c, 'Printed a receipt again', o.number, o.id));
  if (tickets) for (const t of o.tickets) add('ticket', t.station, t.id, { again: true, n: 1 });
  else if (!b.here) add(kind, 'receipt', '', { n: optInt(b.n, 'Copies', 1, 9) ?? 1, kick: kind === 'sale' && !!b.kick });
  // Asking again replaces a bill that no printer has taken yet, so it does not come out twice later.
  if (!tickets) list.unshift(stmt(c.env, "UPDATE print_jobs SET done = 1 WHERE order_id = ? AND station = 'receipt' AND done = 0 AND taken_at IS NULL", o.id));
  if (list.length) await save(c.env, list);
  if (ids.length) tell(c, { t: 'jobs' });
  return { order: await shown(c, o.id), ids };
}
/** How many of these no printer has taken yet. */
export async function leftJobs(c: Ctx) {
  return { left: (await one<{ n: number }>(c.env, 'SELECT count(*) n FROM print_jobs WHERE done = 0 AND taken_at IS NULL AND id IN (SELECT value FROM json_each(?))', JSON.stringify(arr(c.body.ids, 'Prints', 100).map((x) => id(x)))))!.n };
}

async function jobs(env: AppEnv, ids: string[]): Promise<Job[]> {
  if (!ids.length) return [];
  const rows = await all(env, `SELECT * FROM print_jobs WHERE id IN (SELECT value FROM json_each(?)) ORDER BY min(at) OVER (PARTITION BY order_id), order_id, station <> 'receipt', at`, JSON.stringify(ids)), orders = await load(env, 'id IN (SELECT order_id FROM print_jobs WHERE id IN (SELECT value FROM json_each(?1)))', JSON.stringify(ids));
  return rows.map((r) => ({ id: r.id, kind: r.kind, station: r.station, at: r.at, ticket_id: r.ticket_id, order: orders.find((o) => o.id === r.order_id)!, ...JSON.parse(r.extra) }));
}
/** A device that has printers takes what is waiting. One that took something and went silent for two minutes loses it again. */
export async function takeJobs(c: Ctx) {
  const now = Date.now(), ids = await all(c.env, `UPDATE print_jobs SET taken_at = ?1 WHERE done = 0 AND at > ?2 AND (station <> 'receipt' OR at > ?5) AND (taken_at IS NULL OR taken_at < ?3) AND station IN (SELECT value FROM json_each(?4)) RETURNING id`, now, now - LATE, now - 120e3, JSON.stringify(strs(c.body.stations, 'Printers', 12, 64)), now - LATE_BILL);
  return jobs(c.env, ids.map((x) => x.id));
}
export async function endJobs(c: Ctx) {
  const ids = JSON.stringify(arr(c.body.ids, 'Prints', 100).map((x) => id(x)));
  await (c.body.ok ? stmt(c.env, 'UPDATE print_jobs SET done = 1 WHERE id IN (SELECT value FROM json_each(?))', ids) : stmt(c.env, 'UPDATE print_jobs SET taken_at = NULL WHERE done = 0 AND id IN (SELECT value FROM json_each(?))', ids)).run();
  return { waiting: await waiting(c.env) };
}

export async function bills(c: Ctx) {
  const p = c.url.searchParams, q = str(p.get('q'), 'Search', 60), s = await settings(c.env), cols = 'id, day, no, number, type, table_name, customer_name, customer_phone, status, total, paid, refunded, let_go, fixed, opened_at, closed_at, opened_by, closed_by, cancel_reason, via';
  if (q) {
    const like = `%${q.replace(/[%_]/g, '')}%`, ph = phone(q);
    return all(c.env, `SELECT ${cols} FROM orders WHERE number LIKE ?1 OR no = ?2 OR customer_name LIKE ?1 OR (?3 <> '' AND customer_phone = ?3) ORDER BY opened_at DESC LIMIT 100`, like, q.replace(/^#/, ''), ph);
  }
  return all(c.env, `SELECT ${cols} FROM orders WHERE day = ? ORDER BY opened_at DESC`, p.get('day') || today(s));
}
export const single = async (c: Ctx) => ({ order: await get(c.env, id(c.params[0])) });
