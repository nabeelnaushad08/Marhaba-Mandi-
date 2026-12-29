import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { pretend } from './pretend.mjs';
const url = process.argv[2], P = await pretend(Number(new URL(url).port) + 3000), uid = () => crypto.randomUUID(), key = (x) => crypto.createHash('sha256').update(x).digest('hex');
class Who {
  jar = new Map();
  async raw(method, path, body, headers = {}) {
    const r = await fetch(url + path, { method, redirect: 'manual', headers: { origin: url, cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body) });
    for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) this.jar.set(k, v); else this.jar.delete(k); }
    return r;
  }
  async ask(method, path, body) { const r = await this.raw(method, '/api/' + path, body); return { status: r.status, d: await r.json() }; }
  async ok(method, path, body) { const r = await this.ask(method, path, body); assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(r.d)}`); return r.d; }
  async no(status, method, path, body) { const r = await this.ask(method, path, body); assert.equal(r.status, status, `${method} ${path}: ${r.status} ${JSON.stringify(r.d).slice(0, 300)}`); return r.d; }
}
let n = 0; const test = async (name, f) => { try { await f(); n++; } catch (e) { console.log(`FAILED ${name}\n  ${e.message}\n${e.stack.split('\n').slice(1, 4).join('\n')}`); process.exitCode = 1; } };
const owner = new Who(), cashier = new Who(), waiter = new Who(), cook = new Who(), stranger = new Who(), ids = { cashier: uid(), waiter: uid(), cook: uid(), manager: uid() };
let S, item, pick, order;

await test('set up once, with the code', async () => {
  assert.equal((await stranger.ok('GET', 'door')).setup, true);
  await stranger.no(401, 'GET', 'start');
  const b = { name: 'Nabeel', username: 'Owner', key: key('pw'), starter: true };
  await stranger.no(403, 'POST', 'setup', { ...b, code: 'WRONG' });
  await owner.ok('POST', 'setup', { ...b, code: 'test-code' });
  await stranger.no(409, 'POST', 'setup', { ...b, code: 'TEST-CODE' });
  S = await owner.ok('GET', 'start'); assert.ok(S.items.length > 25 && S.tables.length && S.user.role === 'owner');
  item = S.items.find((i) => i.portions.length > 1 && !i.groups.length) ?? S.items[0];
  const plain = S.items.find((i) => !i.groups.length); pick = (qty = 1, x = plain) => ({ id: uid(), item_id: x.id, portion_id: x.portions[0].id, options: S.groups.filter((g) => x.groups.includes(g.id) && g.min).map((g) => g.options[0].id), qty, note: '' });
  await owner.ok('PUT', 'settings', { sales: { ...S.settings.sales, round: 1 } });
});
await test('staff sign in with a PIN, only on a trusted device', async () => {
  const mk = (id, name, role) => owner.ok('PUT', 'staff/' + id, { name, role, own: {}, active: 1, pin_key: key(id + '1357') });
  await mk(ids.cashier, 'Ahamed', 'cashier'); await mk(ids.waiter, 'Rizwan', 'waiter'); await mk(ids.cook, 'Farook', 'kitchen'); await mk(ids.manager, 'Imran', 'manager');
  await waiter.no(403, 'POST', 'pin', { user_id: ids.waiter, key: key(ids.waiter + '1357') });
  assert.deepEqual((await waiter.ok('GET', 'door')).staff, []);
  for (const w of [cashier, waiter, cook]) { const { code } = await owner.ok('POST', 'devices/code', { name: 'Tablet' }); await w.ok('POST', 'pair', { code }); await stranger.no(403, 'POST', 'pair', { code }); }
  assert.equal((await waiter.ok('GET', 'door')).staff.length, 4);
  await waiter.no(401, 'POST', 'pin', { user_id: ids.waiter, key: key('no') });
  await cashier.ok('POST', 'pin', { user_id: ids.cashier, key: key(ids.cashier + '1357') }); await waiter.ok('POST', 'pin', { user_id: ids.waiter, key: key(ids.waiter + '1357') }); await cook.ok('POST', 'pin', { user_id: ids.cook, key: key(ids.cook + '1357') });
});
await test('each role reaches only its own things', async () => {
  for (const p of ['report?from=2026-01-01&to=2026-01-02', 'staff', 'history', 'customers', 'till', 'bills', 'messages', 'backup/base', 'drive']) await waiter.no(403, 'GET', p);
  await cashier.no(403, 'GET', 'report?from=2026-01-01&to=2026-01-02'); await cashier.no(403, 'PUT', 'items/' + item.id, {}); await cook.no(403, 'POST', 'orders', {});
  assert.equal((await waiter.ok('GET', 'start')).items.some((i) => i.portions.some((p) => 'cost' in p)), false);
  assert.equal((await owner.raw('PUT', '/api/tables', { list: [] }, { origin: 'https://evil.example' })).status, 403);
});
const T = (x) => x.portions[0].price;
await test('a waiter orders, and it shows live at the counter with its ticket to print', async () => {
  const ws = new WebSocket(url.replace('http', 'ws') + '/api/live', { headers: { cookie: [...cashier.jar].map(([k, v]) => `${k}=${v}`).join('; '), origin: url } }), got = [];
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('live line did not open')); }); ws.onmessage = (e) => got.push(JSON.parse(e.data));
  const id = uid(), body = { id, type: 'dine', table_id: S.tables[0].id, guests: 4, picks: [pick(2)] };
  const r = await waiter.ok('POST', 'orders', body); order = r.order;
  assert.match(order.number, /^MM-\d{6}-001$/); assert.equal(order.total, 2 * T(S.items.find((i) => i.id === body.picks[0].item_id))); assert.equal(order.opened_by, 'Rizwan');
  assert.equal((await waiter.ok('POST', 'orders', body)).order.number, order.number);
  await new Promise((r) => setTimeout(r, 300)); assert.ok(got.some((m) => m.t === 'order' && m.order.id === id), 'the counter was not told'); ws.close();
  assert.equal((await cashier.ok('GET', 'start')).waiting, 1);
  const st = S.settings.kitchen.stations.map((k) => k.id), [a, b] = await Promise.all([cashier.ok('POST', 'jobs/take', { stations: st }), owner.ok('POST', 'jobs/take', { stations: st })]);
  assert.equal(a.length + b.length, 1, 'one ticket must print once'); const j = [...a, ...b][0]; assert.equal(j.order.id, id);
  await cashier.ok('POST', 'jobs/end', { ids: [j.id], ok: false }); assert.equal((await cashier.ok('POST', 'jobs/take', { stations: st })).length, 1);
  assert.equal((await cashier.ok('POST', 'jobs/end', { ids: [j.id], ok: true })).waiting, 0);
});
await test('more dishes, kitchen states', async () => {
  const p = pick(1), r = await waiter.ok('POST', `orders/${order.id}/add`, { picks: [p] }); assert.equal(r.order.lines.length, 2); assert.equal((await waiter.ok('POST', `orders/${order.id}/add`, { picks: [p] })).order.lines.length, 2);
  const t = r.order.tickets[0]; for (const state of ['cooking', 'ready']) assert.equal((await cook.ok('POST', 'tickets/' + t.id, { state })).order.tickets.find((x) => x.id === t.id).state, state);
  order = r.order;
});
await test('paying needs the drawer, the right total, and works once', async () => {
  const pay = (amount, given, id = uid()) => ({ expect: order.total, payments: [{ id, method: 'cash', amount, given }] });
  await waiter.no(403, 'POST', `orders/${order.id}/pay`, pay(order.total, order.total)); assert.equal((await cashier.no(409, 'POST', `orders/${order.id}/pay`, pay(order.total, order.total))).code, 'till');
  await cashier.ok('POST', 'till/open', { id: uid(), float: 1000000 }); assert.notEqual((await cashier.ask('POST', 'till/open', { id: uid(), float: 5 })).status, 200);
  await cashier.no(409, 'POST', `orders/${order.id}/pay`, { ...pay(order.total, 0), expect: order.total - 1 }); await cashier.no(409, 'POST', `orders/${order.id}/pay`, pay(order.total + 1, 0));
  const b = pay(order.total, order.total + 50000), r = await cashier.ok('POST', `orders/${order.id}/pay`, b); assert.equal(r.order.status, 'paid'); assert.equal(r.order.payments[0].given, order.total + 50000);
  assert.equal((await cashier.ok('POST', `orders/${order.id}/pay`, b)).order.payments.length, 1); await waiter.no(409, 'POST', `orders/${order.id}/add`, { picks: [pick()] });
  assert.equal((await cashier.ok('GET', 'till')).now.expected, 1000000 + order.total);
});
await test('two people paying one bill at the same moment: only one goes through', async () => {
  const o = (await cashier.ok('POST', 'orders', { id: uid(), type: 'take', picks: [pick()] })).order, go = (w) => w.ask('POST', `orders/${o.id}/pay`, { expect: o.total, payments: [{ id: uid(), method: 'card', amount: o.total }] }), r = await Promise.all([go(cashier), go(owner), go(cashier)]);
  assert.equal(r.filter((x) => x.status === 200).length, 1); const f = (await owner.ok('GET', 'orders/' + o.id)).order; assert.equal(f.paid, o.total); assert.equal(f.payments.length, 1);
});
await test('twelve orders at once get twelve numbers in a row', async () => {
  const r = await Promise.all(Array.from({ length: 12 }, () => waiter.ok('POST', 'orders', { id: uid(), type: 'take', picks: [pick()] }))), no = r.map((x) => Number(x.order.no)).sort((a, b) => a - b);
  assert.equal(new Set(no).size, 12); assert.equal(no[11] - no[0], 11);
  for (const x of r) await owner.ok('POST', `orders/${x.order.id}/cancel`, { reason: 'Test', lines: x.order.lines.map((l) => ({ id: l.id, qty: l.qty })) });
});
await test('a discount above the limit needs a manager', async () => {
  const o = (await cashier.ok('POST', 'orders', { id: uid(), type: 'take', picks: [pick(4)] })).order, set = (value, approval) => ({ manual: { kind: 'percent', value }, manual_reason: 'Regular', approval });
  assert.equal((await cashier.ok('POST', `orders/${o.id}/edit`, set(1000))).order.total, o.total - Math.round(o.subtotal / 10));
  assert.equal((await cashier.no(403, 'POST', `orders/${o.id}/edit`, set(5000))).code, 'approval');
  assert.deepEqual((await cashier.ok('GET', 'approvers/discount')).map((x) => x.name), ['Imran']);
  await cashier.no(401, 'POST', `orders/${o.id}/edit`, set(5000, { user_id: ids.manager, key: key('bad') }));
  assert.equal((await cashier.ok('POST', `orders/${o.id}/edit`, set(5000, { user_id: ids.manager, key: key(ids.manager + '1357') }))).order.total, o.subtotal / 2);
  assert.equal((await cashier.no(403, 'POST', `orders/${o.id}/cancel`, { reason: 'x', lines: [{ id: o.lines[0].id, qty: 1 }] })).code, 'approval');
  const c = (await owner.ok('POST', `orders/${o.id}/cancel`, { reason: 'Sold out', lines: [{ id: o.lines[0].id, qty: 1 }] })).order; assert.equal(c.subtotal, (o.subtotal * 3) / 4); assert.equal(c.lines.filter((l) => l.cancelled).length, 1);
  const p = (await cashier.ok('POST', `orders/${o.id}/pay`, { expect: c.total, payments: [{ id: uid(), method: 'cash', amount: 1000, given: 1000 }, { id: uid(), method: 'card', amount: c.total - 1000 }] })).order; assert.equal(p.status, 'paid');
  await cashier.no(403, 'POST', `orders/${o.id}/refund`, { id: uid(), amount: 500, method: 'cash', reason: 'Cold' }); await owner.no(400, 'POST', `orders/${o.id}/refund`, { id: uid(), amount: c.total + 1, method: 'cash', reason: 'Cold' });
  assert.equal((await owner.ok('POST', `orders/${o.id}/refund`, { id: uid(), amount: 500, method: 'cash', reason: 'Cold' })).order.refunded, 500);
});
await test('split and join keep every rupee', async () => {
  const o = (await waiter.ok('POST', 'orders', { id: uid(), type: 'dine', table_id: S.tables[1].id, guests: 2, picks: [pick(3), pick(1)] })).order, nid = uid();
  const b = (await waiter.ok('POST', `orders/${o.id}/split`, { id: nid, lines: [{ id: o.lines[0].id, qty: 1 }] })).order, a = (await owner.ok('GET', 'orders/' + o.id)).order;
  assert.equal(a.total + b.total, o.total); assert.equal(b.table_name, o.table_name);
  const j = (await waiter.ok('POST', `orders/${nid}/join`, { into: o.id })).order; assert.equal(j.total, o.total); assert.equal((await owner.ok('GET', 'orders/' + nid)).order.status, 'cancelled');
  assert.equal((await waiter.ok('POST', `orders/${o.id}/edit`, { table_id: S.tables[2].id })).order.table_name, S.tables[2].name);
  await owner.ok('POST', `orders/${o.id}/cancel`, { reason: 'Test', lines: j.lines.map((l) => ({ id: l.id, qty: l.qty })) });
});
await test('a season offer comes off by itself', async () => {
  const f = { id: uid(), name: 'Eid offer', kind: 'percent', value: 2000, target: 'all', ids: [], types: [], from: '', to: '', days: [], start: null, end: null, min: 0, active: 1 }; await owner.ok('PUT', 'offers/' + f.id, f);
  const body = { id: uid(), type: 'take', picks: [pick(2)] }, full = 2 * T(S.items.find((i) => i.id === body.picks[0].item_id)); await cashier.no(409, 'POST', 'orders', { ...body, expect: full });
  const o = (await cashier.ok('POST', 'orders', { ...body, expect: full * 0.8 })).order; assert.deepEqual(o.offers.map((x) => [x.name, x.amount]), [['Eid offer', full * 0.2]]); await owner.ok('DELETE', 'offers/' + f.id);
  await owner.ok('POST', `orders/${o.id}/cancel`, { reason: 'Test', lines: o.lines.map((l) => ({ id: l.id, qty: l.qty })) });
});
await test('counted plates never go below nothing', async () => {
  const x = S.items.filter((i) => !i.groups.length)[1]; await cashier.ok('POST', `items/${x.id}/stock`, { available: 1, left: 3 });
  const r = await Promise.all([1, 2, 3, 4, 5].map(() => waiter.ask('POST', 'orders', { id: uid(), type: 'take', picks: [pick(1, x)] }))); assert.equal(r.filter((y) => y.status === 200).length, 3);
  const left = (await owner.ok('GET', 'start')).items.find((i) => i.id === x.id); assert.equal(left.left, 0);
  for (const y of r.filter((z) => z.status === 200)) await owner.ok('POST', `orders/${y.d.order.id}/cancel`, { reason: 'Test', lines: y.d.order.lines.map((l) => ({ id: l.id, qty: 1 })) });
  assert.equal((await owner.ok('GET', 'start')).items.find((i) => i.id === x.id).left, 3);
});
await test('a sale made without internet arrives later, once', async () => {
  const p = pick(2), total = 2 * T(S.items.find((i) => i.id === p.item_id)), b = { id: uid(), type: 'take', picks: [p], expect: total, offline: { no: 'AB-1', at: Date.now() - 60000 }, pay: [{ id: uid(), method: 'cash', amount: total, given: total }], customer: { name: 'Fathima', phone: '077 123 4567', offers_ok: 1 } };
  const o = (await cashier.ok('POST', 'orders', b)).order; assert.match(o.number, /^MM-\d{6}-AB-1$/); assert.equal(o.status, 'paid'); await cashier.ok('POST', 'orders', b); assert.equal((await cashier.ok('GET', 'bills?q=AB-1')).length, 1);
  assert.equal((await cashier.ok('GET', 'customers')).list[0].phone, '94771234567');
  const pub = await (await stranger.raw('GET', `/r/${o.token}?data=1`)).json(); assert.equal(pub.order.number, o.number); assert.equal(JSON.stringify(pub).includes('94771234567'), false);
});
await test('expenses, cash in and out, closing the drawer', async () => {
  const before = (await cashier.ok('GET', 'till')).now.expected; await cashier.ok('POST', 'expenses', { id: uid(), kind: 'Vegetables', about: 'Market', amount: 25000, from_till: true }); await cashier.ok('POST', 'till/move', { id: uid(), amount: 10000, reason: 'Change' });
  const now = (await cashier.ok('GET', 'till')).now; assert.equal(now.expected, before - 15000); const z = await cashier.ok('POST', 'till/close', { id: now.id, counted: now.expected - 100, note: '' }); assert.equal(z.expected, now.expected); assert.equal(z.counted, z.expected - 100);
});
const cashNow = async () => (await owner.ok('GET', 'till')).now.expected, ok1 = (method, amount) => ({ id: uid(), method, amount, given: amount });
const sale = async (qty = 2, method = 'cash') => { const p = [pick(qty)], o = (await cashier.ok('POST', 'orders', { id: uid(), type: 'take', picks: p })).order; return (await cashier.ok('POST', `orders/${o.id}/pay`, { expect: o.total, payments: [ok1(method, o.total)] })).order; };
await test('a paid bill is corrected: fewer dishes, money back, then more dishes, money to pay', async () => {
  await owner.ok('POST', 'till/open', { id: uid(), float: 0 }); const o = await sale(3), one = o.total / 3, at = `orders/${o.id}`; assert.equal(await cashNow(), o.total);
  assert.equal((await cashier.no(403, 'POST', at + '/reopen', { reason: 'Wrong item' })).code, 'approval'); await waiter.no(403, 'POST', at + '/reopen', { reason: 'Wrong item' });
  const r = (await cashier.ok('POST', at + '/reopen', { reason: 'Wrong item', approval: { user_id: ids.manager, key: key(ids.manager + '1357') } })).order; assert.deepEqual([r.status, r.was, r.paid, r.fixed], ['open', o.total, o.total, 1]);
  const less = (await cashier.ok('POST', at + '/cancel', { reason: 'Wrong item', quiet: true, lines: [{ id: r.lines[0].id, qty: 1 }] })).order; assert.equal(less.total, 2 * one); assert.equal(less.status, 'open');
  assert.equal((await cashier.no(409, 'POST', at + '/pay', { expect: 2 * one, payments: [] })).code, 'giveback');
  const done = (await cashier.ok('POST', at + '/pay', { expect: 2 * one, payments: [], give_back: { id: uid(), method: 'cash' } })).order; assert.deepEqual([done.status, done.paid - done.refunded, done.closed_at], ['paid', 2 * one, o.closed_at]); assert.equal(await cashNow(), 2 * one);
  await owner.ok('POST', at + '/reopen', { reason: 'Forgot a dish' }); const more = await owner.ok('POST', at + '/add', { picks: [pick(1)], quiet: true }); assert.equal(more.order.total, 3 * one); assert.equal(more.order.tickets.at(-1).state, 'served'); assert.equal(more.jobs.length, 0);
  await cashier.no(409, 'POST', at + '/pay', { expect: 3 * one, payments: [ok1('card', one + 1)] }); const end = (await cashier.ok('POST', at + '/pay', { expect: 3 * one, payments: [ok1('card', one)] })).order; assert.deepEqual([end.status, end.paid - end.refunded, end.fixed], ['paid', 3 * one, 2]); assert.equal(await cashNow(), 2 * one);
  const h = await owner.ok('GET', at + '/history'); assert.ok(h.some((x) => x.action === 'Opened a paid bill to correct it' && x.detail.includes('Imran'))); assert.equal(h.filter((x) => x.action === 'Finished correcting a bill').length, 2);
});
await test('money given back for cold food is not asked for again after a correction', async () => {
  const o = await sale(2, 'card'), at = `orders/${o.id}`; await owner.ok('POST', at + '/refund', { id: uid(), amount: 500, method: 'card', reason: 'Cold' }); await owner.ok('POST', at + '/reopen', { reason: 'Name' });
  const p = (await owner.ok('POST', at + '/pay', { expect: o.total, payments: [] })).order; assert.deepEqual([p.status, p.paid - p.refunded], ['paid', o.total - 500]);
});
await test('how a bill was paid is put right, also in a drawer that is already counted', async () => {
  const o = await sale(2), at = `orders/${o.id}`, before = await cashNow(), pay = (payments) => ({ reason: 'Pressed the wrong one', payments }), pid = o.payments[0].id; await cashier.no(403, 'POST', at + '/payments', pay([{ id: pid, method: 'card', amount: o.total }]));
  await owner.no(400, 'POST', at + '/payments', pay([{ id: pid, method: 'card', amount: o.total - 1 }]));
  const r = (await owner.ok('POST', at + '/payments', pay([{ id: pid, method: 'card', amount: o.total - 300 }, { id: uid(), method: 'cash', amount: 300 }]))).order; assert.equal(r.payments.length, 2); assert.equal(r.paid, o.total); assert.equal(await cashNow(), before - o.total + 300);
  const z = (await owner.ok('GET', 'till')).now; await owner.ok('POST', 'till/close', { id: z.id, counted: z.expected - 300, note: '' });
  await owner.ok('POST', at + '/payments', pay([{ id: pid, method: 'card', amount: o.total }])); const c = await owner.ok('GET', 'till/' + z.id); assert.equal(c.expected, c.counted); await owner.ok('POST', 'till/open', { id: uid(), float: 100000 });
  await owner.ok('POST', at + '/reopen', { reason: 'Did not pay' }); const none = (await owner.ok('POST', at + '/payments', pay([]))).order; assert.deepEqual([none.paid, none.status], [0, 'open']); assert.equal((await cashier.ok('POST', at + '/pay', { expect: o.total, payments: [ok1('cash', o.total)] })).order.status, 'paid');
});
await test('a paid bill is cancelled in one step, and brought back', async () => {
  const o = await sale(2), at = `orders/${o.id}`, before = await cashNow(), lines = o.lines.map((l) => ({ id: l.id, qty: l.qty })), body = { reason: 'Order cancelled', lines, quiet: true, give_back: { id: uid(), method: 'cash' } };
  await cashier.no(403, 'POST', at + '/cancel', body); await owner.no(409, 'POST', at + '/cancel', { ...body, lines: [{ id: lines[0].id, qty: 1 }] }); await owner.no(409, 'POST', at + '/cancel', { ...body, give_back: undefined });
  const r = (await owner.ok('POST', at + '/cancel', body)).order; assert.deepEqual([r.status, r.paid - r.refunded, r.total], ['cancelled', 0, 0]); assert.equal(await cashNow(), before - o.total);
  const b = await owner.ok('POST', at + '/reopen', { reason: 'They came back', kitchen: true }); assert.deepEqual([b.order.status, b.order.total, b.order.tickets.at(-1).state], ['open', o.total, 'new']); assert.equal((await owner.ok('POST', at + '/pay', { expect: o.total, payments: [ok1('cash', o.total)] })).order.status, 'paid'); assert.equal(await cashNow(), before);
  const w = (await cashier.ok('POST', 'orders', { id: uid(), type: 'take', picks: [pick(2)] })).order; await cashier.ok('POST', `orders/${w.id}/pay`, { expect: w.total, payments: [ok1('cash', 200)] }); const x = (await owner.ok('POST', `orders/${w.id}/cancel`, { ...body, lines: w.lines.map((l) => ({ id: l.id, qty: l.qty })), give_back: { id: uid(), method: 'cash' } })).order; assert.deepEqual([x.status, x.refunded], ['cancelled', 200]);
});
await test('something that is not on the menu', async () => {
  const p = { id: uid(), item_id: 'own', portion_id: 'own', options: [], qty: 2, note: '', own: { name: 'Whole lamb', price: 4500000, station: S.settings.kitchen.stations[0].id } }; await waiter.no(403, 'POST', 'orders', { id: uid(), type: 'take', picks: [p] }); await cashier.no(400, 'POST', 'orders', { id: uid(), type: 'take', picks: [{ ...p, own: { ...p.own, station: 'nowhere' } }] });
  const o = (await cashier.ok('POST', 'orders', { id: uid(), type: 'take', picks: [p] })).order; assert.equal(o.total, 9000000); assert.equal(o.lines[0].name, 'Whole lamb'); await cashier.ok('POST', `orders/${o.id}/pay`, { expect: o.total, payments: [ok1('card', o.total)] });
  const z = (await owner.ok('GET', 'till')).now; await owner.ok('POST', 'till/close', { id: z.id, counted: z.expected, note: '' });
});
await test('the owner chooses the bill numbers', async () => {
  const base = (await owner.ok('GET', 'start')).settings.sales, N = base.numbers, mk = async () => { const o = (await cashier.ok('POST', 'orders', { id: uid(), type: 'take', picks: [pick()] })).order; await owner.ok('POST', `orders/${o.id}/cancel`, { reason: 'Test', lines: [{ id: o.lines[0].id, qty: 1 }] }); return o.number; }, set = (prefix, numbers, next_number) => ({ sales: { ...base, prefix, numbers: { ...N, ...numbers } }, ...(next_number ? { next_number } : {}) }), last = await mk();
  await cashier.no(403, 'POST', 'numbers', { prefix: 'A', numbers: N }); await owner.no(400, 'PUT', 'settings', set('A', { restart: 'day', date: 'month' })); await owner.no(400, 'PUT', 'settings', set('A B', {}));
  await owner.ok('PUT', 'settings', set('INV', { restart: 'never', date: 'none', digits: 5 }, 5001)); assert.equal((await owner.ok('POST', 'numbers', { prefix: 'INV', numbers: { ...N, restart: 'never', date: 'none', digits: 5 } })).next, 5001); assert.equal(await mk(), 'INV-05001'); assert.equal(await mk(), 'INV-05002');
  await owner.no(400, 'PUT', 'settings', set('INV', { restart: 'never', date: 'none', digits: 5 }, 5002)); await owner.ok('PUT', 'settings', set('INV', { restart: 'month', date: 'month', sep: '/', digits: 4, first: 101 })); assert.match(await mk(), /^INV\/\d{4}\/0101$/);
  await owner.ok('PUT', 'settings', set('MM', { restart: 'year' })); const [a, b] = await Promise.all([mk(), mk()]), n = (x) => Number(x.split('-')[2]); assert.deepEqual([n(a), n(b)].sort((x, y) => x - y), [n(last) + 1, n(last) + 2]); await owner.ok('PUT', 'settings', set('MM', {})); assert.match(await mk(), /^MM-\d{6}-\d{3}$/);
});
await test('the report agrees with the bills', async () => {
  const day = order.day, r = await owner.ok('GET', `report?from=${day}&to=${day}`), b = (await owner.ok('GET', 'bills?day=' + day)).filter((x) => x.status === 'paid');
  assert.equal(r.days[0].sales, b.reduce((s, x) => s + x.paid - x.refunded, 0)); assert.equal(r.days[0].bills, b.length); assert.equal(r.methods.reduce((s, x) => s + x.amount, 0), r.days[0].sales);
  assert.ok((await owner.ok('GET', 'history')).some((h) => h.action === 'Closed the cash drawer'));
});
await test('menu: pictures, dishes, categories', async () => {
  const png = await sharp({ create: { width: 60, height: 45, channels: 3, background: '#9c1c3c' } }).png({ compressionLevel: 0 }).toBuffer(), r = await owner.raw('POST', '/api/pictures', new Uint8Array(png), { 'content-type': 'image/png' }), d = await r.json(); assert.equal(r.status, 200, JSON.stringify(d));
  assert.equal((await stranger.raw('GET', d.url)).headers.get('content-type'), 'image/png'); assert.notEqual((await owner.raw('POST', '/api/pictures', new Uint8Array(Buffer.from('<svg onload=alert(1)>')), { 'content-type': 'image/svg+xml' })).status, 200);
  const x = { name: 'Camel mandi', name2: '', about: '', picture: d.url, category_id: S.categories[0].id, station: 'kitchen', available: true, left: null, groups: [], tags: ['new'], sort: 5, portions: [{ id: 'a1', name: 'Full', price: 900000, cost: 400000 }] }, id = uid(); await owner.ok('PUT', 'items/' + id, x);
  assert.equal((await owner.ok('GET', 'start')).items.find((i) => i.id === id).portions[0].price, 900000); await owner.ok('DELETE', 'items/' + id);
});
await test('bookings and customers', async () => {
  const b = { name: 'Mrs Perera', phone: '0712223334', at: Date.now() + 864e5, guests: 8, table_id: S.tables[0].id, note: '', status: 'booked' }; await waiter.ok('PUT', 'reservations/' + uid(), b); assert.equal((await owner.ok('GET', 'start')).reservations.length, 1); await waiter.no(400, 'PUT', 'reservations/' + uid(), { ...b, phone: '123' });
  await owner.ok('PUT', 'customers/' + uid(), { name: 'Not on it', phone: '0770000009', address: '', note: '', birthday: '', offers_ok: 1, groups: [] });
});
await test('WhatsApp: connect, offers with approval, STOP, a receipt by itself', async () => {
  const c = { phone_id: '11', waba_id: '22', token: 'bad', secret: 'shh' }; await owner.no(400, 'POST', 'whatsapp', c); await owner.ok('POST', 'whatsapp', { ...c, token: 'good' });
  const w = await owner.ok('GET', 'whatsapp'), id = uid(); assert.ok(w.connected); assert.equal((await owner.ok('POST', 'messages/count', { audience: { kind: 'all' } })).n, 2);
  await owner.no(400, 'POST', 'messages/' + id, { body: '{name} hi', how: 'auto', audience: { kind: 'all' } }); await owner.ok('POST', 'messages/' + id, { body: 'Marhaba {name}, 20% off this Friday!', how: 'auto', audience: { kind: 'all' } });
  for (let i = 0; i < 20 && P.seen.sent.length < 1; i++) await new Promise((r) => setTimeout(r, 200)); await fetch(url + '/__scheduled?cron=*/5+*+*+*+*'); await new Promise((r) => setTimeout(r, 500));
  assert.equal(P.seen.sent.length, 1); assert.equal(P.seen.sent[0].to, '94771234567'); const m = await owner.ok('GET', 'messages/' + id); assert.equal(m.message.state, 'done'); assert.deepEqual(m.sends.map((s) => s.state).sort(), ['failed', 'sent']);
  const body = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.1', status: 'read' }], messages: [{ from: '94771234567', text: { body: 'Stop' } }] } }] }] }), send = (s) => stranger.raw('POST', '/hook/whatsapp', new TextEncoder().encode(body), { 'x-hub-signature-256': s });
  assert.equal((await send('sha256=00')).status, 403); assert.equal((await send('sha256=' + crypto.createHmac('sha256', 'shh').update(body).digest('hex'))).status, 200); assert.equal((await owner.ok('POST', 'messages/count', { audience: { kind: 'all' } })).n, 1);
  assert.equal(await (await stranger.raw('GET', `/hook/whatsapp?hub.mode=subscribe&hub.verify_token=${w.verify}&hub.challenge=77`)).text(), '77');
  await owner.ok('PUT', 'settings', { messages: { ...S.settings.messages, auto_receipt: true } }); const o = (await cashier.ok('POST', 'orders', { id: uid(), type: 'take', picks: [pick()], customer: { phone: '0771234567' } })).order; await cashier.ok('POST', `orders/${o.id}/pay`, { expect: o.total, payments: [{ id: uid(), method: 'qr', amount: o.total }] });
  await new Promise((r) => setTimeout(r, 900)); assert.equal(P.seen.sent.length, 2); assert.equal(JSON.stringify(P.seen.sent[1]).includes(o.token), true);
});
await test('a takeaway brought by PickMe carries its charge, and phones print at the counter', async () => {
  const st = await owner.ok('GET', 'start'), dish = st.items.find((i) => !i.groups.length && i.left === null), base = (x) => ({ id: uid(), type: 'take', picks: [pick(1, dish)], ...x }), plain = (await cashier.ok('POST', 'orders', base({ delivery_fee: 20000 }))).order; assert.deepEqual([plain.delivery_fee, plain.via], [0, ''], 'no charge unless it was chosen');
  let o = (await cashier.ok('POST', 'orders', base({ via: 'PickMe', delivery_fee: 20000 }))).order; assert.deepEqual([o.total, o.via, o.delivery_fee], [plain.total + 20000, 'PickMe', 20000]); assert.equal((await owner.ok('GET', 'online')).trips.some((t) => t.id === o.id), false); await cashier.no(400, 'POST', 'orders', base({ via: 'PickMe', delivery_fee: -5 }));
  o = (await cashier.ok('POST', `orders/${o.id}/edit`, { delivery_fee: 30000 })).order; assert.equal(o.total, plain.total + 30000); o = (await cashier.ok('POST', `orders/${o.id}/edit`, { type: 'take', via: '' })).order; assert.deepEqual([o.total, o.via], [plain.total, '']); o = (await cashier.ok('POST', `orders/${o.id}/edit`, { type: 'take', via: 'Uber Eats', delivery_fee: 25000 })).order; assert.equal(o.total, plain.total + 25000);
  try { await cashier.ok('POST', 'till/open', { id: uid(), float: 0 }); } catch { /* already open */ } o = (await cashier.ok('POST', `orders/${o.id}/pay`, { expect: o.total, payments: [{ id: uid(), method: 'cash', amount: o.total, given: o.total }] })).order; const { ids: jobs } = await cashier.ok('POST', `orders/${o.id}/print`, { here: false, what: 'sale', n: 2, kick: true }); assert.equal((await cashier.ok('POST', 'jobs/left', { ids: jobs })).left, 1);
  const two = await Promise.all([owner, cashier].map((w) => w.ok('POST', 'jobs/take', { stations: ['receipt'] }))), got = two.flat().filter((j) => j.id === jobs[0]); assert.equal(got.length, 1, 'taken once'); assert.deepEqual([got[0].kind, got[0].n, got[0].kick], ['sale', 2, true]); assert.equal((await cashier.ok('POST', 'jobs/left', { ids: jobs })).left, 0); await cashier.ok('POST', 'jobs/end', { ids: jobs, ok: true }); await waiter.no(403, 'POST', `orders/${o.id}/print`, { what: 'sale' });
  const both = await cashier.ok('POST', 'orders', { id: uid(), type: 'take', picks: [pick(1, dish)], prints: [], bill: { n: 1, kick: true }, pay: [{ id: uid(), method: 'cash', amount: plain.total, given: plain.total }] }), now = await owner.ok('POST', 'jobs/take', { stations: ['receipt', ...st.settings.kitchen.stations.map((k) => k.id)] }), mine = now.filter((j) => j.order.id === both.order.id); assert.deepEqual(mine.map((j) => j.kind), ['sale', 'ticket'], 'the bill and the ticket come together'); assert.equal(mine[0].id, both.bill_job); await owner.ok('POST', 'jobs/end', { ids: now.map((j) => j.id), ok: true });
  const r = await owner.ok('GET', `report?from=${o.day}&to=${o.day}`); assert.deepEqual(r.via.map((v) => [v.name, v.bills, v.fees]), [['Uber Eats', 1, 25000]]); await owner.ok('POST', `orders/${plain.id}/cancel`, { reason: 'Test', lines: plain.lines.map((l) => ({ id: l.id, qty: l.qty })) });
  const z = (await owner.ok('GET', 'till')).now; if (z) await owner.ok('POST', 'till/close', { id: z.id, counted: z.expected, note: '' });
});
const rider = new Who(), guest = new Who(); ids.rider = uid(); let O, dish;
const shopAsk = async (method, path, body, headers = {}) => { const r = await guest.raw(method, '/shop/' + path, body, headers); return { status: r.status, d: await r.json() }; }, shopOk = async (...a) => { const r = await shopAsk(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.d)}`); return r.d; }, shopNo = async (status, ...a) => { const r = await shopAsk(...a); assert.equal(r.status, status, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.d)}`); return r.d; };
let telNo = 1000; const HERE = { lat: 7.1643, lng: 80.5696 }, NEAR = { lat: 7.18, lng: 80.575 }, order1 = (x = {}, qty = 2) => ({ id: uid(), type: 'deliver', picks: [pick(qty, dish)], name: 'Fathima Rizvi', phone: `077 555 ${++telNo}`, address: '12 Kandy Road, blue gate', ...NEAR, note: 'Call at the gate', pay: 'cash', expect: qty * T(dish) + 20000, ...x });
const trip = async (id) => (await owner.ok('GET', 'online')).trips.find((t) => t.id === id), jpg = (n) => sharp({ create: { width: 90, height: 160, channels: 3, background: `rgb(${n},90,60)` } }).jpeg().toBuffer().then((b) => new Uint8Array(b)), idOf = async (token) => (await owner.ok('GET', 'online')).trips.find((t) => t.token === token).id;
await test('online ordering opens only when everything is filled in', async () => {
  S = await owner.ok('GET', 'start'); dish = S.items.find((i) => !i.groups.length && i.left === null && T(i) >= 50000); O = S.settings.online; await shopNo(409, 'POST', 'orders', order1());
  const on = { ...O, on: true, closed: [], from: 0, to: 1440, ...HERE, fees: [{ km: 3, fee: 20000 }, { km: 8, fee: 40000 }], min: 0, card: true, cash_max: 100 * T(dish), account: { bank: 'Test Bank', branch: 'Gampola', name: 'Marhaba Mandi', number: '000111' } };
  await owner.no(400, 'PUT', 'settings', { online: { ...on, lat: null } }); await owner.no(400, 'PUT', 'settings', { online: on }); await cashier.no(403, 'PUT', 'settings', { online: on });
  await owner.ok('PUT', 'settings', { shop: { ...S.settings.shop, phone: '081 235 0000' } }); await owner.no(400, 'PUT', 'settings', { online: { ...on, account: { ...on.account, number: '' } } }); await owner.ok('PUT', 'settings', { online: on }); O = on;
  const m = await shopOk('GET', 'menu'); assert.equal(m.shut, ''); const t = JSON.stringify(m); for (const s of ['"cost"', '000111', 'account', 'free_discount']) assert.equal(t.includes(s), false, `the public menu shows ${s}`);
});
await test('what a customer cannot do', async () => {
  await shopNo(409, 'POST', 'orders', order1({ expect: 100 })); await shopNo(400, 'POST', 'orders', order1({ phone: '123' })); await shopNo(400, 'POST', 'orders', order1({ lat: undefined })); await shopNo(409, 'POST', 'orders', order1({ lat: 7.4 })); await shopNo(400, 'POST', 'orders', order1({ address: '' }));
  await shopNo(409, 'POST', 'orders', order1({ picks: [{ ...pick(1, dish), item_id: 'own', own: { name: 'Free', price: 0, station: 'kitchen' } }] })); await shopNo(404, 'GET', 't/' + '0'.repeat(32)); assert.equal((await guest.raw('POST', '/shop/orders', order1(), { origin: 'https://evil.example' })).status, 403);
  for (const p of ['online', 'rides', 'checks']) await guest.no(401, 'GET', p); await waiter.no(403, 'GET', 'online'); await cashier.ok('POST', 'online/pause', { minutes: 30 }); await shopNo(409, 'POST', 'orders', order1()); await cashier.ok('POST', 'online/pause', { minutes: 0 });
  await owner.ok('PUT', 'settings', { online: { ...O, cash_max: 100 } }); await shopNo(409, 'POST', 'orders', order1()); await owner.ok('PUT', 'settings', { online: O });
});
await test('a rider sees only what a rider needs', async () => {
  await owner.ok('PUT', 'staff/' + ids.rider, { name: 'Nazeer Khan', role: 'rider', own: {}, active: 1, username: 'nazeer', key: key('ride'), phone: '0761112223' }); await rider.ok('POST', 'login', { username: 'nazeer', key: key('ride') });
  const st = await rider.ok('GET', 'start'); assert.deepEqual([st.orders.length, st.items.length, st.reservations.length, st.user.perms.join()], [0, 0, 0, 'deliver']); for (const p of ['online', 'bills', 'customers', 'till', 'checks', 'report?from=2026-01-01&to=2026-01-02', 'orders/' + order.id]) await rider.no(403, 'GET', p); await rider.no(403, 'POST', 'orders', {});
});
await test('cash at the door: ordered, accepted, taken, tracked, delivered, handed in', async () => {
  const open = async (who) => { const got = [], ws = new WebSocket(url.replace('http', 'ws') + '/api/live', { headers: { cookie: [...who.jar].map(([k, v]) => `${k}=${v}`).join('; '), origin: url } }); await new Promise((ok) => (ws.onopen = ok)); ws.onmessage = (e) => got.push(e.data); return { got, ws }; }, a = await open(rider), z = await open(cashier);
  await cashier.ok('POST', 'till/open', { id: uid(), float: 0 }); const b = order1(), { token } = await shopOk('POST', 'orders', b); assert.equal((await shopOk('POST', 'orders', b)).token, token); assert.equal((await cashier.ok('GET', 'bills')).some((x) => x.id === b.id), false, 'no bill before it is accepted'); assert.equal((await owner.ok('GET', 'online')).trips.filter((t) => t.id === b.id).length, 1);
  const two = await Promise.all([cashier, owner].map((w) => w.ask('POST', `online/${b.id}/accept`, { minutes: 40 }))); assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]); const o = (await cashier.ok('GET', 'orders/' + b.id)).order; assert.deepEqual([o.total, o.web, o.tickets[0].state, o.status, o.delivery_fee], [b.expect, 1, 'new', 'open', 20000]);
  let r = (await rider.ok('GET', 'rides')).rides.find((x) => x.id === b.id); assert.deepEqual([r.mine, r.phone, r.address, r.lat], [false, '', '', null], 'details are hidden until the rider takes it'); await rider.ok('POST', 'rides/' + b.id, { do: 'take' }); r = (await rider.ok('GET', 'rides')).rides.find((x) => x.id === b.id); assert.equal(r.address, b.address); assert.equal(r.owed, b.expect);
  assert.equal((await rider.ok('POST', 'rides/at', NEAR)).out, false, 'no place is kept before leaving'); assert.equal((await shopOk('GET', 't/' + token)).rider, null); await rider.no(409, 'POST', 'rides/' + b.id, { do: 'done', how: 'cash', expect: b.expect });
  await rider.ok('POST', 'rides/' + b.id, { do: 'start' }); assert.equal((await rider.ok('POST', 'rides/at', { ...NEAR, near: 12 })).out, true); const f = await shopOk('GET', 't/' + token); assert.deepEqual([f.state, f.rider.name, f.rider.phone, f.rider.spot.lat, f.owed], ['out', 'Nazeer', '94761112223', NEAR.lat, b.expect]);
  await rider.ok('POST', 'rides/' + b.id, { do: 'here' }); await rider.no(409, 'POST', 'rides/' + b.id, { do: 'done', how: 'cash', expect: 5 }); await rider.no(409, 'POST', 'rides/' + b.id, { do: 'done', expect: b.expect }); for (let i = 0; i < 2; i++) await rider.ok('POST', 'rides/' + b.id, { do: 'done', how: 'cash', expect: b.expect });
  const t = await trip(b.id); assert.deepEqual([t.state, t.money, t.cash, t.order.status], ['done', 'rider', b.expect, 'open']); assert.equal((await rider.ok('POST', 'rides/at', NEAR)).out, false); assert.equal((await owner.ok('GET', 'online')).riders[0].spot, null); assert.equal((await cashier.ok('GET', 'till')).now.expected, 0);
  await rider.no(403, 'POST', `riders/${ids.rider}/cash`, { ids: [b.id], expect: b.expect }); await cashier.no(409, 'POST', `riders/${ids.rider}/cash`, { ids: [b.id], expect: 1 }); await cashier.ok('POST', `riders/${ids.rider}/cash`, { ids: [b.id], expect: b.expect }); await cashier.no(409, 'POST', `riders/${ids.rider}/cash`, { ids: [b.id], expect: b.expect });
  const e = await trip(b.id); assert.deepEqual([e.money, e.order.status, e.handed_to], ['paid', 'paid', 'Ahamed']); assert.equal((await cashier.ok('GET', 'till')).now.expected, b.expect); await new Promise((r) => setTimeout(r, 200)); assert.equal(a.got.some((m) => m.includes('"order"') || m.includes(b.phone.slice(-4))), false, 'the rider heard about an order'); assert.ok(a.got.some((m) => m.includes('trips'))); assert.ok(z.got.some((m) => m.includes('"order"'))); a.ws.close(); z.ws.close();
});
await test('bank transfer: slip, a used slip, sent back, confirmed', async () => {
  const b = order1({ pay: 'bank' }), { token } = await shopOk('POST', 'orders', b); let f = await shopOk('GET', 't/' + token); assert.equal(f.account.number, '000111'); const send = async (tk, d, type = 'image/jpeg') => guest.raw('POST', `/shop/t/${tk}/slip`, d, { 'content-type': type });
  assert.equal((await send(token, new TextEncoder().encode('<script>alert(1)</script>'.repeat(9)))).status, 400); assert.equal((await send(token, new TextEncoder().encode('<svg/>'.repeat(40)), 'image/svg+xml')).status, 400); const pic = await jpg(200); assert.equal((await send(token, pic)).status, 200);
  let t = await trip(b.id); assert.deepEqual([t.money, t.slips.length, !!t.slips[0].twice], ['slip', 1, false]); assert.equal((await guest.raw('GET', '/api/slips/' + t.slips[0].id)).status, 401); await rider.no(403, 'GET', 'slips/' + t.slips[0].id); const s = await cashier.raw('GET', '/api/slips/' + t.slips[0].id); assert.equal(s.headers.get('content-type'), 'image/jpeg'); assert.match(s.headers.get('cache-control'), /no-store/);
  await cashier.ok('POST', `online/${b.id}/refuse`, { reason: 'The amount is different' }); f = await shopOk('GET', 't/' + token); assert.deepEqual([f.money, f.slip_note], ['refused', 'The amount is different']); assert.equal((await send(token, await jpg(120))).status, 200);
  const r = await cashier.ok('POST', `online/${b.id}/accept`, { minutes: 30, paid: true, ref: 'TRX 991' }); assert.deepEqual([r.order.status, r.order.payments[0].method, r.order.payments[0].ref, r.order.payments[0].by_name], ['paid', 'bank', 'TRX 991', 'Ahamed']); f = await shopOk('GET', 't/' + token); assert.equal(f.money, 'paid'); assert.equal(f.account, null); assert.equal((await guest.raw('GET', `/r/${f.bill}?data=1`)).status, 200);
  const c = order1({ pay: 'bank' }), { token: t2 } = await shopOk('POST', 'orders', c); await send(t2, pic); assert.ok((await trip(c.id)).slips[0].twice, 'a slip used twice is pointed out'); await cashier.ok('POST', `online/${c.id}/decline`, { reason: 'Too far away', block: true }); f = await shopOk('GET', 't/' + t2); assert.deepEqual([f.state, f.reason], ['declined', 'Too far away']); assert.equal((await send(t2, pic)).status, 409);
  await cashier.ok('POST', `online/${c.id}/plan`, { settled: true, reason: 'Money sent back' }); await shopNo(403, 'POST', 'orders', order1({ phone: c.phone }));
  await rider.ok('POST', 'rides/' + b.id, { do: 'take' }); await rider.ok('POST', 'rides/' + b.id, { do: 'start' }); await rider.ok('POST', 'rides/' + b.id, { do: 'done' }); assert.equal((await trip(b.id)).state, 'done');
});
await test('a phone order: planned by transfer, paid on the card machine at the door, then checked', async () => {
  const id = uid(), o = (await cashier.ok('POST', 'orders', { id, type: 'deliver', picks: [pick(1, dish)], customer: { name: 'Mrs Silva', phone: '0719998887', address: '4 Temple Road' }, delivery_fee: 30000, trip: { pay: 'bank', ...NEAR } })).order; let t = await trip(id); assert.deepEqual([t.source, t.pay, t.money, t.lat, t.address], ['phone', 'bank', 'due', NEAR.lat, '4 Temple Road']);
  const f = await shopOk('GET', 't/' + t.token); assert.equal(f.account.number, '000111'); await cashier.ok('POST', `online/${id}/rider`, { rider_id: ids.rider }); await rider.ok('POST', 'rides/' + id, { do: 'start' }); await rider.no(409, 'POST', 'rides/' + id, { do: 'done', expect: o.total }); await rider.no(400, 'POST', 'rides/' + id, { do: 'done', how: 'card', expect: o.total });
  assert.ok((await cashier.ok('GET', 'checks')).open.some((x) => x.id === id && x.owed === o.total)); await rider.ok('POST', 'rides/' + id, { do: 'done', how: 'card', ref: '004512', expect: o.total }); t = await trip(id); assert.deepEqual([t.money, t.order.payments[0].ref, t.order.payments[0].by_name], ['paid', '004512', 'Nazeer Khan']);
  let c = await cashier.ok('GET', 'checks'); assert.equal(c.open.some((x) => x.id === id), false); const p = c.payments.find((x) => x.order_id === id); await cashier.ok('POST', 'checks/' + p.id, { on: true }); await cashier.ok('POST', 'checks', { day: c.day, method: 'card', counted: 123400 }); c = await cashier.ok('GET', 'checks'); assert.equal(c.payments.find((x) => x.id === p.id).checked_by, 'Ahamed'); assert.equal(c.counts[0].counted, 123400); await waiter.no(403, 'GET', 'checks');
  const w = (await waiter.ok('POST', 'orders', { id: uid(), type: 'deliver', picks: [pick(1, dish)] })).order; assert.ok(await trip(w.id)); await cashier.ok('POST', `online/${w.id}/paid`, { method: 'card', ref: '77', expect: w.total }); assert.equal((await owner.ok('GET', 'orders/' + w.id)).order.status, 'paid');
  const y = (await waiter.ok('POST', 'orders', { id: uid(), type: 'take', picks: [pick(1, dish)] })).order; await waiter.ok('POST', `orders/${y.id}/edit`, { type: 'deliver' }); assert.ok(await trip(y.id)); await waiter.ok('POST', `orders/${y.id}/edit`, { type: 'take' }); assert.equal(await trip(y.id), undefined); await owner.ok('POST', `orders/${y.id}/cancel`, { reason: 'Test', lines: [{ id: y.lines[0].id, qty: 1 }] });
});
await test('not delivered, sent again, cancelled; collected; cancelled by the customer', async () => {
  const b = order1(), { token } = await shopOk('POST', 'orders', b); await cashier.ok('POST', `online/${b.id}/accept`, { minutes: 30 }); await shopNo(409, 'POST', `t/${token}/cancel`, {}); await cashier.ok('POST', `online/${b.id}/rider`, { rider_id: ids.rider }); await rider.ok('POST', 'rides/' + b.id, { do: 'start' }); await rider.ok('POST', 'rides/' + b.id, { do: 'fail', reason: 'Nobody answered' }); assert.equal((await shopOk('GET', 't/' + token)).state, 'failed');
  await cashier.ok('POST', `online/${b.id}/rider`, { rider_id: ids.rider }); assert.equal((await trip(b.id)).state, 'accepted'); const o = (await owner.ok('GET', 'orders/' + b.id)).order; await owner.ok('POST', `orders/${b.id}/cancel`, { reason: 'Nobody answered', lines: o.lines.map((l) => ({ id: l.id, qty: l.qty })) }); assert.equal((await shopOk('GET', 't/' + token)).state, 'cancelled'); assert.equal((await rider.ok('GET', 'rides')).rides.some((x) => x.id === b.id), false); await rider.no(409, 'POST', 'rides/' + b.id, { do: 'start' });
  const c = order1({ type: 'take', expect: 2 * T(dish) }), k = await shopOk('POST', 'orders', c); await cashier.ok('POST', `online/${c.id}/accept`, { minutes: 20 }); await cashier.no(409, 'POST', `online/${c.id}/step`, { state: 'done' }); await cashier.ok('POST', `orders/${c.id}/pay`, { expect: c.expect, payments: [{ id: uid(), method: 'cash', amount: c.expect, given: c.expect }] }); await cashier.ok('POST', `online/${c.id}/step`, { state: 'done' }); assert.equal((await shopOk('GET', 't/' + k.token)).state, 'done');
  const d = order1(), q = await shopOk('POST', 'orders', d); await shopOk('POST', `t/${q.token}/pay`, { pay: 'bank' }); assert.equal((await shopOk('POST', `t/${q.token}/cancel`, {})).state, 'cancelled'); await cashier.no(409, 'POST', `online/${d.id}/accept`, { minutes: 20 });
});
await test('a price that changes after ordering stays as agreed, and floods are stopped', async () => {
  const b = order1({ phone: '0777777777' }); await fetch(url + '/__scheduled?cron=*/5+*+*+*+*');
  let r = await shopAsk('POST', 'orders', b); if (r.status === 429) return; assert.equal(r.status, 200); const full = (await owner.ok('GET', 'start')).items.find((i) => i.id === dish.id), put = (n) => owner.ok('PUT', 'items/' + dish.id, { ...full, portions: full.portions.map((p) => ({ ...p, price: p.price + n })) }); await put(5000); assert.equal((await cashier.ok('POST', `online/${b.id}/accept`, { minutes: 20 })).order.total, b.expect); await put(0);
  let stop = 0; for (let i = 0; i < 9; i++) { r = await shopAsk('POST', 'orders', order1({ phone: `07712300${10 + i}` })); if (r.status === 429) stop++; } assert.ok(stop > 0, 'nothing stopped a flood');
  const z = (await owner.ok('GET', 'till')).now; await owner.ok('POST', 'till/close', { id: z.id, counted: z.expected, note: '' });
});
await test('printers for all devices: a key opens only its own prints, each is collected once', async () => {
  await cook.no(403, 'POST', 'stations', { name: 'X' }); const a = await cashier.ok('POST', 'stations', { name: 'Counter computer' }), b = await owner.ok('POST', 'stations', { name: 'Second' }), pid = uid(), data = Buffer.from('paper').toString('base64');
  const by = async (k, m, p, body) => { const r = await fetch(`${url}/api/print/${p}`, { method: m, headers: { authorization: 'Bearer ' + k, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, d: await r.json() }; };
  await cashier.ok('PUT', 'stations/' + a.id, { printers: [{ id: pid, name: 'POS80', how: 'windows', paper: '80', cut: true, drawer: true, duties: ['receipt'], target: 'SECRET-NAME', port: 0, spare: '192.168.1.50' }] });
  const st = (await waiter.ok('GET', 'start')).stations; assert.equal(st.length, 1); assert.equal(JSON.stringify(st).includes('SECRET-NAME') || JSON.stringify(st).includes(a.token) || JSON.stringify(await owner.ok('GET', 'stations')).includes(a.token), false);
  const send = async (id = uid()) => { assert.equal((await waiter.ok('POST', 'prints', { id, station: a.id, printer: pid, data })).on, false); return id; }, one = await send(); await send(one);
  assert.equal((await by('0'.repeat(64), 'GET', 'next')).status, 401); assert.equal((await by(b.token, 'GET', 'next')).d.print, null); assert.equal((await fetch(url + '/api/start', { headers: { authorization: 'Bearer ' + a.token } })).status, 401);
  const all = await Promise.all([1, 2, 3].map(() => by(a.token, 'GET', 'next'))), got = all.filter((x) => x.d.print); assert.equal(got.length, 1); assert.deepEqual([got[0].d.print.target, got[0].d.print.spare, got[0].d.print.data], ['SECRET-NAME', '192.168.1.50', data]);
  assert.deepEqual((await waiter.ok('POST', 'prints/state', { ids: [one], cancel: true })).cancelled, []); await by(b.token, 'POST', 'done', { id: one }); assert.equal((await waiter.ok('POST', 'prints/state', { ids: [one] })).prints[0].done_at, null); await by(a.token, 'POST', 'done', { id: one }); assert.ok((await waiter.ok('POST', 'prints/state', { ids: [one] })).prints[0].done_at);
  const two = await send(); await by(a.token, 'GET', 'next'); await by(a.token, 'POST', 'done', { id: two, error: 'The printer does not answer', again: true }); assert.equal((await by(a.token, 'GET', 'next')).d.print.id, two); await by(a.token, 'POST', 'done', { id: two });
  const three = await send(); assert.deepEqual((await waiter.ok('POST', 'prints/state', { ids: [three], cancel: true })).cancelled, [three]); assert.equal((await by(a.token, 'GET', 'next')).d.print, null);
  await waiter.no(403, 'DELETE', 'stations/' + a.id); await owner.ok('DELETE', 'stations/' + a.id); await owner.ok('DELETE', 'stations/' + b.id); assert.equal((await by(a.token, 'GET', 'next')).status, 401);
});
await test('Google Drive: connect, back up twice into the same files, no secrets inside', async () => {
  const { url: go } = await owner.ok('POST', 'drive', { client: 'x.apps.googleusercontent.com', secret: 's' }), state = new URL(go).searchParams.get('state');
  const bad = await owner.raw('GET', '/api/drive/callback?code=1&state=nope'); assert.match(bad.headers.get('location'), /too\+long/);
  assert.match((await owner.raw('GET', `/api/drive/callback?code=1&state=${state}`)).headers.get('location'), /owner%40example/); await owner.ok('POST', 'drive/now'); await owner.ok('POST', 'drive/now');
  const f = [...P.seen.files].filter(([k]) => k !== 'folder'); assert.equal(f.length, 2); assert.equal(f[0][1].times, 2); const text = f.map(([, v]) => zlib.gunzipSync(v.gz).toString()); for (const t of text) JSON.parse(t); assert.ok(text.join().includes('Rizwan')); for (const s of ['pin_hash', '_wa', '_drive', '"hash"', 'slips']) assert.equal(text.join().includes(s), false, s);
  assert.equal((await owner.raw('GET', '/api/backup/base')).status, 200);
});
await test('a backup can be put back into an empty database', async () => {
  const dir = '.wrangler/restore', month = order.day.slice(0, 7); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  for (const p of ['base', month]) fs.writeFileSync(`${dir}/${p}.json`, await (await owner.raw('GET', '/api/backup/' + p)).text());
  execFileSync(process.execPath, ['scripts/restore.mjs', `${dir}/all.sql`, `${dir}/${month}.json`, `${dir}/base.json`]);
  const db = new DatabaseSync(':memory:'); for (const f of fs.readdirSync('migrations').sort()) db.exec(fs.readFileSync('migrations/' + f, 'utf8')); db.exec('BEGIN;' + fs.readFileSync(`${dir}/all.sql`, 'utf8') + 'COMMIT;');
  const r = await owner.ok('GET', `report?from=${order.day}&to=${order.day}`), got = db.prepare("SELECT count(*) n, sum(paid - refunded) s FROM orders WHERE status = 'paid'").get(); assert.equal(got.s, r.days[0].sales); assert.equal(got.n, r.days[0].bills); assert.equal(db.prepare('SELECT count(*) n FROM items').get().n > 25, true);
});
await test('a kitchen without a screen', async () => {
  await owner.ok('PUT', 'settings', { kitchen: { ...S.settings.kitchen, use_screen: false } }); const o = (await cashier.ok('POST', 'orders', { id: uid(), type: 'take', picks: [pick()] })).order; assert.equal(o.tickets[0].state, 'served'); await owner.ok('POST', `orders/${o.id}/cancel`, { reason: 'Test', lines: [{ id: o.lines[0].id, qty: 1 }] });
});
await test('someone switched off is out at once, and guessing is stopped', async () => {
  await owner.ok('PUT', 'staff/' + ids.waiter, { name: 'Rizwan', role: 'waiter', own: {}, active: 0 }); await waiter.no(401, 'GET', 'start');
  for (let i = 0; i < 10; i++) await cook.no(401, 'POST', 'pin', { user_id: ids.cashier, key: key('g' + i) }); await cook.no(429, 'POST', 'pin', { user_id: ids.cashier, key: key(ids.cashier + '1357') });
  await owner.ok('POST', 'logout'); await owner.no(401, 'GET', 'start');
});
P.stop(); console.log(`${n} API tests passed`); process.exit();
