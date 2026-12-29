// The selling screen: dishes with pictures on the left, the bill on the right.
import { useMemo, useState } from 'react';
import { Armchair, Bike, MapPin, ChevronDown, ChefHat, Pause, Percent, Play, Plus, Search, ShoppingBag, StickyNote, Trash2, UserRound, Utensils, X } from 'lucide-react';
import { type Group, type Item, type OrderType, type Totals, TYPES, pct, rs, showPhone } from '../../shared/calc';
import { PAY, type PayWay, distance, feeFor } from '../../shared/online';
import { PinSheet } from '../Map';
import type { Order } from '../../shared/types';
import { Refused, get, post } from '../api';
import { type Draft, type DraftPick, addPick, can, draftNow, fresh, go, heldNow, hold, orderBody, pickKey, putOrder, reckon, refresh, setDraft, takeBack, toast, use, useDraft, useStart } from '../store';
import { printAll, stationsHere } from '../print/printers';
import { Act, Empty, Money, Pic, Seg, Sheet, Step, Switch, Text, withApproval } from '../ui';
import { Pay } from './Pay';

const lowest = (i: Item) => Math.min(...i.portions.map((p) => p.price));
export default function Sell() {
  const s = useStart(), d = useDraft(), [cat, setCat] = useState('all'), [q, setQ] = useState(''), [open, setOpen] = useState<{ item: Item; pick?: DraftPick } | null>(null), [bill, showBill] = useState(false), [own, setOwn] = useState<{ pick?: DraftPick } | null>(null);
  const inBill = useMemo(() => { const m = new Map<string, number>(); d.picks.forEach((p) => m.set(p.item_id, (m.get(p.item_id) ?? 0) + p.qty)); return m; }, [d.picks]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), cats = s.categories.filter((c) => s.items.some((i) => i.category_id === c.id));
  const list = s.items.filter((i) => words.length ? words.every((w) => `${i.name} ${i.name2} ${i.about}`.toLowerCase().includes(w)) : cat === 'all' || (cat === 'popular' ? i.tags.includes('popular') : i.category_id === cat));
  const order = new Map(s.categories.map((c, i) => [c.id, i])); list.sort((a, b) => (order.get(a.category_id) ?? 99) - (order.get(b.category_id) ?? 99) || a.sort - b.sort);
  const tap = (i: Item) => { const groups = s.groups.filter((g) => i.groups.includes(g.id)); if (i.portions.length === 1 && !groups.length) addPick({ item_id: i.id, portion_id: i.portions[0].id, options: [], qty: 1, note: '' }); else setOpen({ item: i }); };
  const { t } = reckon(d, s), n = d.picks.reduce((x, p) => x + p.qty, 0);
  return <><div className="sell">
    <div className="shelf">
      <div className="shelf-top">
        <div className="row"><div className="search grow"><Search size={20} /><input className="input" type="search" aria-label="Search dishes" placeholder="Search dishes" value={q} onChange={(e) => setQ(e.target.value)} />{q && <button aria-label="Clear search" onClick={() => setQ('')}><X size={18} /></button>}</div>{can('pay') && <button className="btn" aria-label="Not on the menu" onClick={() => setOwn({})}><Plus size={18} /><span className="hide-s">Not on the menu</span></button>}</div>
        <div className="cats" role="group" aria-label="Kinds of dishes">{[['all', 'All'], ...(s.items.some((i) => i.tags.includes('popular')) ? [['popular', 'Popular']] : []), ...cats.map((c) => [c.id, c.name])].map(([k, l]) => <button key={k} className={'chip' + (!q && cat === k ? ' on' : '')} aria-pressed={!q && cat === k} onClick={() => { setCat(k); setQ(''); }}>{l}</button>)}</div>
      </div>
      <div className="dishes">
        {list.map((i) => { const out = !i.available || i.left === 0, many = i.portions.length > 1; return <button key={i.id} className={'dish' + (out ? ' off' : '')} disabled={out} onClick={() => tap(i)}>
          <Pic src={i.picture} name={i.name} />{out ? <span className="badge tag red">Sold out</span> : i.left !== null && i.left <= 10 && <span className="badge tag amber">{i.left} left</span>}{!!inBill.get(i.id) && <span className="in">{inBill.get(i.id)}</span>}
          <span className="txt"><span className="name">{i.name}</span><span className="price">{many ? 'from ' : ''}{rs(lowest(i))}</span></span></button>; })}
        {!list.length && <div style={{ gridColumn: '1/-1' }}><Empty title={q ? `No dish called "${q}"` : 'No dishes here yet'}>{can('menu') && <button className="btn" onClick={() => go('/menu')}>Add one in Menu</button>}</Empty></div>}
      </div>
    </div>
    <Bill edit={(pick) => { if (pick.own) { setOwn({ pick }); return; } const item = s.items.find((i) => i.id === pick.item_id); if (item) setOpen({ item, pick }); }} show={bill} hide={() => showBill(false)} />
    {!!n && <button className="bill-bar" onClick={() => showBill(true)}><span>{n} {n === 1 ? 'dish' : 'dishes'}</span><span>See the order, {rs(t.total)}</span></button>}
  </div>
  {open && <Choose {...open} close={() => setOpen(null)} />}{own && <Own {...own} close={() => setOwn(null)} />}</>;
}
/** Something the restaurant sells once, such as a whole lamb for a party. */
function Own({ pick, close }: { pick?: DraftPick; close: () => void }) {
  const s = useStart(), places = s.settings.kitchen.stations, [name, setName] = useState(pick?.own?.name ?? ''), [price, setPrice] = useState<number | null>(pick?.own?.price ?? null), [station, setStation] = useState(pick?.own?.station ?? places[0].id), [qty, setQty] = useState(pick?.qty ?? 1), [note, setNote] = useState(pick?.note ?? '');
  const save = () => { const x = { item_id: 'own', portion_id: 'own', options: [], note: note.trim(), own: { name: name.trim(), price: price!, station } }; if (pick) setDraft({ picks: draftNow().picks.map((y) => (y.id === pick.id ? { ...y, ...x, qty, key: pickKey(x) } : y)) }); else addPick({ ...x, qty }); close(); };
  return <Sheet title="Not on the menu" onClose={close} foot={<><Step n={qty} set={setQty} lg /><button className="btn main-btn lg grow" disabled={!name.trim() || price === null} onClick={save}>{pick ? 'Save' : 'Add'}{price !== null && `, ${rs(price * qty)}`}</button></>}>
    <Text label="What is it?" value={name} set={setName} placeholder="Whole lamb for a party" maxLength={80} autoFocus /><Money label="Price for one (Rs)" cents={price} set={setPrice} />
    {places.length > 1 && <div className="col"><h3>Who makes it?</h3><div className="chips">{places.map((k) => <button key={k.id} className={'chip' + (k.id === station ? ' on' : '')} aria-pressed={k.id === station} onClick={() => setStation(k.id)}>{k.name}</button>)}</div></div>}
    <Text label="Note for the kitchen" value={note} set={setNote} maxLength={200} /></Sheet>;
}

