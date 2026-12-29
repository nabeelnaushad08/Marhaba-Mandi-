import { type Ctx, HttpError, all, arr, audit, can, date, flag, id, int, keep, one, oneOf, optInt, save, setting, settings, stmt, str, strs, tell, today } from './lib';
import { TYPES, billNumber, type OrderType, type Portion } from '../shared/calc';
import { COLOURS, type Settings, withDefaults } from '../shared/settings';
import { numbersFrom, startAt } from './numbers';
import { spot } from './orders';

const done = (c: Ctx) => { tell(c, { t: 'start' }); return { ok: true }; };
const types = (v: unknown) => arr(v, 'Kind of order', 3).map((x) => oneOf(x, Object.keys(TYPES) as OrderType[], 'Kind of order'));

/** Used pictures only. Ones that were replaced are thrown away, so nothing piles up. */
export async function savePicture(c: Ctx) {
  const mime = oneOf(c.req.headers.get('content-type'), ['image/webp', 'image/png', 'image/jpeg'] as const, 'Picture'), data = await c.req.arrayBuffer();
  if (data.byteLength > 400_000 || data.byteLength < 100) throw new HttpError(400, 'That picture is too large. Choose another one.');
  const b = new Uint8Array(data, 0, 12), sort = b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x52 && b[8] === 0x57 ? 'image/webp' : '';
  if (sort !== mime) throw new HttpError(400, 'That file is not a picture');
  const pid = crypto.randomUUID();
  await c.env.DB.batch([
    stmt(c.env, `DELETE FROM pictures WHERE at < ? AND '/pic/' || id NOT IN (SELECT picture FROM items) AND '/pic/' || id <> coalesce((SELECT json_extract(value, '$.shop.logo') FROM settings WHERE key = 'main'), '')`, Date.now() - 864e5),
    stmt(c.env, 'INSERT INTO pictures (id, mime, data, at) VALUES (?,?,?,?)', pid, mime, data, Date.now()),
  ]);
  return { url: `/pic/${pid}` };
}
const picture = (v: unknown) => { const p = str(v, 'Picture', 80); if (p && !/^\/(pic\/[0-9a-f-]{36}|food\/[a-z-]+\.webp)$/.test(p)) throw new HttpError(400, 'Picture is not valid'); return p; };

