// Everything printed is first drawn as a picture in printer dots. That way the logo, Arabic, Sinhala and Tamil come out
// right on every thermal printer, whatever letters the printer itself knows. The same drawing is the preview on the screen.
import { LOGO } from '../../shared/settings';
import qrcode from 'qrcode-generator';

export type Op =
  | { t: 'text'; v: string; s?: number; b?: boolean; /** Made smaller if needed, so it stays on one line. */ fit?: boolean; a?: 'left' | 'center' | 'right'; indent?: number; strike?: boolean }
  | { t: 'lr'; l: string; r: string; s?: number; b?: boolean; indent?: number }
  | { t: 'rule'; kind?: 'dots' | 'line' | 'hair' | 'weave' }
  | { t: 'gap'; h: number }
  | { t: 'block'; v: string; s?: number }
  | { t: 'logo'; src: string; /** Printed in its place if the picture is missing. */ alt: string }
  | { t: 'qr'; v: string };

/** Paper widths and the dots a printer of that width really has. */
export const PAPERS: Record<string, { mm: number; dots: number; name: string }> = {
  80: { mm: 80, dots: 576, name: '80 mm (most common)' }, 76: { mm: 76, dots: 512, name: '76 mm' }, 58: { mm: 58, dots: 384, name: '58 mm (small)' }, 44: { mm: 44, dots: 288, name: '40 to 44 mm (very small)' },
};
const pictures = new Map<string, Promise<HTMLImageElement>>();
const picture = (src: string) => { let p = pictures.get(src); if (!p) { p = new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => { pictures.delete(src); no(new Error('no picture')); }; i.src = src; }); pictures.set(src, p); } return p; };
const FACE = `'Readex Pro Variable','Noto Sans Arabic','Nirmala UI','Noto Sans Sinhala','Noto Sans Tamil','Segoe UI',Arial,sans-serif`;
const letters = (w: string) => [...new Intl.Segmenter().segment(w)].map((x) => x.segment);

/** Grey becomes fine dots, because the paper knows only black and white. */
const GRAIN = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
function dots(px: ImageData, solid: boolean) {
  for (let y = 0; y < px.height; y++) for (let x = 0; x < px.width; x++) {
    const i = (y * px.width + x) * 4, a = px.data[i + 3] / 255, grey = (px.data[i] * 0.299 + px.data[i + 1] * 0.587 + px.data[i + 2] * 0.114) * a + 255 * (1 - a), light = ((grey - 70) * 255) / 165;
    px.data.fill(light > (solid ? 128 : (GRAIN[(y & 3) * 4 + (x & 3)] + 0.5) * 16) ? 255 : 0, i, i + 3); px.data[i + 3] = 255;
  }
  return px;
}

