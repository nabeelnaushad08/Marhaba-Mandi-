// WhatsApp, two ways. "By hand": the system lists the people and opens WhatsApp with the message written, and a person presses
// send. It is free. "By itself": through Meta's official WhatsApp Business Platform, which charges for each message.
// Nothing here drives a normal WhatsApp account, because numbers are banned for that.
import { type AppEnv, type Ctx, HttpError, all, audit, arr, hex, id, keep, one, oneOf, random, sameText, save, setting, sha256, stmt, str } from './lib';
import { local, rs } from '../shared/calc';
import type { Settings } from '../shared/settings';
import type { Order } from '../shared/types';
import { strongOnly } from './auth';

interface Box { phone_id: string; waba_id: string; shown: string; token: string; secret: string; verify: string }
const raw = (s: string) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0)), b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)));
async function vault(env: AppEnv) {
  if (!env.VAULT_KEY) throw new HttpError(503, 'The server is missing its VAULT_KEY, so nothing secret can be kept. See README.');
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.VAULT_KEY)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/** Access keys are locked with the server's own secret, so the database or a backup alone cannot open them. */
export async function lock(env: AppEnv, name: string, value: unknown) { const iv = crypto.getRandomValues(new Uint8Array(12)); return keep(env, name, { iv: b64(iv), box: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await vault(env), new TextEncoder().encode(JSON.stringify(value)))) }); }
export async function unlock<T>(env: AppEnv, name: string): Promise<T | null> { const r = await setting<{ iv: string; box: string }>(env, name); return r ? JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw(r.iv) }, await vault(env), raw(r.box)))) : null; }

class WaError extends Error { constructor(public code: number, public status: number, m: string) { super(m); } }
async function graph(env: AppEnv, box: Pick<Box, 'token'>, path: string, json?: unknown): Promise<any> {
  const r = await fetch(`${env.TEST_GRAPH ?? 'https://graph.facebook.com'}/v27.0/${path}`, { method: json ? 'POST' : 'GET', headers: { authorization: `Bearer ${box.token}`, 'content-type': 'application/json' }, body: json ? JSON.stringify(json) : undefined, signal: AbortSignal.timeout(20000) });
  const d: any = await r.json().catch(() => null);
  if (!r.ok || !d) throw new WaError(d?.error?.code ?? 0, r.status, String(d?.error?.error_user_msg ?? d?.error?.message ?? `WhatsApp answered with an error (${r.status})`).slice(0, 300));
  return d;
}
export async function connection(c: Ctx) { const b = c.env.VAULT_KEY ? await unlock<Box>(c.env, '_wa') : null; return { ready: !!c.env.VAULT_KEY, connected: b && { shown: b.shown }, hook: `${c.url.origin}/hook/whatsapp`, verify: b?.verify ?? '' }; }
export async function connect(c: Ctx) {
  strongOnly(c);
  const b = { phone_id: str(c.body.phone_id, 'Phone number ID', 40, true), waba_id: str(c.body.waba_id, 'Business account ID', 40, true), token: str(c.body.token, 'Access token', 600, true), secret: str(c.body.secret, 'App secret', 100, true), verify: random(12) };
  if (!/^\d+$/.test(b.phone_id + b.waba_id)) throw new HttpError(400, 'The two IDs are numbers only');
  let d; try { d = await graph(c.env, b, `${b.phone_id}?fields=display_phone_number,verified_name`); } catch (e) { throw new HttpError(400, `WhatsApp did not accept this: ${(e as Error).message}`); }
  await save(c.env, [await lock(c.env, '_wa', { ...b, shown: `${d.verified_name ?? ''} ${d.display_phone_number ?? ''}`.trim() }), audit(c, 'Connected WhatsApp', d.display_phone_number)]);
  return { ok: true };
}
export async function disconnect(c: Ctx) { strongOnly(c); await save(c.env, [stmt(c.env, `DELETE FROM settings WHERE key = '_wa'`), audit(c, 'Disconnected WhatsApp')]); return { ok: true }; }

