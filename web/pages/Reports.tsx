// The owner's figures and the money spent.
import { useEffect, useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import { TYPES, type OrderType, addDays, dayOf, rs } from '../../shared/calc';
import { del, get, post, uid } from '../api';
import { can, now, oops, toast, useStart } from '../store';
import { dayText } from '../print/docs';
import { Act, Empty, Money, Sheet, Switch, Text } from '../ui';

type Span = 'today' | 'yesterday' | 'week' | 'month' | 'year' | 'own';
const range = (k: Span, t: string): [string, string] => k === 'yesterday' ? [addDays(t, -1), addDays(t, -1)] : k === 'week' ? [addDays(t, -6), t] : k === 'month' ? [t.slice(0, 8) + '01', t] : k === 'year' ? [t.slice(0, 5) + '01-01', t] : [t, t];
export default function Reports() {
  const s = useStart(), today = dayOf(Date.now(), s.settings.sales.start_hour), [k, setK] = useState<Span>('today'), [own, setOwn] = useState<[string, string]>([addDays(today, -30), today]), [r, set] = useState<any>(null), [tick, again] = useState(0), [adding, add] = useState(false), [from, to] = k === 'own' ? own : range(k, today);
  useEffect(() => { let on = true; get(`report?from=${from}&to=${to}`).then((x) => on && set(x), oops); return () => { on = false; }; }, [from, to, tick]);
  useEffect(() => { let t: any; const f = () => { clearTimeout(t); t = setTimeout(() => again((n) => n + 1), 1500); }; window.addEventListener('till', f); return () => { window.removeEventListener('till', f); clearTimeout(t); }; }, []);
  const sum = (key: string) => (r?.days ?? []).reduce((n: number, d: any) => n + (d[key] ?? 0), 0), sales = sum('sales'), bills = sum('bills'), spent = (r?.expenses ?? []).reduce((n: number, e: any) => n + e.amount, 0), before = r?.before.sales ?? 0, change = before ? Math.round(((sales - before) / before) * 100) : null, one = from === to, name = (m: string) => s.settings.sales.methods.find((x) => x.id === m)?.name ?? m;
  return <div className="page"><div className="inner">
    <div className="head"><h1 className="grow">Sales and reports</h1>{r && <button className="btn" onClick={() => download(r)}><Download size={18} />Download for Excel</button>}</div>
    <div className="chips">{([['today', 'Today'], ['yesterday', 'Yesterday'], ['week', '7 days'], ['month', 'This month'], ['year', 'This year'], ['own', 'Choose days']] as [Span, string][]).map(([x, l]) => <button key={x} className={'chip' + (x === k ? ' on' : '')} aria-pressed={x === k} onClick={() => setK(x)}>{l}</button>)}{k === 'own' && <><input className="input" style={{ width: 165, minHeight: 40 }} type="date" aria-label="First day" value={own[0]} max={own[1]} onChange={(e) => e.target.value && setOwn([e.target.value, own[1]])} /><input className="input" style={{ width: 165, minHeight: 40 }} type="date" aria-label="Last day" value={own[1]} min={own[0]} onChange={(e) => e.target.value && setOwn([own[0], e.target.value])} /></>}</div>
    {r && <><div className="figures">
      <div className="figure first"><span className="soft">Sales</span><b>{rs(sales)}</b><span className="soft small">{change === null ? 'Nothing to compare with yet' : change === 0 ? 'The same as the time before' : `${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than the ${one ? 'day' : 'same time'} before`}</span></div>
      <div className="figure"><span className="soft">Bills</span><b>{bills}</b>{!!sum('guests') && <span className="soft small">{sum('guests')} guests</span>}</div><div className="figure"><span className="soft">Average bill</span><b>{rs(bills ? Math.round(sales / bills / 100) * 100 : 0)}</b></div>
      <div className="figure"><span className="soft">Left after expenses</span><b style={{ color: sales - spent < 0 ? 'var(--red)' : undefined }}>{rs(sales - spent)}</b><span className="soft small">{rs(spent)} spent</span></div></div>
      {!bills ? <div className="card"><Empty title="No sales in this time">Paid bills show here by themselves.</Empty></div> : <>
      <section className="card col"><h2>{one ? 'Busy hours' : 'Sales each day'}</h2>{one ? <Columns data={hours(r.hours, s.settings.sales.start_hour)} /> : <Columns data={days(r)} />}</section>
      <div className="sides"><section className="card col"><h2>What sold best</h2><Bars data={r.items.slice(0, 10).map((i: any) => ({ name: i.name + (i.portion ? `, ${i.portion}` : ''), value: i.sales, note: `${i.qty} sold` }))} /></section>
        <div className="col gap20"><section className="card col"><h2>How people paid</h2><Bars data={r.methods.map((m: any) => ({ name: name(m.method), value: m.amount }))} /></section><section className="card col"><h2>Kind of order</h2><Bars data={r.types.map((t: any) => ({ name: TYPES[t.type as OrderType], value: t.sales, note: `${t.bills} bills` }))} />{(r.via ?? []).map((v: any) => <p className="soft" key={v.name}>{v.name}: {v.bills} {v.bills === 1 ? 'bill' : 'bills'}, {rs(v.sales)}, of that {rs(v.fees)} for delivery</p>)}{!!r.web.bills && <p className="soft">{r.web.bills} of these {r.web.bills === 1 ? 'bill was' : 'bills were'} ordered online: {rs(r.web.sales)}</p>}</section></div>
        <section className="card col"><h2>By category</h2><Bars data={Object.values(r.items.reduce((m: any, i: any) => { const c = s.categories.find((x) => x.id === i.category_id)?.name ?? (i.category_id === 'own' ? 'Not on the menu' : 'Removed category'); (m[c] ??= { name: c, value: 0 }).value += i.sales; return m; }, {})).sort((a: any, b: any) => b.value - a.value) as any} /></section>
        <section className="card col"><h2>By staff</h2><Bars data={r.staff.map((t: any) => ({ name: t.name, value: t.sales, note: `${t.bills} bills` }))} /></section>
        <section className="card col"><h2>Worth knowing</h2><Rows rows={[['Bills corrected', String(r.changed.corrected)], ['Orders cancelled', String(r.changed.cancelled)], ['Discounts given', sum('discounts')], ...r.offers.map((o: any) => [`${o.name}, ${o.n} times`, o.amount]), ['Service charges', sum('service')], ['Tax', sum('tax')], ['Money given back', sum('refunded')], ['Dishes cancelled after ordering', r.cancelled.reduce((n: number, c: any) => n + c.amount, 0)], ...(r.cost.cost ? [[r.cost.missing ? 'Cost of the food, where known' : 'Cost of the food', r.cost.cost]] : [])] as [string, number | string][]} /></section>
      </div></>}
      </>}
    <Expenses from={from} to={to} tick={tick} add={() => add(true)} changed={() => again(tick + 1)} />
    {adding && <AddExpense close={() => { add(false); again(tick + 1); }} />}
  </div></div>;
}
const hours = (h: any[], start: number) => { const seen = h.map((x) => (x.hour - start + 24) % 24), a = Math.min(...seen, 7), b = Math.max(...seen, 18); return Array.from({ length: b - a + 1 }, (_, i) => { const hour = (i + a + start) % 24, x = h.find((y) => y.hour === hour); return { label: `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`, value: x?.sales ?? 0, note: `${x?.bills ?? 0} bills` }; }); };
function days(r: any) {
  const n = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 864e5) + 1, by = new Map<string, any>(r.days.map((d: any) => [d.day, d]));
  if (n <= 62) return Array.from({ length: n }, (_, i) => { const d = addDays(r.from, i), x = by.get(d); return { label: dayText(d).replace(/ \d{4}$/, ''), value: x?.sales ?? 0, note: `${x?.bills ?? 0} bills` }; });
  const m = new Map<string, { label: string; value: number; n: number }>();
  for (let d = r.from; d <= r.to; d = addDays(d, 1)) { const key = d.slice(0, 7), x = m.get(key) ?? { label: dayText(d).split(' ')[1], value: 0, n: 0 }; x.value += by.get(d)?.sales ?? 0; x.n += by.get(d)?.bills ?? 0; m.set(key, x); }
  return [...m.values()].map((x) => ({ ...x, note: `${x.n} bills` }));
}
/** One series in one colour. The value of a column shows on touch, on hover and with the Tab key, and the best one is named. */
function Columns({ data }: { data: { label: string; value: number; note: string }[] }) {
  const top = Math.max(...data.map((d) => d.value), 1), best = data.findIndex((d) => d.value === top), [on, set] = useState<number | null>(null), x = data[on ?? Math.max(0, best)];
  return <div><p aria-live="polite" style={{ marginBottom: 10 }}><b>{rs(x?.value ?? 0)}</b> <span className="soft">{x?.label}, {x?.note}{on === null && best >= 0 ? ', the best' : ''}</span></p><div className="columns" onMouseLeave={() => set(null)}>{data.map((d, i) => <button key={i} aria-label={`${d.label}: ${rs(d.value)}, ${d.note}`} onMouseEnter={() => set(i)} onFocus={() => set(i)} onClick={() => set(i)}><i style={{ height: `${(d.value / top) * 100}%`, opacity: on === null || on === i ? 1 : 0.55 }} /></button>)}</div><div className="axis"><span>{data[0]?.label}</span>{data.length > 4 && <span>{data[Math.floor(data.length / 2)].label}</span>}<span>{data.at(-1)?.label}</span></div></div>;
}
function Bars({ data }: { data: { name: string; value: number; note?: string }[] }) {
  const top = Math.max(...data.map((d) => d.value), 1);
  return <div className="bars">{data.map((d) => <div className="bar" key={d.name}><span className="cut" title={d.name}>{d.name}</span><i style={{ width: `${(Math.max(0, d.value) / top) * 100}%` }} /><span className="right"><b>{rs(d.value)}</b>{d.note && <span className="soft small">, {d.note}</span>}</span></div>)}</div>;
}
const Rows = ({ rows }: { rows: [string, number | string][] }) => <div className="col gap6">{rows.map(([l, v]) => <div className="sum" key={l}><span>{l}</span><b>{typeof v === 'number' ? rs(v) : v}</b></div>)}</div>;
function download(r: any) {
  const m = (n: number) => (n / 100).toFixed(2), name = (id: string) => now().start!.settings.sales.methods.find((x) => x.id === id)?.name ?? id;
  // A name that starts like a formula must stay text in Excel.
  const cell = (v: unknown) => { const t = String(v ?? ''); return `"${(/^[=+@\t]|^-(?!\d)/.test(t) ? "'" + t : t).replaceAll('"', '""')}"`; };
  const rows: unknown[][] = [['Day', 'Bills', 'Sales', 'Discounts', 'Service charge', 'Tax', 'Given back', 'Guests'], ...r.days.map((d: any) => [d.day, d.bills, m(d.sales), m(d.discounts), m(d.service), m(d.tax), m(d.refunded), d.guests]), [], ['Dish', 'Portion', 'Sold', 'Sales'], ...r.items.map((i: any) => [i.name, i.portion, i.qty, m(i.sales)]), [], ['Paid with', 'Amount'], ...r.methods.map((x: any) => [name(x.method), m(x.amount)]), [], ['Spent on', 'Amount'], ...r.expenses.map((x: any) => [x.kind, m(x.amount)])];
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map((x) => x.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })); a.download = `Marhaba sales ${r.from} to ${r.to}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const KINDS = ['Meat and chicken', 'Rice and dry food', 'Vegetables', 'Drinks', 'Gas and charcoal', 'Packing', 'Salary', 'Rent', 'Electricity and water', 'Repairs', 'Other'];
export function Expenses({ from, to, tick, add, changed }: { from: string; to: string; tick: number; add: () => void; changed: () => void }) {
  const [list, set] = useState<any[]>([]);
  useEffect(() => { get(`expenses?from=${from}&to=${to}`).then(set, oops); }, [from, to, tick]);
  return <section className="col"><div className="head"><h2 className="grow">Expenses</h2><button className="btn" onClick={add}><Plus size={18} />Add an expense</button></div><div className="card flush list">{list.map((e) => <div key={e.id}><div className="grow"><div className="b">{e.kind}</div><div className="soft small">{[dayText(e.day), e.about, e.move_id && 'from the drawer', e.by_name].filter(Boolean).join(', ')}</div></div><b>{rs(e.amount)}</b>{can('reports') && <Act className="icon sm plain" aria-label={`Remove ${e.kind}`} run={async () => { await del(`expenses/${e.id}`); toast('Expense removed'); changed(); }}><Trash2 size={17} /></Act>}</div>)}{!list.length && <Empty title="No expenses in this time" />}</div></section>;
}
export function AddExpense({ close }: { close: () => void }) {
  const s = useStart(), [kind, setKind] = useState(''), [about, setAbout] = useState(''), [v, set] = useState<number | null>(null), [till, setTill] = useState(!!s.shift), [day, setDay] = useState(dayOf(Date.now(), s.settings.sales.start_hour));
  return <Sheet title="Add an expense" onClose={close} foot={<Act className="main-btn grow" disabled={!v || !kind} run={async () => { await post('expenses', { id: uid(), kind, about, amount: v, from_till: till, ...(till ? {} : { day }) }); toast('Expense saved'); close(); }}>Save {v ? rs(v) : ''}</Act>}>
    <Money label="Amount (Rs)" cents={v} set={set} autoFocus /><div className="col gap6"><h3>What for</h3><div className="chips">{KINDS.map((k) => <button type="button" key={k} className={'chip' + (k === kind ? ' on' : '')} onClick={() => setKind(k)}>{k}</button>)}</div></div><Text label="Details" value={about} set={setAbout} placeholder="10 kg mutton from the market" maxLength={150} />
    {s.shift && <Switch label="Paid from the cash drawer" about="Takes it off the cash that should be there" on={till} set={setTill} />}{!till && <Text label="Day" type="date" value={day} set={setDay} />}</Sheet>;
}
export function ExpensesPage() {
  const s = useStart(), t = dayOf(Date.now(), s.settings.sales.start_hour), [tick, again] = useState(0), [adding, add] = useState(false);
  return <div className="page"><div className="inner" style={{ maxWidth: 860 }}><Expenses from={addDays(t, -30)} to={t} tick={tick} add={() => add(true)} changed={() => again(tick + 1)} />{adding && <AddExpense close={() => { add(false); again(tick + 1); }} />}</div></div>;
}
