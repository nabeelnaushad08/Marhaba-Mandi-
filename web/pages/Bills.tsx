// Finished bills: find one, print it again, send it, or give money back.
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageCircle, Printer, RotateCcw, Search } from 'lucide-react';
import { TYPES, addDays, dayOf, rs, showPhone } from '../../shared/calc';
import type { Order } from '../../shared/types';
import { get, post, uid } from '../api';
import { can, oops, use, useStart } from '../store';
import { clock, dayText, receipt } from '../print/docs';
import { printReceipt } from '../print/printers';
import { Act, Empty, Money, Sheet, withApproval } from '../ui';
import { Paper } from './Paper';
import { billText, waLink } from './Pay';

export default function Bills() {
  const s = useStart(), outbox = use((x) => x.outbox), today = dayOf(Date.now(), s.settings.sales.start_hour), [day, setDay] = useState(today), [q, setQ] = useState(''), [list, set] = useState<any[] | null>(null), [open, show] = useState<string | null>(null), [tick, again] = useState(0);
  useEffect(() => { let on = true; const t = setTimeout(() => get(q.trim() ? `bills?q=${encodeURIComponent(q.trim())}` : `bills?day=${day}`).then((l) => on && set(l), oops), q ? 300 : 0); return () => { on = false; clearTimeout(t); }; }, [day, q, tick]);
  useEffect(() => { const f = () => again((n) => n + 1); window.addEventListener('till', f); return () => window.removeEventListener('till', f); }, []);
  const paid = list?.filter((b) => b.status === 'paid') ?? [];
  return <div className="page"><div className="inner">
    <div className="head"><h1 className="grow">Bills</h1>{!q && <div className="row gap6"><button className="btn icon" aria-label="Day before" onClick={() => setDay(addDays(day, -1))}><ChevronLeft size={20} /></button><input className="input" type="date" aria-label="Day" style={{ width: 165 }} value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} /><button className="btn icon" aria-label="Day after" disabled={day >= today} onClick={() => setDay(addDays(day, 1))}><ChevronRight size={20} /></button></div>}</div>
    <div className="search"><Search size={20} /><input className="input" type="search" aria-label="Search bills" placeholder="Bill number, name or phone, on any day" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    {!!outbox.length && <div className="card col"><h2>Waiting for internet</h2>{outbox.map((w) => <div key={w.order.id} className="row"><b>{w.order.no}</b><span className="grow">{rs(w.order.total)}{w.error && <span style={{ color: 'var(--red)' }}>, {w.error}</span>}</span><Act className="sm" run={() => printReceipt(w.order, true)}><Printer size={16} />Print</Act></div>)}</div>}
    {!q && list && <p className="soft">{dayText(day)}: {paid.length} paid {paid.length === 1 ? 'bill' : 'bills'}, {rs(paid.reduce((n, b) => n + b.total - b.refunded, 0))} in all</p>}
    {list && <div className="card flush list">{list.map((b) => <button key={b.id} onClick={() => show(b.id)}><span className="no" style={{ minWidth: 52, fontSize: 20 }}>{b.no}</span><div className="grow"><div className="b cut">{b.customer_name || b.table_name || TYPES[b.type as Order['type']]}</div><div className="soft small">{b.number}, {q ? `${dayText(b.day)}, ` : ''}{clock(b.opened_at)}</div></div>{b.status === 'open' ? <span className="tag amber">Not paid</span> : b.status === 'cancelled' ? <span className="tag red">Cancelled</span> : b.refunded ? <span className="tag red hide-s">{rs(b.refunded)} given back</span> : null}<b>{rs(b.total)}</b></button>)}{!list.length && <Empty title={q ? 'No bill found' : 'No bills on this day'} />}</div>}
    {open && <BillSheet id={open} close={() => show(null)} changed={() => again(tick + 1)} />}
  </div></div>;
}
export function BillSheet({ id, close, changed }: { id: string; close: () => void; changed?: () => void }) {
  const s = useStart(), [o, set] = useState<Order | null>(null), [back, giving] = useState(false), [amount, setAmount] = useState<number | null>(null), [method, setMethod] = useState('cash'), [reason, setReason] = useState('');
  useEffect(() => { get(`orders/${id}`).then((r) => { set(r.order); setAmount(r.order.paid - r.order.refunded); }, (e) => { oops(e); close(); }); }, [id]);
  if (!o) return null;
  if (back) return <Sheet title={`Give money back on ${o.number}`} onClose={() => giving(false)} foot={<Act className="danger-fill grow" disabled={!amount || !reason} run={async () => { const r = await withApproval('refund', (approval) => post(`orders/${o.id}/refund`, { id: uid(), amount, method, reason, approval })); if (r) { set(r.order); giving(false); changed?.(); await printReceipt(r.order, true); } }}>Give back {amount ? rs(amount) : ''}</Act>}>
    <Money label={`Amount (at most ${rs(o.paid - o.refunded)})`} cents={amount} set={setAmount} />
    <div className="col"><h3>How?</h3><div className="chips">{s.settings.sales.methods.filter((m) => m.on).map((m) => <button key={m.id} className={'chip' + (m.id === method ? ' on' : '')} onClick={() => setMethod(m.id)}>{m.name}</button>)}</div></div>
    <div className="col"><h3>Why?</h3><div className="chips">{s.settings.sales.reasons.map((r) => <button key={r} className={'chip' + (r === reason ? ' on' : '')} onClick={() => setReason(r)}>{r}</button>)}</div></div></Sheet>;
  return <Sheet title={`Bill ${o.number}`} onClose={close} foot={can('pay') ? <><Act className="main-btn grow" run={async () => { await post(`orders/${o.id}/print`, { here: true }); await printReceipt(o, o.status === 'paid'); }}><Printer size={19} />Print again</Act>{o.customer_phone && o.status === 'paid' && <a className="btn" style={{ color: 'inherit', textDecoration: 'none' }} href={waLink(o.customer_phone, billText(o))} target="_blank" rel="noreferrer"><MessageCircle size={19} />WhatsApp</a>}{o.status === 'paid' && o.paid > o.refunded && <button className="btn danger" onClick={() => giving(true)}><RotateCcw size={18} />Give back</button>}</> : undefined}>
    {o.status === 'cancelled' && <p className="tag red" style={{ whiteSpace: 'normal' }}>Cancelled by {o.closed_by}: {o.cancel_reason}</p>}{o.customer_phone && <p className="soft">{o.customer_name} {showPhone(o.customer_phone)}</p>}
    <div style={{ maxWidth: 360, margin: '0 auto', width: '100%' }}><Paper ops={receipt(o, s.settings)} /></div>
  </Sheet>;
}
