// The kitchen screen: large tickets, oldest first, one button on each.
import { useState } from 'react';
import { ChefHat, Undo2 } from 'lucide-react';
import type { Order, Ticket } from '../../shared/types';
import { post } from '../api';
import { can, putOrder, toast, useStart } from '../store';
import { place } from '../print/docs';
import { Act, Empty, Pic, Seg, Sheet, Switch, mins, useNow } from '../ui';

export default function Kitchen() {
  const s = useStart(), at = useNow(5000), [station, setStation] = useState(localStorage.getItem('station') ?? 'all'), [sold, showSold] = useState(false), [last, setLast] = useState<{ id: string; no: string; was: Ticket['state'] } | null>(null);
  const all = s.orders.filter((o) => o.status !== 'cancelled').flatMap((o) => o.tickets.map((t) => ({ o, t, lines: o.lines.filter((l) => l.ticket_id === t.id) }))).filter((x) => x.lines.some((l) => !l.cancelled) && (station === 'all' || x.t.station === station)).sort((a, b) => a.t.at - b.t.at);
  const cook = all.filter((x) => x.t.state === 'new' || x.t.state === 'cooking'), ready = all.filter((x) => x.t.state === 'ready');
  const move = async (o: Order, t: Ticket, state: Ticket['state']) => { putOrder((await post(`tickets/${t.id}`, { state })).order); setLast({ id: t.id, no: o.no, was: t.state }); };
  return <div className="kitchen">
    <div className="head"><h1 className="grow">{cook.length ? `${cook.length} to cook` : 'Kitchen'}</h1>
      {last && <Act className="sm" run={async () => { putOrder((await post(`tickets/${last.id}`, { state: last.was })).order); toast(`Order ${last.no} is back`); setLast(null); }}><Undo2 size={17} />Undo order {last.no}</Act>}
      {can('soldout') && <button className="btn sm" onClick={() => showSold(true)}>Sold out list</button>}
      {s.settings.kitchen.stations.length > 1 && <Seg value={station} set={(v) => { localStorage.setItem('station', v); setStation(v); }} list={[['all', 'All'], ...s.settings.kitchen.stations.map((k) => [k.id, k.name] as [string, string])]} />}</div>
    <div className="tickets">
      {cook.map(({ o, t, lines }) => { const late = at - t.at > s.settings.kitchen.late_minutes * 60e3; return <article key={t.id} className={'ticket ' + (late ? 'late' : t.state)}>
        <header><span className="no">{o.no}</span><div className="grow"><div className="b">{place(o)}</div>{t.seq > 1 && <div className="small">Added to the order</div>}</div><span className="b">{mins(at - t.at)}</span></header>
        <div className="lines">{lines.map((l) => <div key={l.id} className={l.cancelled ? 'gone' : ''}><b>{l.qty} x {l.name}</b>{l.portion && <> <span>{l.portion}</span></>}{l.name2 && <div className="soft" style={{ fontSize: 16 }}>{l.name2}</div>}{l.extras.map((e) => <div key={e.id} style={{ fontSize: 16 }}>+ {e.name}</div>)}{l.note && !l.cancelled && <div className="note">{l.note}</div>}</div>)}{o.note && <div><div className="note">{o.note}</div></div>}</div>
        <footer>{t.state === 'new' && <Act className="lg grow" run={() => move(o, t, 'cooking')}><ChefHat size={21} />Start</Act>}<Act className="lg go grow" run={() => move(o, t, 'ready')}>Ready</Act></footer></article>; })}
      {!cook.length && <div style={{ gridColumn: '1/-1' }}><Empty title="Nothing to cook right now"><span style={{ color: '#d9d2e2' }}>New orders show here by themselves, with a sound.</span></Empty></div>}
    </div>
    {!!ready.length && <div className="row wrap" style={{ padding: '10px 18px 14px', background: '#34293f' }}><span className="b">Waiting to be taken out</span>{ready.map(({ o, t }) => <button key={t.id} className="chip" style={{ color: 'var(--green)' }} title="Press when it left the kitchen" onClick={() => void move(o, t, 'served')}>{o.no}, {place(o)}, {mins(at - (t.ready_at ?? at))}</button>)}</div>}
    {sold && <SoldOut close={() => showSold(false)} />}
  </div>;
}
export function SoldOut({ close }: { close: () => void }) {
  const s = useStart(), [q, set] = useState(''), list = s.items.filter((i) => i.name.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.available - b.available);
  return <Sheet title="What is sold out?" onClose={close}><input className="input" placeholder="Search dishes" aria-label="Search dishes" value={q} onChange={(e) => set(e.target.value)} /><div className="col">{list.map((i) => <div key={i.id} className="row"><Pic src={i.picture} name={i.name} small /><div className="grow"><Switch label={i.name} about={i.available ? (i.left !== null ? `${i.left} left` : 'On sale') : 'Sold out'} on={!!i.available} set={(v) => void post(`items/${i.id}/stock`, { available: v, left: v ? null : i.left }).catch((e) => toast(e.message, true))} /></div></div>)}</div></Sheet>;
}
