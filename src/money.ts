// The cash drawer, expenses, and the figures for the owner.
import { type AppEnv, type Ctx, HttpError, all, audit, date, id, int, one, save, settings, stmt, str, tell, today } from './lib';
import { addDays, rs } from '../shared/calc';

/** What should be in the drawer: the change put in at the start, plus cash taken, plus or minus what was moved. */
async function drawer(env: AppEnv, shift: any) {
  const [p, m] = await Promise.all([
    all(env, `SELECT method, sum(amount) amount, sum(amount > 0) n, sum(CASE WHEN amount < 0 THEN -amount ELSE 0 END) back FROM payments WHERE shift_id = ? GROUP BY method`, shift.id),
    all(env, 'SELECT id, at, amount, reason, by_name FROM cash_moves WHERE shift_id = ? ORDER BY at', shift.id),
  ]);
  const cash = p.find((x) => x.method === 'cash')?.amount ?? 0, moved = m.reduce((n, x) => n + x.amount, 0);
  return { ...shift, methods: p, moves: m, cash, moved, expected: shift.closed_at ? shift.expected : shift.float + cash + moved };
}
export const openShift = (env: AppEnv) => one(env, 'SELECT * FROM shifts WHERE closed_at IS NULL');
export async function till(c: Ctx) {
  const now = await openShift(c.env);
  return { now: now && (await drawer(c.env, now)), past: await all(c.env, 'SELECT * FROM shifts WHERE closed_at IS NOT NULL ORDER BY opened_at DESC LIMIT 40') };
}
export async function shift(c: Ctx) { const s = await one(c.env, 'SELECT * FROM shifts WHERE id = ?', id(c.params[0])); if (!s) throw new HttpError(404, 'Not found'); return drawer(c.env, s); }
export async function openTill(c: Ctx) {
  const float = int(c.body.float, 'Amount');
  await save(c.env, [stmt(c.env, 'INSERT INTO shifts (id, opened_at, opened_by, float) VALUES (?,?,?,?)', id(c.body.id), Date.now(), c.user.name, float), audit(c, 'Opened the cash drawer', rs(float))]);
  tell(c, { t: 'start' });
  return { ok: true };
}
export async function moveCash(c: Ctx) {
  const s = await openShift(c.env), amount = int(c.body.amount, 'Amount', -1e10, 1e10);
  if (!s) throw new HttpError(409, 'Open the cash drawer first', 'till');
  if (!amount) throw new HttpError(400, 'Enter an amount');
  await save(c.env, [stmt(c.env, 'INSERT INTO cash_moves (id, shift_id, at, amount, reason, by_name) VALUES (?,?,?,?,?,?)', id(c.body.id), s.id, Date.now(), amount, str(c.body.reason, 'Reason', 100, true), c.user.name)]);
  tell(c, { t: 'till' });
  return { ok: true };
}
export async function closeTill(c: Ctx) {
  const s = await openShift(c.env), counted = int(c.body.counted, 'Counted cash');
  if (!s || s.id !== c.body.id) throw new HttpError(409, 'The cash drawer was already closed');
  const d = await drawer(c.env, s);
  await save(c.env, [
    stmt(c.env, `UPDATE shifts SET closed_at = ?1, closed_by = ?2, counted = ?3, note = ?4, expected = float + (SELECT coalesce(sum(amount),0) FROM payments WHERE shift_id = ?5 AND method = 'cash') + (SELECT coalesce(sum(amount),0) FROM cash_moves WHERE shift_id = ?5) WHERE id = ?5`, Date.now(), c.user.name, counted, str(c.body.note, 'Note', 300), s.id),
    audit(c, 'Closed the cash drawer', `Counted ${rs(counted)}, expected ${rs(d.expected)}`),
  ]);
  tell(c, { t: 'start' });
  return drawer(c.env, await one(c.env, 'SELECT * FROM shifts WHERE id = ?', s.id));
}

export async function expenses(c: Ctx) {
  const p = c.url.searchParams;
  return all(c.env, 'SELECT id, day, kind, about, amount, move_id, by_name FROM expenses WHERE day BETWEEN ? AND ? ORDER BY day DESC, at DESC LIMIT 1000', date(p.get('from'), 'First day'), date(p.get('to'), 'Last day'));
}
export async function addExpense(c: Ctx) {
  const b = c.body, eid = id(b.id), amount = int(b.amount, 'Amount', 1), kind = str(b.kind, 'Kind', 40, true), about = str(b.about, 'Details', 150), s = b.from_till ? await openShift(c.env) : null;
  if (b.from_till && !s) throw new HttpError(409, 'Open the cash drawer first', 'till');
  await save(c.env, [
    ...(s ? [stmt(c.env, 'INSERT INTO cash_moves (id, shift_id, at, amount, reason, by_name) VALUES (?,?,?,?,?,?)', eid, s.id, Date.now(), -amount, `${kind}${about ? `: ${about}` : ''}`.slice(0, 100), c.user.name)] : []),
    stmt(c.env, 'INSERT INTO expenses (id, day, kind, about, amount, move_id, by_name, at) VALUES (?,?,?,?,?,?,?,?)', eid, b.day ? date(b.day, 'Day') : today(await settings(c.env)), kind, about, amount, s ? eid : null, c.user.name, Date.now()),
    audit(c, 'Added an expense', `${kind}: ${rs(amount)}`),
  ]);
  if (s) tell(c, { t: 'till' });
  return { ok: true };
}
export async function removeExpense(c: Ctx) {
  const e = await one(c.env, 'SELECT e.*, s.closed_at FROM expenses e LEFT JOIN cash_moves m ON m.id = e.move_id LEFT JOIN shifts s ON s.id = m.shift_id WHERE e.id = ?', id(c.params[0]));
  if (!e) throw new HttpError(404, 'Not found');
  if (e.closed_at) throw new HttpError(409, 'This was paid from a cash drawer that is already closed, so it stays');
  await save(c.env, [stmt(c.env, 'DELETE FROM expenses WHERE id = ?', e.id), ...(e.move_id ? [stmt(c.env, 'DELETE FROM cash_moves WHERE id = ?', e.move_id)] : []), audit(c, 'Removed an expense', `${e.kind}: ${rs(e.amount)}`)]);
  tell(c, { t: 'till' });
  return { ok: true };
}

