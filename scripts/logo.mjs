// Makes every version of the logo from the one big picture: node scripts/logo.mjs "<logo with a see-through background>.png"
import fs from 'node:fs';
import sharp from 'sharp';
const out = 'web/public', WHITE = '#ffffff';
const full = await sharp(process.argv[2]).trim({ threshold: 5 }).png().toBuffer(), { width: w, height: h } = await sharp(full).metadata();
// The dome with its steam, without the name, and the dome alone for the smallest icons.
const part = async (top, bottom) => sharp(await sharp(full).extract({ left: 0, top: Math.round(h * top), width: w, height: Math.round(h * (bottom - top)) }).png().toBuffer()).trim({ threshold: 5 }).png().toBuffer();
const symbol = await part(0, 0.7085), dome = await part(0.28, 0.7085);
const inside = async (img, W, H, room, round = 0, bg = WHITE) => {
  const small = await sharp(img).resize(Math.round(W * room), Math.round(H * room), { fit: 'inside' }).png().toBuffer();
  const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="${W}" height="${H}" rx="${round}" fill="${bg}"/></svg>`);
  return sharp(tile).composite([{ input: small }]).png({ compressionLevel: 9 }).toBuffer();
};
const save = (name, b) => { fs.writeFileSync(`${out}/${name}`, b); console.log(name, b.length); };
save('logo.webp', await sharp(full).resize({ height: 900 }).flatten({ background: WHITE }).webp({ quality: 90 }).toBuffer());
save('symbol.webp', await sharp(symbol).resize({ height: 320 }).flatten({ background: WHITE }).webp({ quality: 90 }).toBuffer());
// Thermal printers know only black and white, so there the whole logo is solid black on pure white.
const s = await sharp(full).resize({ height: 640 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), px = Buffer.alloc(s.info.width * s.info.height);
for (let i = 0; i < px.length; i++) { const [r, g, b, a] = s.data.subarray(i * 4, i * 4 + 4), light = (r * 0.3 + g * 0.59 + b * 0.11) / 255; px[i] = Math.round(255 - a * (light > 0.85 ? 0 : 1)); }
save('logo-print.png', await sharp(px, { raw: { width: s.info.width, height: s.info.height, channels: 1 } }).png({ compressionLevel: 9 }).toBuffer());
save('icon-48.png', await inside(dome, 48, 48, 0.94, 9)); save('icon-96.png', await inside(dome, 96, 96, 0.92, 18));
save('icon-180.png', await inside(symbol, 180, 180, 0.8)); save('icon-192.png', await inside(symbol, 192, 192, 0.86, 34)); save('icon-512.png', await inside(symbol, 512, 512, 0.86, 90));
save('icon-mask.png', await inside(symbol, 512, 512, 0.62)); save('share.png', await inside(full, 1200, 630, 0.86));
const p = fs.readFileSync(`${out}/icon-48.png`), head = Buffer.alloc(22); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head[6] = 48; head[7] = 48; head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12); head.writeUInt32LE(p.length, 14); head.writeUInt32LE(22, 18); save('favicon.ico', Buffer.concat([head, p]));
