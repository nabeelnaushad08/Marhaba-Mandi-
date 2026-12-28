// The cash drawer: open it in the morning, count it at night.
import { useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Lock, LockOpen, Printer } from 'lucide-react';
import { rs } from '../../shared/calc';
import { get, post, uid } from '../api';
import { go, oops, refresh, use, useStart } from '../store';
import { openDrawer, printOps } from '../print/printers';
import { clock, tillReport, when } from '../print/docs';
import { Act, Empty, Money, Sheet, Text } from '../ui';
import { OpenTill } from './Pay';

export default function Till() {
  const s = useStart(), [d, set] = useState<any>(null), [box, open] = useState<'open' | 'in' | 'out' | 'close' | null>(null), [old, show] = useState<any>(null);
  const load = () => get('till').then(set, oops);
  useEffect(() => { void load(); window.addEventListener('till', load); return () => window.removeEventListener('till', load); }, []);
  const out = use((x) => x.web?.trips.reduce((k, t) => k + (t.money === 'rider' ? t.cash : 0), 0) ?? 0), n = d?.now, name = (m: string) => s.settings.sales.methods.find((x) => x.id === m)?.name ?? m, shut = () => { open(null); void load(); };
  return <div className="page"><div className="inner" style={{ maxWidth: 860 }}>
    <div className="head"><h1 className="grow">Cash drawer</h1>{n && <><Act run={openDrawer}><LockOpen size={18} />Pop it open</Act><Act run={() => printOps(tillReport(n, s.settings))}><Printer size={18} />Print so far</Act></>}</div>
    {!!out && <div className="strip" style={{ borderRadius: 12 }}>Riders still have {rs(out)} in cash. <button onClick={() => go('/online')}>Take it in</button></div>}
    {d && !n && <div className="card"><Empty title="The drawer is closed">Count the cash in it and open it before the first sale.<button className="btn main-btn lg" onClick={() => open('open')}>Open the drawer</button></Empty></div>}
    {n && <><div className="figures" style={{ gridTemplateColumns: '1.4fr 1fr 1fr' }}><div className="figure first"><span className="soft">Cash that should be there</span><b>{rs(n.expected)}</b><span className="soft small">Opened by {n.opened_by} at {clock(n.opened_at)}</span></div><div className="figure"><span className="soft">At the start</span><b>{rs(n.float)}</b></div><div className="figure"><span className="soft">Cash sales</span><b>{rs(n.cash)}</b></div></div>
      <div className="row wrap"><button className="btn" onClick={() => open('in')}><ArrowDownToLine size={18} />Put cash in</button><button className="btn" onClick={() => open('out')}><ArrowUpFromLine size={18} />Take cash out</button><button className="btn main-btn end" onClick={() => open('close')}><Lock size={18} />Count and close</button></div>
      <div className="sides"><section className="card col"><h2>Money taken</h2>{n.methods.map((m: any) => <div className="row" key={m.method}><span className="grow">{name(m.method)}<span className="soft">, {m.n}</span></span><b>{rs(m.amount)}</b></div>)}{!n.methods.length && <span className="soft">No sales yet</span>}</section><section className="card col"><h2>Cash in and out</h2>{n.moves.map((m: any) => <div className="row" key={m.id}><span className="grow">{m.reason}<span className="soft small" style={{ display: 'block' }}>{m.by_name}, {clock(m.at)}</span></span><b>{rs(m.amount)}</b></div>)}{!n.moves.length && <span className="soft">Nothing yet</span>}</section></div></>}
    {!!d?.past.length && <section className="col"><h2>Earlier days</h2><div className="card flush list">{d.past.map((p: any) => <button key={p.id} onClick={() => get(`till/${p.id}`).then(show, oops)}><div className="grow"><div className="b">{when(p.closed_at)}</div><div className="soft small">Closed by {p.closed_by}</div></div>{p.counted === p.expected ? <span className="tag green">Correct</span> : <span className={'tag ' + (p.counted < p.expected ? 'red' : 'amber')}>{rs(Math.abs(p.counted - p.expected))} {p.counted < p.expected ? 'short' : 'over'}</span>}<b>{rs(p.counted)}</b></button>)}</div></section>}
    {box === 'open' && <OpenTill close={shut} />}{(box === 'in' || box === 'out') && <Move out={box === 'out'} close={shut} />}{box === 'close' && n && <Close n={n} close={shut} />}
    {old && <Sheet title={when(old.closed_at)} onClose={() => show(null)} foot={<Act className="main-btn grow" run={() => printOps(tillReport(old, s.settings))}><Printer size={18} />Print</Act>}><Figures d={old} name={name} /></Sheet>}
  </div></div>;
}
const Figures = ({ d, name }: { d: any; name: (m: string) => string }) => <><div className="col gap6">{d.methods.map((m: any) => <div className="sum" key={m.method}><span>{name(m.method)}</span><span>{rs(m.amount)}</span></div>)}</div><div className="col gap6"><div className="sum"><span>Cash at the start</span><span>{rs(d.float)}</span></div><div className="sum"><span>Should be there</span><span>{rs(d.expected)}</span></div><div className="sum"><span>Counted</span><b>{rs(d.counted)}</b></div></div>{d.note && <p className="soft">{d.note}</p>}</>;
function Move({ out, close }: { out: boolean; close: () => void }) {
  const [v, set] = useState<number | null>(null), [why, setWhy] = useState('');
  return <Sheet title={out ? 'Take cash out' : 'Put cash in'} onClose={close} foot={<Act className="main-btn grow" disabled={!v || !why.trim()} run={async () => { await post('till/move', { id: uid(), amount: out ? -v! : v, reason: why }); await openDrawer().catch(() => {}); close(); }}>{out ? 'Take out' : 'Put in'} {v ? rs(v) : ''}</Act>}><Money label="Amount (Rs)" cents={v} set={set} autoFocus /><Text label="What for" value={why} set={setWhy} placeholder={out ? 'To the bank' : 'More change'} maxLength={100} />{out && <p className="soft">For something you bought, use Expenses instead, so it also counts in the reports.</p>}</Sheet>;
}
const NOTES = [5000, 2000, 1000, 500, 100, 50, 20];
function Close({ n, close }: { n: any; close: () => void }) {
  const s = useStart(), [c, set] = useState<Record<number, number>>({}), [coins, setCoins] = useState<number | null>(null), [note, setNote] = useState(''), counted = NOTES.reduce((t, x) => t + x * 100 * (c[x] ?? 0), 0) + (coins ?? 0), diff = counted - n.expected;
  return <Sheet title="Count the drawer" onClose={close} foot={<Act className="main-btn lg grow" disabled={!counted && n.expected > 0} run={async () => { const d = await post('till/close', { id: n.id, counted, note }); await printOps(tillReport(d, s.settings)); await refresh(); close(); }}>Close with {rs(counted)}</Act>}>
    <div className="two">{NOTES.map((x) => <div className="row" key={x}><span className="b" style={{ width: 82, whiteSpace: 'nowrap' }}>{rs(x * 100)}</span><input className="input" inputMode="numeric" aria-label={`How many ${x} rupee notes`} placeholder="How many" value={c[x] || ''} onChange={(e) => set({ ...c, [x]: Math.min(9999, Number(e.target.value.replace(/\D/g, ''))) })} /></div>)}<div className="row"><span className="b" style={{ width: 82, whiteSpace: 'nowrap' }}>Coins</span><Money cents={coins} set={setCoins} aria-label="Coins in rupees" placeholder="Rupees" /></div></div>
    <div className={'change' + (diff < 0 ? ' short' : '')}><span className="b">{diff === 0 ? 'Correct' : diff < 0 ? 'Short by' : 'Over by'}</span><b style={{ fontSize: 26 }}>{diff ? rs(Math.abs(diff)) : rs(counted)}</b></div><p className="soft">There should be {rs(n.expected)} in the drawer.</p>
    <Text label="Note" value={note} set={setNote} placeholder="If something is not right, say why" maxLength={300} />
  </Sheet>;
}
