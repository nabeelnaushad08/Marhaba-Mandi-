// Putting a closed bill right: opening it again, changing how it was paid, and seeing what was done to it.
import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { rs } from '../../shared/calc';
import type { Order } from '../../shared/types';
import { get, post, uid } from '../api';
import { putOrder, toast, useStart } from '../store';
import { printAll, stationsHere } from '../print/printers';
import { when } from '../print/docs';
import { Act, Money, Sheet, Switch, Text, withApproval } from '../ui';
import { useTill } from './Pay';

export function Why({ value, set, list: own }: { value: string; set: (v: string) => void; list?: string[] }) {
  const s = useStart(), list = own ?? s.settings.sales.reasons;
  return <div className="col"><h3>Why?</h3><div className="chips">{list.map((r) => <button key={r} className={'chip' + (r === value ? ' on' : '')} aria-pressed={r === value} onClick={() => set(r)}>{r}</button>)}</div><Text aria-label="Another reason" placeholder="Or type another reason" value={list.includes(value) ? '' : value} set={set} maxLength={100} /></div>;
}
export function Ways({ value, set }: { value: string; set: (v: string) => void }) {
  const s = useStart();
  return <div className="col"><h3>How do you give it back?</h3><div className="chips">{s.settings.sales.methods.filter((m) => m.on).map((m) => <button key={m.id} className={'chip' + (m.id === value ? ' on' : '')} aria-pressed={m.id === value} onClick={() => set(m.id)}>{m.name}</button>)}</div></div>;
}

export function Reopen({ o, close, done }: { o: Order; close: () => void; done: (o: Order) => void }) {
  const s = useStart(), gone = o.status === 'cancelled', [why, setWhy] = useState(''), [kitchen, setKitchen] = useState(true);
  return <Sheet title={gone ? `Bring back order ${o.no}` : `Correct bill ${o.number}`} onClose={close} foot={<Act className="main-btn grow" disabled={!why.trim()} run={async () => {
    const r = await withApproval('correct', (approval) => post(`orders/${o.id}/reopen`, { reason: why, kitchen, prints: stationsHere(), approval })); if (!r) return;
    putOrder(r.order); void printAll(r.jobs, null); toast(gone ? `Order ${o.no} is back` : 'The bill is open. Change what you need, then finish it.'); done(r.order);
  }}>{gone ? 'Bring it back' : 'Open the bill'}</Act>}>
    <p className="soft">{gone ? 'The order opens again with the dishes it had when it was cancelled.' : `The bill opens again, and the ${rs(o.paid - o.refunded)} already paid stays on it. Add or take off dishes, change the discount or the kind of order. At the end the system tells you what to collect or give back.`}</p>
    {gone && <Switch label="Send the dishes to the kitchen again" about={s.settings.kitchen.print_tickets ? 'A new kitchen ticket prints' : 'They show on the kitchen screen'} on={kitchen} set={setKitchen} />}
    <Why value={why} set={setWhy} /></Sheet>;
}

export function FixPayment({ o, close, done }: { o: Order; close: () => void; done: (o: Order) => void }) {
  const s = useStart(), [rows, set] = useState(o.payments.map((p) => ({ id: p.id, method: p.method, amount: p.amount as number | null }))), [why, setWhy] = useState(''), [till, guard] = useTill(), methods = s.settings.sales.methods, sum = rows.reduce((n, r) => n + Math.max(0, r.amount ?? 0), 0), off = o.status === 'paid' ? o.paid - sum : 0;
  const ch = (id: string, x: { method?: string; amount?: number | null }) => set(rows.map((r) => (r.id === id ? { ...r, ...x } : r)));
  if (till) return till;
  return <Sheet title={`How bill ${o.number} was paid`} onClose={close} foot={<Act className="main-btn grow" disabled={!why.trim() || !!off || rows.some((r) => !r.amount)} run={() => guard(async () => { const r = await withApproval('correct', (approval) => post(`orders/${o.id}/payments`, { payments: rows, reason: why, approval })); if (r) { putOrder(r.order); toast('The payment is corrected'); done(r.order); } })}>Save</Act>}>
    <div className="col">{rows.map((r) => { const back = (r.amount ?? 0) < 0; return <div className="row" key={r.id}><select className="input grow" aria-label={back ? 'Given back with' : 'Paid with'} value={r.method} onChange={(e) => ch(r.id, { method: e.target.value })}>{methods.filter((m) => m.on || m.id === r.method).map((m) => <option key={m.id} value={m.id}>{back ? `Given back, ${m.name}` : m.name}</option>)}</select>{back ? <b style={{ width: 130, textAlign: 'right' }}>{rs(r.amount!)}</b> : <div style={{ width: 130 }}><Money aria-label="Amount in rupees" cents={r.amount} set={(amount) => ch(r.id, { amount })} /></div>}<button className="btn icon plain" aria-label="Take this payment off" disabled={back || (o.status === 'paid' && rows.filter((x) => (x.amount ?? 0) >= 0).length < 2)} onClick={() => set(rows.filter((x) => x !== r))}><X size={18} /></button></div>; })}
      <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => set([...rows, { id: uid(), method: 'card', amount: off > 0 ? off : null }])}><Plus size={16} />Part of it was paid another way</button></div>
    {!!off && <p role="status" style={{ color: 'var(--red)' }}>{off > 0 ? `${rs(off)} is missing. ` : `${rs(-off)} too much. `}The amounts have to add up to {rs(o.paid)}. If the customer paid something else, use Correct this bill.</p>}
    {o.status === 'open' && <p className="soft">Took a payment by mistake? Take it off here, and the drawer is right again.</p>}
    <Why list={['Pressed the wrong one', 'Customer paid another way', 'Card did not work', 'Never paid']} value={why} set={setWhy} /></Sheet>;
}

/** Who did what to this bill. Loads again whenever the bill changes. */
export function Story({ o }: { o: Order }) {
  const [l, set] = useState<any[]>([]);
  useEffect(() => { get(`orders/${o.id}/history`).then(set, () => {}); }, [o.id, o.rev]);
  if (!l.length) return null;
  return <div className="col"><h3>What happened to this bill</h3><div className="card flush list">{l.map((x, i) => <div key={i}><div className="grow"><div className="b">{x.action}</div><div className="soft small">{x.detail}</div></div><div className="right small"><div>{x.user_name}</div><div className="soft">{when(x.at)}</div></div></div>)}</div></div>;
}