/** Sales count on the day of the order. Money given back is taken off the same day's sales. */
export async function report(c: Ctx) {
  const p = c.url.searchParams, from = date(p.get('from'), 'First day'), to = date(p.get('to'), 'Last day'), days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
  if (days < 1 || days > 400) throw new HttpError(400, 'Choose at most a year');
  const q = (sql: string, a = from, b = to) => stmt(c.env, sql, a, b), PAID = `status = 'paid' AND day BETWEEN ?1 AND ?2`;
  const [byDay, before, hours, types, methods, items, staff, off, lost, spent, cost, changed, web, via] = (await c.env.DB.batch<any>([
    q(`SELECT day, count(*) bills, sum(paid - refunded) sales, sum(offer_total + manual_total) discounts, sum(refunded) refunded, sum(guests) guests, sum((SELECT coalesce(sum(json_extract(value, '$.amount')),0) FROM json_each(charges) WHERE json_extract(value, '$.tax'))) tax, sum((SELECT coalesce(sum(json_extract(value, '$.amount')),0) FROM json_each(charges) WHERE NOT json_extract(value, '$.tax'))) service FROM orders WHERE ${PAID} GROUP BY day ORDER BY day`),
    q(`SELECT count(*) bills, coalesce(sum(paid - refunded),0) sales FROM orders WHERE ${PAID}`, addDays(from, -days), addDays(from, -1)),
    q(`SELECT (opened_at / 60000 + 330) / 60 % 24 hour, count(*) bills, sum(paid - refunded) sales FROM orders WHERE ${PAID} GROUP BY 1`),
    q(`SELECT type, count(*) bills, sum(paid - refunded) sales FROM orders WHERE ${PAID} GROUP BY type`),
    q('SELECT method, sum(amount) amount, count(*) n FROM payments WHERE day BETWEEN ?1 AND ?2 GROUP BY method ORDER BY 2 DESC'),
    q(`SELECT l.name, l.portion, l.category_id, sum(l.qty) qty, sum(l.qty * l.price) sales, sum(l.qty * l.cost) cost FROM orders o JOIN order_lines l ON l.order_id = o.id AND l.cancelled = 0 WHERE o.${PAID.replace('day', 'o.day')} GROUP BY l.item_id, l.portion, CASE WHEN l.item_id = 'own' THEN l.name END ORDER BY sales DESC LIMIT 200`),
    q(`SELECT opened_by name, count(*) bills, sum(paid - refunded) sales FROM orders WHERE ${PAID} GROUP BY opened_by ORDER BY sales DESC`),
    q(`SELECT json_extract(value, '$.name') name, count(*) n, sum(json_extract(value, '$.amount')) amount FROM orders, json_each(offers) WHERE ${PAID} GROUP BY 1 ORDER BY 3 DESC`),
    q(`SELECT l.cancel_reason reason, sum(l.qty) qty, sum(l.qty * l.price) amount FROM orders o JOIN order_lines l ON l.order_id = o.id AND l.cancelled = 1 WHERE o.day BETWEEN ?1 AND ?2 GROUP BY 1 ORDER BY 3 DESC`),
    q('SELECT kind, sum(amount) amount FROM expenses WHERE day BETWEEN ?1 AND ?2 GROUP BY kind ORDER BY 2 DESC'),
    q(`SELECT sum(l.qty * l.cost) cost, sum(l.cost IS NULL) missing FROM orders o JOIN order_lines l ON l.order_id = o.id AND l.cancelled = 0 WHERE o.${PAID.replace('day', 'o.day')}`),
    q(`SELECT coalesce(sum(fixed > 0),0) corrected, coalesce(sum(status = 'cancelled'),0) cancelled FROM orders WHERE day BETWEEN ?1 AND ?2`),
    q(`SELECT count(*) bills, coalesce(sum(paid - refunded),0) sales FROM orders WHERE web = 1 AND ${PAID}`),
    q(`SELECT via name, count(*) bills, sum(paid - refunded) sales, sum(delivery_fee) fees FROM orders WHERE via <> '' AND ${PAID} GROUP BY via ORDER BY 3 DESC`),
  ])).map((r) => r.results);
  return { from, to, days: byDay, before: before[0], hours, types, methods, items, staff, offers: off, cancelled: lost, expenses: spent, cost: cost[0], changed: changed[0], web: web[0], via };
}