/** `sharp` draws it larger, for the print window and the screen, which have finer dots than a thermal printer. */
export async function draw(ops: Op[], W: number, large = false, sharp = 1): Promise<HTMLCanvasElement> {
  const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true })!, base = (W >= 500 ? 23 : W >= 350 ? 20 : 17) * (large ? 1.15 : 1), M = 2;
  const face = (s: number, b: boolean) => `${b ? 700 : 450} ${base * s}px ${FACE}`;
  await Promise.all([450, 700].flatMap((w) => ['a', 'م'].map((x) => document.fonts.load(`${w} 20px 'Readex Pro Variable'`, x)))).catch(() => {});
  const images = new Map<string, HTMLImageElement | null>();
  for (const o of ops) if (o.t === 'logo') images.set(o.src, await picture(o.src).catch(() => null)); // a missing logo must never stop a bill
  // Measured first, because a picture must know its height before it is drawn.
  const todo: (() => void)[] = []; let y = 6;
  const lh = (s: number) => Math.round(base * s * 1.38);
  const width = (t: string, s: number, b: boolean) => { g.font = face(s, b); return g.measureText(t).width; };
  const wrap = (t: string, w: number, s: number, b: boolean) => t.split('\n').flatMap((p) => {
    const out: string[] = []; let line = '';
    for (const word of p.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (width(next, s, b) <= w) { line = next; continue; }
      if (line) out.push(line);
      line = '';
      for (const c of letters(word)) { if (line && width(line + c, s, b) > w) { out.push(line); line = c; } else line += c; }
    }
    return [...out, line];
  });
  const put = (t: string, x: number, s: number, b: boolean, a: CanvasTextAlign, ink = '#000') => { const mid = y + lh(s) / 2; todo.push(() => { g.fillStyle = ink; g.font = face(s, b); g.textAlign = a; g.fillText(t, x, mid); g.fillStyle = '#000'; }); };
  for (const o of ops) {
    if (o.t === 'gap') y += Math.round(o.h * (W / 576));
    if (o.t === 'text') {
      const { b = false, a = 'left', indent = 0 } = o, ind = indent * (W / 576); let { s = 1 } = o; while (o.fit && s > 0.4 && width(o.v, s, b) > W - 2 * M - ind) s -= 0.02;
      for (const l of wrap(o.v, W - 2 * M - ind, s, b)) {
        put(l, a === 'left' ? M + ind : a === 'center' ? W / 2 : W - M, s, b, a);
        if (o.strike) { const w = width(l, s, b), mid = y + lh(s) / 2; todo.push(() => g.fillRect(M + ind, mid - 1, w, 3)); }
        y += lh(s);
      }
    }
    if (o.t === 'lr') {
      const { s = 1, b = false, indent = 0 } = o, ind = indent * (W / 576), rw = width(o.r, s, b) + 14, rows = wrap(o.l, W - 2 * M - rw - ind, s, b);
      rows.forEach((l, i) => { put(l, M + ind, s, b, 'left'); if (!i) put(o.r, W - M, s, b, 'right'); y += lh(s); });
    }
    if (o.t === 'rule') {
      y += 7; const at = y;
      if (o.kind === 'weave') { // the diamond band of a woven majlis cushion
        const h = Math.round(W / 36), n = Math.floor(W / (h * 2)), pad = (W - n * h * 2) / 2;
        todo.push(() => { for (let i = 0; i < n; i++) { const x = pad + i * h * 2 + h; g.beginPath(); g.moveTo(x, at); g.lineTo(x + h, at + h); g.lineTo(x, at + h * 2); g.lineTo(x - h, at + h); g.closePath(); if (i % 2) g.fill(); else { g.lineWidth = 2; g.stroke(); g.beginPath(); g.arc(x, at + h, h / 4, 0, 7); g.fill(); } } });
        y += h * 2 + 8;
      } else { todo.push(() => { if (o.kind === 'line' || o.kind === 'hair') g.fillRect(M, at, W - 2 * M, o.kind === 'hair' ? 1 : 3); else for (let x = M; x < W - M; x += 10) g.fillRect(x, at, 5, 2); }); y += 9; }
    }
    if (o.t === 'block') { const s = o.s ?? 1.6, rows = wrap(o.v, W - 24, s, true), h = rows.length * lh(s) + 8, at = y; todo.push(() => g.fillRect(0, at, W, h)); y += 4; for (const l of rows) { put(l, W / 2, s, true, 'center', '#fff'); y += lh(s); } y += 8; }
    if (o.t === 'logo') { const i = images.get(o.src); if (i) { const k = Math.min((W * 0.62) / i.naturalWidth, (W * 0.52) / i.naturalHeight), w = Math.round(i.naturalWidth * k), h = Math.round(i.naturalHeight * k), at = y; todo.push(() => { const x = Math.round((W - w) / 2); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(x, at, w, h); g.fillStyle = '#000'; g.drawImage(i, x, at, w, h); if (sharp === 1) g.putImageData(dots(g.getImageData(x, at, w, h), o.src === LOGO.print), x, at); }); y += h + 12; } else { put(o.alt, W / 2, 1.55, true, 'center'); y += lh(1.55); } }
    if (o.t === 'qr') { const q = qrcode(0, 'M'); q.addData(o.v); q.make(); const c = q.getModuleCount(), d = Math.max(3, Math.floor((W * 0.36) / c)), at = y + 6, x0 = Math.round((W - c * d) / 2); todo.push(() => { for (let r = 0; r < c; r++) for (let k = 0; k < c; k++) if (q.isDark(r, k)) g.fillRect(x0 + k * d, at + r * d, d, d); }); y += c * d + 14; }
  }
  cv.width = W * sharp; cv.height = (y + 6) * sharp;
  g.scale(sharp, sharp); g.fillStyle = '#fff'; g.fillRect(0, 0, W, y + 6); g.fillStyle = '#000'; g.textBaseline = 'middle';
  todo.forEach((f) => f());
  return cv;
}

/** The picture in ESC/POS, the language thermal printers share: bands of GS v 0, without the white at the right of each. */
export function raster(px: { width: number; height: number; data: ArrayLike<number> }): Uint8Array {
  const across = Math.ceil(px.width / 8), bits = new Uint8Array(across * px.height), out: number[] = [];
  for (let y = 0; y < px.height; y++) for (let x = 0; x < px.width; x++) { const i = (y * px.width + x) * 4; if (px.data[i] * 0.299 + px.data[i + 1] * 0.587 + px.data[i + 2] * 0.114 < 150) bits[y * across + (x >> 3)] |= 128 >> (x & 7); }
  for (let y = 0; y < px.height; y += 64) { // small printers have little memory
    const n = Math.min(64, px.height - y); let w = 1;
    for (let r = 0; r < n; r++) for (let k = across; k > w; k--) if (bits[(y + r) * across + k - 1]) { w = k; break; }
    out.push(0x1d, 0x76, 0x30, 0, w & 255, w >> 8, n, 0);
    for (let r = 0; r < n; r++) for (let k = 0; k < w; k++) out.push(bits[(y + r) * across + k]);
  }
  return Uint8Array.from(out);
}
export const START = [0x1b, 0x40, 0x1b, 0x61, 0], FEED = [0x1b, 0x64, 4], CUT = [0x1d, 0x56, 66, 0], /** Both drawer pins, because printers differ. */ KICK = [0x1b, 0x70, 0, 25, 250, 0x1b, 0x70, 1, 25, 250];
