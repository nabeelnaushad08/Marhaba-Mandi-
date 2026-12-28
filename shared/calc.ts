// The arithmetic and the shapes of the data, used by the browser and the server alike.
// Money is always whole cents. Percentages are hundredths of a percent (10% = 1000). Nothing is a rounded decimal.

export type OrderType = 'dine' | 'take' | 'deliver';
export const TYPES: Record<OrderType, string> = { dine: 'Dine in', take: 'Takeaway', deliver: 'Delivery' };

export interface Portion { id: string; name: string; price: number; cost?: number | null }
export interface Item {
  id: string; category_id: string; name: string; name2: string; about: string; picture: string;
  portions: Portion[]; groups: string[]; station: string; available: number; /** Plates left today. null: not counted. */ left: number | null;
  tags: string[]; sort: number; active: number;
}
export interface Category { id: string; name: string; sort: number; active: number }
export interface Option { id: string; name: string; price: number }
export interface Group { id: string; name: string; min: number; max: number; options: Option[] }
export interface Offer {
  id: string; name: string; kind: 'percent' | 'amount'; value: number; target: 'all' | 'categories' | 'items'; ids: string[]; types: OrderType[];
  /** Dates as YYYY-MM-DD, empty for no limit. */ from: string; to: string; /** 0 is Sunday. Empty for every day. */ days: number[];
  /** Minutes after midnight, or null for the whole day. */ start: number | null; end: number | null; min: number; active: number;
}
export interface Charge { id: string; name: string; kind: 'percent' | 'amount'; value: number; types: OrderType[]; on: boolean; tax: boolean }
export interface Extra { id: string; name: string; price: number }
/** What the screen sends for one dish. */
export interface Pick { id: string; item_id: string; portion_id: string; options: string[]; qty: number; note: string; /** Something that is not on the menu, with its name and price typed in. Its item_id is 'own'. */ own?: { name: string; price: number; station: string } }
export interface Line {
  id: string; item_id: string; category_id: string; name: string; name2: string; portion: string; /** For one, extras included. */ price: number;
  extras: Extra[]; qty: number; note: string; station: string; ticket_id: string; cancelled: number;
}
export interface Applied { id: string; name: string; amount: number }
export interface Totals { subtotal: number; offers: Applied[]; offerTotal: number; manual: number; charges: (Applied & { tax: boolean })[]; delivery: number; rounding: number; total: number }
export interface Manual { kind: 'percent' | 'amount'; value: number }

const share = (amount: number, bp: number) => Math.round((amount * bp) / 10000);

/** Sri Lanka is 5 hours 30 minutes ahead all year. */
const OFFSET = 330 * 60e3;
export const local = (ms: number) => new Date(ms + OFFSET);
/** The business day: a bill made at 1 in the night still belongs to the evening before. */
export const dayOf = (ms: number, startHour: number) => new Date(ms + OFFSET - startHour * 36e5).toISOString().slice(0, 10);
export const dayStart = (day: string, startHour: number) => Date.parse(day + 'T00:00:00Z') - OFFSET + startHour * 36e5;
export const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

/** How bill numbers look and when they start again. The owner chooses it in Settings. */
export interface Numbers { date: 'day' | 'month' | 'year' | 'none'; sep: '-' | '/' | ''; digits: number; restart: 'day' | 'month' | 'year' | 'never'; /** The first number after each new start. */ first: number }
/** Everything before the counting part: MM-261228- on 28 December 2026. */
export function billStem(prefix: string, n: Numbers, day: string): string {
  const date = { day: day.slice(2).replaceAll('-', ''), month: day.slice(2, 7).replace('-', ''), year: day.slice(0, 4), none: '' }[n.date];
  return [prefix, date].filter(Boolean).map((x) => x + n.sep).join('');
}
export const billNumber = (prefix: string, n: Numbers, day: string, no: number) => billStem(prefix, n, day) + String(no).padStart(n.digits, '0');
/** A sale without internet carries the date and the two letters of its device, whatever the owner chose, so it never meets another one. */
export const offlineNumber = (prefix: string, day: string, no: string) => [prefix, day.slice(2).replaceAll('-', ''), no].filter(Boolean).join('-');
/** Which count a bill belongs to: one for each day, month or year, or a single one for good. */
export const countKey = (n: Numbers, day: string) => ({ day, month: day.slice(0, 7), year: day.slice(0, 4), never: 'all' })[n.restart];
/** A count that starts again needs a date in the number that changes with it, or two bills would get the same one. */
export const DATES_FOR: Record<Numbers['restart'], Numbers['date'][]> = { day: ['day'], month: ['month', 'day'], year: ['year', 'month', 'day'], never: ['none', 'year', 'month', 'day'] };

