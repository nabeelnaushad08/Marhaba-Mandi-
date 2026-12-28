// The printers of this one device, kept in its own browser, and how each is reached.
import { useSyncExternalStore } from 'react';
import type { Job, Order } from '../../shared/types';
import type { Settings } from '../../shared/settings';
import { Offline, post } from '../api';
import { listeners, now, oops, set, toast } from '../store';
import { type Op, CUT, FEED, KICK, PAPERS, START, draw, raster } from './roll';
import { receipt, ticket } from './docs';
import helper from './helper.ps1.txt?raw';

/** system: the normal print window. windows / wifi: through the small helper program. usb / serial: straight from the browser. rawbt: the RawBT app on Android. */
export type How = 'system' | 'windows' | 'wifi' | 'usb' | 'serial' | 'rawbt';
export interface Printer { id: string; name: string; how: How; paper: string; cut: boolean; drawer: boolean; /** 'receipt' and the kitchen stations it prints for. */ duties: string[]; target: string; port: number }
const KEY = 'printers';
let list: Printer[] = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } })();
const hear = new Set<() => void>();
export function savePrinters(x: Printer[]) { list = x; localStorage.setItem(KEY, JSON.stringify(x)); hear.forEach((f) => f()); void takeWaiting(); }
export const usePrinters = () => useSyncExternalStore((f) => { hear.add(f); return () => hear.delete(f); }, () => list);
export const printers = () => list;
/** Kitchen stations this device can print for. The server hands those tickets back to it at once. */
export const stationsHere = () => [...new Set(list.flatMap((p) => p.duties))].filter((d) => d !== 'receipt');
export const hasReceipt = () => list.some((p) => p.duties.includes('receipt'));

export const isAndroid = () => /Android/i.test(navigator.userAgent);
export const helperFile = () => new Blob([helper.replace('__ORIGIN__', location.origin).replace(/\r?\n/g, '\r\n')], { type: 'application/octet-stream' });
const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };

async function askHelper(path: string, body?: unknown): Promise<any> {
  let r: Response;
  // Chrome asks the person once whether this page may reach programs on this computer.
  const init = { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000), targetAddressSpace: 'loopback' } as RequestInit;
  try { r = await fetch('http://127.0.0.1:9123' + path, init); } catch { throw new Error('The printer helper is not running on this computer. Open "Marhaba printer helper", then try again.'); }
  const d = await r.json(); if (!r.ok) throw new Error(d.error); return d;
}
export const windowsPrinters = async (): Promise<string[]> => (await askHelper('/printers')).printers;

const usbId = (d: any) => `${d.vendorId}:${d.productId}:${d.serialNumber ?? ''}`;
export async function pairUsb(): Promise<{ target: string; name: string }> {
  const usb = (navigator as any).usb; if (!usb) throw new Error('This browser cannot reach USB printers itself. Use Chrome or Edge.');
  const d = await usb.requestDevice({ filters: [{ classCode: 7 }] }); return { target: usbId(d), name: d.productName || 'USB printer' };
}
export async function pairSerial(): Promise<{ target: string; name: string }> {
  const s = (navigator as any).serial; if (!s) throw new Error('This browser cannot reach serial printers. Use Chrome or Edge on a computer.');
  const i = (await s.requestPort()).getInfo(); return { target: `${i.usbVendorId ?? ''}:${i.usbProductId ?? ''}`, name: 'Serial printer' };
}
async function toUsb(p: Printer, bytes: Uint8Array) {
  const d = (await (navigator as any).usb?.getDevices() ?? []).find((x: any) => usbId(x) === p.target);
  if (!d) throw new Error(`${p.name} is not plugged in, or this browser forgot it. Add it again in Settings, Printing.`);
  try {
    await d.open(); if (!d.configuration) await d.selectConfiguration(1);
    const i = d.configuration.interfaces.find((x: any) => x.alternates.some((a: any) => a.interfaceClass === 7)), a = i.alternates.find((x: any) => x.interfaceClass === 7);
    await d.claimInterface(i.interfaceNumber);
    if (a.alternateSetting) await d.selectAlternateInterface(i.interfaceNumber, a.alternateSetting);
    const out = a.endpoints.find((e: any) => e.direction === 'out').endpointNumber;
    for (let at = 0; at < bytes.length; at += 8192) { const r = await d.transferOut(out, bytes.slice(at, at + 8192)); if (r.status !== 'ok') throw new Error('stopped'); }
    await d.releaseInterface(i.interfaceNumber);
  } catch (e) {
    if (/Windows/.test(navigator.userAgent) && (e as Error).name === 'SecurityError') throw new Error('Windows keeps this printer for itself. In Settings, Printing choose "Printer on this Windows computer" instead.');
    throw new Error(`${p.name} did not print. Check the paper and the cable.`);
  } finally { await d.close().catch(() => {}); }
}
async function toSerial(p: Printer, bytes: Uint8Array) {
  const port = (await (navigator as any).serial?.getPorts() ?? []).find((x: any) => { const i = x.getInfo(); return `${i.usbVendorId ?? ''}:${i.usbProductId ?? ''}` === p.target; });
  if (!port) throw new Error(`${p.name} is not plugged in. Add it again in Settings, Printing.`);
  await port.open({ baudRate: p.port || 9600, bufferSize: 65536 });
  const w = port.writable.getWriter();
  try { for (let at = 0; at < bytes.length; at += 4096) await w.write(bytes.slice(at, at + 4096)); await w.close(); } finally { w.releaseLock(); await port.close().catch(() => {}); }
}
function toRawbt(bytes: Uint8Array) {
  const open = () => { const a = document.createElement('a'); a.href = `intent:base64,${b64(bytes)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`; document.body.append(a); a.click(); a.remove(); };
  let left = false; const gone = () => { left = true; };
  window.addEventListener('blur', gone); document.addEventListener('visibilitychange', gone);
  open();
  // A web page is never told whether another app printed. It only sees that nothing opened, and then offers a button,
  // because Android opens another app by itself only right after a touch.
  setTimeout(() => { window.removeEventListener('blur', gone); document.removeEventListener('visibilitychange', gone); if (!left) toast('A print is ready for RawBT.', false, { label: 'Print it', run: open }); }, 2000);
}