export async function saveItem(c: Ctx) {
  const b = c.body, iid = id(c.params[0]), name = str(b.name, 'Name', 80, true);
  const portions: Portion[] = arr(b.portions, 'Portions', 12).map((p) => ({ id: id(p.id), name: str(p.name, 'Name of the portion', 40) || 'Regular', price: int(p.price, 'Price'), cost: optInt(p.cost, 'Cost') }));
  if (!portions.length) throw new HttpError(400, 'Add at least one portion with a price');
  if (new Set(portions.map((p) => p.id)).size < portions.length) throw new HttpError(400, 'Two portions are the same');
  const station = id(b.station), s = await settings(c.env);
  if (!s.kitchen.stations.some((x) => x.id === station)) throw new HttpError(400, 'Choose where this dish is made');
  const old = await one(c.env, 'SELECT name, portions FROM items WHERE id = ?', iid);
  await save(c.env, [
    stmt(c.env, `INSERT INTO items (id, category_id, name, name2, about, picture, portions, groups, station, available, left, tags, sort) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
      ON CONFLICT (id) DO UPDATE SET category_id=?2, name=?3, name2=?4, about=?5, picture=?6, portions=?7, groups=?8, station=?9, available=?10, left=?11, tags=?12, sort=?13, active=1`,
      iid, id(b.category_id, 'Category'), name, str(b.name2, 'Second name', 80), str(b.about, 'Description', 200), picture(b.picture), JSON.stringify(portions), JSON.stringify(arr(b.groups, 'Choices', 10).map((x) => id(x))), station,
      flag(b.available), optInt(b.left, 'Plates left', 0, 100000), JSON.stringify(strs(b.tags, 'Labels', 6, 20)), int(b.sort ?? 0, 'Order', 0, 9999)),
    audit(c, old ? 'Changed a dish' : 'Added a dish', old && old.portions !== JSON.stringify(portions) ? `${name}: ${portions.map((p) => `${p.name} ${p.price / 100}`).join(', ')}` : name),
  ]);
  return done(c);
}
export async function removeItem(c: Ctx) {
  const i = await one(c.env, 'UPDATE items SET active = 0 WHERE id = ? RETURNING name', id(c.params[0]));
  if (i) await audit(c, 'Removed a dish', i.name).run();
  return done(c);
}
/** The quick switch on the selling screen and in the kitchen. */
export async function stock(c: Ctx) {
  const i = await one(c.env, 'UPDATE items SET available = ?, left = ? WHERE id = ? RETURNING name', flag(c.body.available), optInt(c.body.left, 'Plates left', 0, 100000), id(c.params[0]));
  if (!i) throw new HttpError(404, 'That dish is no longer on the menu');
  await audit(c, c.body.available ? 'Dish available' : 'Dish sold out', i.name).run();
  return done(c);
}
export async function saveCategories(c: Ctx) {
  const list = arr(c.body.list, 'Categories', 60).map((x, i) => [id(x.id), str(x.name, 'Name', 40, true), i] as const), gone = strs(c.body.removed ?? [], 'Categories');
  for (const g of gone) if (await one(c.env, 'SELECT 1 FROM items WHERE category_id = ? AND active = 1', g)) throw new HttpError(400, 'Move or remove the dishes in that category first');
  await save(c.env, [
    ...list.map((x) => stmt(c.env, 'INSERT INTO categories (id, name, sort) VALUES (?1,?2,?3) ON CONFLICT (id) DO UPDATE SET name = ?2, sort = ?3, active = 1', ...x)),
    ...gone.map((g) => stmt(c.env, 'UPDATE categories SET active = 0 WHERE id = ?', g)),
  ]);
  return done(c);
}
export async function saveGroup(c: Ctx) {
  const options = arr(c.body.options, 'Choices', 30).map((o) => ({ id: id(o.id), name: str(o.name, 'Choice', 50, true), price: int(o.price, 'Price') })), min = int(c.body.min, 'Least', 0, 10), max = int(c.body.max, 'Most', 1, 30);
  if (!options.length) throw new HttpError(400, 'Add at least one choice');
  if (min > max || min > options.length) throw new HttpError(400, 'A customer cannot choose that many');
  await save(c.env, [stmt(c.env, 'INSERT INTO option_groups (id, name, min, max, options) VALUES (?1,?2,?3,?4,?5) ON CONFLICT (id) DO UPDATE SET name=?2, min=?3, max=?4, options=?5', id(c.params[0]), str(c.body.name, 'Name', 50, true), min, max, JSON.stringify(options))]);
  return done(c);
}
export async function removeGroup(c: Ctx) { await stmt(c.env, 'DELETE FROM option_groups WHERE id = ?', id(c.params[0])).run(); return done(c); }

export async function saveOffer(c: Ctx) {
  const b = c.body, kind = oneOf(b.kind, ['percent', 'amount'] as const, 'Kind'), target = oneOf(b.target, ['all', 'categories', 'items'] as const, 'What it is for');
  const o = {
    name: str(b.name, 'Name', 50, true), kind, value: int(b.value, 'Discount', 1, kind === 'percent' ? 10000 : 1e9), target, ids: target === 'all' ? [] : arr(b.ids, 'Dishes', 300).map((x) => id(x)), types: types(b.types ?? []),
    from: b.from ? date(b.from, 'First day') : '', to: b.to ? date(b.to, 'Last day') : '', days: arr(b.days ?? [], 'Days', 7).map((d) => int(d, 'Day', 0, 6)),
    start: optInt(b.start, 'Start time', 0, 1440), end: optInt(b.end, 'End time', 0, 1440), min: int(b.min ?? 0, 'Smallest bill'),
  };
  if (target !== 'all' && !o.ids.length) throw new HttpError(400, 'Choose what this offer is for');
  if (o.from && o.to && o.from > o.to) throw new HttpError(400, 'The last day is before the first day');
  await save(c.env, [stmt(c.env, 'INSERT INTO offers (id, active, data) VALUES (?1,?2,?3) ON CONFLICT (id) DO UPDATE SET active = ?2, data = ?3', id(c.params[0]), flag(b.active), JSON.stringify(o)), audit(c, 'Saved an offer', `${o.name}${b.active ? '' : ' (off)'}`)]);
  return done(c);
}
export async function removeOffer(c: Ctx) { await save(c.env, [stmt(c.env, 'DELETE FROM offers WHERE id = ?', id(c.params[0])), audit(c, 'Removed an offer')]); return done(c); }

