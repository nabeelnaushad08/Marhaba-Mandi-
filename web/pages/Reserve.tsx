import { useState } from 'react';
import { CalendarPlus, Phone } from 'lucide-react';
import { local, showPhone } from '../../shared/calc';
import type { Reservation } from '../../shared/types';
import { put, uid } from '../api';
import { fresh, go, refresh, setDraft, toast, useStart } from '../store';
import { clock, dayText } from '../print/docs';
import { Act, Empty, Sheet, Step, Text } from '../ui';

const parts = (ms: number) => local(ms).toISOString(), toMs = (day: string, time: string) => Date.parse(`${day}T${time}:00+05:30`);
export default function Reserve() {
  const s = useStart(), [edit, open] = useState<Partial<Reservation> | null>(null), days = [...new Set(s.reservations.map((r) => parts(r.at).slice(0, 10)))];
  return <div className="page"><div className="inner" style={{ maxWidth: 860 }}>
    <div className="head"><h1 className="grow">Reservations</h1><button className="btn main-btn" onClick={() => open({})}><CalendarPlus size={19} />New reservation</button></div>
    {!s.reservations.length && <div className="card"><Empty title="No reservations">When someone calls to book, write it here. The table shows it two hours before.</Empty></div>}
    {days.map((d) => <section className="col" key={d}><h2>{dayText(d)}</h2><div className="card flush list">{s.reservations.filter((r) => parts(r.at).startsWith(d)).map((r) => <button key={r.id} onClick={() => open(r)}><b style={{ minWidth: 84 }}>{clock(r.at)}</b><div className="grow"><div className="b">{r.name}, {r.guests} {r.guests === 1 ? 'guest' : 'guests'}</div><div className="soft small">{[s.tables.find((t) => t.id === r.table_id)?.name ?? 'No table chosen', r.phone && showPhone(r.phone), r.note].filter(Boolean).join(', ')}</div></div>{r.status === 'arrived' && <span className="tag green">Arrived</span>}</button>)}</div></section>)}
    {edit && <Edit r={edit} close={() => open(null)} />}
  </div></div>;
}
function Edit({ r, close }: { r: Partial<Reservation>; close: () => void }) {
  const s = useStart(), soon = parts(r.at ?? Math.ceil((Date.now() + 36e5) / 18e5) * 18e5), [f, set] = useState({ name: r.name ?? '', phone: r.phone ? showPhone(r.phone) : '', day: soon.slice(0, 10), time: soon.slice(11, 16), guests: r.guests ?? 4, table_id: r.table_id ?? '', note: r.note ?? '' });
  const save = async (status: Reservation['status']) => { await put(`reservations/${r.id ?? uid()}`, { name: f.name, phone: f.phone, at: toMs(f.day, f.time), guests: f.guests, table_id: f.table_id || null, note: f.note, status }); await refresh(); close(); if (status === 'arrived') { setDraft(fresh({ type: 'dine', table_id: f.table_id || null, guests: f.guests, name: f.name, phone: f.phone })); go('/sell'); } else toast(status === 'cancelled' ? 'Reservation cancelled' : 'Reservation saved'); };
  return <Sheet title={r.id ? 'Reservation' : 'New reservation'} onClose={close} foot={<>{r.id && r.status === 'booked' && <Act className="danger" run={() => save('cancelled')}>Cancel it</Act>}<Act className="grow" run={() => save(r.status ?? 'booked')}>Save</Act>{r.id && r.status === 'booked' && <Act className="go grow" run={() => save('arrived')}>They are here</Act>}</>}>
    <Text label="Name" value={f.name} set={(name) => set({ ...f, name })} autoFocus={!r.id} /><div className="two"><Text label="Phone" type="tel" value={f.phone} set={(phone) => set({ ...f, phone })} />{r.phone && <a className="btn" href={`tel:+${r.phone}`} style={{ alignSelf: 'end', color: 'inherit', textDecoration: 'none' }}><Phone size={18} />Call</a>}</div>
    <div className="two"><Text label="Day" type="date" value={f.day} set={(day) => set({ ...f, day })} /><Text label="Time" type="time" value={f.time} set={(time) => set({ ...f, time })} /></div>
    <div className="row"><span className="b">Guests</span><Step n={f.guests} set={(guests) => set({ ...f, guests })} /></div>
    <label className="field"><span>Table</span><select className="input" value={f.table_id} onChange={(e) => set({ ...f, table_id: e.target.value })}><option value="">Decide later</option>{s.tables.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.area}, {t.seats} seats</option>)}</select></label>
    <Text label="Note" value={f.note} set={(note) => set({ ...f, note })} placeholder="Birthday, floor seating, high chair" /></Sheet>;
}
