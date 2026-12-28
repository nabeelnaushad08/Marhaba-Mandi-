/** The server said no, in words for the person to read. */
export class Refused extends Error { constructor(m: string, public status: number, public code: string) { super(m); } }
/** The server could not be reached at all. */
export class Offline extends Error { constructor() { super('No internet. Check the connection and try again.'); } }

export async function api<T = any>(method: string, path: string, body?: unknown, wait = 20000): Promise<T> {
  let r: Response;
  try { r = await fetch('/api/' + path, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(wait) }); } catch { throw new Offline(); }
  const d = await r.json().catch(() => null);
  if (r.ok && d !== null) return d;
  if (!d) throw new Offline(); // a hotel Wi-Fi page or a gateway answered, not the system
  if (r.status === 401 && !['login', 'pin'].includes(path) && !/PIN/.test(d.error ?? '')) window.dispatchEvent(new Event('signed-out'));
  throw new Refused(d.error ?? 'Something went wrong. Try again.', r.status, d.code ?? '');
}
export const get = <T = any>(p: string) => api<T>('GET', p);
export const post = <T = any>(p: string, b: unknown = {}) => api<T>('POST', p, b);
export const put = <T = any>(p: string, b: unknown) => api<T>('PUT', p, b);
export const del = <T = any>(p: string) => api<T>('DELETE', p, {});
export const uid = () => crypto.randomUUID();

/** Makes a photo of a bank slip small enough to send, but still easy to read. PDFs go as they are. */
export async function slipFile(file: File): Promise<Blob> {
  if (file.type === 'application/pdf') { if (file.size > 1_250_000) throw new Error('This PDF is too large. Send a screenshot of it instead.'); return file; }
  const img = await createImageBitmap(file).catch(() => { throw new Error('This file is not a picture or a PDF'); }), k = Math.min(1, 1600 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
  cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); const x = cv.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); x.drawImage(img, 0, 0, cv.width, cv.height);
  const b = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/jpeg', 0.8)); if (!b) throw new Error('This picture could not be read'); return b;
}
/** Sends a file, to the counter's side or the customer's. */
export async function sendFile<T = any>(address: string, file: Blob): Promise<T> {
  const r = await fetch(address, { method: 'POST', headers: { 'content-type': file.type }, body: file }).catch(() => { throw new Offline(); }), d = await r.json().catch(() => null);
  if (!d) throw new Offline(); if (!r.ok) throw new Refused(d.error, r.status, d.code ?? ''); return d;
}

async function stretch(text: string, salt: string, rounds: number) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(text), 'PBKDF2', false, ['deriveBits']);
  return [...new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: rounds }, k, 256))].map((x) => x.toString(16).padStart(2, '0')).join('');
}
/** Passwords and PINs never leave the device. Only the result of this long sum does. */
export const passwordKey = (username: string, password: string) => stretch(password, 'marhaba:' + username.trim().toLowerCase(), 600_000);
export const pinKey = (userId: string, pin: string) => stretch(pin, 'marhaba-pin:' + userId, 150_000);

export async function uploadPicture(file: Blob, max: number, square = false): Promise<string> {
  const img = await createImageBitmap(file).catch(() => { throw new Error('This file is not a picture the browser can open'); }), k = Math.min(1, max / Math.max(img.width, img.height)), cv = document.createElement('canvas');
  // Dishes are cut to 4 by 3 around the middle. The logo keeps its shape and its see-through parts.
  const sw = square ? Math.min(img.width, (img.height * 4) / 3) : img.width, sh = square ? (sw * 3) / 4 : img.height, scale = square ? Math.min(1, max / sw) : k;
  cv.width = Math.round(sw * scale); cv.height = Math.round(sh * scale);
  cv.getContext('2d')!.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, cv.width, cv.height);
  const blob = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/webp', 0.78));
  if (!blob) throw new Error('This picture could not be read');
  const r = await fetch('/api/pictures', { method: 'POST', headers: { 'content-type': blob.type }, body: blob }).catch(() => { throw new Offline(); }), d = await r.json();
  if (!r.ok) throw new Refused(d.error, r.status, d.code);
  return d.url;
}