export interface Paper { ops: Op[]; duty: string }
/** The print window, with each paper on a page exactly as long as it is. Chrome started with --kiosk-printing skips the window. */
async function toWindow(papers: Paper[], paper: string, large: boolean) {
  const { mm, dots } = PAPERS[paper] ?? PAPERS[80], wide = Math.round((dots / 8) * 10) / 10, pages = await Promise.all(papers.map((p) => draw(p.ops, dots, large, 2)));
  const css = pages.map((c, i) => `@page p${i}{size:${mm}mm ${Math.ceil((c.height / c.width) * wide) + 6}mm;margin:0} .p${i}{page:p${i}}`).join('');
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'; f.dataset.print = '1'; document.body.append(f);
  f.contentDocument!.write(`<!doctype html><title>Bill</title><style>${css}body{margin:0}div{break-after:page}div:last-child{break-after:auto}img{display:block;width:${wide}mm;margin:2mm auto 0}</style>${pages.map((c, i) => `<div class="p${i}"><img src="${c.toDataURL('image/png')}"></div>`).join('')}`);
  f.contentDocument!.close();
  await Promise.all([...f.contentDocument!.images].map((i) => i.decode().catch(() => {})));
  f.contentWindow!.focus(); f.contentWindow!.print();
  setTimeout(() => f.remove(), 60000);
}
export async function bytesFor(p: Pick<Printer, 'paper' | 'cut'>, papers: Paper[], large: boolean, kick: boolean): Promise<Uint8Array> {
  const parts: ArrayLike<number>[] = [START, ...(kick ? [KICK] : [])], { dots } = PAPERS[p.paper] ?? PAPERS[80];
  for (const x of papers) { const c = await draw(x.ops, dots, large); parts.push(raster(c.getContext('2d')!.getImageData(0, 0, c.width, c.height)), FEED, p.cut ? CUT : [10, 10]); }
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0)); let at = 0;
  for (const x of parts) { out.set(x, at); at += x.length; }
  return out;
}
let line: Promise<unknown> = Promise.resolve();
/** Prints on one printer. Jobs wait for each other, so two papers never mix. */
export function printOn(p: Printer, papers: Paper[], kick = false): Promise<void> {
  const large = now().start?.settings.receipt.font === 'large', run = async () => {
    if (p.how === 'system') { if (papers.length) await toWindow(papers, p.paper, large); return; }
    const bytes = await bytesFor(p, papers, large, kick);
    if (p.how === 'windows') await askHelper('/print', { printer: p.target, data: b64(bytes) });
    if (p.how === 'wifi') await askHelper('/print', { host: p.target, port: p.port || 9100, data: b64(bytes) });
    if (p.how === 'usb') await toUsb(p, bytes);
    if (p.how === 'serial') await toSerial(p, bytes);
    if (p.how === 'rawbt') toRawbt(bytes);
  };
  const mine = line.then(run); line = mine.catch(() => {}); return mine;
}
const WINDOW: Printer = { id: 'window', name: 'Print window', how: 'system', paper: '80', cut: true, drawer: false, duties: ['receipt'], target: '', port: 0 };
/** Sends each paper to every printer that has its duty. Bills without a printer go to the print window. Says which duties worked. */
async function deliver(papers: Paper[], kick: boolean): Promise<Set<string>> {
  const ok = new Set<string>(), use = list.some((p) => p.duties.includes('receipt')) ? list : [...list, WINDOW];
  await Promise.all(use.map(async (p) => {
    const mine = papers.filter((x) => p.duties.includes(x.duty)), drawer = kick && p.drawer && p.duties.includes('receipt');
    if (!mine.length && !drawer) return;
    try { await printOn(p, mine, drawer); mine.forEach((x) => ok.add(x.duty)); } catch (e) { toast((e as Error).message, true, { label: 'Try again', run: () => void printOn(p, mine).catch(oops) }); }
  }));
  return ok;
}

