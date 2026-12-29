// Online orders, deliveries, bank slips and riders.
// Three kinds of people come here: customers without a login (/shop/...), the counter (/api/online...), and riders (/api/rides...).
import { type AppEnv, type Ctx, HttpError, all, arr, audit, can, id, int, keep, marks, menu, mustHaveChanged, one, oneOf, optId, optInt, paused, random, rulesOf, save, seesOrders, sha256, settings, stmt, str, tell, today } from './lib';
import { type Pick, dayStart, owing, phone, priced, rs, totals } from '../shared/calc';
import { PAY, type Board, type MoneyState, type PayWay, type Ride, type Trip, type TripState, WAIT, cooked, distance, feeFor, shut } from '../shared/online';
import { permsFor } from '../shared/access';
import type { Order } from '../shared/types';
import { after, code, get, load, make, payment, shown, spot } from './orders';

const news = (c: { env: AppEnv; later: Ctx['later'] }) => tell(c, { t: 'trips' });
type Row = Record<string, any>;
/** Puts a delivery and its bill together. Once there is a bill, the bill knows best what is paid and who the customer is. */
function join(d: Row, o: Order | null, slips: Row[] = [], before = 0): Trip {
  const gone = o?.status === 'cancelled' && d.state !== 'done', state: TripState = gone ? 'cancelled' : d.state, owed = o ? Math.max(0, owing(o)) : ['new'].includes(d.state) ? d.total : 0;
  const money: MoneyState = o && o.status !== 'cancelled' && !owed ? 'paid' : d.money;
  return {
    id: d.id, source: d.source, type: o && o.type !== 'dine' ? o.type : d.type, token: d.token, code: d.code, state, name: o?.customer_name || d.name, phone: o?.customer_phone || d.phone, address: o?.address || d.address, lat: d.lat, lng: d.lng, km: d.km, note: o ? o.note : d.note,
    lines: o ? o.lines.filter((l) => !l.cancelled) : JSON.parse(d.lines), sums: o ? { subtotal: o.subtotal, offers: o.offers, offerTotal: o.offer_total, manual: o.manual_total, charges: o.charges, delivery: o.delivery_fee, rounding: o.rounding, total: o.total } : JSON.parse(d.sums), total: o ? o.total : d.total, owed, pay: d.pay, money, slip_at: d.slip_at, slip_note: d.slip_note,
    slips: slips.filter((s) => s.delivery_id === d.id).map(({ delivery_id, ...s }) => s as Trip['slips'][0]), rider_id: d.rider_id, rider_name: d.rider_name, cash: d.cash, handed_at: d.handed_at, handed_to: d.handed_to, at: d.at, accepted_at: d.accepted_at, eta_at: d.eta_at, out_at: d.out_at, here_at: d.here_at, done_at: d.done_at, ended_by: gone ? o!.closed_by : d.ended_by, reason: gone ? o!.cancel_reason : d.reason, settled_at: d.settled_at, before, order: o,
  };
}
const SLIPS = 'SELECT s.id, s.delivery_id, s.at, s.mime, s.by_name, EXISTS (SELECT 1 FROM slips x WHERE x.hash = s.hash AND x.delivery_id <> s.delivery_id) twice FROM slips s WHERE s.delivery_id IN';
async function trips(env: AppEnv, where: string, ...b: unknown[]): Promise<Trip[]> {
  const pick = `SELECT id FROM deliveries WHERE ${where}`;
  const [d, s, n, orders] = await Promise.all([
    all(env, `SELECT * FROM deliveries WHERE ${where} ORDER BY at`, ...b), all(env, `${SLIPS} (${pick}) ORDER BY s.at`, ...b),
    all(env, `SELECT d.id, (SELECT count(*) FROM orders o WHERE o.customer_id = c.id AND o.status = 'paid') n FROM deliveries d JOIN customers c ON c.phone = d.phone WHERE d.source = 'web' AND d.id IN (${pick})`, ...b), load(env, `id IN (${pick})`, ...b),
  ]);
  const by = new Map(orders.map((o) => [o.id, o])), had = new Map(n.map((x) => [x.id, x.n]));
  return d.filter((x) => x.source === 'web' || by.has(x.id)).map((x) => join(x, by.get(x.id) ?? null, s, had.get(x.id) ?? 0));
}
async function trip(env: AppEnv, tid: string): Promise<Trip> { const t = (await trips(env, 'id = ?1', tid))[0]; if (!t) throw new HttpError(404, 'That order no longer exists'); return t; }

// ---------------------------------------------------------------- customers

/** Slows down anyone who sends a lot, by a key such as their address on the internet. Only a fingerprint of it is kept, for a day. */
async function guard(env: AppEnv, what: string, who: string, most: number, minutes: number, say = 'That was a lot of tries. Please wait a while, or call us.') {
  const k = `web:${what}:${(await sha256(who)).slice(0, 32)}`, r = await one<{ n: number }>(env, 'SELECT count(*) n FROM login_attempts WHERE key = ? AND at > ?', k, Date.now() - minutes * 60e3);
  if (r!.n >= most) throw new HttpError(429, say);
  await stmt(env, 'INSERT INTO login_attempts (key, at) VALUES (?,?)', k, Date.now()).run();
}
const from = (req: Request) => req.headers.get('cf-connecting-ip') ?? 'here';