const AUDIENCES = ['all', 'regular', 'away', 'birthday', 'group', 'chosen'] as const;
/** Only people who said yes to offers. */
async function people(env: AppEnv, a: { kind: (typeof AUDIENCES)[number]; id?: string; ids?: string[] }) {
  const base = 'SELECT c.id, c.name, c.phone FROM customers c', yes = 'c.offers_ok = 1', bought = `(SELECT count(*) FROM orders o WHERE o.customer_id = c.id AND o.status = 'paid')`, month = String(local(Date.now()).getUTCMonth() + 1).padStart(2, '0');
  if (a.kind === 'regular') return all(env, `${base} WHERE ${yes} AND ${bought} >= 5`);
  if (a.kind === 'away') return all(env, `${base} WHERE ${yes} AND (SELECT max(opened_at) FROM orders o WHERE o.customer_id = c.id AND o.status = 'paid') < ?`, Date.now() - 30 * 864e5);
  if (a.kind === 'birthday') return all(env, `${base} WHERE ${yes} AND c.birthday LIKE ?`, month + '-%');
  if (a.kind === 'group') return all(env, `${base} JOIN group_members g ON g.customer_id = c.id AND g.group_id = ? WHERE ${yes}`, id(a.id));
  if (a.kind === 'chosen') return all(env, `${base} WHERE ${yes} AND c.id IN (SELECT value FROM json_each(?))`, JSON.stringify(arr(a.ids, 'Customers', 1000).map((x) => id(x))));
  return all(env, `${base} WHERE ${yes}`);
}
const audience = (b: any) => ({ kind: oneOf(b?.kind, AUDIENCES, 'Who it is for'), id: b?.id, ids: b?.ids });
export const count = async (c: Ctx) => ({ n: (await people(c.env, audience(c.body.audience))).length });
export const messages = (c: Ctx) => all(c.env, `SELECT m.*, count(s.id) people, sum(s.state = 'waiting') waiting, sum(s.state IN ('sent','delivered','read')) sent, sum(s.state = 'failed') failed FROM messages m LEFT JOIN message_sends s ON s.message_id = m.id GROUP BY m.id ORDER BY m.at DESC LIMIT 60`);
export async function message(c: Ctx) { const mid = id(c.params[0]); return { message: await one(c.env, 'SELECT * FROM messages WHERE id = ?', mid), sends: await all(c.env, 'SELECT id, name, phone, state, error FROM message_sends WHERE message_id = ? ORDER BY rowid', mid) }; }
export async function startMessage(c: Ctx) {
  const mid = id(c.params[0]), body = str(c.body.body, 'Message', 900, true), how = oneOf(c.body.how, ['hand', 'auto'] as const, 'How to send'), a = audience(c.body.audience), to = await people(c.env, a);
  if (!to.length) throw new HttpError(400, 'Nobody in this group has said yes to offers yet');
  let template = '';
  if (how === 'auto') {
    if (!(await setting(c.env, '_wa'))) throw new HttpError(400, 'Connect WhatsApp Business in Settings first, or send by hand');
    if (/^\{name\}|\{name\}$/.test(body)) throw new HttpError(400, 'WhatsApp does not allow the name as the very first or last word');
    template = 'offer_' + (await sha256(body)).slice(0, 20);
  }
  await save(c.env, [
    stmt(c.env, 'INSERT INTO messages (id, body, audience, how, template, state, at, by_name) VALUES (?,?,?,?,?,?,?,?)', mid, body, str(c.body.label, 'Group', 60) || a.kind, how, template, how === 'auto' ? 'checking' : 'sending', Date.now(), c.user.name),
    stmt(c.env, `INSERT INTO message_sends (id, message_id, customer_id, name, phone) SELECT lower(hex(randomblob(12))), ?, json_extract(value,'$.id'), json_extract(value,'$.name'), json_extract(value,'$.phone') FROM json_each(?)`, mid, JSON.stringify(to)), audit(c, 'Started a WhatsApp message', `${to.length} people`),
  ]);
  if (how === 'auto') c.later(work(c.env));
  return { ok: true };
}
/** By hand: the person pressed the button for one customer. */
export async function sentByHand(c: Ctx) {
  const s = await one(c.env, `UPDATE message_sends SET state = ?, at = ? WHERE id = ? RETURNING message_id`, c.body.skip ? 'skipped' : 'sent', Date.now(), id(c.params[0]));
  if (s) await stmt(c.env, `UPDATE messages SET state = 'done' WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM message_sends WHERE message_id = ?1 AND state = 'waiting')`, s.message_id).run();
  return { ok: true };
}
export async function stopMessage(c: Ctx) { const mid = id(c.params[0]); await save(c.env, [stmt(c.env, `UPDATE message_sends SET state = 'skipped' WHERE message_id = ? AND state = 'waiting'`, mid), stmt(c.env, `UPDATE messages SET state = 'stopped' WHERE id = ? AND state <> 'done'`, mid)]); return { ok: true }; }

