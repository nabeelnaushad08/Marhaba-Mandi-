// What every screen shares: the menu, the open orders, who is signed in, and what this device still has to send.
import { useSyncExternalStore } from 'react';
import type { Job, Order, Start } from '../shared/types';
import type { Perm } from '../shared/access';
import { type Manual, type OrderType, type Pick, dayOf, offlineNumber, priced, totals } from '../shared/calc';
import { COLOURS, withDefaults } from '../shared/settings';
import type { Board, PayWay } from '../shared/online';
import { Offline, Refused, api, get, post, uid } from './api';

/** A sale made without internet, waiting on this device. */
export interface Waiting { order: Order; body: any; error: string }
interface State { start: Start | null; /** Online orders and deliveries. null until they are loaded. */ web: Board | null; door: boolean; online: boolean; live: boolean; outbox: Waiting[]; toasts: { id: number; text: string; bad?: boolean; act?: { label: string; run: () => void } }[]; path: string; /** Problems and calls from the kitchen, kept under the bell. */ notes: Note[] }
export interface Note { id: number; text: string; bad?: boolean; at: number; seen?: boolean }
const read = <T,>(k: string, or: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? '') ?? or; } catch { return or; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or private: it still works while the page is open */ } };

let state: State = { start: null, web: null, door: false, online: navigator.onLine, live: false, outbox: read('outbox', []), toasts: [], path: location.pathname, notes: [] };
const hear = new Set<() => void>();
export const now = () => state;
export function set(x: Partial<State>) { state = { ...state, ...x }; hear.forEach((f) => f()); }
export const use = <T,>(pick: (s: State) => T): T => useSyncExternalStore((f) => { hear.add(f); return () => hear.delete(f); }, () => pick(state));
/** Only for screens shown to a signed-in person. */
export const useStart = () => use((s) => s.start)!;
export const can = (p: Perm) => !!state.start?.user.perms.includes(p);

let n = 0;
export function toast(text: string, bad = false, act?: State['toasts'][0]['act'], keep = bad) { const id = ++n; if (keep) set({ notes: [{ id, text, bad, at: Date.now() }, ...state.notes.filter((x) => x.text !== text)].slice(0, 30) }); set({ toasts: [...state.toasts.slice(-2), { id, text, bad, act }] }); setTimeout(() => set({ toasts: state.toasts.filter((t) => t.id !== id) }), act ? 12000 : bad ? 7000 : 3500); }
export const closeToast = (id: number) => set({ toasts: state.toasts.filter((t) => t.id !== id) });
export const seenNotes = () => set({ notes: state.notes.map((x) => ({ ...x, seen: true })) });
export const dropNotes = (id?: number) => set({ notes: id === undefined ? [] : state.notes.filter((x) => x.id !== id) });
export const oops = (e: unknown) => { if ((e as Error)?.name !== 'AbortError') toast(e instanceof Error ? e.message : String(e), true); };

export function go(path: string) { if (path !== location.pathname + location.search) history.pushState(null, '', path); set({ path: location.pathname }); }
window.addEventListener('popstate', () => set({ path: location.pathname }));

export function paint(colour: string) { const [, main, dark] = COLOURS[colour] ?? COLOURS.pomegranate, r = document.documentElement.style; r.setProperty('--brand', main); r.setProperty('--brand-dark', dark); document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark); }
function begin(s: Start) { s = { ...s, settings: withDefaults(s.settings) }; paint(s.settings.shop.colour); document.title = s.settings.shop.name; set({ start: s, door: false }); }

