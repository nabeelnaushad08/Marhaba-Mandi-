// Offers on WhatsApp. By hand is free: the message is written, a person presses send for each customer or picks a WhatsApp
// group. By itself goes through WhatsApp Business, which charges for each message.
import { useEffect, useState } from 'react';
import { Check, Copy, MessageCircle, Send, Users } from 'lucide-react';
import type { CustomerGroup } from '../../shared/types';
import { get, post, uid } from '../api';
import { go, oops, toast, useStart } from '../store';
import { when } from '../print/docs';
import { Act, Empty, Seg, Sheet, Text } from '../ui';
import { waLink } from './Pay';

const READY = ['Marhaba {name}! This Friday our mutton mandi comes with free mint lime for the whole table. Come and sit with us.', 'Marhaba {name}! We miss you at the majlis. Show this message this week and get 10% off your bill.', 'Marhaba {name}, a happy birthday from all of us! Your dessert is on the house this month.'];
const STATES: Record<string, [string, string]> = { checking: ['Waiting for WhatsApp to approve', 'amber'], sending: ['Being sent', 'amber'], done: ['Sent', 'green'], stopped: ['Stopped', ''], refused: ['Not sent', 'red'] };
export function Messages({ groups }: { groups: CustomerGroup[] }) {
  const s = useStart(), [list, set] = useState<any[]>([]), [body, setBody] = useState(READY[0]), [to, setTo] = useState('all'), [n, count] = useState<number | null>(null), [how, setHow] = useState<'hand' | 'auto'>('hand'), [link, setLink] = useState<any>(null), [open, show] = useState<string | null>(null);
  const load = () => get('messages').then(set, oops), audience = to.startsWith('g:') ? { kind: 'group', id: to.slice(2) } : { kind: to }, label = { all: 'Everyone', regular: 'Regular guests', away: 'Not seen for 30 days', birthday: 'Birthday this month' }[to] ?? groups.find((g) => 'g:' + g.id === to)?.name ?? '';
  useEffect(() => { void load(); get('whatsapp').then(setLink, () => {}); }, []);
  useEffect(() => { count(null); post('messages/count', { audience }).then((r) => count(r.n), oops); }, [to]);
  const plain = body.replaceAll(' {name}', '').replaceAll('{name}', '').trim();
  return <><div className="sides"><section className="card col gap20">
    <h2>New message</h2>
    <div className="col gap6"><h3>Who gets it?</h3><div className="chips">{[['all', 'Everyone'], ['regular', 'Regulars, 5 visits or more'], ['away', 'Not seen for 30 days'], ['birthday', 'Birthday this month'], ...groups.map((g) => ['g:' + g.id, g.name])].map(([k, l]) => <button key={k} className={'chip' + (k === to ? ' on' : '')} onClick={() => setTo(k)}>{l}</button>)}</div><span className="soft small">{n === null ? 'Counting' : `${n} ${n === 1 ? 'customer' : 'customers'} said yes to offers in this group`}</span></div>
    <Text label="Message" help="{name} becomes the customer's name" area value={body} set={setBody} maxLength={900} />
    <div className="chips">{READY.map((r, i) => <button key={i} className="chip" onClick={() => setBody(r)}>{['Friday treat', 'We miss you', 'Birthday'][i]}</button>)}</div>
    <Seg value={how} set={setHow} list={[['hand', 'I press send, free'], ['auto', 'Sends by itself']]} />
    {how === 'auto' && (link?.connected ? <p className="soft">WhatsApp checks new wording first, which can take minutes or a day. Then it goes to everyone by itself. WhatsApp charges for each message.</p> : <p className="soft">This needs a WhatsApp Business connection. <button className="b" style={{ color: 'var(--brand)' }} onClick={() => go('/settings/whatsapp')}>Connect it in Settings</button></p>)}
    <Act className="main-btn lg" disabled={!n || !body.trim() || (how === 'auto' && !link?.connected)} run={async () => { const id = uid(); await post(`messages/${id}`, { body, how, audience, label }); await load(); if (how === 'hand') show(id); else toast('Started. You can leave this page.'); }}><Send size={20} />{how === 'hand' ? `Start sending to ${n ?? 0}` : `Send to ${n ?? 0} by itself`}</Act>
  </section>
  <div className="col gap20"><section className="card col"><h2>Post to a WhatsApp group</h2><p className="soft">Opens WhatsApp with the message ready. Choose your group or your status there, then press send.</p><div className="row wrap"><a className="btn main-btn" href={`https://wa.me/?text=${encodeURIComponent(plain)}`} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}><Users size={19} />Choose the group</a><Act run={async () => { await navigator.clipboard.writeText(plain); toast('Copied'); }}><Copy size={18} />Copy text</Act></div></section>
    <section className="col"><h2>Earlier messages</h2><div className="card flush list">{list.map((m) => { const [l, tone] = STATES[m.state] ?? [m.state, '']; return <button key={m.id} onClick={() => show(m.id)}><div className="grow"><div className="cut b">{m.body}</div><div className="soft small">{when(m.at)}, {m.sent ?? 0} of {m.people} sent{m.failed ? `, ${m.failed} failed` : ''}</div>{m.reason && <div className="small" style={{ color: 'var(--red)' }}>{m.reason}</div>}</div><span className={'tag ' + tone}>{m.how === 'hand' && m.state === 'sending' ? `${m.waiting} left` : l}</span></button>; })}{!list.length && <Empty title="No messages yet" />}</div></section></div></div>
  {open && <Sending id={open} close={() => { show(null); void load(); }} shop={s.settings.shop.name} />}</>;
}
function Sending({ id, close, shop }: { id: string; close: () => void; shop: string }) {
  const [d, set] = useState<any>(null), load = () => get(`messages/${id}`).then(set, oops);
  useEffect(() => { void load(); }, [id]);
  if (!d) return null;
  const wait = d.sends.filter((x: any) => x.state === 'waiting'), next = wait[0], hand = d.message.how === 'hand', text = next && d.message.body.replaceAll('{name}', next.name || 'friend');
  const mark = async (skip: boolean) => { await post(`sends/${next.id}`, { skip }); await load(); };
  return <Sheet title={hand && next ? `Send to ${next.name || next.phone}` : 'Message'} onClose={close}>
    {hand && next && ['sending'].includes(d.message.state) ? <><div className="card" style={{ background: 'var(--green-tint)', borderColor: 'transparent', whiteSpace: 'pre-wrap' }}>{text}</div>
      <a className="btn go lg" href={waLink(next.phone, text)} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }} onClick={() => void mark(false).catch(oops)}><MessageCircle size={21} />Open WhatsApp and send</a><p className="soft center">Press send in WhatsApp, then come back here. The next customer is ready. {wait.length} left.</p><div className="row"><Act className="grow" run={() => mark(true)}>Skip this one</Act><Act className="grow danger" run={async () => { await post(`messages/${id}/stop`); close(); }}>Stop here</Act></div></>
      : <><p style={{ whiteSpace: 'pre-wrap' }}>{d.message.body}</p>{['checking', 'sending'].includes(d.message.state) && <Act className="danger" run={async () => { await post(`messages/${id}/stop`); close(); }}>Stop sending</Act>}</>}
    <div className="card flush list">{d.sends.filter((x: any) => x.state !== 'waiting').map((x: any) => <div key={x.id}><span className="grow">{x.name || x.phone}{x.error && <span className="small" style={{ color: 'var(--red)' }}>, {x.error}</span>}</span>{x.state === 'failed' ? <span className="tag red">Failed</span> : x.state === 'skipped' ? <span className="tag">Skipped</span> : <span className="tag green"><Check size={14} />{x.state === 'read' ? 'Read' : x.state === 'delivered' ? 'Arrived' : 'Sent'}</span>}</div>)}</div>
    <p className="soft small">Sent as {shop}</p></Sheet>;
}
