// The printers of this one device, kept in its own browser, and how each is reached.
import { useSyncExternalStore } from 'react';
import type { Job, Order, Station } from '../../shared/types';
import type { Settings } from '../../shared/settings';
import { Offline, Refused, del, post, put, uid } from '../api';
import { listeners, now, oops, set, toast } from '../store';
import { type Op, CUT, FEED, KICK, PAPERS, START, draw, raster } from './roll';
import { receipt, ticket } from './docs';
import { LOGO } from '../../shared/settings';
import helper from './helper.ps1.txt?raw';

/** system: the normal print window. windows / wifi: through the small helper program. cable: the helper too, for a USB printer that has no name in Windows. picture: the helper gives a picture to the printer's own Windows driver. usb / serial: straight from the browser. rawbt: the RawBT app on Android. shared: a printer of the counter computer, used from here through its printing program. */
export type How = 'system' | 'windows' | 'cable' | 'picture' | 'wifi' | 'usb' | 'serial' | 'rawbt' | 'shared' | 'bluetooth';
export interface Printer { id: string; name: string; how: How; paper: string; cut: boolean; drawer: boolean; /** 'receipt' and the kitchen stations it prints for. */ duties: string[]; target: string; port: number; /** The Wi-Fi address of a printer that is also on USB. Used when USB fails. */ spare?: string; /** How the counter computer reaches a shared one. */ real?: How; /** A shared one that is on the Wi-Fi itself. */ direct?: { host: string; port: number } }
const KEY = 'printers';
export const isAndroid = () => /Android/i.test(navigator.userAgent);
export const isApple = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Phones and tablets cannot run the helper. Without a printer of their own, the counter prints for them. */
export const isMobile = () => isAndroid() || isApple();
/** The restaurant's own Android app. This page runs inside it, and it prints by itself: over Wi-Fi, by USB or by Bluetooth. */
export const app: { version(): number; call(id: string, path: string, body: string): void } | undefined = (window as any).MarhabaApp;
export const APP = 1, APP_FILE = '/marhaba.apk', oldApp = () => !!app && app.version() < APP;
const NEEDS: How[] = ['windows', 'wifi', 'cable', 'picture', 'bluetooth'], BY_APP: How[] = ['wifi', 'cable', 'bluetooth'];
const reach = (how: How) => !isMobile() || !NEEDS.includes(how) || (!!app && BY_APP.includes(how));
let list: Printer[] = (() => { try { const all = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Printer[], mine = all.filter((p) => reach(p.how)); if (mine.length && mine.length < all.length && !mine.some((p) => p.duties.includes('receipt'))) mine[0] = { ...mine[0], duties: ['receipt', ...mine[0].duties] }; return mine; } catch { return []; } })();
const hear = new Set<() => void>();
export function savePrinters(x: Printer[]) { list = x; localStorage.setItem(KEY, JSON.stringify(x)); hear.forEach((f) => f()); void share(); void takeWaiting(); }
/** What prints where. A kind of paper goes to one printer only, so nothing comes out twice. */
export function assign(duty: string, to: string) { savePrinters(list.map((p) => ({ ...p, duties: [...p.duties.filter((d) => d !== duty), ...(p.id === to ? [duty] : [])] }))); }
/** Printers taken away here are not offered again, until somebody asks to see them. */
const HIDDEN = 'printers-removed';
export const removed = (): string[] => { try { return JSON.parse(localStorage.getItem(HIDDEN) ?? '[]'); } catch { return []; } };
export const showRemoved = () => localStorage.removeItem(HIDDEN);
/** Takes a printer away completely. The one that is left, if there is just one, takes over its work. */
export function removePrinter(p: Printer) {
  const rest = list.filter((x) => x.id !== p.id), heir = rest.length === 1 ? rest[0] : undefined;
  if (p.target) localStorage.setItem(HIDDEN, JSON.stringify([...new Set([...removed(), p.target])]));
  if (p.how === 'usb') void (navigator as any).usb?.getDevices().then((l: any[]) => l.find((x) => usbId(x) === p.target)?.forget?.()).catch(() => {});
  savePrinters(rest.map((x) => (x === heir ? { ...x, duties: [...new Set([...x.duties, ...p.duties])] } : x)));
  toast(heir && p.duties.length ? `${p.name} is removed. ${heir.name} prints everything now.` : `${p.name} is removed`);
}
export const usePrinters = () => useSyncExternalStore((f) => { hear.add(f); return () => hear.delete(f); }, () => list);
export const printers = () => list;
/** The printing program of this very computer, once it has told its number. Its printers are reached directly, not through the server. */
const STATION = 'station';
let making = false, mine = localStorage.getItem(STATION) ?? '', said = localStorage.getItem('stationSaid') ?? '';
/** Tells the restaurant which printers this computer has, so phones and tablets can use them while no page is open here. */
export async function share(id = mine) {
  if (id !== mine) { const old = mine; mine = id; localStorage.setItem(STATION, id); if (old) void del(`stations/${old}`).catch(() => {}); }
  if (!now().start || (isMobile() && !app)) return;
  if (app && !mine) { // The first printer of a tablet makes it the printing place for the other phones too, iPhones included.
    if (making || !list.some((p) => NEEDS.includes(p.how)) || !now().online) return;
    making = true;
    try { const d = await askHelper('/printers'), key = d.station ? null : await post('stations', { name: String(d.device || 'Tablet').slice(0, 40) }); if (key) await askHelper('/station', key); mine = key?.id ?? d.station; localStorage.setItem(STATION, mine); } catch { return; /* someone who may not set up printers, or no internet: it prints its own papers all the same */ } finally { making = false; }
  }
  if (app && mine && !list.length) { const old = mine; mine = said = ''; localStorage.removeItem(STATION); localStorage.removeItem('stationSaid'); await askHelper('/remove', {}).catch(() => {}); await del(`stations/${old}`).catch(() => {}); return; }
  if (!mine) return;
  const printers = list.filter((p) => NEEDS.includes(p.how)).map(({ real, ...p }) => p), key = mine + JSON.stringify(printers); if (key === said || (!printers.length && !said.startsWith(mine))) return; // A browser that never had printers must not wipe what another one set up.
  try { await put(`stations/${mine}`, { printers }); said = key; localStorage.setItem('stationSaid', key); } catch (e) { if (e instanceof Refused && e.status === 404) { mine = said = ''; localStorage.removeItem(STATION); localStorage.removeItem('stationSaid'); if (app) { await askHelper('/remove', {}).catch(() => {}); void share(); } } /* anything else: the next start tries again */ }
}
/** Printers of the counter computers. They print whether or not a page is open there. */
const shared = (): Printer[] => {
  const from = now().start?.stations; if (!from) return [];
  if (!now().online) return app ? all().filter((p) => p.direct) : []; // Without internet only the app still reaches a printer, over the Wi-Fi.
  return all();
};
const all = (): Printer[] => {
  const from = now().start?.stations; if (!from) return [];
  // The same objects each time, so papers for one printer are recognised and go together as one job.
  if (from !== seen || mine !== seenBy) { seen = from; seenBy = mine; others = from.filter((x) => x.id !== mine).flatMap((x) => x.printers.map((p) => ({ ...p, how: 'shared' as const, real: p.how, target: x.id, port: 0 }))); }
  return others;
};
let seen: Station[] | null = null, seenBy = '', others: Printer[] = [];
export const sharedFor = (duty: string) => shared().find((p) => p.duties.includes(duty));
/** Kitchen stations this device can print for. The server hands those tickets back to it at once. */
export const stationsHere = () => [...new Set([...list, ...shared()].flatMap((p) => p.duties))].filter((d) => d !== 'receipt');
export const hasReceipt = () => [...list, ...shared()].some((p) => p.duties.includes('receipt'));

