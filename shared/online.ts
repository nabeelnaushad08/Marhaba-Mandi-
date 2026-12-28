// The rules of online ordering and delivery, the same on the customer's phone and on the server.
import { type Applied, type Line, type OrderType, local } from './calc';
import type { Order } from './types';

export type PayWay = 'cash' | 'card' | 'bank';
export interface Online {
  on: boolean; deliver: boolean; collect: boolean;
  /** Minutes after midnight. */ from: number; to: number; /** Days of the week without online orders. 0 is Sunday. */ closed: number[];
  /** Where the restaurant is. */ lat: number | null; lng: number | null;
  /** Delivery fee up to each distance, nearest first. Beyond the last one there is no delivery. */ fees: { km: number; fee: number }[];
  /** Smallest order in cents. */ min: number; /** Usual minutes until it is ready. */ minutes: number;
  cash: boolean; /** Largest order that may be paid in cash at the door. 0: no limit. */ cash_max: number; /** Paying on the bank's card machine, at the door or at the counter. */ card: boolean; bank: boolean;
  account: { bank: string; branch: string; name: string; number: string }; /** Kinds of dishes that are not sold online. */ hide: string[]; /** Riders may take waiting deliveries themselves. */ riders_take: boolean;
}
export const ONLINE: Online = {
  on: false, deliver: true, collect: true, from: 660, to: 1320, closed: [], lat: null, lng: null, fees: [{ km: 3, fee: 20000 }, { km: 6, fee: 35000 }, { km: 10, fee: 50000 }], min: 100000, minutes: 40,
  cash: true, cash_max: 2000000, card: false, bank: true, account: { bank: '', branch: '', name: '', number: '' }, hide: [], riders_take: true,
};
export const GAMPOLA = { lat: 7.1643, lng: 80.5696 };
/** How long an online order waits for a bank slip or for an answer before it ends by itself, in minutes. */
export const WAIT = 60;

export const PAY: Record<PayWay, string> = { cash: 'Cash', card: 'Card machine', bank: 'Bank transfer' };

/** Kilometres in a straight line. Roads are longer. */
export function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
export const feeFor = (fees: Online['fees'], km: number): number | null => fees.find((f) => km <= f.km)?.fee ?? null;
/** Rough minutes for a motorbike: roads are about a third longer than the straight line, at 22 km an hour. */
export const rideMinutes = (km: number) => Math.max(1, Math.round(((km * 1.35) / 22) * 60));
export const clockOf = (m: number) => `${Math.floor(m / 60) % 12 || 12}${m % 60 ? ':' + String(m % 60).padStart(2, '0') : ''} ${Math.floor(m / 60) % 24 < 12 ? 'AM' : 'PM'}`;
/** Empty when orders are taken now, or else the reason in words. */
export function shut(o: Pick<Online, 'on' | 'from' | 'to' | 'closed'>, paused: number, at: number): string {
  if (!o.on) return 'Online ordering is not open yet';
  if (paused > at) return 'The kitchen is very busy, so online orders are paused for a short while';
  const d = local(at), m = d.getUTCHours() * 60 + d.getUTCMinutes(), late = o.from > o.to && m < o.to, day = (d.getUTCDay() + (late ? 6 : 0)) % 7;
  if (o.closed.includes(day)) return 'We are closed for online orders today';
  if (o.from === o.to || (o.from < o.to ? m >= o.from && m < o.to : m >= o.from || m < o.to)) return '';
  return `Online orders are open from ${clockOf(o.from)} to ${clockOf(o.to)}`;
}

export type TripState = 'new' | 'accepted' | 'out' | 'done' | 'failed' | 'declined' | 'cancelled';
/** due: nothing yet. slip: a bank slip waits to be checked. refused: the slip was not right. rider: the rider has the cash. paid: confirmed. */
export type MoneyState = 'due' | 'slip' | 'refused' | 'rider' | 'paid';
export interface Sums { subtotal: number; offers: Applied[]; offerTotal: number; manual: number; charges: (Applied & { tax: boolean })[]; delivery: number; rounding: number; total: number }
/** An online order or a delivery, as the counter sees it. */
export interface Trip {
  id: string; source: 'web' | 'phone'; type: Exclude<OrderType, 'dine'>; token: string; code: string; state: TripState; name: string; phone: string; address: string; lat: number | null; lng: number | null; km: number | null; note: string;
  lines: Line[]; sums: Sums | null; total: number; /** Still to be confirmed. */ owed: number; pay: PayWay; money: MoneyState; slip_at: number | null; slip_note: string; slips: { id: string; at: number; mime: string; by_name: string; /** The same picture came with another order. */ twice: number }[];
  rider_id: string | null; rider_name: string; cash: number; handed_at: number | null; handed_to: string; at: number; accepted_at: number | null; eta_at: number | null; out_at: number | null; here_at: number | null; done_at: number | null; ended_by: string; reason: string; settled_at: number | null;
  /** Orders this phone number finished before. */ before: number; order: Order | null;
}
export interface Rider { id: string; name: string; phone: string; spot: { lat: number; lng: number; near: number; at: number } | null }
export interface Board { trips: Trip[]; riders: Rider[]; paused: number }
/** Is the food ready to go? Only known when the kitchen uses its screen. */
export const cooked = (o: Order | null) => !!o && o.tickets.length > 0 && o.tickets.every((t) => t.state === 'ready' || t.state === 'served');
/** Opens turn-by-turn directions in Google Maps. It needs no key. */
export const directions = (t: { lat: number | null; lng: number | null; address: string }) => `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${t.lat !== null && t.lng !== null ? `${t.lat},${t.lng}` : encodeURIComponent(t.address)}`;
/** What a rider sees of one delivery. Before they take it, only roughly where it goes. */
export interface Ride { id: string; no: string; code: string; mine: boolean; state: TripState; name: string; phone: string; address: string; lat: number | null; lng: number | null; km: number | null; note: string; dishes: string[]; ready: boolean; total: number; owed: number; pay: PayWay; money: MoneyState; eta_at: number | null; out_at: number | null; here_at: number | null; done_at: number | null; cash: number; handed_at: number | null; reason: string }
