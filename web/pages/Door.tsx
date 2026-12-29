// Signing in: staff tap their name and type a PIN, owners use a password, and a new tablet is let in with a code.
import { useEffect, useState } from 'react';
import { ArrowLeft, KeyRound, TabletSmartphone } from 'lucide-react';
import type { Shop } from '../../shared/settings';
import { DEFAULTS, LOGO } from '../../shared/settings';
import { ROLES, type Role } from '../../shared/access';
import { get, passwordKey, pinKey, post } from '../api';
import { oops, paint, refresh } from '../store';
import { Act, Pin, Text } from '../ui';
import { Credit } from '../Credit';

interface State { setup: boolean; device: { name: string } | null; staff: { id: string; name: string; role: Role }[]; shop: Shop }
export default function Door() {
  const [d, set] = useState<State | null>(null), [view, go] = useState<'staff' | 'owner' | 'code'>('staff'), [who, pick] = useState<State['staff'][0] | null>(null), [lost, setLost] = useState(false);
  const load = () => get<State>('door').then((x) => { setLost(false); set(x); paint(x.shop.colour); if (!x.device || !x.staff.length) go((v) => (v === 'staff' ? 'owner' : v)); else go('staff'); }, () => setLost(true));
  useEffect(() => { void load(); }, []);
  const shop = d?.shop ?? DEFAULTS.shop;
  return <div className="door">
    <div className="side">
      <img src={shop.logo || LOGO.full} alt="" />
      <h1 className={shop.logo ? '' : 'sr'}>{shop.name}</h1>
      {shop.name2 && <div className="ar" lang="ar" dir="rtl" style={{ textAlign: 'left' }}>{shop.name2}</div>}
      <p className="hide-s">{shop.line}</p>
    </div>
    <div className="form"><div>
      {lost && <div className="col"><h1>No internet</h1><p className="soft">Check the Wi-Fi or mobile data of this device, then try again.</p><Act className="main-btn" run={load}>Try again</Act></div>}
      {!lost && !d && <p className="soft center">Opening</p>}
      {d?.setup && <Setup />}
      {d && !d.setup && view === 'staff' && !who && <><h1>Who is working?</h1><div className="people">{d.staff.map((s) => <button key={s.id} className="face" onClick={() => pick(s)}><span className="avatar">{s.name[0]?.toUpperCase()}</span><span className="b">{s.name}</span><span className="soft small">{ROLES[s.role].name}</span></button>)}</div><button className="btn plain" onClick={() => go('owner')}><KeyRound size={18} />Sign in with a password</button></>}
      {d && !d.setup && view === 'staff' && who && <><div className="row"><button className="btn icon" aria-label="Back" onClick={() => pick(null)}><ArrowLeft size={20} /></button><h1>{who.name}</h1></div><Pin onPin={async (p) => { await post('pin', { user_id: who.id, key: await pinKey(who.id, p) }); await refresh(); }} /></>}
      {d && !d.setup && view === 'owner' && <Owner back={d.device && d.staff.length ? () => go('staff') : undefined} code={d.device ? undefined : () => go('code')} />}
      {d && view === 'code' && <Code back={() => go('owner')} done={load} />}
      <Credit />
    </div></div>
  </div>;
}
function Setup() {
  const [f, set] = useState({ code: '', name: '', username: '', password: '', again: '' }), [starter, menu] = useState(true), put = (k: keyof typeof f) => (v: string) => set({ ...f, [k]: v });
  return <form className="col gap20" onSubmit={(e) => e.preventDefault()}>
    <div><h1>Set up the restaurant</h1><p className="soft">This makes the owner's sign-in. Staff come next, in Settings.</p></div>
    <Text label="Set-up code" value={f.code} set={put('code')} autoComplete="off" /><Text label="Your name" value={f.name} set={put('name')} autoComplete="name" />
    <Text label="Username" value={f.username} set={put('username')} autoComplete="username" autoCapitalize="none" />
    <div className="two"><Text label="Password" type="password" value={f.password} set={put('password')} autoComplete="new-password" /><Text label="Password again" type="password" value={f.again} set={put('again')} autoComplete="new-password" /></div>
    <label className="row"><input type="checkbox" checked={starter} onChange={(e) => menu(e.target.checked)} style={{ width: 20, height: 20 }} /><span>Start with a sample mandi menu I can change</span></label>
    <Act className="main-btn lg" run={async () => { if (f.password.length < 8) throw new Error('Use at least 8 letters or numbers for the password'); if (f.password !== f.again) throw new Error('The two passwords are not the same'); await post('setup', { code: f.code, name: f.name, username: f.username, key: await passwordKey(f.username, f.password), starter }); await refresh(); }}>Open the restaurant</Act>
  </form>;
}
function Owner({ back, code }: { back?: () => void; code?: () => void }) {
  const [u, setU] = useState(''), [p, setP] = useState(''), [busy, wait] = useState(false);
  return <form className="col gap20" onSubmit={async (e) => { e.preventDefault(); wait(true); try { await post('login', { username: u, key: await passwordKey(u, p) }); await refresh(); } catch (x) { oops(x); } wait(false); }}>
    <div className="row">{back && <button type="button" className="btn icon" aria-label="Back" onClick={back}><ArrowLeft size={20} /></button>}<h1>Sign in</h1></div>
    <Text label="Username" value={u} set={setU} autoComplete="username" autoCapitalize="none" /><Text label="Password" type="password" value={p} set={setP} autoComplete="current-password" />
    <button className="btn main-btn lg" disabled={busy || !u || !p}>{busy ? 'Signing in' : 'Sign in'}</button>
    {code && <button type="button" className="btn plain" onClick={code}><TabletSmartphone size={18} />Set up this device for staff with a code</button>}
  </form>;
}
function Code({ back, done }: { back: () => void; done: () => Promise<unknown> }) {
  const [c, set] = useState('');
  return <div className="col gap20"><div className="row"><button className="btn icon" aria-label="Back" onClick={back}><ArrowLeft size={20} /></button><h1>Set up this device</h1></div>
    <p className="soft">The owner makes the code in Settings, Staff and devices. It works for 15 minutes.</p>
    <Text label="Code" value={c} set={(v) => set(v.toUpperCase())} placeholder="ABCD-2345" autoComplete="off" />
    <Act className="main-btn lg" disabled={c.length < 8} run={async () => { await post('pair', { code: c }); await done(); }}>Let this device in</Act></div>;
}
