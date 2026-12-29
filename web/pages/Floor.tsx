// Tables and open orders: who sits where, what is ready, and everything that can be done with one order.
import { useState } from 'react';
import { ArrowRightLeft, BellRing, CirclePlus, Combine, Pencil, Percent, Printer, ReceiptText, Scissors, StickyNote, UserRound, X } from 'lucide-react';
import { TYPES, owing, rs, showPhone, type OrderType } from '../../shared/calc';
import type { Order, Table } from '../../shared/types';
import { post, uid } from '../api';
import { can, fresh, go, putOrder, setDraft, toast, useStart } from '../store';
import { hasReceipt, printAll, printReceipt, stationsHere } from '../print/printers';
import { clock, place } from '../print/docs';
import { Act, Empty, Seg, Sheet, Step, Switch, mins, useNow, withApproval } from '../ui';
import { FixPayment, Story, Ways, Why } from './Correct';
import { Brings, Discount, Guest, Note, Sums, Tables, TypeIcon, openOrder } from './Sell';
import { Pay, useTill } from './Pay';

const readyIn = (o: Order) => o.tickets.filter((t) => t.state === 'ready');
export default function Floor() {
  const s = useStart(), at = useNow(), [show, setShow] = useState<string | null>(null), [choose, setChoose] = useState<Table | null>(null), [paying, setPaying] = useState<Order | null>(null);
  // A paid order leaves the list at once, but the cashier still has to see how much to give back.
  const order = s.orders.find((o) => o.id === show) ?? (paying?.id === show ? paying : undefined);
  const areas = [...new Set(s.tables.map((t) => t.area))], rest = s.orders.filter((o) => o.type !== 'dine' || !o.table_id || !s.tables.some((t) => t.id === o.table_id)), soon = (t: Table) => s.reservations.find((r) => r.table_id === t.id && r.status === 'booked' && r.at - at < 2 * 36e5 && r.at - at > -36e5);
  const start = (t: Table) => { setDraft(fresh({ type: 'dine', table_id: t.id })); go('/sell'); };
  return <div className="page"><div className="inner">
    <div className="head"><h1 className="grow">Tables and orders</h1><div className="key"><span><i />Free</span><span><i style={{ background: 'var(--brand)' }} />Eating</span><span><i style={{ background: 'var(--blue)' }} />Bill given</span><span><i style={{ background: 'var(--saffron)' }} />Booked</span></div></div>
    {!s.tables.length && !rest.length && <Empty title="No tables yet">{can('settings') && <button className="btn" onClick={() => go('/settings/tables')}>Add tables in Settings</button>}</Empty>}
    {!!rest.length && <section className="col"><h2>Takeaway and delivery</h2><div className="queue">{rest.map((o) => <Card key={o.id} o={o} at={at} open={() => setShow(o.id)} />)}</div></section>}
    {areas.map((a) => <section className="col" key={a}><h2>{a}</h2><div className="tables">{s.tables.filter((t) => t.area === a).map((t) => {
      const here = s.orders.filter((o) => o.status === 'open' && o.table_id === t.id), first = here[0], book = soon(t), due = here.reduce((n, o) => n + owing(o), 0), ready = here.some((o) => readyIn(o).length);
      return <button key={t.id} className={'table' + (first ? (here.every((o) => o.bill_at) ? ' billed' : ' busy') : book ? ' booked' : '')} onClick={() => (first ? (here.length > 1 ? setChoose(t) : setShow(first.id)) : start(t))}>
        <span className="big">{t.name}</span>{first ? <span className="soft small">Order {here.map((o) => o.no).join(', ')}{first.guests ? `, ${first.guests} guests` : ''}</span> : book ? <span className="small">{book.name}, {book.guests} guests at {clock(book.at)}</span> : <span className="soft small">{t.seats} seats</span>}
        {ready && <span className="rdy tag green"><BellRing size={14} />Ready</span>}
        {first && <span className="foot"><span className="b">{rs(due)}</span><span className="small">{mins(at - first.opened_at)}</span></span>}</button>; })}</div></section>)}
    {choose && <Sheet title={`${choose.name} has ${s.orders.filter((o) => o.status === 'open' && o.table_id === choose.id).length} bills`} onClose={() => setChoose(null)} foot={<button className="btn grow" onClick={() => start(choose)}><CirclePlus size={19} />New order for this table</button>}><div className="queue">{s.orders.filter((o) => o.status === 'open' && o.table_id === choose.id).map((o) => <Card key={o.id} o={o} at={at} open={() => { setChoose(null); setShow(o.id); }} />)}</div></Sheet>}
    {order && <OrderSheet o={order} close={() => { setShow(null); setPaying(null); }} show={setShow} paying={setPaying} />}
  </div></div>;
}
const STATE = { new: ['In the queue', ''], cooking: ['Cooking', 'amber'], ready: ['Ready', 'green'], served: ['Served', 'blue'] } as const;
const worst = (o: Order) => (['ready', 'cooking', 'new', 'served'] as const).find((k) => o.tickets.some((t) => t.state === k)) ?? 'served';
function Card({ o, at, open }: { o: Order; at: number; open: () => void }) {
  const [label, tone] = STATE[worst(o)];
  return <button className="order-card" onClick={open}><div className="row"><span className="no">{o.no}</span><span className="row gap6 grow soft"><TypeIcon type={o.type} />{o.type === 'dine' ? TYPES.dine : place(o)}</span><span className={'tag ' + tone}>{label}</span></div><div className="cut soft">{o.lines.filter((l) => !l.cancelled).map((l) => `${l.qty} ${l.name}`).join(', ')}</div><div className="row"><span className="b grow">{rs(o.total)}</span>{o.status === 'paid' ? <span className="tag green">Paid</span> : o.fixed ? <span className="tag amber">Being corrected</span> : <span className="tag amber">Not paid</span>}<span className="soft small">{mins(at - o.opened_at)}</span></div></button>;
}

