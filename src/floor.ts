// One quiet connection to every open screen, so a waiter's order shows at the counter and in the kitchen at once.
// It keeps nothing, and sleeps for free between messages.
import { DurableObject } from 'cloudflare:workers';
import { type AppEnv, type Ctx, HttpError, floor, seesOrders } from './lib';

export class Floor extends DurableObject<AppEnv> {
  constructor(ctx: DurableObjectState, env: AppEnv) { super(ctx, env); ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); }
  async fetch(req: Request): Promise<Response> {
    const { 0: theirs, 1: ours } = new WebSocketPair();
    this.ctx.acceptWebSocket(ours, [req.headers.get('x-user')!, ...(req.headers.get('x-little') ? ['little'] : [])]);
    return new Response(null, { status: 101, webSocket: theirs });
  }
  /** `little`: also to people who may not see customers' orders, such as riders. */
  async tell(m: string, little: boolean) { const not = little ? [] : this.ctx.getWebSockets('little'); for (const w of this.ctx.getWebSockets()) if (!not.includes(w)) try { w.send(m); } catch { /* closing */ } }
  async drop(user: string) { for (const w of this.ctx.getWebSockets(user)) w.close(4003, 'Signed out'); }
  async webSocketMessage() { /* screens only listen */ }
  async webSocketClose(w: WebSocket, code: number) { try { w.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* closed already */ } }
}
export async function listen(c: Ctx): Promise<Response> {
  if (c.req.headers.get('upgrade') !== 'websocket' || c.req.headers.get('origin') !== c.url.origin) throw new HttpError(403, 'Request refused');
  return floor(c.env).fetch('https://floor/', { headers: { upgrade: 'websocket', 'x-user': c.user.id, ...(seesOrders(c.user) ? {} : { 'x-little': '1' }) } });
}