const say = (name: string) => (name.replace(/\s+/g, ' ').trim() || 'friend').slice(0, 60);
async function approval(env: AppEnv, box: Box, name: string, category: 'MARKETING' | 'UTILITY', components: unknown[]): Promise<[string, string]> {
  const t = (await graph(env, box, `${box.waba_id}/message_templates?name=${name}&fields=name,status,rejected_reason`)).data?.find((x: any) => x.name === name);
  if (t) return [t.status, t.rejected_reason ?? ''];
  return [(await graph(env, box, `${box.waba_id}/message_templates`, { name, language: 'en', category, parameter_format: 'named', components })).status, ''];
}
/** Every five minutes: asks Meta to approve new wording, and sends what is approved, 40 people at a time. */
export async function work(env: AppEnv) {
  const m = await one(env, `SELECT * FROM messages WHERE how = 'auto' AND state IN ('checking','sending') ORDER BY at LIMIT 1`);
  if (!m) return;
  const box = await unlock<Box>(env, '_wa');
  if (!box) return;
  const named = m.body.includes('{name}'), put = (state: string, reason = '') => stmt(env, 'UPDATE messages SET state = ?, reason = ? WHERE id = ? AND state IN (\'checking\',\'sending\')', state, reason, m.id).run();
  if (m.state === 'checking') {
    try {
      const [status, why] = await approval(env, box, m.template, 'MARKETING', [{ type: 'BODY', text: m.body.replaceAll('{name}', '{{name}}'), ...(named ? { example: { body_text_named_params: [{ param_name: 'name', example: 'Fathima' }] } } : {}) }, { type: 'FOOTER', text: 'Reply STOP to get no more offers' }]);
      if (['REJECTED', 'DISABLED', 'PAUSED'].includes(status)) return void (await put('refused', `WhatsApp did not allow this wording${why && why !== 'NONE' ? ` (${why.toLowerCase().replaceAll('_', ' ')})` : ''}`));
      if (status !== 'APPROVED') return void (await put('checking', 'Waiting for WhatsApp to approve the wording'));
      await put('sending');
    } catch (e) { return void (await put(e instanceof WaError && e.status === 400 ? 'refused' : 'checking', (e as Error).message)); }
  }
  // Marked before it goes, so a message that may already have gone is never sent twice.
  const list = await all(env, `UPDATE message_sends SET state = 'sending', at = ? WHERE id IN (SELECT s.id FROM message_sends s JOIN customers c ON c.id = s.customer_id AND c.offers_ok = 1 WHERE s.message_id = ? AND s.state = 'waiting' LIMIT 40) RETURNING *`, Date.now(), m.id);
  if (!list.length) { await stmt(env, `UPDATE message_sends SET state = 'skipped' WHERE message_id = ? AND state = 'waiting'`, m.id).run(); return void (await put('done')); }
  const out: D1PreparedStatement[] = [];
  for (const s of list) {
    try { out.push(stmt(env, `UPDATE message_sends SET state = 'sent', provider_id = ? WHERE id = ?`, await template(env, box, s.phone, m.template, named ? [['name', say(s.name)]] : []), s.id)); }
    catch (e) { out.push(stmt(env, `UPDATE message_sends SET state = 'failed', error = ? WHERE id = ?`, (e as Error).message, s.id)); if (e instanceof WaError && [190, 131042].includes(e.code)) { await env.DB.batch(out); return void (await put('refused', e.message)); } }
  }
  await env.DB.batch(out);
  if (list.length < 40) await put('done');
}
async function template(env: AppEnv, box: Box, to: string, name: string, values: [string, string][], button = ''): Promise<string> {
  const components = [...(values.length ? [{ type: 'body', parameters: values.map(([k, v]) => ({ type: 'text', parameter_name: k, text: v })) }] : []), ...(button ? [{ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: button }] }] : [])];
  return String((await graph(env, box, `${box.phone_id}/messages`, { messaging_product: 'whatsapp', to, type: 'template', template: { name, language: { code: 'en' }, components } })).messages?.[0]?.id ?? '');
}
/** The thank-you with the bill, right after paying. Its wording is fixed because Meta approves it once. */
export async function sendReceipt(env: AppEnv, s: Settings, o: Order, origin: string) {
  const box = await unlock<Box>(env, '_wa');
  if (!box) return;
  const text = `Marhaba {{name}}! Thank you for dining at ${s.shop.name}. Your bill {{bill}} comes to {{total}}. You can open it with the button below. We hope to see you again soon.`, name = 'receipt_' + (await sha256(text + origin)).slice(0, 20);
  const [status] = await approval(env, box, name, 'UTILITY', [{ type: 'BODY', text, example: { body_text_named_params: [{ param_name: 'name', example: 'Fathima' }, { param_name: 'bill', example: 'MM-261228-001' }, { param_name: 'total', example: 'Rs 4,500' }] } }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'See the bill', url: `${origin}/r/{{1}}`, example: [`${origin}/r/sample`] }] }]);
  if (status === 'APPROVED') await template(env, box, o.customer_phone, name, [['name', say(o.customer_name)], ['bill', o.number], ['total', rs(o.total)]], o.token);
}
/** Meta calls this with delivery news and replies. Only what is signed with the app's own secret is believed. */
export async function hook(env: AppEnv, req: Request, url: URL): Promise<Response> {
  const box = env.VAULT_KEY ? await unlock<Box>(env, '_wa') : null, q = url.searchParams;
  if (!box) return new Response('Not set up', { status: 404 });
  if (req.method === 'GET') return q.get('hub.mode') === 'subscribe' && sameText(q.get('hub.verify_token') ?? '', box.verify) ? new Response(q.get('hub.challenge') ?? '') : new Response('No', { status: 403 });
  const body = await req.arrayBuffer(), k = await crypto.subtle.importKey('raw', new TextEncoder().encode(box.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  if (body.byteLength > 1e6 || !sameText(req.headers.get('x-hub-signature-256') ?? '', 'sha256=' + hex(await crypto.subtle.sign('HMAC', k, body)))) return new Response('No', { status: 403 });
  const list: D1PreparedStatement[] = [];
  let data: any; try { data = JSON.parse(new TextDecoder().decode(body)); } catch { return new Response('No', { status: 400 }); }
  for (const v of (data.entry ?? []).flatMap((e: any) => e.changes ?? []).map((x: any) => x.value ?? {})) {
    for (const s of v.statuses ?? []) if (['delivered', 'read', 'failed'].includes(s.status)) list.push(stmt(env, `UPDATE message_sends SET state = ?1, error = ?2 WHERE provider_id = ?3 AND state NOT IN ('read', ?1)`, s.status, s.status === 'failed' ? String(s.errors?.[0]?.title ?? 'Not delivered').slice(0, 200) : '', String(s.id)));
    for (const m of v.messages ?? []) if (/^(stop|unsubscribe|stop all|stop offers)[.!]*$/i.test(String(m.text?.body ?? m.button?.text ?? '').trim())) list.push(stmt(env, 'UPDATE customers SET offers_ok = 0 WHERE phone = ?', String(m.from)));
  }
  if (list.length) await env.DB.batch(list.slice(0, 200));
  return new Response('ok');
}
