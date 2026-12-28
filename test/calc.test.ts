import { ONLINE, distance, feeFor, shut } from '../shared/online';
import { describe, expect, it } from 'vitest';
import { type Offer, type Rules, addDays, type Numbers, billNumber, countKey, dayOf, dayStart, notes, offerRuns, offlineNumber, owing, phone, priced, rs, showPhone, totals } from '../shared/calc';

const at = Date.parse('2026-12-28T08:00:00Z'); // Monday 1:30 in the afternoon in Sri Lanka
const line = (item_id: string, category_id: string, price: number, qty = 1, cancelled = 0) => ({ item_id, category_id, price, qty, cancelled });
const offer = (x: Partial<Offer>): Offer => ({ id: 'o', name: 'Offer', kind: 'percent', value: 1000, target: 'all', ids: [], types: [], from: '', to: '', days: [], start: null, end: null, min: 0, active: 1, ...x });
const rules = (x: Partial<Rules> = {}): Rules => ({ offers: [], charges: [], round: 1, startHour: 4, ...x });
const service = { id: 's', name: 'Service', kind: 'percent' as const, value: 1000, types: ['dine' as const], on: true, tax: false }, vat = { id: 'v', name: 'VAT', kind: 'percent' as const, value: 1800, types: [], on: true, tax: true };

describe('the bill', () => {
  it('adds dishes and leaves out cancelled ones', () => expect(totals([line('a', 'x', 125000, 3), line('b', 'x', 5000, 1, 1)], 'take', null, 0, rules(), at).total).toBe(375000));
  it('takes service on the net and tax on both', () => {
    const t = totals([line('a', 'x', 100000)], 'dine', { kind: 'percent', value: 1000 }, 0, rules({ charges: [vat, service] }), at);
    expect([t.manual, ...t.charges.map((c) => c.amount), t.total]).toEqual([10000, 9000, 17820, 116820]);
  });
  it('has no service charge on takeaway', () => expect(totals([line('a', 'x', 100000)], 'take', null, 0, rules({ charges: [service] }), at).total).toBe(100000));
  it('gives a dish only its best offer', () => {
    const t = totals([line('a', 'x', 100000), line('b', 'y', 50000)], 'dine', null, 0, rules({ offers: [offer({ id: '1' }), offer({ id: '2', target: 'items', ids: ['a'], value: 2500 })] }), at);
    expect(t.offers.map((o) => [o.id, o.amount])).toEqual([['2', 25000], ['1', 5000]]); expect(t.total).toBe(120000);
  });
  it('gives an amount off the whole bill once, from its smallest bill up', () => {
    const o = [offer({ kind: 'amount', value: 50000, min: 200000 })];
    expect(totals([line('a', 'x', 199900)], 'dine', null, 0, rules({ offers: o }), at).offerTotal).toBe(0);
    expect(totals([line('a', 'x', 100000, 2)], 'dine', null, 0, rules({ offers: o }), at).total).toBe(150000);
  });
  it('never goes below nothing', () => expect(totals([line('a', 'x', 10000)], 'take', { kind: 'amount', value: 99999 }, 0, rules(), at).total).toBe(0));
  it('rounds and says by how much', () => { const t = totals([line('a', 'x', 12345)], 'deliver', null, 30000, rules({ round: 100 }), at); expect([t.total, t.rounding]).toEqual([42300, -45]); });
  it('always adds up', () => {
    let r = 7; const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
    for (let i = 0; i < 3000; i++) {
      const l = Array.from({ length: 1 + rnd(8) }, (_, k) => line('i' + k, 'c' + rnd(3), rnd(900000), 1 + rnd(9), rnd(5) ? 0 : 1));
      const t = totals(l, (['dine', 'take', 'deliver'] as const)[rnd(3)], rnd(2) ? { kind: rnd(2) ? 'percent' : 'amount', value: rnd(10000) } : null, rnd(50000), rules({ round: [1, 100, 1000][rnd(3)], charges: [service, vat], offers: [offer({ value: rnd(5000) }), offer({ id: 'p', target: 'categories', ids: ['c1'], kind: 'amount', value: rnd(90000) })] }), at);
      expect(t.subtotal - t.offerTotal - t.manual + t.charges.reduce((n, c) => n + c.amount, 0) + t.delivery + t.rounding).toBe(t.total);
      expect(t.offers.reduce((n, o) => n + o.amount, 0)).toBe(t.offerTotal);
      expect(t.total).toBeGreaterThanOrEqual(0); expect(Number.isSafeInteger(t.total)).toBe(true);
    }
  });
});
describe('offers run', () => {
  it('on their dates, days and hours', () => {
    expect(offerRuns(offer({ from: '2026-12-28', to: '2026-12-28' }), 'dine', at, 4)).toBe(true);
    expect(offerRuns(offer({ to: '2026-12-27' }), 'dine', at, 4)).toBe(false);
    expect(offerRuns(offer({ days: [1] }), 'dine', at, 4)).toBe(true); expect(offerRuns(offer({ days: [2] }), 'dine', at, 4)).toBe(false);
    expect(offerRuns(offer({ start: 720, end: 900 }), 'dine', at, 4)).toBe(true); expect(offerRuns(offer({ start: 1320, end: 120 }), 'dine', at, 4)).toBe(false);
    expect(offerRuns(offer({ types: ['take'] }), 'dine', at, 4)).toBe(false); expect(offerRuns(offer({ active: 0 }), 'dine', at, 4)).toBe(false);
  });
});
describe('days and numbers', () => {
  it('a bill after midnight belongs to the evening before', () => { expect(dayOf(Date.parse('2026-12-28T20:00:00Z'), 4)).toBe('2026-12-28'); expect(dayOf(Date.parse('2026-12-28T22:31:00Z'), 4)).toBe('2026-12-29'); });
  it('starts a day at its hour', () => expect(dayOf(dayStart('2027-01-01', 4), 4)).toBe('2027-01-01'));
  it('bill numbers, as the owner wants them', () => {
    const n = (x: Partial<Numbers> = {}): Numbers => ({ date: 'day', sep: '-', digits: 3, restart: 'day', first: 1, ...x }), d = '2026-12-28';
    expect(billNumber('MM', n(), d, 14)).toBe('MM-261228-014'); expect(billNumber('MM', n({ date: 'month', sep: '/', digits: 4 }), d, 7)).toBe('MM/2612/0007'); expect(billNumber('INV', n({ date: 'year' }), d, 1200)).toBe('INV-2026-1200');
    expect(billNumber('', n({ date: 'none', digits: 5 }), d, 5001)).toBe('05001'); expect(billNumber('A', n({ date: 'none', sep: '', digits: 1 }), d, 5)).toBe('A5'); expect(offlineNumber('', d, 'AB-1')).toBe('261228-AB-1');
    expect((['day', 'month', 'year', 'never'] as const).map((restart) => countKey(n({ restart }), d))).toEqual([d, '2026-12', '2026', 'all']);
  });
  it('what is left to pay', () => {
    const o = (total: number, paid: number, refunded = 0, let_go = 0) => owing({ total, paid, refunded, let_go });
    expect([o(1000, 0), o(1000, 400), o(800, 1000), o(1000, 1000), o(1000, 1000, 200, 200), o(700, 1000, 200, 200), o(0, 1000, 200, 200)]).toEqual([1000, 600, -200, 0, 0, -300, -800]);
  });
  it('days', () => { expect(addDays('2026-12-31', 1)).toBe('2027-01-01'); });
  it('money', () => { expect(rs(1234550)).toBe('Rs 12,345.50'); expect(rs(-500)).toBe('-Rs 5'); expect(notes(432000)).toEqual([432000, 440000, 450000, 500000, 600000, 1000000].filter((x) => notes(432000).includes(x))); });
  it('phones', () => { for (const p of ['0771234567', '+94 77 123 4567', '94771234567', '771234567']) expect(phone(p)).toBe('94771234567'); expect(phone('07712')).toBe(''); expect(showPhone('94771234567')).toBe('077 123 4567'); });
});
describe('a dish on the bill', () => {
  const m: any = { items: [{ id: 'i', category_id: 'c', name: 'Mandi', name2: '', active: 1, station: 'k', groups: ['g'], portions: [{ id: 'h', name: 'Half', price: 1000 }, { id: 'f', name: 'Full', price: 1900 }] }], groups: [{ id: 'g', name: 'Rice', min: 1, max: 1, options: [{ id: 'r1', name: 'Mandi', price: 0 }, { id: 'r2', name: 'Bukhari', price: 100 }] }] };
  const p = { id: 'l', item_id: 'i', portion_id: 'f', options: ['r2'], qty: 2, note: '' };
  it('takes its price from the menu', () => expect(priced(p, m)).toMatchObject({ price: 2000, portion: 'Full' }));
  it('needs what must be chosen', () => { expect(priced({ ...p, options: [] }, m)).toContain('choose rice'); expect(priced({ ...p, options: ['r1', 'r2'] }, m)).toContain('too many'); expect(priced({ ...p, portion_id: 'x' }, m)).toContain('portion'); });
});

