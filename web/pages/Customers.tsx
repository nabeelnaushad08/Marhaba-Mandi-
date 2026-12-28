import { useEffect, useState } from 'react';
import { MessageCircle, Plus, Search, Tag, UserPlus } from 'lucide-react';
import { rs, showPhone } from '../../shared/calc';
import type { Customer, CustomerGroup } from '../../shared/types';
import { del, get, put, uid } from '../api';
import { can, oops, toast } from '../store';
import { dayText } from '../print/docs';
import { Act, Empty, Seg, Sheet, Sure, Switch, Text } from '../ui';
import { BillSheet } from './Bills';
import { Messages } from './Messages';

export default function Customers() {
  const [tab, setTab] = useState<'people' | 'messages'>(location.search.includes('messages') ? 'messages' : 'people'), [q, setQ] = useState(''), [d, set] = useState<{ list: Customer[]; groups: CustomerGroup[] } | null>(null), [open, show] = useState<Partial<Customer> | null>(null), [group, pick] = useState(''), [naming, name] = useState(false);
  const load = () => get(`customers?q=${encodeURIComponent(q)}`).then(set, oops);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [q]);
  const list = d?.list.filter((c) => !group || c.groups.includes(group)) ?? [];
  return <div className="page"><div className="inner">
    <div className="head"><h1 className="grow">Customers</h1>{tab === 'people' && <button className="btn main-btn" onClick={() => show({})}><UserPlus size={19} />Add customer</button>}</div>
    {can('messages') && <Seg value={tab} set={setTab} list={[['people', 'People'], ['messages', 'WhatsApp messages']]} />}
    {tab === 'messages' ? <Messages groups={d?.groups ?? []} /> : <>
      <div className="search"><Search size={20} /><input className="input" type="search" aria-label="Search customers" placeholder="Name or phone" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="chips"><button className={'chip' + (!group ? ' on' : '')} onClick={() => pick('')}>Everyone</button>{d?.groups.map((g) => <button key={g.id} className={'chip' + (group === g.id ? ' on' : '')} onClick={() => pick(g.id)}>{g.name}</button>)}<button className="chip" onClick={() => name(true)}><Plus size={16} />New group</button></div>
      {d && <div className="card flush list">{list.map((c) => <button key={c.id} onClick={() => show(c)}><span className="avatar" style={{ width: 40, height: 40, fontSize: 16 }}>{(c.name || '?')[0].toUpperCase()}</span><div className="grow"><div className="b cut">{c.name || 'No name'}</div><div className="soft small">{showPhone(c.phone)}</div></div>{!!c.offers_ok && <span className="tag green hide-s">Offers</span>}<div className="right"><b>{rs(c.spent)}</b><div className="soft small">{c.visits} {c.visits === 1 ? 'visit' : 'visits'}</div></div></button>)}{!list.length && <Empty title={q ? 'Nobody found' : 'No customers yet'}>{!q && 'They are kept here by themselves when a phone number is typed on a bill.'}</Empty>}</div>}
    </>}
    {open && <Edit c={open} groups={d?.groups ?? []} close={() => { show(null); void load(); }} />}
    {naming && <NameGroup close={() => { name(false); void load(); }} />}
  </div></div>;
}
function NameGroup({ close }: { close: () => void }) { const [v, set] = useState(''); return <Sheet title="New group" onClose={close} foot={<Act className="main-btn grow" disabled={!v.trim()} run={async () => { await put(`customer-groups/${uid()}`, { name: v }); toast('Group added. Open a customer to put them in it.'); close(); }}>Add group</Act>}><Text label="Name" value={v} set={set} placeholder="Family, office orders, wedding guests" autoFocus /></Sheet>; }
function Edit({ c, groups, close }: { c: Partial<Customer>; groups: CustomerGroup[]; close: () => void }) {
  const [f, set] = useState({ name: c.name ?? '', phone: c.phone ? showPhone(c.phone) : '', address: c.address ?? '', note: c.note ?? '', birthday: c.birthday ?? '', offers_ok: !!c.offers_ok, groups: c.groups ?? [] }), [more, setMore] = useState<any>(null), [bill, show] = useState<string | null>(null), [m, d] = f.birthday.split('-');
  useEffect(() => { if (c.id) get(`customers/${c.id}`).then(setMore, oops); }, []);
  const born = (mm: string, dd: string) => set({ ...f, birthday: mm && dd ? `${mm}-${dd}` : mm ? `${mm}-01` : '' });
  return <Sheet title={c.id ? c.name || showPhone(c.phone!) : 'Add customer'} onClose={close} foot={<Act className="main-btn grow" run={async () => { await put(`customers/${c.id ?? uid()}`, f); toast('Customer saved'); close(); }}>Save customer</Act>}>
    {more && <div className="row wrap"><span className="tag">{more.customer.visits} {more.customer.visits === 1 ? "visit" : "visits"}</span><span className="tag">{rs(more.customer.spent)} spent</span>{!!more.dishes.length && <span className="soft small">Likes {more.dishes.map((x: any) => x.name).join(', ')}</span>}</div>}
    <div className="two"><Text label="Phone" type="tel" value={f.phone} set={(phone) => set({ ...f, phone })} /><Text label="Name" value={f.name} set={(name) => set({ ...f, name })} /></div><Text label="Address" value={f.address} set={(address) => set({ ...f, address })} /><Text label="Note" value={f.note} set={(note) => set({ ...f, note })} placeholder="Likes extra dakkus, allergic to nuts" />
    <div className="two"><label className="field"><span>Birthday month</span><select className="input" value={m ?? ''} onChange={(e) => born(e.target.value, d || '01')}><option value="">Not known</option>{['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((x, i) => <option key={x} value={String(i + 1).padStart(2, '0')}>{x}</option>)}</select></label>{m && <label className="field"><span>Day</span><select className="input" value={d} onChange={(e) => born(m, e.target.value)}>{Array.from({ length: 31 }, (_, i) => <option key={i} value={String(i + 1).padStart(2, '0')}>{i + 1}</option>)}</select></label>}</div>
    <Switch label="Send offers on WhatsApp" about="Only when the customer said yes" on={f.offers_ok} set={(offers_ok) => set({ ...f, offers_ok })} />
    {!!groups.length && <div className="col"><h3>Groups</h3><div className="chips">{groups.map((g) => <button key={g.id} className={'chip' + (f.groups.includes(g.id) ? ' on' : '')} onClick={() => set({ ...f, groups: f.groups.includes(g.id) ? f.groups.filter((x) => x !== g.id) : [...f.groups, g.id] })}><Tag size={15} />{g.name}</button>)}</div></div>}
    {!!more?.orders.length && <div className="col"><h3>Bills</h3><div className="card flush list">{more.orders.map((o: any) => <button key={o.id} onClick={() => show(o.id)}><span className="grow">{dayText(new Date(o.opened_at + 19800000).toISOString().slice(0, 10))}</span>{o.status === 'cancelled' && <span className="tag red">Cancelled</span>}<b>{rs(o.total)}</b></button>)}</div></div>}
    {c.phone && <a className="btn" href={`https://wa.me/${c.phone}`} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}><MessageCircle size={19} />Open WhatsApp chat</a>}
    {c.id && can('messages') && <Sure ask="Their bills stay, without the name and phone. This cannot be undone." run={async () => { await del(`customers/${c.id}`); toast('Customer removed'); close(); }}>Remove this customer</Sure>}
    {bill && <BillSheet id={bill} close={() => show(null)} />}
  </Sheet>;
}