export const helperFile = (key: { id: string; token: string }) => new Blob([helper.replace('__ORIGIN__', location.origin).replace('__STATION__', key.id).replace('__TOKEN__', key.token).replace(/\r?\n/g, '\r\n')], { type: 'application/octet-stream' });
const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };

const calls = new Map<string, (ok: boolean, d: any) => void>();
(window as any).marhabaAnswer = (id: string, ok: boolean, d: unknown) => { calls.get(id)?.(ok, d); calls.delete(id); };
/** Nothing reached the printer, so the paper may go another way without printing twice. */
class Unsent extends Error {}
/** Asks the app around this page. */
const askApp = (path: string, body?: unknown) => new Promise<any>((yes, no) => {
  const id = uid(), t = setTimeout(() => { calls.delete(id); no(new Error('The app does not answer. Close it and open it again.')); }, 90000);
  calls.set(id, (ok, d) => { clearTimeout(t); if (ok) yes(d); else no(d.unsent ? new Unsent(d.error) : new Error(d.error)); }); app!.call(id, path, body ? JSON.stringify(body) : '');
});
/** Gives a file to the person: a browser downloads it, the app puts it in the Downloads folder. */
export async function saveFile(name: string, type: string, text: string) {
  if (app) { await askApp('/save', { name, type, data: b64(new TextEncoder().encode(text)) }); toast('Saved in Downloads'); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export const askBluetooth = () => askApp('/bluetooth', {});
async function askHelper(path: string, body?: unknown): Promise<any> {
  if (app) return askApp(path, body);
  let r: Response;
  // Chrome asks the person once whether this page may reach programs on this computer.
  const init = { method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000), targetAddressSpace: 'loopback' } as RequestInit;
  try { r = await fetch('http://127.0.0.1:9123' + path, init); } catch { throw new Error('The printer helper is not running on this computer. Open Settings, Printing and press "Install printing".'); }
  const d = await r.json(); if (!r.ok) throw new Error(d.error); return d;
}
/** The helper that goes with this page. An older one still prints, but knows fewer printers. */
export const HELPER = 3;
export interface Found { how: How; target: string; port?: number; name: string; about: string }
/** What the helper sees on this computer: printers with a name in Windows, and USB printers that are plugged in but have none. */
export async function lookAround(): Promise<{ version: number; found: Found[] }> {
  const d = await askHelper('/printers'); if (d.station && (!app || !mine)) void share(d.station);
  if (app) {
    const usb: { path: string; name: string }[] = d.usb, wifi: { host: string; port: number; name: string }[] = d.wifi, blue: { path: string; name: string; printer: boolean }[] = d.bluetooth;
    return { version: d.version, found: [
      ...usb.map((u) => ({ how: 'cable' as const, target: u.path, name: u.name || 'USB printer', about: 'Plugged into this device' })), ...wifi.map((w) => ({ how: 'wifi' as const, target: w.host, port: w.port, name: w.name, about: `On the Wi-Fi, ${w.host}` })),
      ...blue.filter((x) => x.printer || /print|pos|mtp|rpp|xp-|tm-|58|80/i.test(x.name)).map((x) => ({ how: 'bluetooth' as const, target: x.path, name: x.name, about: 'Paired by Bluetooth' })),
    ] };
  }
  const queues: { name: string; port: string; off: boolean }[] = d.queues ?? d.printers.map((name: string) => ({ name, port: '', off: false }));
  const real = queues.filter((q) => !/pdf|xps|onenote|fax|anydesk|teamviewer|document writer/i.test(q.name)), byCable = real.filter((q) => /^USB/i.test(q.port) && !q.off).length, usb: { path: string; name: string }[] = d.usb ?? [];
  return { version: d.version ?? 1, found: [
    ...(usb.length > byCable ? usb.map((u) => ({ how: 'cable' as const, target: u.path, name: u.name || 'USB printer', about: 'Plugged in by USB, needs no driver' })) : []),
    ...real.sort((a, b) => Number(a.off) - Number(b.off) || Number(/^USB/i.test(b.port)) - Number(/^USB/i.test(a.port))).map((q) => ({ how: 'windows' as const, target: q.name, name: q.name, about: q.off ? 'Known to Windows, but switched off' : /^USB/i.test(q.port) ? 'Plugged in by USB' : 'Known to Windows' })),
  ] };
}
export const removeHelper = () => askHelper('/remove', {});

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

export interface Paper { ops: Op[]; duty: string; /** Other stations on the same ticket. */ also?: string[] }
/** Cuts a long paper into strips between two lines of text, so a printer with short pages goes on with the rest instead of dropping or shrinking it. */
function strips(c: HTMLCanvasElement): string[] {
  const g = c.getContext('2d')!, px = g.getImageData(0, 0, c.width, c.height).data, step = Math.round(c.width / 5), blank = (y: number) => { for (let i = y * c.width * 4, end = i + c.width * 4; i < end; i += 8) if (px[i] < 250 && px[i + 3] > 5) return false; return true; }, out: string[] = [];
  for (let top = 0; top < c.height;) {
    let end = Math.min(c.height, top + step); while (end < c.height && !blank(end) && end < top + step * 4) end++;
    const part = document.createElement('canvas'); part.width = c.width; part.height = end - top; part.getContext('2d')!.drawImage(c, 0, -top); out.push(part.toDataURL('image/png')); top = end;
  }
  return out;
}
/** The normal print window, once for everything: the bill, and right under it the kitchen ticket, on one strip of paper with a line to tear along.
 * One strip, because a phone opens one window for each tap, and loses one of two papers that have different lengths. It prints this page itself with only
 * the paper showing, because phones print the whole page when a frame inside it is asked to print. The paper stays in the page afterwards: a phone reads
 * it again when another printer is chosen in its window. */
async function toWindow(papers: Paper[], paper: string, large: boolean) {
  const { mm, dots } = PAPERS[paper] ?? PAPERS[80], wide = Math.round((dots / 8) * 10) / 10, sorted = [...papers.filter((p) => p.duty === 'receipt'), ...papers.filter((p) => p.duty !== 'receipt')];
  const pages = await Promise.all(sorted.map((p) => draw(p.ops, dots, large, 2))), tall = Math.ceil(pages.reduce((n, c) => n + (c.height / c.width) * wide, 0)) + 6 + 14 * (pages.length - 1);
  document.getElementById('paper')?.remove(); const box = document.createElement('div'); box.id = 'paper';
  // A phone's print service has its own paper size, so the strip flows over it. A computer gets a page exactly as long as the strip.
  box.innerHTML = `<style>@page{${isMobile() ? '' : `size:${mm}mm ${tall}mm;`}margin:0}#paper img,#paper hr{width:${wide}mm}</style>${pages.map((c) => `<div>${strips(c).map((src) => `<img src="${src}" alt="">`).join('')}</div>`).join('<hr>')}`;
  document.body.append(box); await Promise.all([...box.querySelectorAll('img')].map((x) => x.decode().catch(() => {})));
  if (app) await askApp('/page', {}); else window.print();
}
/** Loads the letters and the logo once at the start, so the first bill does not wait for them. */
export const warm = () => void draw([{ t: 'logo', src: now().start?.settings.shop.logo || LOGO.print, alt: '' }, { t: 'text', v: '.' }], 576).catch(() => {});
export async function bytesFor(p: Pick<Printer, 'paper' | 'cut'>, papers: Paper[], large: boolean, kick: boolean): Promise<Uint8Array> {
  const parts: ArrayLike<number>[] = [START, ...(kick ? [KICK] : [])], { dots } = PAPERS[p.paper] ?? PAPERS[80];
  for (const c of await Promise.all(papers.map((x) => draw(x.ops, dots, large)))) { parts.push(raster(c.getContext('2d')!.getImageData(0, 0, c.width, c.height)), FEED, p.cut ? CUT : [10, 10]); }
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0)); let at = 0;
  for (const x of parts) { out.set(x, at); at += x.length; }
  return out;
}
const lines = new Map<string, Promise<unknown>>();
/** Prints on one printer. Jobs for the same printer wait for each other, so two papers never mix. Two printers work at the same time. */
export function printOn(p: Printer, papers: Paper[], kick = false): Promise<void> {
  const large = now().start?.settings.receipt.font === 'large', run = async () => {
    if (p.how === 'system') { if (papers.length) await toWindow(papers, p.paper, large); return; }
    if (p.how === 'picture') { // no drawer: only the printer's own language can open it
      if (!papers.length) return;
      const { mm, dots } = PAPERS[p.paper] ?? PAPERS[80], pictures = (await Promise.all(papers.map((x) => draw(x.ops, dots, large, 2)))).map((c) => c.toDataURL('image/png').split(',')[1]);
      await askHelper('/print', { printer: p.target, pictures, mm: Math.min(mm, dots / 8) }); return;
    }
    const bytes = await bytesFor(p, papers, large, kick);
    if (p.how === 'cable') await askHelper('/print', { usb: p.target, spare: p.spare, data: b64(bytes) });
    if (p.how === 'windows') await askHelper('/print', { printer: p.target, spare: p.spare, data: b64(bytes) });
    if (p.how === 'wifi') await askHelper('/print', { host: p.target, port: p.port || 9100, data: b64(bytes) });
    if (p.how === 'bluetooth') await askHelper('/print', { bluetooth: p.target, data: b64(bytes) });
    if (p.how === 'usb') await toUsb(p, bytes);
    if (p.how === 'serial') await toSerial(p, bytes);
    if (p.how === 'rawbt') toRawbt(bytes);
  };
  const key = p.how + p.target, mine = (lines.get(key) ?? Promise.resolve()).then(run); lines.set(key, mine.catch(() => {})); return mine;
}
const WINDOW: Printer = { id: 'window', name: 'Print window', how: 'system', paper: '80', cut: true, drawer: false, duties: ['receipt'], target: '', port: 0 };
/** Each kind of paper has one printer, so nothing comes out twice. */
const printerFor = (duty: string): Printer | undefined => {
  const own = list.find((p) => p.duties.includes(duty)); if (own && !(isMobile() && own.how === 'system')) return own;
  return sharedFor(duty) ?? own ?? (duty === 'receipt' ? WINDOW : undefined);
};
/** The way this device prints without the counter computer: an app that reaches the printer over Wi-Fi, or its own print window. */
const byItself = () => list.find((p) => p.how === 'rawbt') ?? list.find((p) => p.how === 'system') ?? WINDOW;
/** Leaves finished papers for the program on the counter computer. Gives back whether that computer is there. */
async function toShared(p: Printer, papers: Paper[], large: boolean, kick: boolean): Promise<{ id: string; on: boolean; name: string }> {
  const id = uid(), { mm, dots } = PAPERS[p.paper] ?? PAPERS[80], ticket = papers.every((x) => x.duty !== 'receipt');
  const paper = p.real === 'picture' ? { pictures: (await Promise.all(papers.map((x) => draw(x.ops, dots, large, 2)))).map((c) => c.toDataURL('image/png').split(',')[1]), mm: Math.min(mm, dots / 8) } : { data: b64(await bytesFor(p, papers, large, kick)) };
  const go = () => post('prints', { id, station: p.target, printer: p.id, ticket, ...paper });
  // An answer that got lost: the same paper is sent again under the same number, so it still prints once.
  return { ...(await go().catch(async (e) => { if (!(e instanceof Offline)) throw e; await new Promise((r) => setTimeout(r, 1500)); return go(); })), id };
}
/** Takes papers back before they are printed another way. Only what nobody collected yet comes back, so nothing prints twice. */
const takeBack = async (ids: string[]): Promise<string[]> => (await post('prints/state', { ids, cancel: true })).cancelled;
/** Looks whether it really came out, and offers another way when it did not. */
function follow(id: string, papers: Paper[], after = [2500, 5000, 9000]) {
  const [ms, ...rest] = after;
  setTimeout(() => void post('prints/state', { ids: [id] }).then(({ prints: [x] }) => {
    if (!x || (x.done_at && !x.error) || x.error === 'cancelled') return;
    if (x.done_at) return toast(`${x.error}. Check the paper before you print it again.`, true);
    if (!x.error && rest.length) return follow(id, papers, rest);
    toast(x.error ? `${x.error}. It prints as soon as the printer is back.` : 'The counter computer has not printed this yet.', true, { label: 'Print here', run: () => void takeBack([id]).then((l) => { if (l.length) return printOn(byItself(), papers); toast('It is printing now'); }).catch(oops) });
  }, () => {}), ms);
}
/** Sends each paper to its printer. Bills without a printer go to the print window. Says which duties worked. */
async function deliver(papers: Paper[], kick: boolean): Promise<Set<string>> {
  const ok = new Set<string>(), groups = new Map<Printer, Paper[]>(), box = kick ? [...list, ...shared()].find((x) => x.drawer && !['system', 'picture'].includes(x.real ?? x.how)) : undefined;
  if (box) groups.set(box, []);
  for (const x of papers) { const p = printerFor(x.duty); if (p) groups.set(p, [...(groups.get(p) ?? []), x]); }
  const good = (l: Paper[]) => l.forEach((x) => [x.duty, ...(x.also ?? [])].forEach((d) => ok.add(d))), off: { id: string; mine: Paper[] }[] = [], large = now().start?.settings.receipt.font === 'large'; let away = '', why = '';
  await Promise.all([...groups].map(async ([p, mine]) => {
    try {
      if (p.how !== 'shared') await printOn(p, mine, p === box);
      else {
        // The app reaches a Wi-Fi printer itself, with every other device switched off. Only when that fails, the device that the printer belongs to is asked.
        const lan: Printer | null = app && p.direct ? { ...p, how: 'wifi', target: p.direct.host, port: p.direct.port } : null, kick = p === box;
        if (lan && (p.real === 'wifi' || !now().online)) { try { await printOn(lan, mine, kick); good(mine); return; } catch (e) { if (!(e instanceof Unsent) || !now().online) throw e; why = e.message; } }
        const r = await toShared(p, mine, large, kick);
        if (r.on) { if (mine.length) follow(r.id, mine); }
        else if (lan && p.real !== 'wifi') { if ((await takeBack([r.id])).length) await printOn(lan, mine, kick); }
        else { away = r.name; off.push({ id: r.id, mine }); }
      }
      good(mine);
    } catch (e) { toast((e as Error).message, true, { label: 'Try again', run: () => void deliver(mine, p === box) }); }
  }));
  if (off.length) {
    const here = () => takeBack(off.map((x) => x.id)).then((l) => { const papers = off.filter((x) => l.includes(x.id)).flatMap((x) => x.mine); if (papers.length) return printOn(byItself(), papers); });
    if (byItself().how === 'rawbt') { toast(`${away} is off, so this device prints by itself`); await here().catch(oops); }
    else if (off.some((x) => x.mine.length)) toast(why || `${away} is off or has no internet. Switch it on and it prints, or print from this device.`, true, { label: 'Print here', run: () => void here().catch(oops) });
  }
  return ok;
}
const times = (n: number, make: (copy: string) => Paper) => Array.from({ length: n }, (_, i) => make(i ? String(i + 1) : ''));
/** Sends a bill, or the kitchen tickets, to the device at the counter that has the printer. If none answers, it can still be printed here. */
async function atCounter(o: Order, what: 'sale' | 'receipt' | 'tickets', n = 1, kick = false) {
  const { ids } = await post(`orders/${o.id}/print`, { here: false, what, n, kick }) as { ids: string[] };
  watch(o, ids, what, n);
}
/** Says so when no printer at the counter takes it. */
function watch(o: Order, ids: string[], what: 'sale' | 'receipt' | 'tickets', n: number) {
  toast('It prints at the counter');
  setTimeout(() => void post('jobs/left', { ids }).then(({ left }) => { if (left) toast('No printer at the counter answers. Open this system on the counter computer.', true, what === 'tickets' ? undefined : { label: 'Print here', run: () => void post('jobs/end', { ids, ok: true }).then(() => deliver(receiptPapers(o, now().start!.settings, n, what === 'receipt'), false)).catch(oops) }); }, () => {}), 8000);
}
const byCounter = (o: Order) => isMobile() && !hasReceipt() && !!o.token && now().online;
/** For a sale finished on a phone that prints at the counter: the bill goes along with the sale, so the counter gets it and the kitchen ticket in the same moment. */
export const billAlong = (print: boolean, kick: boolean) => { const k = now().start!.settings.kitchen; return print && isMobile() && !hasReceipt() && now().online && !k.ask_copies ? { n: k.bill_count, kick } : undefined; };
export const billSent = (o: Order, id: string, n: number) => watch(o, [id], 'sale', n);
const receiptPapers = (o: Order, s: Settings, n: number, again = false) => times(n, (copy) => ({ duty: 'receipt', ops: receipt(o, s, { copy, again }) }));
/** The papers for some printing jobs. Dishes of one order that go to the same printer share one ticket, unless the settings say otherwise. */
function jobPapers(jobs: Job[], s: Settings, n: number, again = false): { papers: Paper[]; jobs: Job[] }[] {
  const out: { papers: Paper[]; jobs: Job[] }[] = [], tickets = new Map<string, Job[]>();
  for (const j of jobs) {
    if (j.kind === 'bill' || j.kind === 'receipt' || j.kind === 'sale') { out.push({ jobs: [j], papers: receiptPapers(j.order, s, j.n ?? 1, j.kind === 'receipt') }); continue; }
    const seq = j.order.tickets.find((x) => x.id === j.ticket_id)?.seq ?? 0, key = [j.order.id, j.kind, j.kind === 'cancel' ? j.at : seq, !!j.again, s.kitchen.split_tickets ? j.station : printerFor(j.station)?.id ?? j.station].join();
    tickets.set(key, [...(tickets.get(key) ?? []), j]);
  }
  for (const group of tickets.values()) {
    const [j] = group, cancel = j.kind === 'cancel', t = j.order.tickets.find((x) => x.id === j.ticket_id), lines = group.flatMap((g) => cancel ? g.lines ?? [] : g.order.lines.filter((l) => l.ticket_id === g.ticket_id && !l.cancelled)), stations = [...new Set(group.map((g) => g.station))];
    out.push({ jobs: group, papers: !lines.length ? [] : times(cancel ? 1 : j.n ?? n, (copy) => ({ duty: j.station, also: stations.slice(1), ops: ticket(j.order, lines, s, { station: stations, at: t?.at ?? j.at, by: t?.by_name ?? '', seq: t?.seq ?? 1, copy, again: again || j.again, cancel: cancel ? j.reason ?? '' : undefined }) })) });
  }
  return out;
}
export interface Copies { bill: number; ticket: number }
let askFor: ((x: { bill: number | null; ticket: number | null; done: (c: Copies) => void }) => void) | null = null;
export const onAsk = (f: typeof askFor) => { askFor = f; };
/** Jobs in the hands of this page, or already on paper. A slow print window must not make one come out again. */
const held = new Set<string>();
/** After a sale: the bill, the kitchen tickets, and the drawer, in one go so one printer gets one job. `quiet`: nobody here asked for it, so nobody is asked how many. */
export async function printAll(jobs: Job[], bill: Order | null, kick = false, quiet = false) {
  const s = now().start!.settings, k = s.kitchen; let n: Copies = { bill: k.bill_count, ticket: k.ticket_count };
  jobs.forEach((j) => held.add(j.id));
  if (k.ask_copies && !quiet && askFor && (bill || jobs.some((j) => j.kind === 'ticket'))) {
    if (kick) { void deliver([], true); kick = false; }
    n = await new Promise((done) => askFor!({ bill: bill && n.bill, ticket: jobs.some((j) => j.kind === 'ticket') ? n.ticket : null, done }));
  }
  if (jobs.some((j) => j.kick)) kick = true;
  if (bill && byCounter(bill)) { const o = bill; if (n.bill) await atCounter(o, 'sale', n.bill, kick); bill = null; kick = false; }
  const parts = jobPapers(jobs, s, n.ticket), papers = [...(bill ? receiptPapers(bill, s, n.bill) : []), ...parts.flatMap((p) => p.papers)];
  const ok = papers.length || kick ? await deliver(papers, kick) : new Set<string>(), good = parts.filter((p) => !p.papers.length || ok.has(p.papers[0].duty)).flatMap((p) => p.jobs), bad = jobs.filter((j) => !good.includes(j));
  bad.forEach((j) => held.delete(j.id)); await finish(good, true); await finish(bad, false);
}
async function finish(jobs: Job[], ok: boolean, tries = 0): Promise<void> {
  const ids = jobs.map((j) => j.id).filter(Boolean); if (!ids.length) return;
  try { const r = await post('jobs/end', { ids, ok }), st = now().start; if (st) set({ start: { ...st, waiting: r.waiting } }); } catch (e) { if (e instanceof Offline && ok && tries < 5) setTimeout(() => void finish(jobs, ok, tries + 1), 3000); }
}
export const openDrawer = async () => { const p = [...list, ...shared()].find((x) => x.drawer && !['system', 'picture'].includes(x.real ?? x.how)); if (!p) throw new Error('No printer on this device is set to open the drawer. Look in Settings, Printing.'); if (p.how !== 'shared') return printOn(p, [], true); if (app && p.direct && (p.real === 'wifi' || !now().online)) return printOn({ ...p, how: 'wifi', target: p.direct.host, port: p.direct.port }, [], true); const r = await toShared(p, [], false, true); if (!r.on) { await takeBack([r.id]); throw new Error(`${r.name} is off, so the drawer cannot open from here`); } };
export async function printReceipt(o: Order, again: boolean) {
  const s = now().start!.settings, n = s.kitchen.ask_copies && askFor ? (await new Promise<Copies>((done) => askFor!({ bill: 1, ticket: null, done }))).bill : 1;
  if (n && byCounter(o) && o.status === 'paid') await atCounter(o, again ? 'receipt' : 'sale', n); else if (n) await deliver(receiptPapers(o, s, n, again), false);
}
/** The kitchen ticket once more, with everything that is on the order now. */
export async function printTicketAgain(o: Order) {
  const s = now().start!.settings, jobs = o.tickets.map((t): Job => ({ id: '', kind: 'ticket', station: t.station, at: t.at, order: o, ticket_id: t.id })), papers = jobPapers(jobs, s, 1, true).flatMap((p) => p.papers);
  if (!papers.length) throw new Error('This order has no kitchen ticket');
  if (papers.some((p) => !printerFor(p.duty))) await atCounter(o, 'tickets'); else await deliver(papers, false);
}
export const printOps = (ops: Op[]) => deliver([{ duty: 'receipt', ops }], false);

/** Prints what other devices ordered: a waiter's tickets, a bill asked for at the table. */
let taking = false, more = false;
export async function takeWaiting(all = false): Promise<void> {
  // A phone's print window needs a tap, so it only prints that phone's own sales and never what others ordered.
  const stations = [...new Set([...list, ...(all ? shared() : [])].filter((p) => !(isMobile() && p.how === 'system')).flatMap((p) => p.duties))];
  if (!stations.length || !now().start || now().door) return;
  if (taking) { more = true; return; }
  taking = true;
  try { const jobs: Job[] = await post('jobs/take', { stations }); { const fresh = jobs.filter((j) => !held.has(j.id)); if (fresh.length) void printAll(fresh, null, false, true).catch(oops); } } catch (e) { if (!(e instanceof Offline)) oops(e); } finally { taking = false; if (more) { more = false; void takeWaiting(); } }
}
listeners.jobs = () => void takeWaiting();
setInterval(() => { if (now().start?.waiting) void takeWaiting(true); }, 30000);
