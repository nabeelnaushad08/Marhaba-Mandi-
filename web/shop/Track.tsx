// The customer's own page for one order: what is happening, where the rider is, and sending the bank slip.
import { Credit } from '../Credit';
import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Phone, Upload } from 'lucide-react';
import { rs } from '../../shared/calc';
import { type PayWay, PAY, distance, rideMinutes } from '../../shared/online';
import { LOGO } from '../../shared/settings';
import { slipFile, sendFile } from '../api';
import { oops, paint, toast } from '../store';
import { clock } from '../print/docs';
import { Act, Empty, Sure, Toasts, mins, sound } from '../ui';
import { MapView, type Pin } from '../Map';
import { shopCall } from './Shop';

const tel = (p: string) => `tel:${p.split(/[,/]/)[0].replace(/[^\d+]/g, '').replace(/^94(\d{9})$/, '+94$1')}`;
export default function Track() {
  const token = location.pathname.split('/')[2] ?? '', [t, put] = useState<any>(null), [bad, fail] = useState(''), was = useRef(''), late = useRef(0), over = t && ['done', 'declined', 'cancelled'].includes(t.state);
  const set = (x: any) => { late.current = Date.now() - x.now; const key = `${x.state}${x.here_at ? 'h' : ''}${x.money}`; if (was.current && was.current !== key) sound('ready'); was.current = key; paint(x.shop.colour); document.title = `Your order from ${x.shop.name}`; put(x); fail(''); };
  const load = () => shopCall(`t/${token}`).then(set, (e) => { if (!was.current || e.status === 404) fail(e.message); });
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (over) return; const i = setInterval(() => { if (!document.hidden) void load(); }, t?.state === 'out' ? 8000 : 12000), f = () => { if (!document.hidden) void load(); }; document.addEventListener('visibilitychange', f); return () => { clearInterval(i); document.removeEventListener('visibilitychange', f); }; }, [over, t?.state]);
  if (!t) return bad ? <main className="shop"><Empty title="This order did not open">{bad}<a className="btn" href="/order">To the menu</a></Empty></main> : <div className="splash"><img src={LOGO.full} alt="Marhaba Mandi" width={702} height={900} /></div>;
  const deliver = t.type === 'deliver', spot = t.rider?.spot, away = spot && t.to ? distance(spot, t.to) : null, seen = spot ? Date.now() - late.current - spot.at : 0, left = t.eta_at ? Math.round((t.eta_at - (Date.now() - late.current)) / 60000) : null;
  const [title, about] = ({
    new: t.pay === 'bank' && t.money === 'due' ? ['Send the bank slip', 'We start when we see the money. Without a slip the order ends by itself after an hour.'] : t.money === 'slip' ? ['We are checking your slip', 'Keep this page open. It changes by itself.'] : ['Waiting for the restaurant', 'We are looking at your order. This page changes by itself.'],
    accepted: t.ready ? [deliver ? 'Your food is ready' : 'Your food is ready to collect', deliver ? 'It leaves with a rider any moment.' : `Come to ${t.shop.address}.`] : ['We are cooking for you', left !== null && left > 0 ? `About ${left} minutes, at ${clock(t.eta_at)}` : 'It will not be long now'],
    out: t.here_at ? ['Your rider is at the door', t.owed && t.money !== 'slip' ? `Please have ${rs(t.owed)} ready.` : 'Enjoy your meal.'] : ['Your food is on the way', away !== null && seen < 180000 ? (away < 0.15 ? 'Almost at your door' : `About ${rideMinutes(away)} minutes away`) : left !== null && left > 0 ? `Expected at ${clock(t.eta_at)}` : 'It will not be long now'],
    failed: ['We could not deliver it', `${t.reason ? t.reason + '. ' : ''}Please call us.`], done: [deliver ? 'Delivered' : 'Collected', `At ${clock(t.done_at)}. Thank you, and marhaba again soon.`], declined: ['We cannot make this order', `${t.reason}.${t.slips ? ' If you already sent the money, we give it back. Please call us.' : ''}`], cancelled: ['This order was cancelled', t.reason ? `${t.reason}.` : ''],
  } as Record<string, [string, string]>)[t.state];
  const steps = deliver ? ['Received', 'Cooking', 'On the way', 'Delivered'] : ['Received', 'Cooking', 'Ready', 'Collected'], at = t.state === 'done' ? 4 : t.state === 'out' ? 2 : t.state === 'accepted' ? (t.ready ? 2 : 1) : 0, ended = ['declined', 'cancelled', 'failed'].includes(t.state);
  const pins: Pin[] = [...(t.to ? [{ ...t.to, kind: 'home' as const, label: 'You' }] : []), ...(spot ? [{ lat: spot.lat, lng: spot.lng, kind: 'rider' as const, label: t.rider.name }] : t.shop.lat ? [{ lat: t.shop.lat, lng: t.shop.lng, kind: 'shop' as const, label: t.shop.name }] : [])];
  return <main className="shop track"><header className="shop-top"><img src={t.shop.logo || LOGO.symbol} alt="" /><div className="grow"><h1>{t.shop.name}</h1><p>Order {t.no || t.code}</p></div>{t.shop.phone && <a href={tel(t.shop.phone)} aria-label="Call the restaurant"><Phone size={21} /></a>}</header>
    <section className={'now' + (ended ? ' ended' : '')} aria-live="polite"><h2>{title}</h2><p>{about}</p>{!ended && <ol>{steps.map((s, i) => <li key={s} className={i < at || t.state === 'done' ? 'did' : i === at ? 'on' : ''}><i>{(i < at || t.state === 'done') && <Check size={15} strokeWidth={3} />}</i>{s}</li>)}</ol>}</section>
    {t.owed > 0 && !over && <Money t={t} token={token} set={set} />}
    {t.money === 'paid' && <p className="shop-say paid"><Check size={18} />{rs(t.total)} is paid. Thank you.{t.bill && <a href={`/r/${t.bill}`}>See the bill</a>}</p>}
    {deliver && t.state === 'out' && <section className="shop-box flush"><MapView pins={pins} high={290} />{t.rider && <div className="row" style={{ padding: '12px 16px' }}><div className="grow"><b>{t.rider.name}</b> brings your food<div className="soft small">{spot ? `Seen on the map ${seen < 60000 ? 'just now' : `${mins(seen)} ago`}` : 'The place shows when the rider shares it'}</div></div>{t.rider.phone && <a className="btn" href={tel(t.rider.phone)}><Phone size={18} />Call</a>}</div>}</section>}
    <section className="shop-box col gap6">{t.lines.map((l: any) => <div className="sum" key={l.id}><span>{l.qty} {l.name}{l.portion && `, ${l.portion}`}{(!!l.extras.length || l.note) && <span className="soft small" style={{ display: 'block' }}>{[...l.extras, l.note].filter(Boolean).join(', ')}</span>}</span><span>{rs(l.price * l.qty)}</span></div>)}
      {t.sums?.offers.map((x: any) => <div className="sum off" key={x.id}><span>{x.name}</span><span>-{rs(x.amount)}</span></div>)}{t.sums?.manual > 0 && <div className="sum off"><span>Discount</span><span>-{rs(t.sums.manual)}</span></div>}{t.sums?.charges.map((x: any) => <div className="sum" key={x.id}><span>{x.name}</span><span>{rs(x.amount)}</span></div>)}{deliver && <div className="sum"><span>Delivery</span><span>{t.sums?.delivery ? rs(t.sums.delivery) : 'Free'}</span></div>}<div className="sum total"><span>Total</span><span>{rs(t.total)}</span></div>{t.address && <p className="soft">To {t.address}</p>}</section>
    {t.state === 'new' && <Sure ask={t.slips ? 'You already sent a slip. Cancel anyway? Then call us about the money.' : 'Cancel this order?'} yes="Yes, cancel" run={async () => set(await shopCall(`t/${token}/cancel`, {}))}>Cancel this order</Sure>}
    <a className="btn" href="/order">{over ? 'Order again' : 'To the menu'}</a><p className="soft small center">Keep this page to follow your order. Anyone with its link can see it, so share it only with people you trust.</p><Credit /><Toasts /></main>;
}
function Money({ t, token, set }: { t: any; token: string; set: (x: any) => void }) {
  const file = useRef<HTMLInputElement>(null), a = t.account, others = (['cash', 'card', 'bank'] as PayWay[]).filter((w) => t.ways[w] && w !== t.pay), copy = (v: string) => navigator.clipboard?.writeText(v).then(() => toast('Copied'), () => toast('Hold the text to copy it', true));
  const swap = others.length > 0 && ['due', 'refused'].includes(t.money) && <div className="row wrap small"><span className="soft">Pay another way:</span>{others.map((w) => <Act key={w} className="sm" run={async () => set(await shopCall(`t/${token}/pay`, { pay: w }))}>{PAY[w]}</Act>)}</div>;
  if (t.pay !== 'bank' && t.money !== 'slip') return <section className="shop-box col"><div className="sum"><span className="b">{t.pay === 'cash' ? 'To pay in cash' : 'To pay on our card machine'}</span><b>{rs(t.owed)}</b></div>{swap}</section>;
  const Row = ({ label, v, big }: { label: string; v: string; big?: boolean }) => <button className="bank-row" onClick={() => copy(v)}><span className="soft small">{label}</span><b className={big ? 'big' : ''}>{v}</b><Copy size={17} /></button>;
  return <section className="shop-box col"><h2>{t.money === 'slip' ? 'Your slip is with us' : 'Bank transfer'}</h2>{t.money === 'refused' && <p className="shop-say shut">The slip was not right: {t.slip_note}. Please send it again.</p>}
    {t.money === 'slip' ? <p className="soft">Sent at {clock(t.slip_at)}. We compare it with our bank account.</p> : a ? <div className="bank"><Row label="Amount" v={rs(t.owed)} big /><Row label="Account number" v={a.number} big /><Row label="Name" v={a.name} /><Row label="Bank" v={[a.bank, a.branch].filter(Boolean).join(', ')} /><Row label="Write this in the transfer" v={t.code} /></div> : <p>Please call us for the bank account.</p>}
    <input ref={file} type="file" accept="image/*,application/pdf" hidden aria-label="Bank slip" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) try { set(await sendFile(`/shop/t/${token}/slip`, await slipFile(f))); toast('We have your slip. Thank you.'); } catch (x) { oops(x); } }} /><Act className={t.money === 'slip' ? '' : 'main-btn lg'} run={async () => file.current?.click()}><Upload size={19} />{t.money === 'slip' ? 'Send another slip' : 'Send the bank slip'}</Act>{swap}</section>;
}
