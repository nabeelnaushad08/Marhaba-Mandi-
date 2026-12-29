// Finished bills: find one, print it again, send it, put it right, cancel it or give money back.
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageCircle, Pencil, Printer, RotateCcw, Search, Undo2, UserRound, Wallet, X } from 'lucide-react';
import { TYPES, addDays, dayOf, rs, showPhone } from '../../shared/calc';
import type { Order } from '../../shared/types';
import { get, post, uid } from '../api';
import { can, oops, use, useStart } from '../store';
import { clock, dayText, receipt } from '../print/docs';
import { openDrawer, printReceipt } from '../print/printers';
import { Act, Empty, Money, Sheet, withApproval } from '../ui';
import { Paper } from './Paper';
import { FixPayment, Reopen, Story, Ways, Why } from './Correct';
import { OrderSheet, PickLines } from './Floor';
import { billText, useTill, waLink } from './Pay';
import { Guest } from './Sell';

export default function Bills() {
  const s = useStart(), outbox = use((x) => x.outbox), today = dayOf(Date.now(), s.settings.sales.start_hour), [day, setDay] = useState(today), [q, setQ] = useState(''), [list, set] = useState<any[] | null>(null), [open, show] = useState<string | null>(() => new URLSearchParams(location.search).get('open')), [kind, setKind] = useState<'all' | 'open' | 'changed' | 'cancelled'>('all'), [tick, again] = useState(0);
  useEffect(() => { let on = true; const t = setTimeout(() => get(q.trim() ? `bills?q=${encodeURIComponent(q.trim())}` : `bills?day=${day}`).then((l) => on && set(l), oops), q ? 300 : 0); return () => { on = false; clearTimeout(t); }; }, [day, q, tick]);
  useEffect(() => { const f = () => again((n) => n + 1); window.addEventListener('till', f); return () => window.removeEventListener('till', f); }, []);
  useEffect(() => { if (location.search) history.replaceState(null, '', location.pathname); }, []);
  const shown = list?.filter((b) => kind === 'all' || (kind === 'open' ? b.status === 'open' : kind === 'cancelled' ? b.status === 'cancelled' : b.fixed || b.let_go)) ?? [];
  const paid = list?.filter((b) => b.status === 'paid') ?? [];
  return <div className="page"><div className="inner">
    <div className="head"><h1 className="grow">Bills</h1>{!q && <div className="row gap6"><button className="btn icon" aria-label="Day before" onClick={() => setDay(addDays(day, -1))}><ChevronLeft size={20} /></button><input className="input" type="date" aria-label="Day" style={{ width: 165 }} value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} /><button className="btn icon" aria-label="Day after" disabled={day >= today} onClick={() => setDay(addDays(day, 1))}><ChevronRight size={20} /></button></div>}</div>
    <div className="search"><Search size={20} /><input className="input" type="search" aria-label="Search bills" placeholder="Bill number, name or phone, on any day" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {!!outbox.length && <div className="card col"><h2>Waiting for internet</h2>{outbox.map((w) => <div key={w.order.id} className="row"><b>{w.order.no}</b><span className="grow">{rs(w.order.total)}{w.error && <span style={{ color: 'var(--red)' }}>, {w.error}</span>}</span><Act className="sm" run={() => printReceipt(w.order, true)}><Printer size={16} />Print</Act></div>)}</div>}
    {!q && list && <p className="soft">{dayText(day)}: {paid.length} paid {paid.length === 1 ? 'bill' : 'bills'}, {rs(paid.reduce((n, b) => n + b.paid - b.refunded, 0))} in all</p>}
    {!!list?.length && <div className="chips">{([['all', 'All'], ['open', 'Not paid'], ['changed', 'Corrected'], ['cancelled', 'Cancelled']] as const).map(([k, l]) => <button key={k} className={'chip' + (k === kind ? ' on' : '')} aria-pressed={k === kind} onClick={() => setKind(k)}>{l}</button>)}</div>}
    {list && <div className="card flush list">{shown.map((b) => <button key={b.id} onClick={() => show(b.id)}><span className="no" style={{ minWidth: 52, fontSize: 20 }}>{b.no}</span><div className="grow"><div className="b cut">{b.customer_name || b.table_name || (b.via ? `${b.via} order` : TYPES[b.type as Order['type']])}</div><div className="soft small">{b.number}, {q ? `${dayText(b.day)}, ` : ''}{clock(b.opened_at)}</div></div>{b.status === 'open' ? <span className="tag amber">{b.fixed ? 'Being corrected' : 'Not paid'}</span> : b.status === 'cancelled' ? <span className="tag red">Cancelled</span> : b.let_go ? <span className="tag red hide-s">{rs(b.let_go)} given back</span> : b.fixed ? <span className="tag amber hide-s">Corrected</span> : null}<b>{rs(b.total)}</b></button>)}{!shown.length && <Empty title={q || list.length ? 'No bill found' : 'No bills on this day'} />}</div>}
    {open && <BillSheet id={open} close={() => show(null)} changed={() => again(tick + 1)} />}
  </div></div>;
}
export function BillSheet({ id, close, changed }: { id: string; close: () => void; changed?: () => void }) {
  const s = useStart(), [at, goTo] = useState(id), [got, set] = useState<Order | null>(null), [paying, setPaying] = useState<Order | null>(null), [box, open] = useState<'back' | 'reopen' | 'fix' | 'cancel' | 'guest' | null>(null), live = s.orders.find((x) => x.id === at), o = live && (!got || got.id !== at || live.rev >= got.rev) ? live : got?.id === at ? got : null;
  useEffect(() => { get(`orders/${at}`).then((r) => set(r.order), (e) => { oops(e); close(); }); }, [at]);
  if (!o) return null;
  const shut = () => open(null), now = (r: Order) => { set(r); shut(); changed?.(); }, leave = () => { changed?.(); close(); }, held = o.paid - o.refunded;
  if (o.status === 'open' || paying) return <OrderSheet o={paying ?? o} close={leave} show={(x) => { setPaying(null); goTo(x); }} paying={setPaying} />;
  if (box === 'back') return <GiveBack o={o} close={shut} done={now} />;
  if (box === 'reopen') return <Reopen o={o} close={shut} done={now} />;
  if (box === 'fix') return <FixPayment o={o} close={shut} done={now} />;
  if (box === 'cancel') return <PickLines o={o} kind="cancel" whole close={shut} done={now} />;
  if (box === 'guest') return <Guest type={o.type} value={{ name: o.customer_name, phone: o.customer_phone ? showPhone(o.customer_phone) : '', address: o.address, offers_ok: false, delivery_fee: o.delivery_fee }} fixedFee close={shut} save={(x) => void post(`orders/${o.id}/edit`, { customer: { name: x.name, phone: x.phone, address: x.address, ...(x.offers_ok ? { offers_ok: true } : {}) } }).then((r) => now(r.order), oops)} />;
  return <Sheet title={`Bill ${o.number}`} onClose={close} foot={can('pay') ? <><Act className="main-btn grow" run={async () => { await post(`orders/${o.id}/print`, { here: true }); await printReceipt(o, o.status === 'paid'); }}><Printer size={19} />Print again</Act>{o.customer_phone && o.status === 'paid' && <a className="btn" style={{ color: 'inherit', textDecoration: 'none' }} href={waLink(o.customer_phone, billText(o))} target="_blank" rel="noreferrer"><MessageCircle size={19} />WhatsApp</a>}</> : undefined}>
    {o.status === 'cancelled' && <p className="tag red" style={{ whiteSpace: 'normal' }}>Cancelled by {o.closed_by}: {o.cancel_reason}</p>}{o.customer_phone && <p className="soft">{o.customer_name} {showPhone(o.customer_phone)}</p>}
    {can('pay') && <div className="chips">{o.status === 'cancelled' ? <button className="btn sm" onClick={() => open('reopen')}><Undo2 size={17} />Bring this order back</button> : <>
      <button className="btn sm" onClick={() => open('reopen')}><Pencil size={17} />Correct this bill</button><button className="btn sm" onClick={() => open('fix')}><Wallet size={17} />Change how it was paid</button>{held > 0 && <button className="btn sm" onClick={() => open('back')}><RotateCcw size={17} />Give money back</button>}<button className="btn sm" onClick={() => open('guest')}><UserRound size={17} />Customer</button><button className="btn sm danger" onClick={() => open('cancel')}><X size={17} />Cancel this bill</button></>}</div>}
    <div style={{ maxWidth: 360, margin: '0 auto', width: '100%' }}><Paper ops={receipt(o, s.settings)} /></div>
    <Story o={o} />
  </Sheet>;
}
/** Some money back because something was not right. The bill itself stays as it is. */
function GiveBack({ o, close, done }: { o: Order; close: () => void; done: (o: Order) => void }) {
  const most = o.paid - o.refunded, [amount, setAmount] = useState<number | null>(most), [method, setMethod] = useState(o.payments.find((p) => p.amount > 0)?.method ?? 'cash'), [reason, setReason] = useState(''), [till, guard] = useTill();
  if (till) return till;
  return <Sheet title={`Give money back on ${o.number}`} onClose={close} foot={<Act className="danger-fill grow" disabled={!amount || amount > most || !reason.trim()} run={() => guard(async () => { const r = await withApproval('refund', (approval) => post(`orders/${o.id}/refund`, { id: uid(), amount, method, reason, approval })); if (r) { done(r.order); await printReceipt(r.order, true); if (method === 'cash') await openDrawer().catch(() => {}); } })}>Give back {amount ? rs(amount) : ''}</Act>}>
    <p className="soft">The bill keeps its dishes. To take a dish off, use Correct this bill.</p><Money label={`Amount (at most ${rs(most)})`} cents={amount} set={setAmount} /><Ways value={method} set={setMethod} /><Why value={reason} set={setReason} /></Sheet>;
}