export async function saveTables(c: Ctx) {
  const list = arr(c.body.list, 'Tables', 200).map((t, i) => [id(t.id), str(t.name, 'Table name', 30, true), str(t.area, 'Area', 30, true), int(t.seats, 'Seats', 1, 200), i] as const);
  await save(c.env, [stmt(c.env, 'UPDATE dining_tables SET active = 0'), ...list.map((t) => stmt(c.env, 'INSERT INTO dining_tables (id, name, area, seats, sort) VALUES (?1,?2,?3,?4,?5) ON CONFLICT (id) DO UPDATE SET name=?2, area=?3, seats=?4, sort=?5, active=1', ...t))]);
  return done(c);
}

function onlineFrom(x: Settings['online'], s: Settings): Settings['online'] {
  const a = x.account ?? ({} as any), lat = spot(x.lat, 90), lng = spot(x.lng, 180), S = str;
  const o: Settings['online'] = {
    on: !!x.on, deliver: !!x.deliver, collect: !!x.collect, from: int(x.from, 'Opening time', 0, 1440), to: int(x.to, 'Closing time', 0, 1440), closed: arr(x.closed, 'Days', 7).map((d) => int(d, 'Day', 0, 6)), lat, lng: lat === null ? null : lng,
    fees: arr(x.fees, 'Delivery fees', 10).map((f) => ({ km: typeof f.km === 'number' && f.km > 0 && f.km <= 200 ? Math.round(f.km * 10) / 10 : int(null, 'Distance'), fee: int(f.fee, 'Delivery fee', 0, 1e7) })).sort((p, q) => p.km - q.km),
    min: int(x.min, 'Smallest order', 0, 1e9), minutes: int(x.minutes, 'Minutes', 5, 240), cash: !!x.cash, cash_max: int(x.cash_max, 'Largest cash order', 0, 1e9), card: !!x.card, bank: !!x.bank,
    account: { bank: S(a.bank, 'Bank', 60), branch: S(a.branch, 'Branch', 60), name: S(a.name, 'Account name', 80), number: S(a.number, 'Account number', 40) }, hide: arr(x.hide, 'Dishes', 60).map((h) => id(h)), riders_take: !!x.riders_take,
  };
  if (!o.on) return o;
  if (!o.deliver && !o.collect) throw new HttpError(400, 'Choose delivery, collecting, or both');
  if (o.deliver && o.lat === null) throw new HttpError(400, 'Put the restaurant on the map first, so distances can be worked out');
  if (o.deliver && !o.fees.length) throw new HttpError(400, 'Add a delivery fee');
  if (!o.cash && !o.card && !o.bank) throw new HttpError(400, 'Choose at least one way to pay');
  if (o.bank && (!o.account.bank || !o.account.name || !o.account.number)) throw new HttpError(400, 'Fill in the bank account, or switch bank transfer off');
  if (!s.shop.phone) throw new HttpError(400, 'Add the phone number of the restaurant first, under Restaurant and logo. Customers need it when something is not clear.');
  return o;
}
export async function saveSettings(c: Ctx) {
  const now = withDefaults(await setting<Settings>(c.env, 'main')), b = c.body as Partial<Settings>, S = str;
  if (b.shop) {
    const x = b.shop; if (!(x.colour in COLOURS)) throw new HttpError(400, 'Colour is not valid');
    now.shop = { name: S(x.name, 'Name', 60, true), name2: S(x.name2, 'Second name', 60), line: S(x.line, 'Short line', 100), address: S(x.address, 'Address', 200), phone: S(x.phone, 'Phone', 80), web: S(x.web, 'Website', 100), tax_no: S(x.tax_no, 'Tax number', 60), logo: picture(x.logo), colour: x.colour };
  }
  if (b.receipt) {
    const x = b.receipt, qr = S(x.qr, 'Link', 300); if (qr && !/^https:\/\//.test(qr)) throw new HttpError(400, 'The link should start with https://');
    now.receipt = { greeting: S(x.greeting, 'Greeting', 150), wishes: strs(x.wishes, 'Closing lines', 20, 300), invite: S(x.invite, 'Invitation', 200), qr, qr_label: S(x.qr_label, 'Text under the code', 60), show_cashier: !!x.show_cashier, font: x.font === 'large' ? 'large' : 'normal' };
  }
  if (b.sales) {
    const x = b.sales, { prefix, numbers } = numbersFrom(x.prefix, x.numbers ?? now.sales.numbers);
    const methods = arr(x.methods, 'Payment ways', 12).map((m) => ({ id: id(m.id), name: S(m.name, 'Payment way', 30, true), on: !!m.on || m.id === 'cash' }));
    if (!methods.some((m) => m.id === 'cash')) throw new HttpError(400, 'Cash cannot be removed');
    now.sales = {
      prefix, numbers, start_hour: int(x.start_hour, 'Start of the day', 0, 12), round: int(x.round, 'Rounding', 1, 10000), methods, delivery_fee: int(x.delivery_fee, 'Delivery fee'), sources: arr(x.sources ?? now.sales.sources, 'Kinds of delivery', 8).map((k) => ({ id: id(k.id), name: S(k.name, 'Name', 24, true), fee: int(k.fee, 'Delivery charge') })), notes: strs(x.notes, 'Quick notes', 30, 40), reasons: strs(x.reasons, 'Reasons', 20, 60), free_discount: int(x.free_discount, 'Discount limit', 0, 10000),
      charges: arr(x.charges, 'Charges', 8).map((h) => ({ id: id(h.id), name: S(h.name, 'Charge', 30, true), kind: oneOf(h.kind, ['percent', 'amount'] as const, 'Kind'), value: int(h.value, 'Charge', 0, h.kind === 'percent' ? 10000 : 1e8), types: types(h.types), on: !!h.on, tax: !!h.tax })),
    };
  }
  if (b.kitchen) {
    const x = b.kitchen, stations = arr(x.stations, 'Kitchen stations', 8).map((k) => ({ id: id(k.id), name: S(k.name, 'Station', 30, true) }));
    if (!stations.length) throw new HttpError(400, 'Keep at least one kitchen station');
    const used = await all(c.env, 'SELECT DISTINCT station FROM items WHERE active = 1');
    if (used.some((u) => !stations.some((k) => k.id === u.station))) throw new HttpError(400, 'Some dishes are still made at the station you removed. Change them in Menu first.');
    now.kitchen = { stations, ticket_count: int(x.ticket_count ?? 1, 'Copies of the kitchen ticket', 1, 5), bill_count: int(x.bill_count ?? 1, 'Copies of the bill', 1, 5), print_bill: x.print_bill !== false, ask_copies: !!x.ask_copies, split_tickets: !!x.split_tickets, print_tickets: !!x.print_tickets, use_screen: x.use_screen !== false, late_minutes: int(x.late_minutes, 'Minutes', 1, 240) };
  }
  if (b.messages) { if (!can(c, 'messages')) throw new HttpError(403, 'You are not allowed to do this'); now.messages = { receipt_text: S(b.messages.receipt_text, 'Message', 600, true), auto_receipt: !!b.messages.auto_receipt }; }
  if (b.online) now.online = onlineFrom(b.online, now);
  const next = optInt((c.body as any).next_number, 'Next bill number', 1, 9_999_999), list = next === null ? [] : [await startAt(c.env, now, next)];
  await save(c.env, [keep(c.env, 'main', now), ...list, audit(c, 'Changed settings', Object.keys(b).filter((k) => k !== 'next_number').join(', ') + (next === null ? '' : `, next bill ${billNumber(now.sales.prefix, now.sales.numbers, today(now), next)}`))]);
  return done(c);
}
export const history = (c: Ctx) => all(c.env, 'SELECT at, user_name, action, detail FROM audit ORDER BY id DESC LIMIT 300');
