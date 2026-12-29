// Everything the owner can change under Settings, with what a new restaurant starts with.
import type { Charge, Numbers } from './calc';
import { ONLINE, type Online } from './online';

export interface Shop { name: string; name2: string; line: string; address: string; phone: string; web: string; tax_no: string; /** A picture added by the owner. Empty: the Marhaba Mandi logo that comes with the system. */ logo: string; colour: string }
export interface Receipt { greeting: string; /** Closing lines. A different one is printed on each bill, in turn. */ wishes: string[]; invite: string; qr: string; qr_label: string; show_cashier: boolean; font: 'normal' | 'large' }
export interface Method { id: string; name: string; on: boolean }
export interface Sales { prefix: string; numbers: Numbers; /** Hour the business day starts. */ start_hour: number; round: number; charges: Charge[]; methods: Method[]; delivery_fee: number; /** Quick choices for a takeaway order that is delivered, each with its usual charge. */ sources: { id: string; name: string; fee: number }[]; notes: string[]; reasons: string[]; /** Most a cashier can take off without a manager, in hundredths of a percent. */ free_discount: number }
export interface Kitchen { stations: { id: string; name: string }[]; /** How many copies of each kitchen ticket print. */ ticket_count: number; /** How many bills print after a sale. */ bill_count: number; /** Off: no bill prints by itself after a sale. */ print_bill: boolean; /** Asks how many each time. */ ask_copies: boolean; /** One ticket for each place in the kitchen, even when the same printer prints them. */ split_tickets: boolean; print_tickets: boolean; /** Off: the kitchen works from paper only, so nobody has to mark dishes as ready. */ use_screen: boolean; late_minutes: number }
export interface Messages { receipt_text: string; auto_receipt: boolean }
export interface Settings { shop: Shop; receipt: Receipt; sales: Sales; kitchen: Kitchen; messages: Messages; online: Online }

/** The logo that comes with the system, made by scripts/logo.mjs: whole, the dome without the name, and solid black for thermal printers. */
export const LOGO = { full: '/logo.webp', symbol: '/symbol.webp', print: '/logo-print.png' };
export const COLOURS: Record<string, [name: string, main: string, dark: string]> = {
  pomegranate: ['Pomegranate', '#9c1c3c', '#6d0f27'], palm: ['Palm green', '#12664a', '#0a4532'], indigo: ['Night indigo', '#33408f', '#212b66'],
  oud: ['Oud brown', '#7a4522', '#532d13'], teal: ['Sea teal', '#0f6673', '#08454e'], charcoal: ['Charcoal', '#3a3a42', '#232329'],
};
export const DEFAULTS: Settings = {
  shop: { name: 'Marhaba Mandi', name2: 'مرحبا مندي', line: 'Arabian mandi and majlis dining', address: 'Gampola, Sri Lanka', phone: '', web: '', tax_no: '', logo: '', colour: 'pomegranate' },
  receipt: {
    greeting: 'Marhaba! Welcome to our majlis.',
    wishes: [
      'Thank you for sharing your meal with us. May your table always be full and your company always be good.',
      'It was our joy to serve you today. May every meal bring your family closer.',
      'Shukran for dining with us. You came as a guest and you leave as family.',
      'Thank you for choosing us. We cooked this with care and we hope you tasted it.',
    ],
    invite: 'Please come again soon. Your place in the majlis is waiting.', qr: '', qr_label: 'Tell us how it was', show_cashier: true, font: 'normal',
  },
  sales: {
    prefix: 'MM', numbers: { date: 'day', sep: '-', digits: 3, restart: 'day', first: 1 }, start_hour: 4, round: 100, delivery_fee: 30000, sources: [{ id: 'delivery', name: 'Delivery', fee: 20000 }, { id: 'pickme', name: 'PickMe', fee: 20000 }, { id: 'uber', name: 'Uber Eats', fee: 20000 }], free_discount: 1000,
    charges: [
      { id: 'service', name: 'Service charge', kind: 'percent', value: 1000, types: ['dine'], on: false, tax: false },
      { id: 'vat', name: 'VAT', kind: 'percent', value: 1800, types: [], on: false, tax: true },
    ],
    methods: [{ id: 'cash', name: 'Cash', on: true }, { id: 'card', name: 'Card', on: true }, { id: 'qr', name: 'LankaQR', on: true }, { id: 'bank', name: 'Bank transfer', on: true }, { id: 'uber', name: 'Uber Eats', on: false }, { id: 'pickme', name: 'PickMe Food', on: false }],
    notes: ['Less spicy', 'Extra spicy', 'No onion', 'No nuts', 'Extra gravy', 'Serve together', 'Pack separately'],
    reasons: ['Customer changed their mind', 'Wrong item entered', 'Sold out', 'Took too long', 'Food was not right'],
  },
  kitchen: { stations: [{ id: 'kitchen', name: 'Kitchen' }, { id: 'bar', name: 'Juice bar' }], ticket_count: 1, bill_count: 1, print_bill: true, ask_copies: false, split_tickets: false, print_tickets: true, use_screen: true, late_minutes: 20 },
  messages: { receipt_text: 'Marhaba {name}! Thank you for dining at {shop}. Your bill {bill} is {total}. See it here: {link}', auto_receipt: false },
  online: ONLINE,
};
export function withDefaults(s: Partial<Settings> | null): Settings {
  const out: any = structuredClone(DEFAULTS);
  for (const k of Object.keys(out)) Object.assign(out[k], (s as any)?.[k] ?? {});
  return out;
}
