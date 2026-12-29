// The slim bar at the top: where you are, who made the system, and a bell with everything that wants attention.
// Nothing here stands in the way of the work: a new notice shows for a moment at the side, and then waits under the bell.
import { useEffect, useRef, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { Credit } from './Credit';
import { can, dropNotes, go, now, refresh, seenNotes, toast, use, useStart } from './store';
import { stationsHere } from './print/printers';
import { clock } from './print/docs';
import { useNow } from './ui';

interface Live { id: string; text: string; bad?: boolean; act?: { label: string; to: string } }
/** What is the matter right now. Each goes away by itself when it is solved. */
function useLive(wants: number): Live[] {
  const s = useStart(), online = use((x) => x.online), outbox = use((x) => x.outbox.length), at = useNow(10000), out: Live[] = [];
  const waits = s.waiting > 0 && can('pay') && s.settings.kitchen.print_tickets && s.settings.kitchen.stations.some((k) => !stationsHere().includes(k.id)), [long, setLong] = useState(false);
  // Another device usually prints it within seconds. Only what stays is worth a notice.
  useEffect(() => { if (!waits) return setLong(false); const t = setTimeout(() => setLong(true), 15000), i = setInterval(() => void refresh().catch(() => {}), 120e3); return () => { clearTimeout(t); clearInterval(i); }; }, [waits]);
  if (!online) out.push({ id: 'offline', bad: true, text: can('pay') ? 'No internet. You can still sell and print. Bills are saved here and sent later.' : 'No internet. Orders cannot be sent until it is back.' });
  if (online && outbox) out.push({ id: 'outbox', text: `${outbox} ${outbox === 1 ? 'bill' : 'bills'} made without internet still to send.`, act: { label: 'Look at them', to: '/bills' } });
  if (waits && long) out.push({ id: 'printer', bad: true, text: `${s.waiting} ${s.waiting === 1 ? 'print is' : 'prints are'} waiting for a printer.`, act: { label: 'Set up the printer', to: '/settings/printing' } });
  if (wants) out.push({ id: 'online' + wants, text: `${wants === 1 ? 'An online order is' : `${wants} online orders are`} waiting for you.`, act: { label: 'Look now', to: '/online' } });
  if (can('reserve')) for (const r of s.reservations) if (r.status === 'booked' && r.at > at - 15 * 60e3 && r.at < at + 60 * 60e3) out.push({ id: 'r' + r.id, text: `Booking at ${clock(r.at)}: ${r.name}, ${r.guests} guests.`, act: { label: 'See bookings', to: '/reserve' } });
  return out;
}
export function TopBar({ name, wants }: { name: string; wants: number }) {
  const live = useLive(wants), notes = use((s) => s.notes), [closed, close] = useState<string[]>([]), [open, show] = useState(false), seen = useRef<string[]>([]), shown = live.filter((x) => !closed.includes(x.id)), fresh = notes.filter((x) => !x.seen).length, count = shown.length + fresh, keys = live.map((x) => x.id).join();
  useEffect(() => {
    const ids = keys ? keys.split(',') : [];
    for (const x of live) if (!seen.current.includes(x.id) && !(x.act && now().path.startsWith(x.act.to))) toast(x.text, x.bad, x.act && { label: x.act.label, run: () => go(x.act!.to) }, false);
    seen.current = ids; close((c) => c.filter((id) => ids.includes(id))); // solved: the next time it is news again
  }, [keys]);
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') show(false); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open]);
  const end = () => { show(false); seenNotes(); };
  return <header className="top-bar"><b className="cut">{name}</b><Credit className="hide-s" /><button className="bell" aria-label={count ? `Notifications, ${count} new` : 'Notifications'} aria-expanded={open} onClick={() => (open ? end() : show(true))}><Bell size={20} />{!!count && <span className={'count' + (shown.some((x) => x.bad) ? ' bad' : '')}>{count > 99 ? '99+' : count}</span>}</button>
    {open && <><div className="notes-back" onClick={end} /><section className="notes" role="dialog" aria-label="Notifications"><div className="row"><h2 className="grow">Notifications</h2>{!!(shown.length + notes.length) && <button className="linky" onClick={() => { close(live.map((x) => x.id)); dropNotes(); }}>Clear all</button>}<button className="btn icon plain" aria-label="Close" onClick={end}><X size={20} /></button></div>
      <div className="notes-list">{shown.map((x) => <div key={x.id} className={'note' + (x.bad ? ' bad' : '')}><div className="grow"><div>{x.text}</div>{x.act && <button className="linky b" onClick={() => { go(x.act!.to); end(); }}>{x.act.label}</button>}</div><button className="btn icon sm plain" aria-label="Close this notice" onClick={() => close([...closed, x.id])}><X size={17} /></button></div>)}
        {notes.map((x) => <div key={x.id} className={'note' + (x.bad ? ' bad' : '')}><div className="grow"><div>{x.text}</div><span className="soft small">{clock(x.at)}</span></div><button className="btn icon sm plain" aria-label="Close this notice" onClick={() => dropNotes(x.id)}><X size={17} /></button></div>)}
        {!shown.length && !notes.length && <p className="soft center" style={{ padding: '22px 0' }}>Nothing needs you right now.</p>}</div></section></>}</header>;
}
