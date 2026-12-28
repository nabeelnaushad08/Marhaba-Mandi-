import { type Ctx, HttpError, all, arr, audit, flag, id, int, one, oneOf, optId, save, stmt, str, tell } from './lib';
import { phone } from '../shared/calc';

const LIST = `SELECT c.*, count(o.id) visits, coalesce(sum(o.paid - o.refunded),0) spent, max(o.opened_at) last_at, (SELECT json_group_array(group_id) FROM group_members g WHERE g.customer_id = c.id) groups FROM customers c LEFT JOIN orders o ON o.customer_id = c.id AND o.status = 'paid'`;
const row = (r: any) => ({ ...r, groups: JSON.parse(r.groups) });
export async function customers(c: Ctx) {
  const q = str(c.url.searchParams.get('q'), 'Search', 60).replace(/[%_]/g, ''), d = q.replace(/\D/g, '').replace(/^0/, '');
  const list = await all(c.env, `${LIST} ${q ? `WHERE c.name LIKE ?1 OR (?2 <> '' AND c.phone LIKE ?2)` : ''} GROUP BY c.id ORDER BY last_at DESC NULLS LAST LIMIT ${q ? 60 : 1000}`, ...(q ? [`%${q}%`, d.length > 2 ? `%${d}%` : ''] : []));
  return { list: list.map(row), groups: await all(c.env, 'SELECT id, name FROM customer_groups ORDER BY name') };
}
/** While the cashier types a phone number or a name. */
export async function find(c: Ctx) {
  const q = str(c.url.searchParams.get('q'), 'Search', 40).replace(/[%_]/g, ''), d = q.replace(/\D/g, '').replace(/^0/, '');
  if (q.length < 3) return [];
  return all(c.env, `SELECT id, name, phone, address, note, offers_ok FROM customers WHERE name LIKE ?1 OR (?2 <> '' AND phone LIKE ?2) ORDER BY name LIMIT 6`, `%${q}%`, d.length > 2 ? `%${d}%` : '');
}
export async function customer(c: Ctx) {
  const cid = id(c.params[0]), r = await one(c.env, `${LIST} WHERE c.id = ? GROUP BY c.id`, cid);
  if (!r) throw new HttpError(404, 'Customer not found');
  return { customer: row(r), orders: await all(c.env, 'SELECT id, number, no, type, total, paid, refunded, let_go, status, opened_at FROM orders WHERE customer_id = ? ORDER BY opened_at DESC LIMIT 30', cid), dishes: await all(c.env, `SELECT l.name, sum(l.qty) qty FROM orders o JOIN order_lines l ON l.order_id = o.id AND l.cancelled = 0 WHERE o.customer_id = ? AND o.status = 'paid' GROUP BY l.name ORDER BY 2 DESC LIMIT 5`, cid) };
}
export async function saveCustomer(c: Ctx) {
  const b = c.body, cid = id(c.params[0]), p = phone(str(b.phone, 'Phone', 30, true)), birthday = str(b.birthday, 'Birthday', 5);
  if (!p) throw new HttpError(400, 'That phone number is not complete');
  if (birthday && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(birthday)) throw new HttpError(400, 'Birthday is not valid');
  await save(c.env, [
    stmt(c.env, 'INSERT INTO customers (id, name, phone, address, note, birthday, offers_ok, added_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT (id) DO UPDATE SET name=?2, phone=?3, address=?4, note=?5, birthday=?6, offers_ok=?7', cid, str(b.name, 'Name', 80), p, str(b.address, 'Address', 200), str(b.note, 'Note', 300), birthday, flag(b.offers_ok), Date.now()),
    stmt(c.env, 'DELETE FROM group_members WHERE customer_id = ?', cid), ...arr(b.groups ?? [], 'Groups', 30).map((g) => stmt(c.env, 'INSERT INTO group_members (group_id, customer_id) VALUES (?,?)', id(g), cid)),
  ]);
  return { ok: true };
}
/** Forgets a person who asks for it. Their bills stay, without name or phone. */
export async function removeCustomer(c: Ctx) {
  const cid = id(c.params[0]);
  await save(c.env, [stmt(c.env, `UPDATE orders SET customer_id = NULL, customer_name = '', customer_phone = '', address = '' WHERE customer_id = ?`, cid), stmt(c.env, 'DELETE FROM group_members WHERE customer_id = ?', cid), stmt(c.env, `UPDATE message_sends SET name = '', phone = '' WHERE customer_id = ?`, cid), stmt(c.env, 'DELETE FROM customers WHERE id = ?', cid), audit(c, 'Removed a customer')]);
  return { ok: true };
}
export async function saveGroup(c: Ctx) {
  const gid = id(c.params[0]);
  await save(c.env, [stmt(c.env, 'INSERT INTO customer_groups (id, name) VALUES (?1,?2) ON CONFLICT (id) DO UPDATE SET name = ?2', gid, str(c.body.name, 'Name', 40, true)), ...arr(c.body.add ?? [], 'Customers', 1000).map((x) => stmt(c.env, 'INSERT INTO group_members (group_id, customer_id) VALUES (?,?) ON CONFLICT DO NOTHING', gid, id(x)))]);
  return { ok: true };
}
export async function removeGroup(c: Ctx) { const g = id(c.params[0]); await save(c.env, [stmt(c.env, 'DELETE FROM group_members WHERE group_id = ?', g), stmt(c.env, 'DELETE FROM customer_groups WHERE id = ?', g)]); return { ok: true }; }

export const upcoming = (env: Ctx['env']) => all(env, `SELECT * FROM reservations WHERE at > ? AND status <> 'cancelled' ORDER BY at LIMIT 300`, Date.now() - 6 * 36e5);
export async function reserve(c: Ctx) {
  const b = c.body, raw = str(b.phone, 'Phone', 30), p = phone(raw);
  if (raw && !p) throw new HttpError(400, 'That phone number is not complete');
  await save(c.env, [stmt(c.env, 'INSERT INTO reservations (id, name, phone, at, guests, table_id, note, status) VALUES (?1,?2,?3,?4,?5,?6,?7,?8) ON CONFLICT (id) DO UPDATE SET name=?2, phone=?3, at=?4, guests=?5, table_id=?6, note=?7, status=?8', id(c.params[0]), str(b.name, 'Name', 80, true), p, int(b.at, 'Time', 1e12, 1e13), int(b.guests, 'Guests', 1, 500), optId(b.table_id, 'Table'), str(b.note, 'Note', 200), oneOf(b.status, ['booked', 'arrived', 'cancelled'] as const, 'State'))]);
  tell(c, { t: 'start' });
  return { ok: true };
}