describe('online orders', () => {
  const at = (day: string, h: number, m = 0) => Date.parse(`${day}T00:00:00Z`) - 330 * 60e3 + (h * 60 + m) * 60e3, o = { ...ONLINE, on: true, from: 660, to: 1320 };
  it('opens and closes on time, also after midnight', () => {
    expect(shut(o, 0, at('2026-12-28', 10, 59))).toMatch('11 AM to 10 PM'); expect(shut(o, 0, at('2026-12-28', 11))).toBe(''); expect(shut(o, 0, at('2026-12-28', 22))).not.toBe('');
    const late = { ...o, from: 1080, to: 120, closed: [1] }; expect(shut(late, 0, at('2026-12-28', 1))).toBe(''); expect(shut(late, 0, at('2026-12-28', 19))).toMatch('today'); expect(shut(late, 0, at('2026-12-29', 1))).toMatch('today'); expect(shut(o, at('2026-12-28', 13), at('2026-12-28', 12))).toMatch('paused');
  });
  it('finds the delivery fee by distance', () => {
    expect(distance({ lat: 7.1643, lng: 80.5696 }, { lat: 7.2906, lng: 80.6337 })).toBeCloseTo(15.7, 0); const fees = [{ km: 3, fee: 1 }, { km: 6, fee: 2 }]; expect([3, 3.1, 6.1].map((k) => feeFor(fees, k))).toEqual([1, 2, null]);
  });
});