type Paid = { total: number; paid: number; refunded: number; let_go: number };
/** What the customer still has to pay. Below zero: what they must get back. */
export const owing = (o: Paid) => Math.max(o.total - (o.paid - o.refunded) - o.let_go, o.refunded - o.paid);

/** Season dates follow the business day, so an offer for the 28th lasts until closing time that night. Hours follow the clock. */
export function offerRuns(o: Offer, type: OrderType, at: number, startHour: number): boolean {
  if (!o.active || (o.types.length && !o.types.includes(type))) return false;
  const day = dayOf(at, startHour), d = local(at), mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if ((o.from && day < o.from) || (o.to && day > o.to)) return false;
  if (o.days.length && !o.days.includes(new Date(day + 'T00:00:00Z').getUTCDay())) return false;
  if (o.start !== null && o.end !== null) return o.start <= o.end ? mins >= o.start && mins < o.end : mins >= o.start || mins < o.end;
  return true;
}

export interface Rules { offers: Offer[]; charges: Charge[]; /** Round the total to this many cents. */ round: number; startHour: number }

/**
 * The bill. Each dish gets the one best offer that covers it, never two. An amount off the whole bill comes once, the best one,
 * and only if it beats what the dishes already got. Then the discount given by hand, then charges, then taxes on all of it.
 */
export function totals(lines: Billable[], type: OrderType, manual: Manual | null, delivery: number, rules: Rules, at: number): Totals {
  const live = lines.filter((l) => !l.cancelled && l.qty > 0), worth = (l: Billable) => l.price * l.qty;
  const subtotal = live.reduce((n, l) => n + worth(l), 0);
  const running = rules.offers.filter((o) => offerRuns(o, type, at, rules.startHour) && subtotal >= o.min);
  const got = new Map<string, Applied>();
  let offerTotal = 0;
  for (const l of live) {
    let best: Offer | null = null, off = 0;
    for (const o of running) {
      if (o.target === 'all' && o.kind === 'amount') continue;
      if (o.target === 'categories' && !o.ids.includes(l.category_id)) continue;
      if (o.target === 'items' && !o.ids.includes(l.item_id)) continue;
      const v = Math.min(worth(l), o.kind === 'percent' ? share(worth(l), o.value) : o.value * l.qty);
      if (v > off) { off = v; best = o; }
    }
    if (best) { const g = got.get(best.id) ?? { id: best.id, name: best.name, amount: 0 }; g.amount += off; got.set(best.id, g); offerTotal += off; }
  }
  const whole = running.filter((o) => o.target === 'all' && o.kind === 'amount').sort((a, b) => b.value - a.value)[0];
  let offers = [...got.values()];
  if (whole && Math.min(whole.value, subtotal) > offerTotal) { offerTotal = Math.min(whole.value, subtotal); offers = [{ id: whole.id, name: whole.name, amount: offerTotal }]; }
  const left = subtotal - offerTotal, hand = manual ? Math.min(left, manual.kind === 'percent' ? share(left, manual.value) : manual.value) : 0;
  const net = left - hand, mine = rules.charges.filter((c) => c.on && live.length && (!c.types.length || c.types.includes(type)));
  const amount = (c: Charge, on: number) => ({ id: c.id, name: c.name, tax: c.tax, amount: c.kind === 'percent' ? share(on, c.value) : c.value });
  const service = mine.filter((c) => !c.tax).map((c) => amount(c, net)), base = net + service.reduce((n, c) => n + c.amount, 0);
  const charges = [...service, ...mine.filter((c) => c.tax).map((c) => amount(c, base))];
  const fee = type === 'deliver' ? delivery : 0, exact = net + charges.reduce((n, c) => n + c.amount, 0) + fee;
  const total = rules.round > 1 ? Math.round(exact / rules.round) * rules.round : exact;
  return { subtotal, offers, offerTotal, manual: hand, charges, delivery: fee, rounding: total - exact, total };
}
export type Billable = { [K in 'item_id' | 'category_id' | 'price' | 'qty']: Line[K] } & { cancelled?: number };