function Choose({ item, pick, close }: { item: Item; pick?: DraftPick; close: () => void }) {
  const s = useStart(), groups = s.groups.filter((g) => item.groups.includes(g.id));
  const [portion, setPortion] = useState(pick?.portion_id ?? (item.portions.length === 1 ? item.portions[0].id : '')), [opts, setOpts] = useState<string[]>(pick?.options ?? groups.filter((g) => g.min === 1 && g.max === 1).map((g) => g.options[0].id)), [qty, setQty] = useState(pick?.qty ?? 1), [note, setNote] = useState(pick?.note ?? '');
  const p = item.portions.find((x) => x.id === portion), extra = groups.flatMap((g) => g.options).filter((o) => opts.includes(o.id)).reduce((n, o) => n + o.price, 0), missing = groups.find((g) => g.options.filter((o) => opts.includes(o.id)).length < g.min);
  const flip = (g: Group, oid: string) => setOpts((now) => { const on = now.includes(oid), mine = now.filter((x) => g.options.some((o) => o.id === x)); if (on) return g.min && mine.length <= g.min ? now : now.filter((x) => x !== oid); return [...(g.max === 1 ? now.filter((x) => !mine.includes(x)) : mine.length >= g.max ? now.filter((x) => x !== mine[0]) : now), oid]; });
  const quick = (t: string) => setNote((n) => (n.split(', ').includes(t) ? n.split(', ').filter((x) => x !== t).join(', ') : n ? `${n}, ${t}` : t));
  const save = () => { const x = { item_id: item.id, portion_id: portion, options: opts, note: note.trim() }; if (pick) setDraft({ picks: draftNow().picks.map((y) => (y.id === pick.id ? { ...y, ...x, qty, key: pickKey(x) } : y)) }); else addPick({ ...x, qty }); close(); };
  return <Sheet title={item.name} onClose={close} foot={<><Step n={qty} set={setQty} lg /><button className="btn main-btn lg grow" disabled={!p || !!missing} onClick={save}>{!p ? 'Choose a portion' : missing ? `Choose ${missing.name.toLowerCase()}` : `${pick ? 'Save' : 'Add'}, ${rs((p.price + extra) * qty)}`}</button></>}>
    {item.about && <p className="soft">{item.about}</p>}
    {item.portions.length > 1 && <div className="col"><h3>Portion</h3><div className="portions">{item.portions.map((x) => <button key={x.id} className={'opt' + (x.id === portion ? ' on' : '')} aria-pressed={x.id === portion} onClick={() => setPortion(x.id)}><b>{x.name}</b><span className="soft">{rs(x.price)}</span></button>)}</div></div>}
    {groups.map((g) => <div className="col" key={g.id}><h3>{g.name}{g.max > 1 && <span className="soft" style={{ fontWeight: 400 }}>, up to {g.max}</span>}</h3><div className="chips">{g.options.map((o) => <button key={o.id} className={'chip' + (opts.includes(o.id) ? ' on' : '')} aria-pressed={opts.includes(o.id)} onClick={() => flip(g, o.id)}>{o.name}{!!o.price && ` +${rs(o.price, false)}`}</button>)}</div></div>)}
    <div className="col"><h3>Note for the kitchen</h3><div className="chips">{s.settings.sales.notes.map((t) => <button key={t} className={'chip' + (note.split(', ').includes(t) ? ' on' : '')} onClick={() => quick(t)}>{t}</button>)}</div><Text value={note} set={setNote} placeholder="Anything else" maxLength={200} aria-label="Note for the kitchen" /></div>
  </Sheet>;
}

