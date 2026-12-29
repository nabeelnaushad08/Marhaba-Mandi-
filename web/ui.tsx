import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Delete, Minus, Plus, X } from 'lucide-react';
import { type Perm } from '../shared/access';
import { Refused, get, pinKey } from './api';
import { closeToast, now, oops, set as put, use } from './store';

export function Sheet({ title, onClose, children, foot, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, key = (e: KeyboardEvent) => { if (e.key === 'Escape' && box.current === [...document.querySelectorAll('.sheet')].at(-1)) onClose(); };
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); before?.focus?.(); };
  }, []);
  return <div className="veil" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className={'sheet' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" tabIndex={-1} ref={box}>
      <header><h2 className="grow">{title}</h2><button className="btn icon sm plain" aria-label="Close" onClick={onClose}><X size={22} /></button></header>
      <div className="body">{children}</div>{foot && <footer>{foot}</footer>}
    </div></div>;
}
/** A button that shows it is working and cannot be pressed twice. */
export function Act({ run, className = '', children, disabled, ...rest }: { run: () => unknown; className?: string; children: ReactNode; disabled?: boolean; 'aria-label'?: string; title?: string; autoFocus?: boolean }) {
  const [busy, set] = useState(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  return <button type="button" className={'btn ' + className} disabled={disabled || busy} aria-busy={busy} {...rest} onClick={async () => { set(true); try { await run(); } catch (e) { oops(e); } finally { if (alive.current) set(false); } }}>{children}</button>;
}
export const Field = ({ label, help, children }: { label: ReactNode; help?: ReactNode; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{help && <small>{help}</small>}</label>;
type TextProps = { value: string; set: (v: string) => void; label?: string; help?: ReactNode; area?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value'>;
export function Text({ value, set, label, help, area, ...x }: TextProps) {
  const el = area ? <textarea className="input" value={value} onChange={(e) => set(e.target.value)} placeholder={x.placeholder} maxLength={x.maxLength} /> : <input className="input" value={value} onChange={(e) => set(e.target.value)} {...x} />;
  return label ? <Field label={label} help={help}>{el}</Field> : el;
}
/** Money typed in rupees, kept in cents. */
export function Money({ cents, set, label, help, ...x }: { cents: number | null; set: (v: number | null) => void; label?: string; help?: ReactNode; placeholder?: string; autoFocus?: boolean; 'aria-label'?: string }) {
  const show = (c: number | null) => (c === null ? '' : String(c / 100)), [t, setT] = useState(show(cents)), read = (s: string) => (s.trim() === '' ? null : Math.round(Number(s.replace(/,/g, '')) * 100));
  useEffect(() => { if (read(t) !== cents) setT(show(cents)); }, [cents]);
  const el = <input className="input" inputMode="decimal" value={t} {...x} onFocus={(e) => e.target.select()} onChange={(e) => { const v = e.target.value.replace(/[^\d.,]/g, ''); setT(v); const n = read(v); if (n === null || Number.isFinite(n)) set(n); }} />;
  return label ? <Field label={label} help={help}>{el}</Field> : el;
}
export const Switch = ({ on, set, label, about }: { on: boolean; set: (v: boolean) => void; label: string; about?: string }) => <div className="row"><div className="grow"><div className="b">{label}</div>{about && <div className="soft small">{about}</div>}</div><button type="button" role="switch" aria-checked={on} aria-label={label} className={'switch' + (on ? ' on' : '')} onClick={() => set(!on)} /></div>;
export const Seg = <T extends string>({ value, set, list, label }: { value: T; set: (v: T) => void; list: [T, ReactNode][]; label?: string }) => <div className="seg" role="group" aria-label={label}>{list.map(([k, l]) => <button type="button" key={k} aria-pressed={k === value} className={k === value ? 'on' : ''} onClick={() => set(k)}>{l}</button>)}</div>;
export const Step = ({ n, set, min = 1, max = 500, lg }: { n: number; set: (n: number) => void; min?: number; max?: number; lg?: boolean }) => <div className={'step' + (lg ? ' lg' : '')}><button type="button" aria-label="Less" disabled={n <= min} onClick={() => set(n - 1)}><Minus size={18} /></button><b aria-live="polite">{n}</b><button type="button" aria-label="More" disabled={n >= max} onClick={() => set(n + 1)}><Plus size={18} /></button></div>;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><b>{title}</b>{children}</div>;
export const Pic = ({ src, name, small }: { src: string; name: string; small?: boolean }) => src ? <img className={'pic' + (small ? ' s' : '')} src={src} alt="" loading="lazy" /> : <span className={'pic none' + (small ? ' s' : '')} aria-hidden="true">{name.split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>;
/** The number keys. Works with the keyboard too. */
export function Pad({ press, dot }: { press: (k: string) => void; dot?: string }) {
  const f = useRef(press), el = useRef<HTMLDivElement>(null); f.current = press;
  useEffect(() => { const h = (e: KeyboardEvent) => { if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName)) return; const top = [...document.querySelectorAll('.sheet')].at(-1); if (top && !top.contains(el.current)) return; if (/^\d$/.test(e.key)) f.current(e.key); if (e.key === 'Backspace') f.current('<'); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);
  return <div className="pad" ref={el}>{['1', '2', '3', '4', '5', '6', '7', '8', '9', dot ?? '', '0', '<'].map((k, i) => k ? <button type="button" key={i} aria-label={k === '<' ? 'Delete' : k} onClick={() => press(k)}>{k === '<' ? <Delete size={24} /> : k}</button> : <span key={i} />)}</div>;
}
export function Pin({ onPin, length = 4 }: { onPin: (pin: string) => Promise<unknown>; length?: number }) {
  const [v, set] = useState(''), [busy, wait] = useState(false), [bad, wrong] = useState('');
  const press = async (k: string) => {
    if (busy) return; wrong('');
    const n = k === '<' ? v.slice(0, -1) : (v + k).slice(0, length); set(n);
    if (n.length === length && k !== '<') { wait(true); try { await onPin(n); } catch (e) { wrong((e as Error).message); } set(''); wait(false); }
  };
  return <div className="col gap20"><div className="pin-dots" aria-label={`${v.length} of ${length} typed`}>{Array.from({ length }, (_, i) => <i key={i} className={i < v.length ? 'on' : ''} />)}</div><p className="center" role="status" style={{ color: bad ? 'var(--red)' : 'var(--soft)', minHeight: 22 }}>{bad || (busy ? 'Checking' : `Type the ${length} numbers`)}</p><Pad press={press} /></div>;
}

// Something only a manager may do: the manager types a PIN on this screen and it goes on.
let ask: ((x: { perm: Perm; done: (a: { user_id: string; key: string } | null) => void }) => void) | null = null;
export async function withApproval<T>(perm: Perm, run: (approval?: { user_id: string; key: string }) => Promise<T>): Promise<T | null> {
  try { return await run(); } catch (e) {
    if (!(e instanceof Refused && e.code === 'approval') || !ask) throw e;
    for (;;) {
      const a = await new Promise<{ user_id: string; key: string } | null>((done) => ask!({ perm, done }));
      if (!a) return null;
      try { return await run(a); } catch (x) { if (x instanceof Refused && (x.code === 'approval' || x.status === 401)) { oops(x); continue; } throw x; }
    }
  }
}
export function Approval() {
  const [q, set] = useState<{ perm: Perm; done: (a: { user_id: string; key: string } | null) => void } | null>(null), [list, setList] = useState<{ id: string; name: string }[] | null>(null), [who, pick] = useState('');
  useEffect(() => { ask = (x) => { pick(''); setList(null); set(x); get('approvers/' + x.perm).then((l) => { setList(l); if (l.length === 1) pick(l[0].id); }, oops); }; return () => { ask = null; }; }, []);
  if (!q) return null;
  const end = (a: { user_id: string; key: string } | null) => { set(null); q.done(a); };
  return <Sheet title="A manager has to allow this" onClose={() => end(null)}>
    {list && !list.length && <Empty title="Nobody can allow this yet">The owner can give a manager a PIN in Settings, Staff.</Empty>}
    {list && !!list.length && <div className="chips">{list.map((x) => <button key={x.id} className={'chip' + (x.id === who ? ' on' : '')} onClick={() => pick(x.id)}>{x.name}</button>)}</div>}
    {who && <Pin key={who} onPin={async (p) => end({ user_id: who, key: await pinKey(who, p) })} />}
  </Sheet>;
}
export function sound(kind: 'new' | 'ready') {
  try {
    const a = ((window as any).__a ??= new AudioContext()) as AudioContext; void a.resume();
    (kind === 'new' ? [660, 880] : [880, 1175, 1568]).forEach((f, i) => { const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + i * 0.17; o.frequency.value = f; o.connect(g).connect(a.destination); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3); o.start(t); o.stop(t + 0.32); });
  } catch { /* no sound on this device */ }
}
export const useNow = (every = 15000) => { const [t, set] = useState(Date.now()); useEffect(() => { const i = setInterval(() => set(Date.now()), every); return () => clearInterval(i); }, [every]); return t; };
export const mins = (ms: number) => { const m = Math.max(0, Math.floor(ms / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
export const me = () => now().start!.user;
/** For things that cannot be undone: the first press asks, the second one does it. */
export function Sure({ run, children, ask, yes = 'Yes, remove', className = '' }: { run: () => unknown; children: ReactNode; ask: string; yes?: string; className?: string }) {
  const [on, set] = useState(false);
  if (!on) return <button type="button" className={'btn danger ' + className} onClick={() => set(true)}>{children}</button>;
  return <div className="row wrap" style={{ background: 'var(--red-tint)', borderRadius: 12, padding: '10px 12px' }}><span className="grow" style={{ minWidth: 160 }}>{ask}</span><button type="button" className="btn sm" onClick={() => set(false)}>No, keep it</button><Act className="sm danger-fill" run={run}>{yes}</Act></div>;
}
export function Toasts() { const t = use((s) => s.toasts); return <div className="toasts" aria-live="assertive">{t.map((x) => <div key={x.id} className={'toast' + (x.bad ? ' bad' : '')} role="status"><span className="grow">{x.text}</span>{x.act && <button onClick={() => { x.act!.run(); closeToast(x.id); }}>{x.act.label}</button>}<button className="shut" aria-label="Close this message" onClick={() => closeToast(x.id)}><X size={18} /></button></div>)}</div>; }