export const receiptPapers = (o: Order, s: Settings, again = false): Paper[] => (o.status === 'paid' && !again ? s.kitchen.receipt_copies : ['']).map((copy) => ({ duty: 'receipt', ops: receipt(o, s, { copy, again }) }));
function jobPapers(j: Job, s: Settings): Paper[] {
  if (j.kind === 'bill' || j.kind === 'receipt') return receiptPapers(j.order, s, j.kind === 'receipt');
  const t = j.order.tickets.find((x) => x.id === j.ticket_id), cancel = j.kind === 'cancel', lines = cancel ? j.lines ?? [] : j.order.lines.filter((l) => l.ticket_id === j.ticket_id && !l.cancelled);
  if (!lines.length) return [];
  return (cancel ? [''] : s.kitchen.ticket_copies).map((copy) => ({ duty: j.station, ops: ticket(j.order, lines, s, { station: j.station, at: t?.at ?? j.at, by: t?.by_name ?? '', seq: t?.seq ?? 1, copy, cancel: cancel ? j.reason ?? '' : undefined }) }));
}
/** After a sale: the bill, the kitchen tickets, and the drawer, in one go so one printer gets one job. */
export async function printAll(jobs: Job[], bill: Order | null, kick = false) {
  const s = now().start!.settings, papers = [...(bill ? receiptPapers(bill, s) : []), ...jobs.flatMap((j) => jobPapers(j, s))];
  if (!papers.length && !kick) return;
  const ok = await deliver(papers, kick);
  await finish(jobs.filter((j) => ok.has(j.station) || !jobPapers(j, s).length), true); await finish(jobs.filter((j) => !ok.has(j.station) && jobPapers(j, s).length), false);
}
async function finish(jobs: Job[], ok: boolean, tries = 0): Promise<void> {
  const ids = jobs.map((j) => j.id).filter(Boolean); if (!ids.length) return;
  try { const r = await post('jobs/end', { ids, ok }), st = now().start; if (st) set({ start: { ...st, waiting: r.waiting } }); } catch (e) { if (e instanceof Offline && ok && tries < 5) setTimeout(() => void finish(jobs, ok, tries + 1), 3000); }
}
export const openDrawer = async () => { const p = list.find((x) => x.drawer && x.how !== 'system'); if (!p) throw new Error('No printer on this device is set to open the drawer. Look in Settings, Printing.'); await printOn(p, [], true); };
export async function printReceipt(o: Order, again: boolean) { await deliver(receiptPapers(o, now().start!.settings, again), false); }
export const printOps = (ops: Op[]) => deliver([{ duty: 'receipt', ops }], false);

/** Prints what other devices ordered: a waiter's tickets, a bill asked for at the table. */
let taking = false, more = false;
export async function takeWaiting(): Promise<void> {
  const stations = [...stationsHere(), ...(hasReceipt() ? ['receipt'] : [])];
  if (!stations.length || !now().start || now().door) return;
  if (taking) { more = true; return; }
  taking = true;
  try { const jobs: Job[] = await post('jobs/take', { stations }); if (jobs.length) await printAll(jobs, null); } catch (e) { if (!(e instanceof Offline)) oops(e); } finally { taking = false; if (more) { more = false; void takeWaiting(); } }
}
listeners.jobs = () => void takeWaiting();
setInterval(() => { if (now().start?.waiting) void takeWaiting(); }, 30000);