export function Sums({ t, manual }: { t: Totals; manual?: Draft['manual'] }) {
  const extra = t.offerTotal || t.manual || t.charges.length || t.delivery || t.rounding;
  return <>{!!extra && <div className="sum"><span>Subtotal</span><span>{rs(t.subtotal)}</span></div>}
    {t.offers.map((o) => <div className="sum off" key={o.id}><span>{o.name}</span><span>-{rs(o.amount)}</span></div>)}
    {!!t.manual && <div className="sum off"><span>Discount{manual?.kind === 'percent' && ` ${pct(manual.value)}`}</span><span>-{rs(t.manual)}</span></div>}
    {t.charges.map((c) => <div className="sum" key={c.id}><span>{c.name}</span><span>{rs(c.amount)}</span></div>)}
    {!!t.delivery && <div className="sum"><span>Delivery charge</span><span>{rs(t.delivery)}</span></div>}{!!t.rounding && <div className="sum"><span>Rounding</span><span>{rs(t.rounding)}</span></div>}
    <div className="sum total"><span>Total</span><span>{rs(t.total)}</span></div></>;
}

function Bill({ edit, show, hide }: { edit: (p: DraftPick) => void; show: boolean; hide: () => void }) {
  const s = useStart(), d = useDraft(), online = use((x) => x.online), { lines, t, problems } = reckon(d, s), [box, open] = useState<'table' | 'guest' | 'discount' | 'note' | 'pay' | null>(null);
  const into = d.into ? s.orders.find((o) => o.id === d.into) : undefined, fixing = !!into?.fixed, [served, setServed] = useState(true), held = heldNow(), table = s.tables.find((x) => x.id === d.table_id), empty = !d.picks.length;
  const qty = (p: DraftPick, n: number) => setDraft({ picks: n ? d.picks.map((x) => (x.id === p.id ? { ...x, qty: n } : x)) : d.picks.filter((x) => x.id !== p.id) });
  const send = async () => {
    if (d.type === 'dine' && !d.into && !d.table_id && s.tables.length) { open('table'); return; }
    const prints = stationsHere(), r = await (d.into ? post(`orders/${d.into}/add`, { picks: orderBody(d).picks, prints, quiet: fixing && served }) : withApproval('discount', (approval) => post('orders', orderBody(d, { expect: t.total, prints, approval })))).catch((e) => { if (e instanceof Refused && ['menu', 'left', 'total'].includes(e.code)) void refresh(); throw e; });
    if (!r) return;
    putOrder(r.order); void printAll(r.jobs, null); hide();
    toast(fixing && served ? `Added to bill ${r.order.number}` : `Order ${r.order.no} is with the kitchen`); if (fixing) { setDraft(fresh({ type: 'take' })); go(`/bills?open=${r.order.id}`); return; } setDraft(fresh({ type: can('pay') ? 'take' : 'dine' })); if (d.into || !can('pay')) go('/tables');
  };
  return <aside className={'bill' + (show ? ' show' : '')} aria-label="Current order">
    <div className="bill-top">
      <div className="row"><h2 className="grow">{into ? `Add to order ${into.no}` : 'New order'}</h2>{!into && !empty && <button className="btn sm plain" onClick={() => { hold(); toast('The order is on hold. The kitchen does not have it yet.'); }}><Pause size={17} />Hold</button>}{(!empty || into) && <button className="btn sm danger plain" onClick={() => { setDraft(fresh({ type: d.type })); if (into) go(fixing ? `/bills?open=${into.id}` : '/tables'); }}><Trash2 size={17} />{into ? 'Leave' : 'Clear'}</button>}<button className="btn icon sm plain bill-close" aria-label="Back to the dishes" onClick={hide} style={{ display: show ? undefined : 'none' }}><X size={22} /></button></div>
      {!into && !!held.length && <div className="chips">{held.map((h) => { const n = h.picks.reduce((x, p) => x + p.qty, 0); return <button key={h.id} className="chip" title="Go on with this order" onClick={() => takeBack(h.id)}><Play size={15} />{h.name || s.tables.find((x) => x.id === h.table_id)?.name || TYPES[h.type]}, {n} {n === 1 ? 'dish' : 'dishes'}</button>; })}</div>}
      {into ? <p className="soft">{into.table_name || into.customer_name || 'Order'}, already {rs(into.total)}</p> : <>
        <Seg label="Kind of order" value={d.type === 'deliver' ? 'take' : d.type} set={(type: OrderType) => setDraft({ type, ...(type === 'dine' ? {} : { table_id: null }) })} list={[['dine', 'Dine in'], ['take', 'Takeaway']]} />
        {d.type !== 'dine' && <Brings type={d.type} via={d.via} fee={d.delivery_fee} pick={(x) => { setDraft(x); if (x.type === 'deliver') open('guest'); }} />}
        <div className="row">
          {d.type === 'dine' && <button className={'pick' + (table ? '' : ' want')} onClick={() => open('table')}><Armchair size={18} /><span className="cut grow">{table ? table.name : 'Choose a table'}</span><ChevronDown size={16} /></button>}
          <button className="pick" onClick={() => open('guest')}>{d.type === 'deliver' ? <Bike size={18} /> : <UserRound size={18} />}<span className="cut grow">{d.name || (d.phone ? d.phone : d.type === 'deliver' ? 'Name and address' : 'Customer')}</span></button>
        </div></>}
    </div>
    <div className="bill-lines">
      {d.picks.map((p) => { const l = lines.find((x) => x.id === p.id); return <div className="bill-line" key={p.id}>
        <div className="row top"><button className="grow" style={{ textAlign: 'left' }} onClick={() => edit(p)}><span className="b">{l?.name ?? 'No longer on the menu'}</span>{l?.portion && <span className="soft">, {l.portion}</span>}{!!l?.extras.length && <span className="soft small" style={{ display: 'block' }}>{l.extras.map((e) => e.name).join(', ')}</span>}{p.note && <span className="tag amber" style={{ marginTop: 4, whiteSpace: 'normal' }}>{p.note}</span>}</button><span className="b">{l ? rs(l.price * l.qty, false) : ''}</span></div>
        <div className="row"><Step n={p.qty} min={0} set={(n) => qty(p, n)} /><button className="btn sm plain" onClick={() => edit(p)}>Change</button></div></div>; })}
      {empty && <Empty title="Tap a dish to start"><Utensils size={30} /></Empty>}
    </div>
    <div className="bill-foot">
      {problems.map((x) => <p key={String(x)} style={{ color: 'var(--red)' }}>{String(x)}</p>)}
      {!into && !empty && <div className="row"><button className="btn sm grow" onClick={() => open('discount')}><Percent size={16} />{d.manual ? 'Change discount' : 'Discount'}</button><button className="btn sm grow" onClick={() => open('note')}><StickyNote size={16} />{d.note ? 'Change note' : 'Order note'}</button></div>}
      {fixing && <Switch label="Already served" about={served ? 'Only goes on the bill' : 'Goes to the kitchen too'} on={served} set={setServed} />}
      {!empty && <Sums t={t} manual={d.manual} />}
      <div className="acts" style={can('pay') && !into ? undefined : { gridTemplateColumns: '1fr' }}>
        <Act className={'lg' + (can('pay') && !into ? '' : ' main-btn')} disabled={empty || !!problems.length || !online} run={send}><ChefHat size={21} />{can('pay') && !into ? 'To kitchen' : fixing && served ? 'Add to the bill' : 'Send to kitchen'}</Act>
        {can('pay') && !into && <button className="btn lg main-btn" disabled={empty || !!problems.length} onClick={() => open(d.type === 'deliver' && !d.address ? 'guest' : 'pay')}>Pay {rs(t.total)}</button>}
      </div>
    </div>
    {box === 'table' && <Tables value={d.table_id} pick={(table_id, guests) => { setDraft({ table_id, guests }); open(null); }} close={() => open(null)} guests={d.guests} />}
    {box === 'guest' && <Guest type={d.type} value={d} save={(x) => { setDraft(x); open(null); }} close={() => open(null)} />}
    {box === 'discount' && <Discount value={d.manual} reason={d.manual_reason} net={t.subtotal - t.offerTotal} save={(manual, manual_reason) => { setDraft({ manual, manual_reason }); open(null); }} close={() => open(null)} />}
    {box === 'note' && <Note value={d.note} save={(note) => { setDraft({ note }); open(null); }} close={() => open(null)} />}
    {box === 'pay' && <Pay draft={d} close={() => open(null)} done={() => { open(null); hide(); setDraft(fresh()); }} />}
  </aside>;
}

