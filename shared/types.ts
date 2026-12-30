import type { Applied, Category, Charge, Group, Item, Line, Manual, Offer, OrderType } from './calc';
import type { Role, User } from './access';
import type { Settings } from './settings';

export interface Table { id: string; name: string; area: string; seats: number; sort: number; active: number }
/** One send to one kitchen station. */
export interface Ticket { id: string; seq: number; station: string; state: 'new' | 'cooking' | 'ready' | 'served'; at: number; ready_at: number | null; by_name: string }
export interface Payment { id: string; at: number; method: string; amount: number; given: number; by_name: string; reason: string; /** The number on the card slip or bank transfer. */ ref: string; /** Seen on the bank's or card machine's list. */ checked_at: number | null; checked_by: string }
export interface Order {
  id: string; day: string; no: string; number: string; type: OrderType; table_id: string | null; table_name: string; guests: number;
  customer_id: string | null; customer_name: string; customer_phone: string; address: string; note: string;
  status: 'open' | 'paid' | 'cancelled'; rev: number; token: string;
  subtotal: number; offers: Applied[]; offer_total: number; manual: Manual | null; manual_reason: string; manual_total: number;
  charges: (Applied & { tax: boolean })[]; delivery_fee: number; /** Who brings a takeaway order, such as PickMe. */ via: string; rounding: number; total: number; paid: number; refunded: number;
  opened_by: string; opened_by_id: string; opened_at: number; bill_at: number | null; closed_at: number | null; closed_by: string; cancel_reason: string;
  /** How many times it was opened again after it was closed, its total before that, and money given back that is not owed again. */ fixed: number; was: number | null; let_go: number; /** 1: ordered by the customer on the website. */ web: number;
  lines: Line[]; tickets: Ticket[]; payments: Payment[];
}
/** sale: a bill just paid on a device without a printer. receipt: a paid bill once more. */
export type JobKind = 'ticket' | 'cancel' | 'bill' | 'receipt' | 'sale';
export interface Job { id: string; kind: JobKind; station: string; at: number; order: Order; ticket_id: string; lines?: Line[]; reason?: string; n?: number; kick?: boolean; again?: boolean }
export interface Shift { id: string; opened_at: number; opened_by: string; float: number; closed_at: number | null; closed_by: string; counted: number | null; expected: number | null; note: string }
export interface Customer { id: string; name: string; phone: string; address: string; note: string; birthday: string; offers_ok: number; visits: number; spent: number; last_at: number | null; groups: string[] }
export interface CustomerGroup { id: string; name: string }
export interface StationPrinter { id: string; name: string; how: 'windows' | 'cable' | 'wifi' | 'picture' | 'bluetooth'; /** Its own address on the restaurant's Wi-Fi. The app prints there by itself, with no other device. */ direct?: { host: string; port: number }; paper: string; cut: boolean; drawer: boolean; duties: string[] }
export interface Station { id: string; name: string; printers: StationPrinter[] }
export interface Reservation { id: string; name: string; phone: string; at: number; guests: number; table_id: string | null; note: string; status: 'booked' | 'arrived' | 'cancelled' }
export interface Staff { id: string; name: string; username: string; role: Role; own: Record<string, number>; active: number; phone: string; has_pin: number; has_password: number }

/** Everything a screen needs to start, kept on the device so it opens without internet. */
export interface Start {
  user: User; settings: Settings; categories: Category[]; items: Item[]; groups: Group[]; offers: Offer[]; tables: Table[];
  orders: Order[]; shift: Shift | null; reservations: Reservation[]; waiting: number; at: number; /** Printers that every device can use, through the program on a computer. */ stations: Station[];
}
export type { Charge };
