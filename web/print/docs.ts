// What stands on each piece of paper.
import { CREDIT } from '../../shared/credit';
import { TYPES, local, owing, pct, rs, showPhone } from '../../shared/calc';
import { LOGO, type Settings } from '../../shared/settings';
import type { Order } from '../../shared/types';
import type { Line } from '../../shared/calc';
import type { Op } from './roll';

export const clock = (ms: number) => { const d = local(ms), h = d.getUTCHours(); return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayText = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
export const when = (ms: number) => `${dayText(local(ms).toISOString().slice(0, 10))}, ${clock(ms)}`;
export const place = (o: Pick<Order, 'type' | 'table_name'> & { via?: string }) => (o.type === 'dine' && o.table_name ? o.table_name : o.via ? `${o.via} order` : TYPES[o.type]);
const money = (n: number) => { const v = rs(Math.abs(n), false); return n < 0 ? '-' + v : v; };

export function receipt(o: Order, s: Pick<Settings, 'shop' | 'receipt'> & { sales: Pick<Settings['sales'], 'methods'> & { charges?: Settings['sales']['charges'] } }, more: { copy?: string; again?: boolean; colour?: boolean } = {}): Op[] {
  const paid = o.status === 'paid', live = o.lines.filter((l) => !l.cancelled), c = s.shop, r = s.receipt, out: Op[] = [], cash = o.payments.filter((p) => p.amount > 0), back = cash.reduce((n, p) => n + Math.max(0, p.given - p.amount), 0);
  // Our own logo already says the name. One the owner adds may not, so the name goes under it.
  out.push({ t: 'logo', src: c.logo || (more.colour ? LOGO.full : LOGO.print), alt: c.name });
  if (c.logo) out.push({ t: 'text', v: c.name, s: 1.55, b: true, a: 'center' });
  if (c.line) out.push({ t: 'text', v: c.line, s: 0.88, a: 'center' });
  for (const v of [c.address, c.phone && `Tel ${c.phone}`, c.web, c.tax_no && `Tax no. ${c.tax_no}`]) if (v) out.push({ t: 'text', v, s: 0.88, a: 'center' });
  out.push({ t: 'rule', kind: 'weave' });
  if (r.greeting) out.push({ t: 'text', v: r.greeting, a: 'center', b: true }, { t: 'gap', h: 6 });
  out.push({ t: 'block', v: `${place(o)}   #${o.no}` }, { t: 'lr', l: `Bill ${o.number}`, r: '' }, { t: 'lr', l: when(o.closed_at ?? o.opened_at), r: o.guests ? `${o.guests} guests` : '' });
  if (r.show_cashier) out.push({ t: 'text', v: `Served by ${o.opened_by}` });
  if (o.customer_name) out.push({ t: 'text', v: `Guest: ${o.customer_name}` });
  if (o.type === 'deliver') { if (o.customer_phone) out.push({ t: 'text', v: showPhone(o.customer_phone) }); if (o.address) out.push({ t: 'text', v: o.address }); }
  out.push({ t: 'rule' });
  for (const l of live) {
    out.push({ t: 'lr', l: `${l.qty} x ${l.name}${l.portion ? ` (${l.portion})` : ''}`, r: money(l.price * l.qty), b: true });
    if (l.extras.length) out.push({ t: 'text', v: l.extras.map((e) => (e.price ? `${e.name} +${money(e.price)}` : e.name)).join(', '), s: 0.86, indent: 34 });
    if (l.qty > 1) out.push({ t: 'text', v: `${money(l.price)} each`, s: 0.86, indent: 34 });
  }
  out.push({ t: 'rule' });
  const extra = o.offer_total || o.manual_total || o.charges.length || o.delivery_fee || o.rounding;
  if (extra) out.push({ t: 'lr', l: 'Subtotal', r: money(o.subtotal) });
  for (const x of o.offers) out.push({ t: 'lr', l: x.name, r: money(-x.amount) });
  if (o.manual_total) out.push({ t: 'lr', l: o.manual?.kind === 'percent' ? `Discount ${pct(o.manual.value)}` : 'Discount', r: money(-o.manual_total) });
  for (const x of o.charges) { const k = s.sales.charges?.find((y) => y.id === x.id); out.push({ t: 'lr', l: k?.kind === 'percent' ? `${x.name} ${pct(k.value)}` : x.name, r: money(x.amount) }); }
  if (o.delivery_fee) out.push({ t: 'lr', l: 'Delivery charge', r: money(o.delivery_fee) });
  if (o.rounding) out.push({ t: 'lr', l: 'Rounding', r: money(o.rounding) });
  out.push({ t: 'lr', l: 'TOTAL', r: rs(o.total), s: 1.6, b: true });
  const saved = o.offer_total + o.manual_total;
  if (saved) out.push({ t: 'text', v: `You saved ${rs(saved)} today`, b: true, a: 'center' });
  if (o.paid || paid) {
    out.push({ t: 'rule' });
    for (const p of o.payments) out.push({ t: 'lr', l: p.amount < 0 ? `Given back (${s.sales.methods.find((m) => m.id === p.method)?.name ?? p.method})` : s.sales.methods.find((m) => m.id === p.method)?.name ?? p.method, r: money(p.amount < 0 ? p.amount : Math.max(p.given, p.amount)) });
    if (back) out.push({ t: 'lr', l: 'Balance given', r: money(back), b: true });
    if (!paid) out.push({ t: 'lr', l: 'Still to pay', r: money(Math.max(0, owing(o))), b: true });
  }
  out.push({ t: 'rule', kind: 'weave' });
  if (!paid) out.push({ t: 'text', v: o.status === 'cancelled' ? 'CANCELLED' : 'Please pay at the counter', b: true, a: 'center' }, { t: 'gap', h: 4 });
  // The same bill always gets the same line, also when it is printed again.
  if (r.wishes.length) out.push({ t: 'text', v: r.wishes[[...o.number].reduce((n, x) => n + x.charCodeAt(0), 0) % r.wishes.length], a: 'center' }, { t: 'gap', h: 8 });
  if (r.invite) out.push({ t: 'text', v: r.invite, b: true, a: 'center' });
  if (r.qr) { out.push({ t: 'qr', v: r.qr }); if (r.qr_label) out.push({ t: 'text', v: r.qr_label, s: 0.88, a: 'center' }); }
  const foot = [!!o.fixed && 'Corrected bill', more.again && 'Printed again', more.copy && `Copy ${more.copy}`].filter(Boolean).join(', ');
  if (foot) out.push({ t: 'gap', h: 6 }, { t: 'text', v: foot, s: 0.8, a: 'center' });
  // Always the last thing on a customer's bill.
  out.push({ t: 'gap', h: 8 }, { t: 'rule', kind: 'hair' }, { t: 'text', v: CREDIT.by, s: 0.68, b: true, a: 'center', fit: true }, { t: 'text', v: CREDIT.contact, s: 0.68, a: 'center', fit: true });
  return out;
}

/** For the kitchen: large, no prices, and the note in black so nobody misses it. */
export function ticket(o: Order, lines: Line[], s: Settings, x: { station: string | string[]; at: number; again?: boolean; copy?: string; by: string; seq: number; cancel?: string }): Op[] {
  const st = [x.station].flat().map((i) => s.kitchen.stations.find((k) => k.id === i)?.name ?? i).join(' + '), out: Op[] = [];
  if (x.cancel !== undefined) out.push({ t: 'block', v: 'CANCEL', s: 2 });
  out.push({ t: 'lr', l: st, r: x.again ? 'Printed again' : x.copy ? `Copy ${x.copy}` : '', b: true }, { t: 'block', v: `#${o.no}`, s: 2.6 }, { t: 'text', v: place(o), s: 1.7, b: true, a: 'center' });
  if (x.seq > 1 && x.cancel === undefined) out.push({ t: 'text', v: 'ADDED TO THE ORDER', b: true, a: 'center' });
  out.push({ t: 'lr', l: clock(x.at), r: x.by }, { t: 'rule', kind: 'line' });
  for (const l of lines) {
    out.push({ t: 'text', v: `${l.qty} x ${l.name}`, s: 1.35, b: true });
    if (l.name2) out.push({ t: 'text', v: l.name2, s: 1.1, indent: 40 });
    if (l.portion) out.push({ t: 'text', v: l.portion, s: 1.35, b: true, indent: 40 });
    for (const e of l.extras) out.push({ t: 'text', v: `+ ${e.name}`, s: 1.1, indent: 40 });
    if (l.note) out.push({ t: 'block', v: l.note, s: 1.15 });
    out.push({ t: 'gap', h: 8 });
  }
  if (o.note) out.push({ t: 'rule' }, { t: 'text', v: `Note: ${o.note}`, s: 1.15, b: true });
  if (x.cancel) out.push({ t: 'rule' }, { t: 'text', v: x.cancel });
  return out;
}

export function tillReport(d: any, s: Settings): Op[] {
  const out: Op[] = [{ t: 'text', v: s.shop.name, s: 1.3, b: true, a: 'center' }, { t: 'text', v: d.closed_at ? 'Cash drawer closed' : 'Cash drawer so far', a: 'center' }, { t: 'rule', kind: 'line' }, { t: 'lr', l: 'Opened', r: when(d.opened_at) }, { t: 'text', v: `by ${d.opened_by}` }];
  if (d.closed_at) out.push({ t: 'lr', l: 'Closed', r: when(d.closed_at) }, { t: 'text', v: `by ${d.closed_by}` });
  out.push({ t: 'rule' }, { t: 'text', v: 'Money taken', b: true });
  for (const m of d.methods) out.push({ t: 'lr', l: `${s.sales.methods.find((x) => x.id === m.method)?.name ?? m.method} (${m.n})`, r: money(m.amount) });
  out.push({ t: 'lr', l: 'All together', r: money(d.methods.reduce((n: number, m: any) => n + m.amount, 0)), b: true }, { t: 'rule' }, { t: 'text', v: 'Cash in the drawer', b: true }, { t: 'lr', l: 'At the start', r: money(d.float) }, { t: 'lr', l: 'Cash sales', r: money(d.cash) });
  for (const m of d.moves) out.push({ t: 'lr', l: m.reason, r: money(m.amount), s: 0.9 });
  out.push({ t: 'lr', l: 'Should be there', r: money(d.expected), b: true });
  if (d.closed_at) out.push({ t: 'lr', l: 'Counted', r: money(d.counted), b: true }, { t: 'lr', l: d.counted < d.expected ? 'Short' : 'Over', r: money(Math.abs(d.counted - d.expected)), b: true, s: 1.2 });
  if (d.note) out.push({ t: 'text', v: `Note: ${d.note}` });
  return out;
}