export function Tables({ value, pick, close, guests, title = 'Choose a table' }: { value: string | null; pick: (id: string, guests: number) => void; close: () => void; guests: number; title?: string }) {
  const s = useStart(), [n, setN] = useState(guests), areas = [...new Set(s.tables.map((t) => t.area))];
  return <Sheet title={title} onClose={close} wide>
    <div className="row"><span className="b">Guests</span><Step n={n} min={0} set={setN} /></div>
    {areas.map((a) => <div className="col" key={a}><h3>{a}</h3><div className="portions">{s.tables.filter((t) => t.area === a).map((t) => { const busy = s.orders.filter((o) => o.status === 'open' && o.table_id === t.id).length; return <button key={t.id} className={'opt' + (t.id === value ? ' on' : '')} onClick={() => pick(t.id, n)}><b>{t.name}</b><span className="soft small">{busy ? <span className="tag amber">In use</span> : `${t.seats} seats`}</span></button>; })}</div></div>)}
  </Sheet>;
}
/** Who brings a takeaway order: one tap, and the charge can be changed beside it. */
export function Brings({ type, via, fee, pick }: { type: OrderType; via: string; fee: number | null; pick: (x: { type: 'take' | 'deliver'; via: string; delivery_fee: number | null }) => void }) {
  const list = useStart().settings.sales.sources;
  return <div className="brings"><div className="chips" role="group" aria-label="Who brings it?"><button className={'chip' + (type === 'take' && !via ? ' on' : '')} aria-pressed={type === 'take' && !via} onClick={() => pick({ type: 'take', via: '', delivery_fee: null })}>Collected</button>{list.map((k) => <button key={k.id} className={'chip' + (type === 'take' && via === k.name ? ' on' : '')} aria-pressed={type === 'take' && via === k.name} onClick={() => pick({ type: 'take', via: k.name, delivery_fee: k.fee })}>{k.name}</button>)}<button className={'chip' + (type === 'deliver' ? ' on' : '')} aria-pressed={type === 'deliver'} onClick={() => pick({ type: 'deliver', via: '', delivery_fee: null })}>Our rider</button></div>
    {type === 'take' && via && <label className="row"><span className="grow">{via === 'Delivery' ? 'Delivery charge' : `${via} charge`} (Rs)</span><div style={{ width: 110 }}><Money aria-label="Delivery charge in rupees" cents={fee ?? 0} set={(v) => pick({ type: 'take', via, delivery_fee: v ?? 0 })} /></div></label>}</div>;
}
type Person = Pick<Draft, 'name' | 'phone' | 'address' | 'offers_ok' | 'delivery_fee'> & Partial<Pick<Draft, 'pay_plan' | 'lat' | 'lng'>>;
export function Guest({ type, value, save, close, fixedFee }: { type: OrderType; value: Person; /** The bill is closed, so its fee stays. */ fixedFee?: boolean; save: (x: Person) => void; close: () => void }) {
  const s = useStart(), [f, set] = useState<Person>({ name: value.name, phone: value.phone, address: value.address, offers_ok: value.offers_ok, delivery_fee: value.delivery_fee, ...(value.pay_plan ? { pay_plan: value.pay_plan, lat: value.lat, lng: value.lng } : {}) }), [map, showMap] = useState(false), [found, setFound] = useState<any[]>([]);
  const look = (x: Partial<Person>, q: string) => { set({ ...f, ...x }); if (q.length > 2) get(`customers/find?q=${encodeURIComponent(q)}`).then(setFound, () => {}); else setFound([]); };
  const o = s.settings.online, shop = o.lat !== null && o.lng !== null ? { lat: o.lat, lng: o.lng } : null, pinned = f.lat != null && f.lng != null, km = pinned && shop ? distance(shop, { lat: f.lat!, lng: f.lng! }) : null;
  if (map) return <PinSheet title="Where is it?" start={pinned ? { lat: f.lat!, lng: f.lng! } : shop} close={() => showMap(false)} save={(p) => { const fee = shop ? feeFor(o.fees, distance(shop, p)) : null; set({ ...f, ...p, ...(fee === null ? {} : { delivery_fee: fee }) }); showMap(false); }} />;
  return <Sheet title={type === 'deliver' ? 'Deliver to' : 'Customer'} onClose={close} foot={<button className="btn main-btn grow" onClick={() => save(f)}>Save</button>}>
    <Text label="Phone" type="tel" inputMode="tel" value={f.phone} set={(v) => look({ phone: v }, v)} placeholder="077 123 4567" autoFocus />
    <Text label="Name" value={f.name} set={(v) => look({ name: v }, v)} />
    {!!found.length && <div className="card flush list">{found.map((c) => <button key={c.id} onClick={() => { set({ ...f, name: c.name, phone: showPhone(c.phone), address: c.address || f.address, offers_ok: !!c.offers_ok }); setFound([]); }}><div className="grow"><div className="b">{c.name || 'No name'}</div><div className="soft small">{showPhone(c.phone)}{c.note && `, ${c.note}`}</div></div></button>)}</div>}
    {type === 'deliver' && <><Text label="Address" area value={f.address} set={(address) => set({ ...f, address })} />{f.pay_plan && <><div className="row"><button className="btn sm" onClick={() => showMap(true)}><MapPin size={17} />{pinned ? 'Change the place on the map' : 'Show the place on the map'}</button><span className="soft small">{km !== null ? `${km.toFixed(1)} km away` : 'Helps the rider find it'}</span></div>
      <div className="col gap6"><span className="b">How will they pay?</span><div className="portions">{(Object.keys(PAY) as PayWay[]).map((k) => <button key={k} className={'opt' + (k === f.pay_plan ? ' on' : '')} aria-pressed={k === f.pay_plan} onClick={() => set({ ...f, pay_plan: k })}><b>{PAY[k]}</b><span className="soft small">{{ cash: 'The rider collects it', card: 'At the door or counter', bank: 'They send the slip' }[k]}</span></button>)}</div></div></>}{!fixedFee && <Money label="Delivery fee (Rs)" cents={f.delivery_fee ?? s.settings.sales.delivery_fee} set={(delivery_fee) => set({ ...f, delivery_fee })} />}</>}
    <label className="row"><input type="checkbox" checked={f.offers_ok} onChange={(e) => set({ ...f, offers_ok: e.target.checked })} style={{ width: 22, height: 22 }} /><span>This customer said yes to offers on WhatsApp</span></label>
  </Sheet>;
}
export function Discount({ value, reason, net, save, close }: { value: Draft['manual']; reason: string; net: number; save: (m: Draft['manual'], reason: string) => unknown; close: () => void }) {
  const [kind, setKind] = useState<'percent' | 'amount'>(value?.kind ?? 'percent'), [v, setV] = useState<number | null>(value?.value ?? null), [why, setWhy] = useState(reason);
  return <Sheet title="Discount" onClose={close} foot={<>{value && <Act className="danger" run={() => save(null, '')}>Take off</Act>}<Act className="main-btn grow" disabled={!v || (kind === 'percent' && v > 10000)} run={() => save({ kind, value: v! }, why)}>{v ? `Take off ${rs(kind === 'percent' ? Math.round((net * Math.min(v, 10000)) / 10000) : Math.min(v, net))}` : 'Enter a discount'}</Act></>}>
    <Seg value={kind} set={(k) => { setKind(k); setV(null); }} list={[['percent', 'Percent'], ['amount', 'Rupees']]} />
    <div className="chips">{(kind === 'percent' ? [500, 1000, 1500, 2000, 2500, 5000] : [10000, 20000, 50000, 100000]).map((x) => <button key={x} className={'chip' + (v === x ? ' on' : '')} onClick={() => setV(x)}>{kind === 'percent' ? pct(x) : rs(x)}</button>)}</div>
    <Money label={kind === 'percent' ? 'Or type a percentage' : 'Or type an amount (Rs)'} cents={v} set={setV} />
    <Text label="Reason" value={why} set={setWhy} placeholder="Friend of the house, late food" maxLength={100} />
  </Sheet>;
}
export function Note({ value, save, close }: { value: string; save: (v: string) => unknown; close: () => void }) {
  const [v, set] = useState(value);
  return <Sheet title="Note for the whole order" onClose={close} foot={<Act className="main-btn grow" run={() => save(v.trim())}>Save note</Act>}><Text area value={v} set={set} maxLength={300} placeholder="Bring everything together" /></Sheet>;
}
export const TypeIcon = ({ type }: { type: OrderType }) => type === 'dine' ? <Armchair size={18} /> : type === 'take' ? <ShoppingBag size={18} /> : <Bike size={18} />;
export const openOrder = (o: Order) => { setDraft(fresh({ into: o.id, type: o.type, table_id: o.table_id })); go('/sell'); };
