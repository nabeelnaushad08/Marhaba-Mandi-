// The rider's phone: what to bring, the way there, and the money at the door. Large buttons, one step at a time.
import { useEffect, useRef, useState } from 'react';
import { Banknote, Bike, Check, CreditCard, MapPin, Navigation, Phone, Radio } from 'lucide-react';
import { rs, showPhone } from '../../shared/calc';
import { type Ride as Job, distance, directions } from '../../shared/online';
import { Offline, get, post } from '../api';
import { oops, toast, use } from '../store';
import { clock } from '../print/docs';
import { Act, Empty, Sheet, Text, sound } from '../ui';
import { MapView, type Place } from '../Map';
import { Why } from './Correct';

interface Data { rides: Job[]; shop: { name: string; phone: string; lat: number | null; lng: number | null }; card: boolean }
/** Tells the restaurant and the customer where the rider is, while this page is open and there is something to bring. Also keeps the screen on. */
function useSharing(on: boolean): [Place | null, string] {
  const [at, set] = useState<Place | null>(null), [bad, fail] = useState('');
  useEffect(() => {
    if (!on) { set(null); fail(''); return; }
    if (!navigator.geolocation) { fail('This phone cannot share where you are.'); return; }
    let last = 0, spot: GeolocationPosition | null = null, lock: any = null, off = false;
    const send = () => { if (!spot || Date.now() - last < 10000) return; last = Date.now(); post('rides/at', { lat: spot.coords.latitude, lng: spot.coords.longitude, near: spot.coords.accuracy }).catch(() => { last = 0; }); };
    const awake = async () => { try { lock = await (navigator as any).wakeLock?.request('screen'); if (off) void lock?.release(); } catch { /* low battery, or not possible on this phone */ } };
    const watch = navigator.geolocation.watchPosition((p) => { spot = p; fail(''); set({ lat: p.coords.latitude, lng: p.coords.longitude }); send(); }, (e) => fail(e.code === 1 ? 'The browser may not use your location. Allow it for this page, so the customer sees you coming.' : 'Your place cannot be found right now.'), { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    const beat = setInterval(send, 15000), back = () => { if (!document.hidden) { void awake(); last = 0; send(); } };
    void awake(); document.addEventListener('visibilitychange', back);
    return () => { off = true; navigator.geolocation.clearWatch(watch); clearInterval(beat); document.removeEventListener('visibilitychange', back); void lock?.release?.(); };
  }, [on]);
  return [at, bad];
}
export default function Ride() {
  const [d, set] = useState<Data | null>(null), [box, open] = useState<{ job: Job; what: 'done' | 'fail' } | null>(null), online = use((s) => s.online), seen = useRef<string[] | null>(null);
  const put = (x: Data) => { const mine = x.rides.filter((r) => r.mine && r.state === 'accepted').map((r) => r.id); if (seen.current && mine.some((id) => !seen.current!.includes(id))) { sound('new'); toast('You have a new delivery'); } seen.current = [...new Set([...(seen.current ?? []), ...mine])]; set(x); };
  const load = () => get<Data>('rides').then(put, (e) => { if (!(e instanceof Offline)) oops(e); });
  useEffect(() => { void load(); let t: ReturnType<typeof setTimeout>; const f = () => { clearTimeout(t); t = setTimeout(load, 200); }, i = setInterval(() => { if (!document.hidden) void load(); }, 30000); window.addEventListener('trips', f); document.addEventListener('visibilitychange', f); return () => { clearInterval(i); clearTimeout(t); window.removeEventListener('trips', f); document.removeEventListener('visibilitychange', f); }; }, []);
  const out = d?.rides.filter((r) => r.mine && r.state === 'out') ?? [], next = d?.rides.filter((r) => r.mine && r.state === 'accepted') ?? [], free = d?.rides.filter((r) => !r.mine) ?? [], ended = d?.rides.filter((r) => r.mine && ['done', 'failed'].includes(r.state)) ?? [], cash = ended.filter((r) => r.money === 'rider').reduce((n, r) => n + r.cash, 0), [at, bad] = useSharing(out.length > 0);
  const act = async (job: Job, body: object) => { seen.current?.push(job.id); try { put(await post(`rides/${job.id}`, body)); } catch (e) { void load(); throw e; } };
  if (!d) return <div className="page"><Empty title={online ? 'Opening your deliveries' : 'No internet'} /></div>;
  const all = [...out, ...next, ...free];
  return <div className="page ride"><div className="inner" style={{ maxWidth: 560 }}>
    {cash > 0 && <div className="due"><span>Cash to hand in</span><b>{rs(cash)}</b></div>}
    {out.length > 0 && <div className={'share' + (bad ? ' bad' : '')} role="status"><Radio size={20} /><span>{bad || 'The customer can see where you are while this page is on the screen. It stops when the screen is off or another app covers it, and goes on when you come back.'}</span></div>}
    {out.length > 0 && <MapView pins={[...(at ? [{ ...at, kind: 'rider' as const, label: 'You' }] : []), ...out.filter((r) => r.lat !== null && r.lng !== null).map((r) => ({ lat: r.lat!, lng: r.lng!, kind: 'home' as const, label: r.no }))]} high={240} />}
    {!!out.length && <h2>On the way</h2>}{out.map((r) => <article className="ride-card on" key={r.id}><Head r={r} at={at} /><div className="row wrap"><a className="btn main-btn lg grow" href={directions(r)} target="_blank" rel="noreferrer"><Navigation size={20} />Show me the way</a><a className="btn lg" href={`tel:+${r.phone}`} aria-label={`Call ${r.name}`}><Phone size={20} />Call</a></div><Pay r={r} />
      <div className="row">{!r.here_at && <Act className="lg grow" run={() => act(r, { do: 'here' })}><MapPin size={20} />I am at the door</Act>}<button className="btn go lg grow" onClick={() => open({ job: r, what: 'done' })}><Check size={21} />Delivered</button></div><button className="btn sm plain danger" onClick={() => open({ job: r, what: 'fail' })}>I cannot deliver it</button></article>)}
    {!!next.length && <h2>Yours to bring</h2>}{next.map((r) => <article className="ride-card" key={r.id}><Head r={r} at={null} /><Pay r={r} /><div className="row"><Act className="main-btn lg grow" run={() => act(r, { do: 'start' })}><Bike size={21} />I have the food, I go now</Act></div><div className="row wrap"><a className="btn sm" href={directions(r)} target="_blank" rel="noreferrer"><Navigation size={16} />See the way</a><a className="btn sm" href={`tel:+${r.phone}`}><Phone size={16} />Call</a><Act className="sm plain end" run={() => act(r, { do: 'leave' })}>I cannot take it</Act></div></article>)}
    {!!free.length && <h2>Waiting for a rider</h2>}{free.map((r) => <article className="ride-card" key={r.id}><div className="row"><b className="no grow">{r.no}</b>{r.km !== null && <span>{r.km} km</span>}<span className={'tag' + (r.ready ? ' green' : '')}>{r.ready ? 'Ready' : 'Cooking'}</span></div><p className="soft">{r.dishes.join(', ')}</p><Act className="lg" run={() => act(r, { do: 'take' })}>I take this one</Act></article>)}
    {!all.length && <div className="card"><Empty title="Nothing to bring right now">New deliveries show here by themselves. Keep this page open.{d.shop.phone && <a className="btn" href={`tel:${d.shop.phone.split(/[,/]/)[0].replace(/[^\d+]/g, '')}`}><Phone size={18} />Call the restaurant</a>}</Empty></div>}
    {!!ended.length && <><h2>Finished today</h2><div className="card flush list">{ended.map((r) => <div key={r.id}><b>{r.no}</b><span className="grow">{r.name}<span className="soft small" style={{ display: 'block' }}>{r.state === 'failed' ? `Not delivered: ${r.reason}` : clock(r.done_at!)}</span></span>{r.cash > 0 ? <span className={'tag ' + (r.handed_at ? 'green' : 'blue')}>{rs(r.cash)}{r.handed_at ? ' handed in' : ''}</span> : r.state === 'done' && <span className="tag green">Paid</span>}</div>)}</div></>}
    {box?.what === 'done' && <Finish r={d.rides.find((x) => x.id === box.job.id) ?? box.job} card={d.card} shop={d.shop} close={() => open(null)} act={act} />}{box?.what === 'fail' && <Fail r={box.job} close={() => open(null)} act={act} />}
  </div></div>;
}
const Head = ({ r, at }: { r: Job; at: Place | null }) => <><div className="row"><b className="no">{r.no}</b><b className="big grow cut">{r.name}</b>{at && r.lat !== null && r.lng !== null ? <span>{distance(at, { lat: r.lat, lng: r.lng }).toFixed(1)} km</span> : r.km !== null && <span>{r.km} km</span>}{r.state === 'accepted' && <span className={'tag' + (r.ready ? ' green' : '')}>{r.ready ? 'Ready' : 'Cooking'}</span>}</div><p className="address">{r.address || 'No address. Call the customer.'}</p>{r.note && <span className="tag amber" style={{ whiteSpace: 'normal' }}>{r.note}</span>}<p className="soft">{r.dishes.join(', ')}</p><p className="soft small">{showPhone(r.phone)}{r.eta_at && `, promised for ${clock(r.eta_at)}`}</p></>;
const Pay = ({ r }: { r: Job }) => <div className={'collect' + (r.owed ? '' : ' paid')}>{r.owed ? <><span>{r.pay === 'bank' ? 'Transfer not confirmed yet' : r.pay === 'card' ? 'Take the card machine' : 'Collect in cash'}</span><b>{rs(r.owed)}</b></> : <><span>Already paid</span><b>Collect nothing</b></>}</div>;
function Finish({ r, card, shop, close, act }: { r: Job; card: boolean; shop: Data['shop']; close: () => void; act: (r: Job, b: object) => Promise<void> }) {
  const [how, set] = useState<'cash' | 'card' | ''>(r.pay === 'bank' ? '' : r.pay), [ref, setRef] = useState(''), go = async (b: object) => { await act(r, { do: 'done', ...b }); toast(`Order ${r.no} is delivered. Well done.`); close(); };
  if (!r.owed) return <Sheet title={`Order ${r.no}`} onClose={close} foot={<Act className="go lg grow" run={() => go({})}><Check size={21} />The customer has the food</Act>}><p>It is already paid. Collect nothing.</p></Sheet>;
  return <Sheet title={`Order ${r.no}`} onClose={close} foot={<Act className="go lg grow" disabled={!how || (how === 'card' && ref.trim().length < 3)} run={() => go({ how, ref, expect: r.owed })}><Check size={21} />{how === 'cash' ? `I got ${rs(r.owed)} in cash` : how === 'card' ? 'The card payment went through' : 'Choose how they paid'}</Act>}>
    <div className="due"><span>The customer pays</span><b>{rs(r.owed)}</b></div>{r.pay === 'bank' && <p>The restaurant has not confirmed the bank transfer. Call them before you give out the food{shop.phone && <>: <a href={`tel:${shop.phone.split(/[,/]/)[0].replace(/[^\d+]/g, '')}`}>{shop.phone}</a></>}. Or collect the money here.</p>}
    <div className="portions"><button className={'opt' + (how === 'cash' ? ' on' : '')} aria-pressed={how === 'cash'} onClick={() => set('cash')}><Banknote size={22} /><b>Cash</b></button>{(card || r.pay === 'card') && <button className={'opt' + (how === 'card' ? ' on' : '')} aria-pressed={how === 'card'} onClick={() => set('card')}><CreditCard size={22} /><b>Card machine</b></button>}</div>
    {how === 'card' && <Text label="Number on the card slip" help="It is printed on the small paper from the machine. Never write down the card's own number." value={ref} set={setRef} maxLength={40} inputMode="numeric" autoFocus />}</Sheet>;
}
function Fail({ r, close, act }: { r: Job; close: () => void; act: (r: Job, b: object) => Promise<void> }) {
  const [why, set] = useState('');
  return <Sheet title={`Order ${r.no} was not delivered`} onClose={close} foot={<Act className="danger-fill lg grow" disabled={!why.trim()} run={async () => { await act(r, { do: 'fail', reason: why }); close(); }}>Tell the restaurant</Act>}><p className="soft">Call the customer first. If it really does not work, bring the food back.</p><Why list={['Nobody answered', 'The address is wrong', 'They do not want it any more', 'They could not pay', 'My bike broke down']} value={why} set={set} /></Sheet>;
}