export function OrderSheet({ o, close, show, paying }: { o: Order; close: () => void; show: (id: string) => void; paying?: (o: Order | null) => void }) {
  const s = useStart(), [box, open] = useState<'pay' | 'fix' | 'move' | 'split' | 'join' | 'cancel' | 'discount' | 'guest' | 'note' | null>(null), shut = () => open(null), unpaid = o.status === 'open', live = o.lines.filter((l) => !l.cancelled);
  const held = o.paid - o.refunded, due = owing(o);
  const edit = async (b: object) => { const r = await withApproval('discount', (approval) => post(`orders/${o.id}/edit`, { ...b, approval })); if (r) { putOrder(r.order); shut(); } };
  const serve = async (id: string) => putOrder((await post(`tickets/${id}`, { state: 'served' })).order);
  if (box === 'pay') return <Pay order={o} close={() => { paying?.(null); shut(); }} done={close} />;
  return <Sheet wide title={`Order ${o.no}, ${place(o)}`} onClose={close} foot={unpaid ? <><button className="btn lg grow" onClick={() => openOrder(o)}><CirclePlus size={20} />Add dishes</button>{can('pay') ? <button className="btn lg main-btn grow" onClick={() => { paying?.(o); open('pay'); }}>{due > 0 ? `Pay ${rs(due)}` : due < 0 ? `Give back ${rs(-due)}` : 'Finish the bill'}</button> : <PrintBill o={o} main />}</> : undefined}>
    <div className="row wrap soft"><span>Bill {o.number}</span><span>Taken by {o.opened_by} at {clock(o.opened_at)}</span>{!!o.guests && <span>{o.guests} guests</span>}{o.customer_name && <span>{o.customer_name}</span>}{o.customer_phone && <span>{showPhone(o.customer_phone)}</span>}</div>
    {unpaid && !!o.fixed && <p className="tag amber" style={{ whiteSpace: 'normal' }}>This bill is being corrected.{o.was !== null && ` It was ${rs(o.was)} before.`} Press the button at the bottom when you are done.</p>}
    {o.address && <p>{o.address}</p>}{o.note && <span className="tag amber" style={{ whiteSpace: 'normal' }}>{o.note}</span>}
    {o.tickets.map((t) => { const mine = o.lines.filter((l) => l.ticket_id === t.id); if (!mine.length) return null; const [label, tone] = STATE[t.state]; return <div className="card flush" key={t.id}>
      <div className="row" style={{ padding: '10px 16px', background: 'var(--ground)' }}><span className="b grow">{s.settings.kitchen.stations.find((k) => k.id === t.station)?.name ?? t.station}<span className="soft" style={{ fontWeight: 400 }}>, sent {clock(t.at)}</span></span><span className={'tag ' + tone}>{label}</span>{t.state === 'ready' && <Act className="sm go" run={() => serve(t.id)}>{o.type === 'dine' ? 'Served' : 'Handed over'}</Act>}</div>
      <div className="list">{mine.map((l) => <div key={l.id} style={{ opacity: l.cancelled ? 0.5 : 1, textDecoration: l.cancelled ? 'line-through' : undefined }}><b style={{ minWidth: 28 }}>{l.qty}</b><div className="grow"><span className="b">{l.name}</span>{l.portion && `, ${l.portion}`}{!!l.extras.length && <div className="soft small">{l.extras.map((e) => e.name).join(', ')}</div>}{l.note && <div className="small" style={{ color: 'var(--saffron-ink)' }}>{l.note}</div>}</div><span>{rs(l.price * l.qty)}</span></div>)}</div></div>; })}
    <div className="col gap6"><Sums t={{ subtotal: o.subtotal, offers: o.offers, offerTotal: o.offer_total, manual: o.manual_total, charges: o.charges, delivery: o.delivery_fee, rounding: o.rounding, total: o.total }} manual={o.manual} />{held > 0 && unpaid && <div className="sum off"><span>Paid so far</span><span>{rs(held)}</span></div>}{o.let_go > 0 && <div className="sum off"><span>Given back</span><span>{rs(o.let_go)}</span></div>}</div>
    <div className="chips">
      {unpaid && <>{can('pay') && <PrintBill o={o} />}<button className="btn sm" onClick={() => open('move')}><ArrowRightLeft size={17} />{o.table_id ? 'Move table' : 'Takeaway or delivery'}</button>{live.reduce((n, l) => n + l.qty, 0) > 1 && <button className="btn sm" onClick={() => open('split')}><Scissors size={17} />Split bill</button>}{s.orders.filter((x) => x.status === 'open').length > 1 && <button className="btn sm" onClick={() => open('join')}><Combine size={17} />Join with another</button>}<button className="btn sm" onClick={() => open('discount')}><Percent size={17} />Discount</button>{o.paid > 0 && can('pay') && <button className="btn sm" onClick={() => open('fix')}><Pencil size={17} />Change the payment</button>}<button className="btn sm" onClick={() => open('guest')}><UserRound size={17} />Customer</button><button className="btn sm" onClick={() => open('note')}><StickyNote size={17} />Note</button><button className="btn sm danger" onClick={() => open('cancel')}><X size={17} />Cancel dishes or the order</button></>}
      {!unpaid && can('pay') && <Act className="sm" run={() => printReceipt(o, true)}><Printer size={17} />Print the bill again</Act>}{!unpaid && can('pay') && <button className="btn sm" onClick={() => go(`/bills?open=${o.id}`)}><ReceiptText size={17} />Correct or cancel this bill</button>}
    </div>
    {!!o.fixed && can('pay') && <Story o={o} />}
    {box === 'fix' && <FixPayment o={o} close={shut} done={shut} />}
    {box === 'move' && <Move o={o} close={shut} edit={edit} />}
    {box === 'discount' && <Discount value={o.manual} reason={o.manual_reason} net={o.subtotal - o.offer_total} close={shut} save={(manual, manual_reason) => edit({ manual, manual_reason })} />}
    {box === 'guest' && <Guest type={o.type} value={{ name: o.customer_name, phone: o.customer_phone ? showPhone(o.customer_phone) : '', address: o.address, offers_ok: false, delivery_fee: o.delivery_fee }} close={shut} save={(x) => void edit({ customer: { name: x.name, phone: x.phone, address: x.address, ...(x.offers_ok ? { offers_ok: true } : {}) }, ...(o.type === 'deliver' && x.delivery_fee !== null ? { delivery_fee: x.delivery_fee } : {}) }).catch((e) => toast(e.message, true))} />}
    {box === 'note' && <Note value={o.note} close={shut} save={(note) => edit({ note })} />}
    {(box === 'split' || box === 'cancel') && <PickLines o={o} kind={box} close={shut} done={(r) => { shut(); if (r.status === 'cancelled') close(); else show(r.id); }} />}
    {box === 'join' && <Sheet title={`Put order ${o.no} together with`} onClose={shut}><div className="queue">{s.orders.filter((x) => x.status === 'open' && x.id !== o.id).map((x) => <button className="order-card" key={x.id} onClick={async () => { try { const r = await post(`orders/${o.id}/join`, { into: x.id }); putOrder(r.order); shut(); show(x.id); toast(`Everything is on order ${x.no} now`); } catch (e) { toast((e as Error).message, true); } }}><div className="row"><span className="no">{x.no}</span><span className="soft">{place(x)}</span></div><span className="b">{rs(x.total)}</span></button>)}</div></Sheet>}
  </Sheet>;
}
function PrintBill({ o, main }: { o: Order; main?: boolean }) {
  return <Act className={main ? 'lg main-btn grow' : 'sm'} run={async () => { const here = hasReceipt() || can('pay'); const r = await post(`orders/${o.id}/print`, { here }); putOrder(r.order); if (here) await printReceipt(r.order, false); else toast('The bill prints at the counter'); }}><Printer size={main ? 20 : 17} />Print the bill</Act>;
}
function Move({ o, close, edit }: { o: Order; close: () => void; edit: (b: object) => Promise<void> }) {
  const [type, set] = useState<OrderType>(o.type), [via, setVia] = useState(o.via), [fee, setFee] = useState<number | null>(o.via ? o.delivery_fee : null), [table, pick] = useState(false);
  if (table || (type === 'dine' && o.type === 'dine')) return <Tables title="Move to" value={o.table_id} guests={o.guests} close={close} pick={(table_id, guests) => void edit({ type: 'dine', table_id, guests }).catch((e) => toast(e.message, true))} />;
  return <Sheet title="Change this order" onClose={close} foot={<Act className="main-btn grow" run={async () => { if (type === 'dine') pick(true); else await edit({ type, via, ...(type === 'take' && via ? { delivery_fee: fee ?? 0 } : {}) }); }}>{type === 'dine' ? 'Choose the table' : 'Save'}</Act>}><Seg value={type === 'deliver' ? 'take' : type} set={set} list={[['dine', 'Dine in'], ['take', 'Takeaway']]} />{type !== 'dine' && <Brings type={type} via={via} fee={fee} pick={(x) => { set(x.type); setVia(x.via); setFee(x.delivery_fee); }} />}</Sheet>;
}
/** `whole`: cancels a paid bill, so every dish goes and the money goes back. */
export function PickLines({ o, kind, whole, close, done }: { o: Order; kind: 'split' | 'cancel'; whole?: boolean; close: () => void; done: (o: Order) => void }) {
  const s = useStart(), live = o.lines.filter((l) => !l.cancelled), every = () => Object.fromEntries(live.map((l) => [l.id, l.qty])), [n, set] = useState<Record<string, number>>(whole ? every : {}), [reason, setReason] = useState(''), [method, setMethod] = useState(o.payments.find((p) => p.amount > 0)?.method ?? 'cash'), [till, guard] = useTill(),
    [tell, setTell] = useState(!s.settings.kitchen.use_screen ? !o.fixed && !whole : o.tickets.some((t) => t.state !== 'served')), lines = Object.entries(n).filter(([, q]) => q).map(([id, qty]) => ({ id, qty })), sum = live.reduce((t, l) => t + (n[l.id] ?? 0) * l.price, 0), all = live.every((l) => n[l.id] === l.qty), held = kind === 'cancel' && all ? o.paid - o.refunded : 0;
  const run = async () => {
    if (kind === 'split') { const r = await post(`orders/${o.id}/split`, { id: uid(), lines }); putOrder(r.order); toast(`Order ${r.order.no} is the new bill`); done(r.order); return; }
    const r = await withApproval(o.paid > o.refunded || whole ? 'refund' : 'cancel', (approval) => post(`orders/${o.id}/cancel`, { lines, reason, quiet: !tell, prints: stationsHere(), approval, ...(held > 0 ? { give_back: { id: uid(), method } } : {}) }));
    if (r) { putOrder(r.order); void printAll(r.jobs, null, held > 0 && method === 'cash'); toast(all ? `Order ${o.no} is cancelled${held > 0 ? `. Give back ${rs(held)}` : ''}` : 'Taken off the order'); done(r.order); }
  };
  if (till) return till;
  return <Sheet title={whole ? `Cancel bill ${o.number}` : kind === 'split' ? 'Which dishes go on a new bill?' : 'Which dishes are cancelled?'} onClose={close} foot={<Act className={'grow ' + (kind === 'split' ? 'main-btn' : 'danger-fill')} disabled={!(lines.length || whole) || (kind === 'split' ? all : !reason.trim())} run={() => guard(run)}>{kind === 'split' ? `New bill for ${rs(sum)}` : held > 0 ? `Cancel it and give back ${rs(held)}` : all ? 'Cancel the whole order' : 'Cancel these'}</Act>}>
    <div className="card flush list">{live.map((l) => <div key={l.id}><div className="grow"><span className="b">{l.name}</span>{l.portion && `, ${l.portion}`}<div className="soft small">{l.qty} on the bill, {rs(l.price)} each</div></div>{whole ? <b>{rs(l.price * l.qty)}</b> : <Step n={n[l.id] ?? 0} min={0} max={l.qty} set={(q) => set({ ...n, [l.id]: q })} />}</div>)}</div>
    {kind === 'cancel' && <>{!whole && <button className="btn sm" onClick={() => set(every())}>Choose everything</button>}{held > 0 && <Ways value={method} set={setMethod} />}<Switch label="Tell the kitchen to stop" about={tell ? 'A cancel ticket goes to the kitchen' : 'The dishes were already made'} on={tell} set={setTell} /><Why value={reason} set={setReason} /></>}
  </Sheet>;
}
