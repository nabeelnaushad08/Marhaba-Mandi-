// One quiet connection to every open screen, so a waiter's order shows at the counter and in the kitchen at once.
// It keeps nothing, and sleeps for free between messages.
import { DurableObject } from 'cloudflare:workers';
import { type AppEnv, type Ctx, HttpError, floor, seesOrders } from './lib';

export class Floor extends DurableObject<AppEnv> {
  constructor(ctx: DurableObjectState, env: AppEnv) { super(ctx, env); ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); }
  async fetch(req: Request): Promise<Response> {
    const { 0: theirs, 1: ours } = new WebSocketPair();
    this.ctx.acceptWebSocket(ours, [req.headers.get('x-user')!, ...(req.headers.get('x-little') ? ['little'] : []), ...(req.headers.get('x-station') ? ['station'] : [])]);
    ours.serializeAttachment(Date.now());
    return new Response(null, { status: 101, webSocket: theirs });
  }
  /** `little`: also to people who may not see customers' orders, such as riders. */
  async tell(m: string, little: boolean) { const not = [...this.ctx.getWebSockets('station'), ...(little ? [] : this.ctx.getWebSockets('little'))]; for (const w of this.ctx.getWebSockets()) if (!not.includes(w)) try { w.send(m); } catch { /* closing */ } }
  /** A computer that went to sleep leaves its connection behind. It counts only while it answers. */
  private live(station: string) { const now = Date.now(); return this.ctx.getWebSockets('station:' + station).filter((w) => now - Math.max(this.ctx.getWebSocketAutoResponseTimestamp(w)?.getTime() ?? 0, w.deserializeAttachment() ?? 0) < 75e3); }
  /** Tells a printing program that something came for it. False: it is not there. */
  async poke(station: string) { let on = false; for (const w of this.live(station)) try { w.send('{"t":"print"}'); on = true; } catch { /* closing */ } return on; }
  async awake(stations: string[]) { return stations.filter((s) => this.live(s).length); }
  async drop(user: string) { for (const w of this.ctx.getWebSockets(user)) w.close(4003, 'Signed out'); }
  async webSocketMessage() { /* screens only listen */ }
  async webSocketClose(w: WebSocket, code: number) { try { w.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* closed already */ } }
}
export async function listen(c: Ctx): Promise<Response> {
  if (c.req.headers.get('upgrade') !== 'websocket' || c.req.headers.get('origin') !== c.url.origin) throw new HttpError(403, 'Request refused');
  return floor(c.env).fetch('https://floor/', { headers: { upgrade: 'websocket', 'x-user': c.user.id, ...(seesOrders(c.user) ? {} : { 'x-little': '1' }) } });
}