export async function refresh() {
  try { const s = await get<Start>('start'); write('start', s); begin(s); set({ online: true }); connect(); void flush(); void loadWeb(); }
  catch (e) {
    if (e instanceof Refused && e.status === 401) return signedOut();
    // Without internet the last menu and prices are still on this device.
    if (e instanceof Offline) { set({ online: false }); if (!state.start) { const old = read<Start | null>('start', null); if (old) begin(old); else set({ door: true }); } } else throw e;
  }
}
/** The board of online orders. Asked for again whenever something on it changed. */
let wantWeb: ReturnType<typeof setTimeout> | undefined;
export async function loadWeb() { if (!can('online')) return; try { set({ web: await get<Board>('online') }); } catch { /* the next change or the next minute asks again */ } }
setInterval(() => { if (!document.hidden && state.live) void loadWeb(); }, 60000);
export function signedOut() { localStorage.removeItem('start'); ws?.close(); ws = null; set({ start: null, web: null, door: true, live: false }); }
window.addEventListener('signed-out', signedOut);
export async function signOut() { if (state.outbox.length) throw new Error('Some sales on this device are not sent yet. Connect to the internet first.'); await post('logout'); localStorage.removeItem('draft'); signedOut(); go('/'); }

// ---- news from the other screens ----
let ws: WebSocket | null = null, again = 0, wantStart: ReturnType<typeof setTimeout> | undefined;
export const listeners = { jobs: () => {}, order: (_: Order, __: Order | undefined) => {} };
function connect() {
  if (ws || !state.start) return;
  const w = (ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`));
  let beat = 0;
  const pulse = setInterval(() => { if (w.readyState !== 1) return; if (beat && Date.now() - beat > 70000) return w.close(); w.send('ping'); }, 25000);
  w.onopen = () => { beat = Date.now(); set({ live: true, online: true }); if (again) void refresh(); again = 0; listeners.jobs(); void newer(); };
  w.onmessage = (m) => {
    beat = Date.now(); if (m.data === 'pong') return;
    const d = JSON.parse(m.data);
    if (d.t === 'order') { putOrder(d.order); set({ start: { ...state.start!, waiting: d.waiting } }); if (d.waiting) listeners.jobs(); }
    if (d.t === 'trips') { clearTimeout(wantWeb); wantWeb = setTimeout(() => void loadWeb(), 120); window.dispatchEvent(new Event('trips')); }
    if (d.t === 'jobs') listeners.jobs();
    if (d.t === 'till') window.dispatchEvent(new Event('till'));
    if (d.t === 'start') { clearTimeout(wantStart); wantStart = setTimeout(() => void refresh().catch(oops), 150 + Math.random() * 400); window.dispatchEvent(new Event('till')); }
  };
  w.onclose = () => { clearInterval(pulse); if (ws !== w) return; ws = null; set({ live: false }); if (state.start) setTimeout(() => { if (!ws) connect(); }, Math.min(15000, 1000 * 2 ** again++)); if (again > 1) void refresh().catch(() => {}); };
}
window.addEventListener('online', () => { if (state.start || state.door) void refresh().catch(() => {}); });
window.addEventListener('offline', () => set({ online: false }));
setInterval(() => { if (state.start && (!state.online || state.outbox.length)) void refresh().catch(() => {}); }, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.start && !state.live) void refresh().catch(() => {}); });

const busy = (o: Order) => o.status === 'open' || (o.status === 'paid' && o.tickets.some((t) => t.state !== 'served'));
export function putOrder(o: Order) {
  const s = state.start; if (!s) return;
  const old = s.orders.find((x) => x.id === o.id);
  if (old && old.rev > o.rev) return;
  set({ start: { ...s, orders: busy(o) ? (old ? s.orders.map((x) => (x.id === o.id ? o : x)) : [...s.orders, o]) : s.orders.filter((x) => x.id !== o.id) } });
  listeners.order(o, old);
}

// ---- the order being made on this screen ----
export interface DraftPick extends Pick { /** Only for showing. The server looks the price up itself. */ key: string }
export interface Draft { id: string; into: string | null; type: OrderType; table_id: string | null; guests: number; name: string; phone: string; address: string; offers_ok: boolean; note: string; picks: DraftPick[]; manual: Manual | null; manual_reason: string; delivery_fee: number | null; /** Who brings a takeaway order. Empty: the customer collects it. */ via: string; /** How a delivery will be paid, and where it goes on the map. */ pay_plan: PayWay; lat: number | null; lng: number | null }
export const fresh = (x: Partial<Draft> = {}): Draft => ({ id: uid(), into: null, type: 'take', table_id: null, guests: 0, name: '', phone: '', address: '', offers_ok: false, note: '', picks: [], manual: null, manual_reason: '', delivery_fee: null, via: '', pay_plan: 'cash', lat: null, lng: null, ...x });
let draft: Draft = { ...fresh(), ...read('draft', {}) };
const hearDraft = new Set<() => void>();
export const draftNow = () => draft;
export function setDraft(x: Partial<Draft>) { draft = { ...draft, ...x }; write('draft', draft); hearDraft.forEach((f) => f()); }
export const useDraft = () => useSyncExternalStore((f) => { hearDraft.add(f); return () => hearDraft.delete(f); }, () => draft);
export function pickKey(p: Omit<DraftPick, 'id' | 'qty' | 'key'>) { return [p.item_id, p.portion_id, [...p.options].sort().join('+'), p.note, p.own ? `${p.own.name} ${p.own.price} ${p.own.station}` : ''].join('|'); }
export function addPick(p: Omit<DraftPick, 'id' | 'key'>) {
  const key = pickKey(p), old = draft.picks.find((x) => x.key === key);
  setDraft({ picks: old ? draft.picks.map((x) => (x === old ? { ...x, qty: x.qty + p.qty } : x)) : [...draft.picks, { ...p, id: uid(), key }] });
}
/** Orders put aside on this device while another customer is served. The kitchen does not know them yet. */
export const heldNow = (): Draft[] => read('held', []);
export function hold() { if (!draft.into && draft.picks.length) write('held', [...heldNow(), draft]); setDraft(fresh({ type: draft.type })); }
export function takeBack(id: string) { const d = heldNow().find((x) => x.id === id); if (!d) return; if (!draft.into && draft.picks.length) hold(); write('held', heldNow().filter((x) => x.id !== id)); setDraft({ ...fresh(), ...d }); }
/** The bill as it stands. Dishes that left the menu meanwhile are dropped, and named. */
export function reckon(d: Draft, s: Start, at = Date.now()) {
  const lines = d.picks.map((p) => priced(p, s)), good = lines.filter((l) => typeof l !== 'string');
  const fee = d.type === 'deliver' ? d.delivery_fee ?? s.settings.sales.delivery_fee : d.type === 'take' && d.via ? d.delivery_fee ?? 0 : 0, rules = { offers: s.offers, charges: s.settings.sales.charges, round: s.settings.sales.round, startHour: s.settings.sales.start_hour };
  return { lines: good, fee, t: totals(good, d.type, d.manual, fee, rules, at), problems: lines.filter((l) => typeof l === 'string') };
}
export const orderBody = (d: Draft, extra: object = {}) => ({ id: d.id, type: d.type, table_id: d.table_id, guests: d.guests, customer: { name: d.name, phone: d.phone, address: d.address, ...(d.offers_ok ? { offers_ok: true } : {}) }, note: d.note, picks: d.picks.map(({ key, ...p }) => p), manual: d.manual, manual_reason: d.manual_reason, delivery_fee: d.delivery_fee, ...(d.type === 'take' && d.via ? { via: d.via } : {}), ...(d.type === 'deliver' ? { trip: { pay: d.pay_plan, lat: d.lat, lng: d.lng } } : {}), ...extra });

// ---- sales without internet ----
const code = () => { let c = localStorage.getItem('code'); if (!c) { c = [...crypto.getRandomValues(new Uint8Array(2))].map((x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[x % 24]).join(''); localStorage.setItem('code', c); } return c; };
/** Finishes a paid sale on this device alone. Its number carries this device's two letters, so it never meets another one. */
export function sellOffline(d: Draft, payments: { id: string; method: string; amount: number; given: number; ref?: string }[]): { order: Order; jobs: Job[] } {
  const s = state.start!, at = Date.now(), day = dayOf(at, s.settings.sales.start_hour), { lines, t, fee } = reckon(d, s, at), count = read<{ day: string; n: number }>('offline-count', { day: '', n: 0 }), no = `${code()}-${(count.day === day ? count.n : 0) + 1}`;
  write('offline-count', { day, n: Number(no.split('-')[1]) });
  const seats = [...new Set(lines.map((l) => l.station))].map((station) => ({ id: uid(), seq: 1, station, state: 'new' as const, at, ready_at: null, by_name: s.user.name }));
  const order: Order = {
    id: d.id, day, no, number: offlineNumber(s.settings.sales.prefix, day, no), type: d.type, table_id: d.table_id, table_name: s.tables.find((x) => x.id === d.table_id)?.name ?? '', guests: d.guests, customer_id: null, customer_name: d.name, customer_phone: '', address: d.address, note: d.note, status: 'paid', rev: 0, token: '',
    subtotal: t.subtotal, offers: t.offers, offer_total: t.offerTotal, manual: d.manual, manual_reason: d.manual_reason, manual_total: t.manual, charges: t.charges, delivery_fee: fee, via: d.type === 'take' ? d.via : '', rounding: t.rounding, total: t.total, paid: t.total, refunded: 0,
    opened_by: s.user.name, opened_by_id: s.user.id, opened_at: at, bill_at: null, closed_at: at, closed_by: s.user.name, cancel_reason: '', fixed: 0, was: null, let_go: 0, web: 0,
    lines: lines.map((l) => ({ ...l, ticket_id: seats.find((x) => x.station === l.station)!.id })), tickets: seats, payments: payments.map((p) => ({ ...p, at, by_name: s.user.name, reason: '', ref: '', checked_at: null, checked_by: '' })),
  };
  const outbox = [...state.outbox, { order, body: orderBody(d, { expect: t.total, pay: payments, offline: { no, at } }), error: '' }];
  write('outbox', outbox); set({ outbox });
  return { order, jobs: seats.map((x) => ({ id: '', kind: 'ticket' as const, station: x.station, at, order, ticket_id: x.id })) };
}
let flushing = false;
export async function flush() {
  if (flushing || !state.outbox.length) return;
  flushing = true;
  try {
    for (const w of [...state.outbox]) {
      let error = '';
      try { const r = await api('POST', 'orders', w.body); putOrder(r.order); } catch (e) { if (e instanceof Offline) return; error = (e as Error).message; }
      const outbox = error ? state.outbox.map((x) => (x.order.id === w.order.id ? { ...x, error } : x)) : state.outbox.filter((x) => x.order.id !== w.order.id);
      write('outbox', outbox); set({ outbox });
    }
    if (!state.outbox.length) toast('All sales made without internet are now saved');
  } finally { flushing = false; }
}

// ---- a new version of the system ----
// A counter left open for days would go on with the old program, and not know the papers that newer phones send it.
let stale = false;
async function newer() {
  const mine = document.querySelector<HTMLScriptElement>('script[type=module][src*="/assets/"]')?.getAttribute('src'); if (!mine || stale) return;
  try { const r = await fetch('/', { cache: 'no-store' }), t = r.ok ? await r.text() : ''; stale = t.includes('/assets/') && !t.includes(mine); } catch { /* no internet: later */ }
}
/** Starts again by itself when nobody is in the middle of something. The order on the screen is kept. */
const calm = () => state.online && !document.querySelector('.sheet') && !/^\/(settings|menu)/.test(state.path) && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
setInterval(() => void newer(), 5 * 60e3);
setInterval(() => { if (!stale || !calm() || Date.now() - Number(sessionStorage.getItem('renewed') ?? 0) < 10 * 60e3) return; sessionStorage.setItem('renewed', String(Date.now())); location.reload(); }, 5000);