/** Turns a choice on the screen into a bill line, or says what is wrong with it. */
export function priced(p: Pick, menu: { items: Item[]; groups: Group[] }): Omit<Line, 'ticket_id'> | string {
  if (!Number.isSafeInteger(p.qty) || p.qty < 1 || p.qty > 500) return 'The quantity is not valid';
  if (p.own) return { id: p.id, item_id: 'own', category_id: 'own', name: p.own.name, name2: '', portion: '', price: p.own.price, extras: [], qty: p.qty, note: p.note, station: p.own.station, cancelled: 0 };
  const item = menu.items.find((i) => i.id === p.item_id && i.active);
  if (!item) return 'A dish on this order is no longer on the menu';
  const portion = item.portions.find((x) => x.id === p.portion_id);
  if (!portion) return `Choose the portion of ${item.name} again`;
  const extras: Extra[] = [];
  for (const g of menu.groups.filter((x) => item.groups.includes(x.id))) {
    const chosen = g.options.filter((o) => p.options.includes(o.id));
    if (chosen.length < g.min) return `${item.name}: choose ${g.name.toLowerCase()}`;
    if (chosen.length > g.max) return `${item.name}: too many chosen for ${g.name.toLowerCase()}`;
    extras.push(...chosen.map((o) => ({ id: o.id, name: o.name, price: o.price })));
  }
  return { id: p.id, item_id: item.id, category_id: item.category_id, name: item.name, name2: item.name2, portion: item.portions.length > 1 ? portion.name : '', price: portion.price + extras.reduce((n, e) => n + e.price, 0), extras, qty: p.qty, note: p.note, station: item.station, cancelled: 0 };
}

export const rs = (cents: number, sign = true) => {
  const n = Math.abs(cents), t = Math.floor(n / 100).toLocaleString('en-US') + (n % 100 ? '.' + String(n % 100).padStart(2, '0') : '');
  return (cents < 0 ? '-' : '') + (sign ? 'Rs ' : '') + t;
};
export const pct = (bp: number) => `${bp / 100}%`;
/** 0771234567, +94 77 123 4567 and 94771234567 are the same phone. Empty when it is not one. */
export function phone(v: string): string {
  const d = v.replace(/\D/g, '');
  if (/^0\d{9}$/.test(d)) return '94' + d.slice(1);
  if (/^7\d{8}$/.test(d)) return '94' + d;
  if (/^0094\d{9}$/.test(d)) return d.slice(2);
  return /^[1-9]\d{8,14}$/.test(d) ? d : '';
}
export const showPhone = (p: string) => (/^94\d{9}$/.test(p) ? `0${p.slice(2, 4)} ${p.slice(4, 7)} ${p.slice(7)}` : p && '+' + p);

/** Notes a customer is likely to pay with: the exact amount, then the next round sums. */
export function notes(total: number): number[] {
  const out = [total];
  for (const n of [10000, 50000, 100000, 200000, 500000, 1000000]) { const v = Math.ceil(total / n) * n; if (!out.includes(v)) out.push(v); }
  return out.sort((a, b) => a - b).slice(0, 6);
}