async function publicMenu(env: AppEnv) {
  const [s, m, p] = await Promise.all([settings(env), menu(env), paused(env)]), o = s.online, items = m.items.filter((i) => !o.hide.includes(i.category_id)).map((i) => ({ ...i, available: i.available && i.left !== 0 ? 1 : 0, portions: i.portions.map(({ cost, ...x }) => x) }));
  const { account, hide, riders_take, ...rules } = o;
  return { shop: { name: s.shop.name, name2: s.shop.name2, line: s.shop.line, address: s.shop.address, phone: s.shop.phone, logo: s.shop.logo, colour: s.shop.colour }, online: rules, shut: shut(o, p, Date.now()), sales: { charges: s.sales.charges, round: s.sales.round, start_hour: s.sales.start_hour }, categories: m.categories.filter((c) => items.some((i) => i.category_id === c.id)), items, groups: m.groups, offers: m.offers.filter((x) => x.active) };
}

async function placeOrder(env: AppEnv, req: Request, b: Row, later: Ctx['later']) {
  const oid = id(b.id), old = await one(env, 'SELECT token FROM deliveries WHERE id = ?', oid);
  if (old) return { token: old.token }; // The same order sent twice is one order.
  const [s, m, p] = await Promise.all([settings(env), menu(env), paused(env)]), o = s.online, at = Date.now(), why = shut(o, p, at);
  if (why) throw new HttpError(409, why, 'shut');
  const type = oneOf(b.type, ['deliver', 'take'] as const, 'Kind of order');
  if (type === 'deliver' ? !o.deliver : !o.collect) throw new HttpError(409, type === 'deliver' ? 'We are not delivering at the moment' : 'Collecting is not possible at the moment');
  const picks: Pick[] = arr(b.picks, 'Dishes', 40).map((x) => ({ id: id(x.id), item_id: id(x.item_id), portion_id: id(x.portion_id), options: arr(x.options ?? [], 'Choices', 30).map((y) => id(y)), qty: int(x.qty, 'Quantity', 1, 50), note: str(x.note, 'Note', 120) }));
  if (!picks.length) throw new HttpError(400, 'Add at least one dish');
  const lines = picks.map((x) => {
    const l = priced(x, m), i = m.items.find((y) => y.id === x.item_id);
    if (typeof l === 'string') throw new HttpError(409, l, 'menu');
    if (!i || !i.available || o.hide.includes(i.category_id) || (i.left !== null && i.left < picks.filter((y) => y.item_id === i.id).reduce((n, y) => n + y.qty, 0))) throw new HttpError(409, i?.left ? `Only ${i.left} left of ${i.name}` : `${l.name} is sold out`, 'menu');
    return { ...l, ticket_id: '' };
  });
  const name = str(b.name, 'Your name', 60, true), tel = phone(str(b.phone, 'Your phone number', 30, true)), address = str(b.address, 'Address', 200), note = str(b.note, 'Note', 250);
  if (!/^94\d{9}$/.test(tel)) throw new HttpError(400, 'That phone number is not complete. Use a Sri Lankan number, such as 077 123 4567.');
  const lat = type === 'deliver' ? spot(b.lat, 90) : null, lng = type === 'deliver' ? spot(b.lng, 180) : null;
  let km: number | null = null, fee = 0;
  if (type === 'deliver') {
    if (address.length < 5) throw new HttpError(400, 'Write the address, with something that helps the rider find it');
    if (lat === null || lng === null) throw new HttpError(400, 'Show us on the map where to bring it');
    km = Math.round(distance({ lat: o.lat!, lng: o.lng! }, { lat, lng }) * 10) / 10;
    const f = feeFor(o.fees, km); if (f === null) throw new HttpError(409, `That is ${km} km away. We deliver up to ${o.fees.at(-1)?.km ?? 0} km.`, 'far');
    fee = f;
  }
  const t = totals(lines, type, null, fee, rulesOf(s, m.offers), at);
  if (t.subtotal < o.min) throw new HttpError(400, `The smallest order is ${rs(o.min)}`);
  if (int(b.expect, 'Total') !== t.total) throw new HttpError(409, `The total is now ${rs(t.total)}, because a price or an offer changed. Please look at it once more.`, 'menu');
  const pay = oneOf(b.pay, ['cash', 'card', 'bank'] as const, 'Way to pay');
  if (!o[pay]) throw new HttpError(409, 'Choose another way to pay');
  if (pay === 'cash' && type === 'deliver' && o.cash_max && t.total > o.cash_max) throw new HttpError(409, `Orders above ${rs(o.cash_max)} need a bank transfer first`);
  if (await one(env, 'SELECT 1 FROM blocked WHERE phone = ?', tel)) throw new HttpError(403, `Please call us to order${s.shop.phone ? `: ${s.shop.phone}` : ''}`);
  if ((await one<{ n: number }>(env, `SELECT count(*) n FROM deliveries WHERE phone = ? AND state = 'new'`, tel))!.n >= 2) throw new HttpError(429, 'You already have orders waiting for us. We will answer them first.');
  if ((await one<{ n: number }>(env, `SELECT count(*) n FROM deliveries WHERE state = 'new'`))!.n >= 80) throw new HttpError(429, 'We have more orders than we can cook right now. Please try again in a while, or call us.');
  await guard(env, 'order', from(req), 8, 60); await guard(env, 'order', tel, 6, 180);
  const token = random(16);
  try {
    await save(env, [stmt(env, `INSERT INTO deliveries (id, source, type, token, code, state, name, phone, address, lat, lng, km, note, picks, lines, sums, fee, total, pay, at) VALUES (?,'web',?,?,?,'new',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      oid, type, token, code(), name, tel, type === 'deliver' ? address : '', lat, lng, km, note, JSON.stringify(picks), JSON.stringify(lines), JSON.stringify(t), fee, t.total, pay, at)]);
  } catch (e) { const twin = await one(env, 'SELECT token FROM deliveries WHERE id = ?', oid); if (twin) return { token: twin.token }; throw e; }
  news({ env, later });
  return { token };
}

const byToken = async (env: AppEnv, token: string) => { const t = /^[0-9a-f]{32}$/.test(token) ? (await trips(env, 'token = ?1', token))[0] : undefined; if (!t) throw new HttpError(404, 'This order could not be found'); return t; };
const OVER: TripState[] = ['done', 'declined', 'cancelled'];
/** What the customer sees while they wait. The long random address is their key, so nothing about other people is ever in it. */
async function follow(env: AppEnv, token: string) {
  const [t, s] = await Promise.all([byToken(env, token), settings(env)]), o = s.online, old = OVER.includes(t.state) && Date.now() - (t.done_at ?? t.at) > 3 * 864e5;
  const r = t.state === 'out' && t.rider_id ? await one(env, `SELECT u.name, u.phone, p.lat, p.lng, p.near, p.at FROM users u LEFT JOIN rider_spots p ON p.rider_id = u.id AND p.at > ? WHERE u.id = ?`, Date.now() - 30 * 60e3, t.rider_id) : null;
  return {
    code: t.code, no: t.order?.no ?? '', source: t.source, type: t.type, state: t.state, ready: s.kitchen.use_screen && cooked(t.order), at: t.at, accepted_at: t.accepted_at, eta_at: t.eta_at, out_at: t.out_at, here_at: t.here_at, done_at: t.done_at, reason: t.reason,
    lines: t.lines.map((l) => ({ id: l.id, name: l.name, portion: l.portion, extras: l.extras.map((e) => e.name), qty: l.qty, price: l.price, note: l.note })), sums: t.sums, total: t.total, owed: t.owed, pay: t.pay, money: t.money, slip_at: t.slip_at, slip_note: t.slip_note, slips: t.slips.length,
    // A few days after the end, the address and the place on the map are no longer shown to anyone who still has the link.
    address: old ? '' : t.address, name: old ? '' : t.name, to: old || t.lat === null || t.lng === null ? null : { lat: t.lat, lng: t.lng }, km: t.km,
    account: t.owed && o.account.number && !OVER.includes(t.state) ? o.account : null, ways: { cash: o.cash && !(t.type === 'deliver' && o.cash_max && t.total > o.cash_max), card: o.card, bank: o.bank || (!!o.account.number && t.source === 'phone') },
    rider: r ? { name: r.name.split(' ')[0], phone: r.phone, spot: r.at ? { lat: r.lat, lng: r.lng, near: r.near, at: r.at } : null } : null, bill: t.order?.status === 'paid' ? t.order.token : '',
    shop: { name: s.shop.name, phone: s.shop.phone, address: s.shop.address, logo: s.shop.logo, colour: s.shop.colour, lat: o.lat, lng: o.lng }, now: Date.now(),
  };
}

const KINDS = ['image/webp', 'image/jpeg', 'image/png', 'application/pdf'] as const;
/** A picture or PDF of the bank slip. Only signed-in staff can open it again. */
async function addSlip(env: AppEnv, req: Request, t: Trip, by: string) {
  if (OVER.includes(t.state)) throw new HttpError(409, 'This order has ended');
  if (!t.owed) throw new HttpError(409, 'This order is already paid');
  if (t.money === 'rider') throw new HttpError(409, 'The rider already has the money');
  if (t.slips.length >= 6) throw new HttpError(429, 'There are enough slips on this order. Please call us.');
  const mime = oneOf(req.headers.get('content-type'), KINDS, 'Slip'), data = await req.arrayBuffer(), b = new Uint8Array(data, 0, Math.min(12, data.byteLength));
  if (data.byteLength < 100) throw new HttpError(400, 'That file is empty');
  if (data.byteLength > 1_300_000) throw new HttpError(413, 'That file is too large. Send a screenshot instead.');
  const sort = b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x52 && b[8] === 0x57 ? 'image/webp' : b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 ? 'application/pdf' : '';
  if (sort !== mime) throw new HttpError(400, 'That file is not a picture or a PDF');
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((x) => x.toString(16).padStart(2, '0')).join(''), at = Date.now();
  await save(env, [stmt(env, 'INSERT INTO slips (id, delivery_id, mime, data, hash, at, by_name) VALUES (?,?,?,?,?,?,?)', crypto.randomUUID(), t.id, mime, data, hash, at, by), stmt(env, `UPDATE deliveries SET money = 'slip', pay = 'bank', slip_at = ?, slip_note = '' WHERE id = ? AND money <> 'rider'`, at, t.id), mustHaveChanged(env)]);
}

export async function shop(req: Request, env: AppEnv, url: URL, later: Ctx['later']): Promise<Response> {
  const path = url.pathname.slice(6), change = req.method !== 'GET';
  if (change && req.headers.get('origin') !== url.origin) throw new HttpError(403, 'Request refused');
  if (Number(req.headers.get('content-length') ?? 0) > 1_400_000) throw new HttpError(413, 'That file is too large. Send a screenshot instead.');
  if (req.method === 'GET' && path === 'menu') return Response.json(await publicMenu(env));
  const at = /^t\/([0-9a-f]{32})(?:\/(slip|cancel|pay))?$/.exec(path);
  if (req.method === 'GET' && at && !at[2]) return Response.json(await follow(env, at[1]));
  if (req.method !== 'POST') throw new HttpError(404, 'Not found');
  if (at?.[2] === 'slip') { const t = await byToken(env, at[1]); await guard(env, 'slip', from(req), 20, 60); await addSlip(env, req, t, ''); news({ env, later }); return Response.json(await follow(env, at[1])); }
  const b = await req.json<Row>().catch(() => null);
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Request is not valid');
  if (path === 'orders') return Response.json(await placeOrder(env, req, b, later));
  if (at?.[2] === 'cancel') {
    const t = await byToken(env, at[1]);
    if (t.state !== 'cancelled') { await save(env, [stmt(env, `UPDATE deliveries SET state = 'cancelled', reason = 'The customer cancelled it', ended_by = 'Customer', done_at = ? WHERE id = ? AND state = 'new'`, Date.now(), t.id), mustHaveChanged(env)]).catch((e) => { if (e instanceof HttpError && e.code === 'changed') throw new HttpError(409, 'We already started on this order. Please call us to change it.'); throw e; }); news({ env, later }); }
    return Response.json(await follow(env, at[1]));
  }
  if (at?.[2] === 'pay') {
    const t = await byToken(env, at[1]), way = oneOf(b.pay, ['cash', 'card', 'bank'] as const, 'Way to pay'), f = await follow(env, at[1]);
    if (!f.ways[way]) throw new HttpError(409, 'Choose another way to pay');
    if (!t.owed || OVER.includes(t.state) || !['due', 'refused'].includes(t.money)) throw new HttpError(409, 'The payment of this order can no longer be changed here. Please call us.');
    await stmt(env, 'UPDATE deliveries SET pay = ? WHERE id = ?', way, t.id).run(); news({ env, later });
    return Response.json(await follow(env, at[1]));
  }
  throw new HttpError(404, 'Not found');
}

// ---------------------------------------------------------------- the counter

export async function riders(env: AppEnv) {
  const [u, p] = await Promise.all([all(env, 'SELECT id, name, role, own, phone FROM users WHERE active = 1'), all(env, 'SELECT * FROM rider_spots WHERE at > ?', Date.now() - 36e5)]), by = new Map(p.map((x) => [x.rider_id, x]));
  return u.filter((x) => (x.role === 'rider' ? permsFor(x.role, JSON.parse(x.own)).includes('deliver') : JSON.parse(x.own).deliver)).map((x) => { const q = by.get(x.id); return { id: x.id as string, name: x.name as string, phone: x.phone as string, spot: q ? { lat: q.lat, lng: q.lng, near: q.near, at: q.at } : null }; });
}
/** Everything that still needs someone, and what ended today. */
export async function board(c: Ctx): Promise<Board> {
  const s = await settings(c.env), start = dayStart(today(s), s.sales.start_hour), recent = Date.now() - 36 * 36e5;
  const [t, r, p] = await Promise.all([trips(c.env, `(state IN ('new','accepted','out','failed') AND at > ?1) OR at > ?2 OR money = 'rider' OR (state IN ('declined','cancelled') AND slip_at IS NOT NULL AND settled_at IS NULL)`, recent, start), riders(c.env), paused(c.env)]);
  return { trips: t, riders: r, paused: p > Date.now() ? p : 0 };
}
const done = async (c: Ctx, tid: string) => { news(c); return { trip: await trip(c.env, tid) }; };
const change = (c: Ctx, tid: string, states: TripState[], sql: string, ...b: unknown[]) => [stmt(c.env, `UPDATE deliveries SET ${sql} WHERE id = ? AND state IN (${marks(states.length)})`, ...b, tid, ...states), mustHaveChanged(c.env)];

/** Says yes to an online order. Only now does it get a bill number and go to the kitchen. */
export async function accept(c: Ctx) {
  const t = await trip(c.env, id(c.params[0])), b = c.body, minutes = int(b.minutes, 'Minutes', 5, 240), d = (await one(c.env, 'SELECT picks FROM deliveries WHERE id = ?', t.id))!;
  if (t.state !== 'new') throw new HttpError(409, t.state === 'accepted' ? 'Someone already accepted this order' : 'This order has ended', 'changed');
  const s = await settings(c.env), at = Date.now(), more = change(c, t.id, ['new'], `state = 'accepted', accepted_at = ?, eta_at = ?`, at, at + minutes * 60e3);
  if (b.paid) more.push(...(await payment(c, s, { id: t.id, total: t.total, paid: 0, number: '' }, [{ id: crypto.randomUUID(), method: 'bank', amount: t.total, given: t.total, ref: str(b.ref, 'Number of the transfer', 40) }], at, true)));
  more.push(audit(c, 'Accepted an online order', `${t.code}, ${rs(t.total)}, ${b.paid ? 'bank transfer confirmed' : PAY[t.pay].toLowerCase()}`, t.id));
  const r = await make(c, { id: t.id, type: t.type, picks: JSON.parse(d.picks), customer: { name: t.name, phone: t.phone, address: t.address }, note: t.note, delivery_fee: (t.sums?.delivery ?? 0), prints: b.prints }, { at: t.at, total: t.total, more });
  return { ...(await done(c, t.id)), ...r };
}
export async function decline(c: Ctx) {
  const t = await trip(c.env, id(c.params[0])), reason = str(c.body.reason, 'Reason', 100, true);
  const list = [...change(c, t.id, ['new'], `state = 'declined', reason = ?, ended_by = ?, done_at = ?`, reason, c.user.name, Date.now()), audit(c, 'Declined an online order', `${t.code}, ${t.name}, ${rs(t.total)}. ${reason}${c.body.block ? '. This phone number can no longer order online' : ''}`)];
  if (c.body.block) list.push(stmt(c.env, 'INSERT INTO blocked (phone, at, by_name) VALUES (?,?,?) ON CONFLICT (phone) DO NOTHING', t.phone, Date.now(), c.user.name));
  await save(c.env, list);
  return done(c, t.id);
}
/** The money was seen in the bank, or the card machine said yes. */
export async function paid(c: Ctx) {
  const t = await trip(c.env, id(c.params[0])), s = await settings(c.env), method = oneOf(c.body.method, ['bank', 'card'] as const, 'Payment way');
  if (!t.order) throw new HttpError(409, 'Accept the order first');
  if (!t.owed) return { trip: t };
  if (t.money === 'rider') throw new HttpError(409, `${t.rider_name} already collected cash for this order`);
  if (int(c.body.expect, 'Amount') !== t.owed) throw new HttpError(409, `${rs(t.owed)} is still to be paid now. Look at it again.`, 'total');
  const list = [stmt(c.env, 'UPDATE orders SET rev = rev WHERE id = ? AND rev = ?', t.id, t.order.rev), mustHaveChanged(c.env), ...(await payment(c, s, { id: t.id, total: t.order.total, paid: t.order.total - t.owed, number: t.order.number }, [{ id: crypto.randomUUID(), method, amount: t.owed, given: t.owed, ref: c.body.ref }], Date.now(), true)), stmt(c.env, `UPDATE deliveries SET pay = ? WHERE id = ?`, method, t.id), audit(c, method === 'bank' ? 'Confirmed a bank transfer' : 'Confirmed a card payment', `${t.order.number}: ${rs(t.owed)}${c.body.ref ? `, ${c.body.ref}` : ''}`, t.id)];
  await save(c.env, list);
  after(c, s, await shown(c, t.id));
  return done(c, t.id);
}
export async function refuseSlip(c: Ctx) {
  const t = await trip(c.env, id(c.params[0])), why = str(c.body.reason, 'Reason', 120, true);
  await save(c.env, [stmt(c.env, `UPDATE deliveries SET money = 'refused', slip_note = ? WHERE id = ? AND money = 'slip'`, why, t.id), mustHaveChanged(c.env), audit(c, 'Did not accept a bank slip', `${t.code}, ${t.name}: ${why}`, t.order ? t.id : null)]);
  return done(c, t.id);
}
/** A slip the customer sent some other way, such as on WhatsApp. */
export async function staffSlip(c: Ctx) { const t = await trip(c.env, id(c.params[0])); await addSlip(c.env, c.req, t, c.user.name); return done(c, t.id); }
export async function slip(c: Ctx) {
  const s = await one(c.env, 'SELECT mime, data FROM slips WHERE id = ?', id(c.params[0]));
  if (!s) throw new HttpError(404, 'That slip is no longer kept');
  return new Response(new Uint8Array(s.data), { headers: { 'content-type': s.mime, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'", ...(s.mime === 'application/pdf' ? { 'content-disposition': 'attachment; filename="bank-slip.pdf"' } : {}) } });
}
/** How it will be paid, the place on the map, or that money which came for a declined order has gone back. */
export async function plan(c: Ctx) {
  const t = await trip(c.env, id(c.params[0])), b = c.body, list: D1PreparedStatement[] = [];
  if (b.pay !== undefined) { if (t.money === 'rider') throw new HttpError(409, 'The rider already has the money'); list.push(stmt(c.env, 'UPDATE deliveries SET pay = ? WHERE id = ?', oneOf(b.pay, ['cash', 'card', 'bank'] as const, 'Payment way'), t.id)); }
  if ('lat' in b) list.push(stmt(c.env, 'UPDATE deliveries SET lat = ?, lng = ? WHERE id = ?', spot(b.lat, 90), spot(b.lng, 180), t.id));
  if (b.settled) list.push(stmt(c.env, 'UPDATE deliveries SET settled_at = ? WHERE id = ?', Date.now(), t.id), audit(c, 'Settled the money of an order that did not go on', `${t.code}, ${t.name}, ${rs(t.total)}. ${str(b.reason, 'Reason', 100)}`));
  if (list.length) await save(c.env, list);
  return done(c, t.id);
}
export async function assign(c: Ctx) {
  const t = await trip(c.env, id(c.params[0])), rid = optId(c.body.rider_id, 'Rider'), r = rid ? (await riders(c.env)).find((x) => x.id === rid) : null;
  if (rid && !r) throw new HttpError(400, 'That person is not a rider');
  if (t.type !== 'deliver') throw new HttpError(400, 'The customer collects this order');
  await save(c.env, [...change(c, t.id, ['accepted', 'failed', 'out'], `rider_id = ?, rider_name = ?, state = 'accepted', out_at = NULL, here_at = NULL, reason = ''`, rid, r?.name ?? ''), audit(c, r ? 'Gave a delivery to a rider' : 'Took a delivery from its rider', `${t.order?.number ?? t.code}${r ? `: ${r.name}` : ''}`, t.id)]);
  return done(c, t.id);
}
/** What left the restaurant is no longer the kitchen's business. */
const served = (env: AppEnv, tid: string) => stmt(env, `UPDATE tickets SET state = 'served' WHERE order_id = ? AND state <> 'served'`, tid);
/** The counter moves an order on, when the customer collects it or a rider has no phone. */
export async function step(c: Ctx) {
  const t = await trip(c.env, id(c.params[0])), to = oneOf(c.body.state, ['accepted', 'out', 'done'] as const, 'State'), at = Date.now();
  if (to === 'done' && t.owed && t.money !== 'rider') throw new HttpError(409, `${rs(t.owed)} is not paid yet`, 'due');
  const list = to === 'accepted' ? change(c, t.id, ['out', 'failed', 'done'], `state = 'accepted', out_at = NULL, here_at = NULL, done_at = NULL, ended_by = '', reason = ''`) : to === 'out' ? change(c, t.id, ['accepted'], `state = 'out', out_at = ?`, at) : change(c, t.id, ['accepted', 'out', 'failed'], `state = 'done', done_at = ?, ended_by = ?`, at, c.user.name);
  await save(c.env, [...list, ...(to === 'accepted' ? [] : [served(c.env, t.id)]), audit(c, { accepted: 'Put a delivery back', out: 'Sent out a delivery', done: t.type === 'take' ? 'Handed over an online order' : 'Marked a delivery as delivered' }[to], t.order?.number ?? t.code, t.id)]);
  if (t.order) await shown(c, t.id);
  return done(c, t.id);
}
export async function pause(c: Ctx) {
  const m = int(c.body.minutes, 'Minutes', 0, 1440), until = m ? Date.now() + m * 60e3 : 0;
  await save(c.env, [keep(c.env, '_paused', until), audit(c, m ? 'Paused online orders' : 'Opened online orders again', m ? `${m} minutes` : '')]); news(c);
  return { paused: until };
}
/** The rider puts the collected cash on the counter. Only now is it in the cash drawer and are the bills paid. */
export async function handover(c: Ctx) {
  const rid = id(c.params[0]), ids = arr(c.body.ids, 'Orders', 60).map((x) => id(x)), s = await settings(c.env), at = Date.now();
  const list = (await trips(c.env, `rider_id = ?1 AND money = 'rider' AND id IN (SELECT value FROM json_each(?2))`, rid, JSON.stringify(ids)));
  if (!list.length || list.length !== ids.length) throw new HttpError(409, 'Something changed meanwhile. Look at the list again.', 'changed');
  const sum = list.reduce((n, t) => n + t.cash, 0); if (int(c.body.expect, 'Amount') !== sum) throw new HttpError(409, `The rider has ${rs(sum)} now. Count it again.`, 'total');
  const out: D1PreparedStatement[] = [];
  for (const t of list) {
    const o = t.order!, due = Math.max(0, owing(o));
    if (due && o.status === 'open') {
      if (t.cash > due) throw new HttpError(409, `Order ${o.no} was changed after the rider collected ${rs(t.cash)}. Now only ${rs(due)} is owed. Add the difference back on the bill, or give it back to the customer first.`);
      out.push(stmt(c.env, 'UPDATE orders SET rev = rev WHERE id = ? AND rev = ?', o.id, o.rev), mustHaveChanged(c.env), ...(await payment(c, s, { id: o.id, total: o.total, paid: o.total - due, number: o.number }, [{ id: crypto.randomUUID(), method: 'cash', amount: t.cash, given: t.cash, ref: `Rider ${t.rider_name}`.slice(0, 40) }], at)));
    }
    out.push(stmt(c.env, `UPDATE deliveries SET money = 'due', handed_at = ?, handed_to = ? WHERE id = ? AND money = 'rider'`, at, c.user.name, t.id), mustHaveChanged(c.env));
  }
  out.push(...list.map((t) => audit(c, 'Took cash from a rider', `${t.order!.number}: ${rs(t.cash)} from ${t.rider_name}`, t.id)));
  await save(c.env, out);
  for (const t of list) after(c, s, await shown(c, t.id));
  news(c); tell(c, { t: 'till' });
  return { sum };
}

// ---------------------------------------------------------------- did the money really arrive

/** One day's payments by way of paying, the totals of the card machine and the bank, and every bill that is not paid yet. */
export async function checks(c: Ctx) {
  const s = await settings(c.env), q = c.url.searchParams.get('day') ?? '', day = /^\d{4}-\d{2}-\d{2}$/.test(q) ? q : today(s);
  const [payments, counts, open] = await Promise.all([
    all(c.env, 'SELECT p.id, p.order_id, p.at, p.method, p.amount, p.by_name, p.ref, p.reason, p.checked_at, p.checked_by, o.no, o.number, o.type, o.web, o.customer_name FROM payments p JOIN orders o ON o.id = p.order_id WHERE p.day = ? ORDER BY p.at', day),
    all(c.env, 'SELECT method, counted, by_name, at FROM day_checks WHERE day = ?', day),
    all(c.env, `SELECT o.id, o.no, o.number, o.day, o.type, o.web, o.via, o.table_name, o.customer_name, o.customer_phone, o.opened_at, o.opened_by, o.total, o.paid, o.refunded, o.let_go, d.pay, d.money, d.state, d.rider_name, d.cash, d.slip_at FROM orders o LEFT JOIN deliveries d ON d.id = o.id WHERE o.status = 'open' ORDER BY o.opened_at`),
  ]);
  return { day, payments, counts, open: open.map((o) => ({ ...o, owed: owing(o as any) })).filter((o) => o.owed) };
}
export async function tick(c: Ctx) {
  const on = !!c.body.on, p = await one(c.env, `UPDATE payments SET checked_at = ?, checked_by = ? WHERE id = ? AND method <> 'cash' RETURNING order_id, amount`, on ? Date.now() : null, on ? c.user.name : '', id(c.params[0]));
  if (!p) throw new HttpError(404, 'That payment no longer exists');
  await audit(c, on ? 'Checked a payment' : 'Took back a payment check', rs(p.amount), p.order_id).run();
  return { ok: true };
}
export async function countDay(c: Ctx) {
  const day = str(c.body.day, 'Day', 10, true), method = id(c.body.method, 'Payment way'), counted = optInt(c.body.counted, 'Total');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new HttpError(400, 'Day is not valid');
  await save(c.env, [counted === null ? stmt(c.env, 'DELETE FROM day_checks WHERE day = ? AND method = ?', day, method) : stmt(c.env, 'INSERT INTO day_checks (day, method, counted, by_name, at) VALUES (?,?,?,?,?) ON CONFLICT (day, method) DO UPDATE SET counted = excluded.counted, by_name = excluded.by_name, at = excluded.at', day, method, counted, c.user.name, Date.now()), audit(c, 'Wrote down the total of the card machine or bank', `${day}, ${method}: ${counted === null ? 'taken away' : rs(counted)}`)]);
  return { ok: true };
}

// ---------------------------------------------------------------- riders

const ride = (t: Trip, me: string, use: boolean): Ride => {
  const mine = t.rider_id === me;
  return { id: t.id, no: t.order!.no, code: t.code, mine, state: t.state, name: mine ? t.name : '', phone: mine ? t.phone : '', address: mine ? t.address : '', lat: mine ? t.lat : null, lng: mine ? t.lng : null, km: t.km, note: mine ? t.note : '', dishes: t.lines.map((l) => `${l.qty} ${l.name}${l.portion ? `, ${l.portion}` : ''}`), ready: use && cooked(t.order), total: t.total, owed: t.owed, pay: t.pay, money: t.money, eta_at: t.eta_at, out_at: t.out_at, here_at: t.here_at, done_at: t.done_at, cash: t.cash, handed_at: t.handed_at, reason: t.reason };
};
export async function rides(c: Ctx) {
  const s = await settings(c.env), start = dayStart(today(s), s.sales.start_hour);
  const t = await trips(c.env, `type = 'deliver' AND ((rider_id = ?1 AND (state IN ('accepted','out') OR money = 'rider' OR at > ?2)) OR (?3 AND rider_id IS NULL AND state = 'accepted' AND at > ?2))`, c.user.id, start, s.online.riders_take ? 1 : 0);
  return { rides: t.filter((x) => x.order && x.type === 'deliver' && x.state !== 'cancelled').map((x) => ride(x, c.user.id, s.kitchen.use_screen)), shop: { name: s.shop.name, phone: s.shop.phone, lat: s.online.lat, lng: s.online.lng }, card: s.online.card || s.sales.methods.some((m) => m.id === 'card' && m.on) };
}
export async function rideStep(c: Ctx) {
  const t = await trip(c.env, id(c.params[0])), b = c.body, what = oneOf(b.do, ['take', 'leave', 'start', 'here', 'done', 'fail'] as const, 'Step'), at = Date.now(), me = c.user.id, o = t.order;
  if (!o || t.state === 'cancelled') throw new HttpError(409, 'This order was cancelled. Ask the restaurant.', 'changed');
  const mine = (states: TripState[], sql: string, ...v: unknown[]) => [stmt(c.env, `UPDATE deliveries SET ${sql} WHERE id = ? AND rider_id = ? AND state IN (${marks(states.length)})`, ...v, t.id, me, ...states), mustHaveChanged(c.env)];
  if (what === 'take') {
    if (t.rider_id !== me) {
      if (!(await settings(c.env)).online.riders_take) throw new HttpError(403, 'The restaurant gives out the deliveries');
      await save(c.env, [stmt(c.env, `UPDATE deliveries SET rider_id = ?, rider_name = ? WHERE id = ? AND rider_id IS NULL AND state = 'accepted' AND type = 'deliver'`, me, c.user.name, t.id), mustHaveChanged(c.env), audit(c, 'Took a delivery', o.number, t.id)]).catch((e) => { if (e instanceof HttpError && e.code === 'changed') throw new HttpError(409, 'Another rider was faster', 'changed'); throw e; });
    }
  } else if (t.rider_id !== me) throw new HttpError(403, 'This delivery is not yours any more. Ask the restaurant.', 'changed');
  else if (what === 'leave') await save(c.env, [...mine(['accepted'], `rider_id = NULL, rider_name = ''`), audit(c, 'Gave back a delivery', o.number, t.id)]);
  else if (what === 'start') { if (t.state !== 'out') { await save(c.env, [...mine(['accepted'], `state = 'out', out_at = ?, here_at = NULL`, at), served(c.env, t.id), audit(c, 'Left with a delivery', o.number, t.id)]); await shown(c, t.id); } }
  else if (what === 'here') { if (!t.here_at) await save(c.env, mine(['out'], 'here_at = ?', at)); }
  else if (what === 'fail') await save(c.env, [...mine(['out'], `state = 'failed', reason = ?`, str(b.reason, 'Reason', 100, true)), audit(c, 'Could not deliver', `${o.number}: ${b.reason}`, t.id)]);
  else if (t.state !== 'done') {
    const list = mine(['out'], `state = 'done', done_at = ?, ended_by = ?`, at, c.user.name);
    if (t.owed) {
      if (int(b.expect, 'Amount') !== t.owed) throw new HttpError(409, `The customer has to pay ${rs(t.owed)} now. Look at it again.`, 'total');
      if (b.how !== 'cash' && b.how !== 'card') throw new HttpError(409, 'The restaurant has not confirmed the bank transfer yet. Call them, or collect the money here.', 'due');
      if (b.how === 'cash') list.push(stmt(c.env, `UPDATE deliveries SET money = 'rider', pay = 'cash', cash = ? WHERE id = ?`, t.owed, t.id));
      else {
        const s = await settings(c.env), ref = str(b.ref, 'Number on the card slip', 40, true);
        list.push(stmt(c.env, 'UPDATE orders SET rev = rev WHERE id = ? AND rev = ?', o.id, o.rev), mustHaveChanged(c.env), ...(await payment(c, s, { id: o.id, total: o.total, paid: o.total - t.owed, number: o.number }, [{ id: crypto.randomUUID(), method: 'card', amount: t.owed, given: t.owed, ref }], at, true, true)), stmt(c.env, `UPDATE deliveries SET pay = 'card' WHERE id = ?`, t.id));
      }
    }
    list.push(audit(c, 'Delivered an order', `${o.number}${t.owed ? `, collected ${rs(t.owed)} ${b.how === 'cash' ? 'in cash' : `on the card machine, slip ${b.ref}`}` : ', already paid'}`, t.id));
    await save(c.env, list);
    const now = await shown(c, t.id); if (now.status === 'paid' && o.status !== 'paid') after(c, await settings(c.env), now);
  }
  if (['done', 'fail'].includes(what)) await stmt(c.env, `DELETE FROM rider_spots WHERE rider_id = ?1 AND NOT EXISTS (SELECT 1 FROM deliveries WHERE rider_id = ?1 AND state = 'out')`, me).run();
  news(c);
  return rides(c);
}
/** Where the rider is now. Kept only while they are out with an order. */
export async function rideAt(c: Ctx) {
  const lat = spot(c.body.lat, 90), lng = spot(c.body.lng, 180);
  if (lat === null || lng === null) throw new HttpError(400, 'Place is not valid');
  const r = await stmt(c.env, `INSERT INTO rider_spots (rider_id, lat, lng, near, at) SELECT ?1,?2,?3,?4,?5 WHERE EXISTS (SELECT 1 FROM deliveries WHERE rider_id = ?1 AND state = 'out') ON CONFLICT (rider_id) DO UPDATE SET lat = ?2, lng = ?3, near = ?4, at = ?5`, c.user.id, lat, lng, int(Math.min(99999, Math.round(Number(c.body.near) || 0)), 'Accuracy'), Date.now()).run();
  return { out: !!r.meta.changes };
}
export const little = (c: Ctx) => !seesOrders(c.user);

/** Every few minutes: orders nobody paid or answered end by themselves. Every night: old slips and places are thrown away. */
export async function tidy(env: AppEnv, night: boolean, later: Ctx['later']) {
  const now = Date.now(), old = now - 60 * 864e5;
  const r = await env.DB.batch([
    stmt(env, `UPDATE deliveries SET state = 'cancelled', done_at = ?1, ended_by = 'System', reason = CASE WHEN pay = 'bank' THEN 'No bank slip came in time' ELSE 'The restaurant did not answer in time' END WHERE state = 'new' AND money <> 'slip' AND at < ?2`, now, now - WAIT * 60e3),
    stmt(env, `DELETE FROM rider_spots WHERE at < ?1 OR rider_id NOT IN (SELECT rider_id FROM deliveries WHERE state = 'out' AND rider_id IS NOT NULL)`, now - 36e5),
    ...(night ? [
      stmt(env, 'DELETE FROM login_attempts WHERE at < ?', now - 864e5), stmt(env, 'DELETE FROM slips WHERE at < ?', old), stmt(env, 'UPDATE deliveries SET lat = NULL, lng = NULL WHERE at < ? AND lat IS NOT NULL', old),
      stmt(env, `DELETE FROM deliveries WHERE at < ? AND state IN ('declined','cancelled') AND id NOT IN (SELECT id FROM orders) AND id NOT IN (SELECT delivery_id FROM slips)`, old),
    ] : []),
  ]);
  if (r[0].meta.changes) news({ env, later });
}
