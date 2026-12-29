// Taking the money: how much, how it is paid, and what to give back. Works for a new order and for one already open.
import { CREDIT } from '../../shared/credit';
import { type ReactNode, useState } from 'react';
import { Banknote, Check, CreditCard, Landmark, MessageCircle, Printer, QrCode, Smartphone } from 'lucide-react';
import { notes, owing, phone, rs, showPhone } from '../../shared/calc';
import type { Job, Order } from '../../shared/types';
import { Offline, Refused, post, uid } from '../api';
import { type Draft, can, go, now, oops, orderBody, putOrder, reckon, refresh, sellOffline, set, toast, useStart } from '../store';
import { billAlong, billSent, printAll, printReceipt, printTicketAgain, stationsHere } from '../print/printers';
import { Act, Money, Pad, Seg, Sheet, Text, withApproval } from '../ui';
import { Ways } from './Correct';

export const methodIcon = (id: string) => id === 'cash' ? <Banknote size={20} /> : id === 'card' ? <CreditCard size={20} /> : id === 'qr' ? <QrCode size={20} /> : id === 'bank' ? <Landmark size={20} /> : <Smartphone size={20} />;
/** Runs something that needs the cash drawer. If the drawer is closed, shows the page that opens it. */
export function useTill(): [ReactNode, (run: () => Promise<void>) => Promise<void>] {
  const [need, set] = useState(false);
  return [need ? <OpenTill close={() => set(false)} /> : null, async (run) => { try { await run(); } catch (e) { if (e instanceof Refused && e.code === 'till') set(true); else throw e; } }];
}
/** Both ways to end a sale, side by side. The settings say which one is the large one. */
function Finish({ end, about = '' }: { end: (print: boolean) => Promise<void>; about?: string }) {
  const first = useStart().settings.kitchen.print_bill, b = (print: boolean) => <Act key={String(print)} className={'lg grow ' + (print === first ? 'go' : '')} run={() => end(print)}>{print ? <Printer size={20} /> : <Check size={22} />}{print ? `Print bill and finish${about}` : `Finish, no bill${first ? '' : about}`}</Act>;
  return <div className="two finish">{[!first, first].map(b)}</div>;
}
interface PayProps { draft?: Draft; order?: Order; close: () => void; done: () => void }
export function Pay(p: PayProps) {
  // Decided once: when the bill is paid nothing is owed any more, and this must not change under the cashier's hands.
  const [settle] = useState(() => !!p.order && owing(p.order) <= 0);
  return settle ? <Settle {...p} order={p.order!} /> : <Take {...p} />;
}
/** Closes a bill on which nothing is left to pay, or too much was paid. */
function Settle({ order: o, close, done }: PayProps & { order: Order }) {
  const back = Math.max(0, -owing(o)), [method, set1] = useState(o.payments.find((p) => p.amount > 0)?.method ?? 'cash'), [paid, setPaid] = useState<{ o: Order; back: number; print: boolean } | null>(null), [till, guard] = useTill();
  if (paid) return <Done first={paid.print} order={paid.o} back={paid.back} close={done} tel={o.customer_phone} name={o.customer_name} />;
  if (till) return till;
  const end = (print: boolean) => guard(async () => { const bill = billAlong(print, !!back && method === 'cash'), r = await post(`orders/${o.id}/pay`, { payments: [], expect: o.total, bill, ...(back ? { give_back: { id: uid(), method } } : {}) }); putOrder(r.order); setPaid({ o: r.order, back, print }); if (r.bill_job) billSent(r.order, r.bill_job, bill!.n); void printAll([], print && !r.bill_job ? r.order : null, !!back && method === 'cash').catch(oops); });
  return <Sheet title={`Finish bill ${o.number}`} onClose={close} foot={<Finish end={end} about={back ? `, give back ${rs(back)}` : ''} />}>
    <div className="col gap6">{o.was !== null && <div className="sum"><span>Total before</span><span>{rs(o.was)}</span></div>}<div className="sum"><span>Total now</span><b>{rs(o.total)}</b></div><div className="sum"><span>Already paid</span><span>{rs(o.paid - o.refunded)}</span></div></div>
    <div className="due"><span>{back ? 'Give back to the customer' : 'Nothing left to pay'}</span><b>{rs(back)}</b></div>
    {!!back && <Ways value={method} set={set1} />}</Sheet>;
}
function Take({ draft, order, close, done }: PayProps) {
  const s = useStart(), due = order ? owing(order) : reckon(draft!, s).t.total;
  const [method, setMethod] = useState('cash'), [given, setGiven] = useState(0), [typed, setTyped] = useState(false), [ways, setWays] = useState(1), [paid, setPaid] = useState<Order | null>(null), [printed, setPrinted] = useState(true), [back, setBack] = useState(0), [tel, setTel] = useState(order?.customer_phone ? showPhone(order.customer_phone) : draft?.phone ?? ''), [name, setName] = useState(order?.customer_name ?? draft?.name ?? ''), [ok, setOk] = useState(draft?.offers_ok ?? false);
  const [ref, setRef] = useState(''), [needTill, setNeedTill] = useState(false), [parts, setParts] = useState<{ id: string; method: string; amount: number; given: number; ref?: string }[]>([]);
  if (paid) return <Done first={printed} order={paid} back={back} close={done} tel={tel} name={name} />;
  const left = due - parts.reduce((n, p) => n + p.amount, 0), share = ways > 1 ? Math.min(left, Math.ceil(due / ways / 100) * 100) : left, methods = s.settings.sales.methods.filter((m) => m.on);
  const amount = method === 'cash' ? given : typed ? given : share, now1 = Math.min(amount, left), change = method === 'cash' ? Math.max(0, given - left) : 0, enough = now1 >= left;
  // Typing starts a new amount, unless one is being typed already. Whole rupees only.
  const press = (k: string) => { setTyped(true); setGiven((g) => { const was = typed ? g / 100 : 0; return 100 * (k === '<' ? Math.floor(was / 10) : Math.min(9_999_999, k === '00' ? was * 100 : was * 10 + Number(k))); }); };
  const finish = async (print: boolean) => {
    const mine = { id: uid(), method, amount: now1, given: method === 'cash' ? given : now1, ...(ref.trim() && method !== 'cash' ? { ref: ref.trim() } : {}) };
    if (!enough) { setParts([...parts, mine]); setRef(''); setGiven(0); setTyped(false); return; }
    const payments = [...parts, mine].filter((p) => p.amount || due === 0), who = tel.trim() ? { phone: tel, name, ...(ok ? { offers_ok: true } : {}) } : null, cash = payments.some((p) => p.method === 'cash');
    if (tel.trim() && !phone(tel)) throw new Error('That phone number is not complete');
    let r: { order: Order; jobs?: Job[]; bill_job?: string } | null; const bill = billAlong(print, cash);
    try {
      if (order) r = await post(`orders/${order.id}/pay`, { payments, expect: order.total, bill, ...(who ? { customer: who } : {}) });
      else r = await withApproval('discount', (approval) => post('orders', { ...orderBody(draft!, { expect: due, pay: payments, bill, prints: stationsHere(), approval }), ...(who ? { customer: { ...who, address: draft!.address } } : {}) }));
    } catch (e) {
      if (e instanceof Refused && e.code === 'till') { setNeedTill(true); return; }
      if (e instanceof Refused && ['total', 'menu', 'left', 'changed', 'closed'].includes(e.code)) { void refresh(); close(); }
      if (!(e instanceof Offline)) throw e;
      if (order) throw new Error('No internet. This order was opened online, so wait until the connection is back to finish it.');
      set({ online: false }); r = sellOffline({ ...draft!, phone: tel, name, offers_ok: ok }, payments);
    }
    if (!r) return;
    if (!r.jobs || r.jobs.every((j) => j.id)) putOrder(r.order);
    setBack(payments.reduce((n, p) => n + Math.max(0, p.given - p.amount), 0)); setPrinted(print); setPaid(r.order); if (r.bill_job) billSent(r.order, r.bill_job, bill!.n); void printAll(r.jobs ?? [], print && !r.bill_job ? r.order : null, cash).catch(oops);
  };
  if (needTill) return <OpenTill close={() => setNeedTill(false)} />;
  return <Sheet wide title={order ? `Pay order ${order.no}` : 'Take payment'} onClose={close} foot={enough && (method !== 'cash' || given > 0 || left <= 0) ? <Finish end={finish} /> : <Act className="go lg grow" disabled={now1 <= 0} run={() => finish(false)}>{method === 'cash' && !now1 ? 'Enter the cash you got' : `Take ${rs(now1)}, then ${rs(left - now1)} more`}</Act>}>
    <div className="payment"><div className="col gap20">
      <div className="due"><span>{parts.length ? 'Still to pay' : 'To pay'}</span><b>{rs(left)}</b></div>
      {!!parts.length && <div className="chips">{parts.map((p) => <span key={p.id} className="tag green">{methods.find((m) => m.id === p.method)?.name} {rs(p.amount)}</span>)}</div>}
      <div className="methods" role="group" aria-label="How it is paid">{methods.map((m) => <button key={m.id} className={'opt' + (m.id === method ? ' on' : '')} aria-pressed={m.id === method} style={{ justifyItems: 'center' }} onClick={() => { setMethod(m.id); setGiven(0); setTyped(false); }}>{methodIcon(m.id)}{m.name}</button>)}</div>
      {method === 'cash' && <><div className="col gap6"><span className="b">Cash from the customer</span><div className="chips">{notes(share).map((n, i) => <button key={n} className={'chip' + (given === n ? ' on' : '')} onClick={() => { setGiven(n); setTyped(false); }}>{i ? rs(n) : `Exact, ${rs(n)}`}</button>)}</div></div>
        <div className={'change' + (enough ? '' : ' short')} aria-live="polite">{enough ? <><span className="b">Balance to give back</span><b>{rs(change)}</b></> : <><span className="b">{given ? 'Still missing' : 'Tap or type the cash you got'}</span><b>{given ? rs(left - given) : ''}</b></>}</div></>}
      {method !== 'cash' && <Text label={method === 'card' ? 'Number on the card slip (if you like)' : 'Number of the transfer (if you like)'} help="Makes it easy to find when you check the day" value={ref} set={setRef} maxLength={40} />}
      <div className="row wrap"><span className="b">Split equally</span><Seg value={String(ways)} set={(v) => { setWays(Number(v)); setGiven(0); setTyped(false); }} list={['1', '2', '3', '4', '5', '6'].map((n) => [n, n === '1' ? 'No' : n])} label="Number of people" />{ways > 1 && <span className="soft">{rs(Math.ceil(due / ways / 100) * 100)} each</span>}</div>
      <div className="two"><Text label="Customer phone (if they like)" type="tel" inputMode="tel" value={tel} set={setTel} placeholder="077 123 4567" /><Text label="Name" value={name} set={setName} /></div>
      {tel.trim() && <label className="row"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} style={{ width: 22, height: 22 }} /><span>They said yes to offers on WhatsApp</span></label>}
    </div>
    <div className="col"><div className="due" style={{ padding: '12px 16px' }}><span className="soft">{method === 'cash' ? 'Got' : 'Amount'}</span><b style={{ fontSize: 28 }}>{rs(amount)}</b></div><Pad press={press} dot="00" /></div></div>
  </Sheet>;
}
export function OpenTill({ close }: { close: () => void }) {
  const [v, set] = useState<number | null>(null);
  return <Sheet title="Open the cash drawer" onClose={close} foot={<Act className="main-btn lg grow" disabled={v === null} run={async () => { await post('till/open', { id: uid(), float: v }); await refresh(); toast('The cash drawer is open. Have a good day.'); close(); }}>Open the drawer</Act>}>
    <p className="soft">Count the cash that is in the drawer before the first sale, so the balance is right at the end of the day.</p><Money label="Cash in the drawer now (Rs)" cents={v} set={set} autoFocus /><div className="chips">{[0, 500000, 1000000, 2000000].map((x) => <button key={x} className={'chip' + (v === x ? ' on' : '')} onClick={() => set(x)}>{rs(x)}</button>)}</div>
  </Sheet>;
}
export const waLink = (to: string, text: string) => `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
export function billText(o: Order) { const s = now().start!.settings; return s.messages.receipt_text.replaceAll('{name}', o.customer_name || 'friend').replaceAll('{shop}', s.shop.name).replaceAll('{bill}', o.number).replaceAll('{total}', rs(o.total)).replaceAll('{link}', o.token ? `${location.origin}/r/${o.token}` : '') + `\n\n${CREDIT.by}\n${CREDIT.contact}`; }
function Done({ order: o, back, close, tel, name, first }: { /** The bill was printed when the sale was finished. */ first: boolean; order: Order; back: number; close: () => void; tel: string; name: string }) {
  const to = phone(tel), offline = !o.token, [printed, setPrinted] = useState(first), k = useStart().settings.kitchen;
  return <Sheet title="Sale complete" onClose={close} foot={<button className="btn main-btn lg grow" autoFocus onClick={close}>Next customer</button>}>
    <div className="done"><span className="tag" style={{ fontSize: 16 }}>Order {o.no}</span>{back ? <><span className="big">Give back</span><span className="give">{rs(back)}</span></> : <><span className="big">Nothing to give back</span><span className="give">{rs(o.total)}</span></>}<span className="soft">Bill {o.number}{back ? `, total ${rs(o.total)}` : ' is paid'}</span>{offline && <span className="tag amber" style={{ whiteSpace: 'normal' }}>Saved on this device. It goes to the system when the internet is back.</span>}</div>
    <div className="two"><Act run={() => printReceipt(o, printed).then(() => setPrinted(true))}><Printer size={19} />{printed ? 'Print the bill again' : 'Print the bill'}</Act>{k.print_tickets && !!o.tickets.length && <Act run={() => printTicketAgain(o)}><Printer size={19} />Print the KOT again</Act>}{to && !offline ? <a className="btn" href={waLink(to, billText({ ...o, customer_name: name }))} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}><MessageCircle size={19} />Send on WhatsApp</a> : <button className="btn" disabled title="Needs the customer's phone number"><MessageCircle size={19} />Send on WhatsApp</button>}</div>
    {!offline && can('pay') && <button className="btn plain sm" style={{ alignSelf: 'center' }} onClick={() => { close(); go(`/bills?open=${o.id}`); }}>Something wrong? Correct this bill</button>}
  </Sheet>;
}
