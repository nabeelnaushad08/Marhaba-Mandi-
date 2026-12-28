// Uses the system like the people in the restaurant do, in a real browser, with a pretend printer. Saves pictures of the screens.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { pretend } from './pretend.mjs';
const url = process.argv[2], out = process.argv[3] ?? '.wrangler/pictures', P = await pretend(Number(new URL(url).port) + 3000);
fs.mkdirSync(out, { recursive: true });

// The pretend printer helper: keeps what it was asked to print.
const prints = [];
const helper = http.createServer(async (q, r) => {
  const parts = []; for await (const p of q) parts.push(p);
  r.writeHead(200, { 'access-control-allow-origin': url, 'access-control-allow-headers': 'content-type', 'access-control-allow-private-network': 'true', 'content-type': 'application/json' });
  if (q.url === '/print' && q.method === 'POST') { const j = JSON.parse(Buffer.concat(parts)); prints.push({ to: j.printer ?? j.host, bytes: Buffer.from(j.data, 'base64') }); }
  r.end(JSON.stringify(q.url === '/printers' ? { printers: ['XP-80C', 'Microsoft Print to PDF'] } : { ok: true }));
}).listen(9123, '127.0.0.1');
/** Reads the printer language back: pictures, cuts, drawer. Fails on anything a printer would not know. */
function read(b) {
  const d = { kicks: 0, cuts: 0, pages: [], wide: 0 }; let i = 0, rows = [];
  while (i < b.length) {
    if (b[i] === 0x1b && b[i + 1] === 0x40) i += 2;
    else if (b[i] === 0x1b && b[i + 1] === 0x70) { d.kicks++; i += 5; }
    else if (b[i] === 0x1b && [0x61, 0x33, 0x64, 0x4a].includes(b[i + 1])) i += 3;
    else if (b[i] === 0x1b && b[i + 1] === 0x32) i += 2;
    else if (b[i] === 0x1d && b[i + 1] === 0x76 && b[i + 2] === 0x30) { const w = b[i + 4] + b[i + 5] * 256, h = b[i + 6] + b[i + 7] * 256, n = w * h; assert.ok(i + 8 + n <= b.length, 'a picture is cut short'); d.wide = Math.max(d.wide, w * 8); for (let y = 0; y < h; y++) { const row = Buffer.alloc(72); b.copy(row, 0, i + 8 + y * w, i + 8 + (y + 1) * w); rows.push(row); } i += 8 + n; }
    else if (b[i] === 0x1d && b[i + 1] === 0x56) { d.cuts++; i += b[i + 2] > 1 ? 4 : 3; d.pages.push(Buffer.concat(rows)); rows = []; }
    else if (b[i] === 0x0a) i++;
    else assert.fail(`unknown printer byte ${b[i]} ${b[i + 1]} at ${i}`);
  }
  if (rows.length) d.pages.push(Buffer.concat(rows));
  return d;
}
async function picture(page, wide, file) { const w = wide / 8, h = page.length / w, px = Buffer.alloc(wide * h, 255); for (let y = 0; y < h; y++) for (let x = 0; x < wide; x++) if (page[y * w + (x >> 3)] & (0x80 >> (x & 7))) px[y * wide + x] = 0; await sharp(px, { raw: { width: wide, height: h, channels: 1 } }).png().toFile(file); }

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-features=LocalNetworkAccessChecks'] });
const errors = [];
async function person(name, width, height, more = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, ...more }), page = await ctx.newPage(); page.setDefaultTimeout(9000);
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`)); page.on('console', (m) => { if (m.type() === 'error' && !/401|403|409|ERR_INTERNET|Failed to load|WebSocket/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  page.shot = async (n) => {
    await page.waitForTimeout(350); await page.evaluate(() => Promise.all([...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight).map((i) => i.complete || new Promise((r) => { i.onload = i.onerror = r; setTimeout(r, 2000); }))));
    await page.screenshot({ path: `${out}/${n}.png` });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 1) errors.push(`${n}: ${over}px too wide`);
  };
  page.tap1 = (n, exact = false) => page.getByRole('button', { name: n, exact }).first().click(); page.fill1 = (l, v) => page.getByLabel(l, { exact: false }).first().fill(v);
  page.pin = async (p) => { for (const k of p) await page.locator('.pad').last().getByRole('button', { name: k, exact: true }).click(); };
  return page;
}
let n = 0; const only = process.env.ONLY; const step = async (name, f) => { try { await f(); n++; } catch (e) { console.log(`FAILED ${name}\n  ${String(e.message).split('\n').slice(0, 12).join('\n  ')}`); process.exitCode = 1; for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${out}/failed-${name.replace(/\W+/g, '-').slice(0, 40)}-${browser.contexts().indexOf(c)}.png` }).catch(() => {}); } };
const boss = await person('owner', 1366, 768), wait = await person('waiter', 1024, 768, { hasTouch: true }), cook = await person('kitchen', 1280, 800);

await step('set up', async () => {
  await boss.goto(url); await boss.getByText('Set up the restaurant').waitFor(); await boss.shot('01-setup');
  for (const [l, v] of [['Set-up code', 'TEST-CODE'], ['Your name', 'Nabeel'], ['Username', 'nabeel']]) await boss.fill1(l, v); await boss.getByLabel('Password', { exact: true }).fill('test-password'); await boss.fill1('Password again', 'test-password');
  await boss.tap1('Open the restaurant'); await boss.getByRole('navigation', { name: 'Main' }).first().waitFor();
});
await step('add staff', async () => {
  await boss.goto(url + '/settings/staff');
  for (const [name, role, pin] of [['Ahamed', 'Cashier', '2580'], ['Rizwan', 'Waiter', '1470'], ['Farook', 'Kitchen', '3690'], ['Imran', 'Manager', '7913']]) { await boss.tap1('Add staff'); await boss.getByLabel('Name', { exact: true }).fill(name); await boss.locator('.opt', { hasText: role }).first().click(); await boss.tap1('Choose a PIN'); await boss.pin(pin); await boss.getByText('New PIN chosen').waitFor(); await boss.tap1('Save', true); await boss.locator('.list .b', { hasText: name }).waitFor(); }
  await boss.shot('02-staff');
});
async function letIn(page, device, name, pin) {
  await boss.getByLabel('Name of the device').fill(device); await boss.tap1('Make a code'); const had = await boss.locator('.due b').textContent({ timeout: 5000 }); await boss.waitForTimeout(400); const code = await boss.locator('.due b').textContent() || had;
  await page.goto(url); await page.tap1('Set up this device'); await page.fill1('Code', code); await page.tap1('Let this device in'); await page.getByText('Who is working?').waitFor(); if (name === 'Rizwan') await page.shot('03-who'); await page.locator('.face', { hasText: name }).click(); if (name === 'Rizwan') await page.shot('04-pin'); await page.pin(pin); await page.getByRole('navigation', { name: 'Main' }).first().waitFor();
}
await step('let tablets in', async () => { await letIn(wait, 'Waiter tablet 1', 'Rizwan', '1470'); await letIn(cook, 'Kitchen screen', 'Farook', '3690'); await cook.getByText('Kitchen').first().waitFor(); });
await step('add the printer', async () => {
  await boss.goto(url + '/settings/printing'); await boss.tap1('Add a printer'); await boss.locator('.opt', { hasText: 'Printer on this Windows computer' }).click(); await boss.tap1('Find the printers'); await boss.tap1('XP-80C'); await boss.shot('05-printer');
  await boss.tap1('Test print'); await boss.waitForTimeout(800); const p = read(prints.at(-1).bytes); assert.deepEqual([p.kicks, p.cuts], [2, 2]); assert.ok(p.wide > 500 && p.wide <= 576, `paper used ${p.wide}`); await picture(p.pages[0], 576, `${out}/print-test.png`);
  await boss.tap1('Save printer'); await boss.locator('.list', { hasText: 'XP-80C' }).waitFor(); await boss.shot('06-printing');
});
await step('a waiter takes an order and it prints at the counter', async () => {
  await wait.shot('07-tables'); const before = prints.length; await wait.locator('.table').first().click(); await wait.shot('08-waiter-sell');
  await wait.locator('.dish').first().click(); await wait.shot('09-choose'); await wait.locator('.portions .opt').first().click().catch(() => {}); for (const g of await wait.locator('.sheet .chips').all()) if (!(await g.locator('.on').count())) await g.locator('.chip').first().click(); await wait.locator('.sheet .main-btn').click();
  await wait.fill1('Search dishes', 'mint'); await wait.locator('.dish').first().click(); if (await wait.locator('.sheet').count()) { await wait.locator('.portions .opt').first().click().catch(() => {}); await wait.locator('.sheet .main-btn').click(); }
  await wait.shot('10-waiter-order'); await wait.tap1('Send to kitchen'); await wait.getByText('is with the kitchen').waitFor(); await boss.waitForTimeout(1500);
  assert.equal(prints.length > before, true, 'nothing printed at the counter'); const p = read(prints.at(-1).bytes); assert.equal(p.kicks, 0); for (const [i, x] of prints.slice(before).flatMap((x) => read(x.bytes).pages).entries()) await picture(x, 576, `${out}/print-ticket-${i}.png`);
});
await step('the kitchen cooks it and the waiter hears', async () => { await cook.getByText('1', { exact: false }).first().waitFor(); await cook.shot('11-kitchen'); const c = cook.locator('.kitchen'); for (let i = 0; i < 6; i++) { const b = c.getByRole('button', { name: /start|cooking|ready/i }); if (!(await b.count())) break; await b.first().click(); await cook.waitForTimeout(350); } await wait.getByText(/is ready for/).first().waitFor(); await wait.shot('12-ready'); });
await step('the counter sells, takes 5,000 and gives the balance', async () => {
  await boss.goto(url + '/sell'); await boss.shot('13-sell'); for (const k of ['Soft', 'Mint', 'Water']) { await boss.fill1('Search dishes', k); await boss.waitForTimeout(150); if (await boss.locator('.dish').count()) { await boss.locator('.dish').first().click(); if (await boss.locator('.sheet').count()) { await boss.locator('.portions .opt').first().click().catch(() => {}); await boss.locator('.sheet .main-btn').click(); } } } await boss.fill1('Search dishes', '');
  await boss.locator('.bill').getByRole('button', { name: /^Pay/ }).click(); await boss.tap1('Rs 5,000', true); await boss.fill1('Customer phone', '0771234567'); await boss.getByLabel('Name', { exact: true }).fill('Fathima'); await boss.shot('14-pay'); const before = prints.length;
  await boss.tap1('Finish and print'); await boss.getByText('Open the cash drawer').waitFor(); await boss.tap1('Rs 10,000', true); await boss.shot('15-open-drawer'); await boss.tap1('Open the drawer', true); await boss.tap1('Finish and print'); await boss.getByText('Give back').waitFor(); await boss.shot('16-change'); await boss.waitForTimeout(1200);
  const all = prints.slice(before).map((x) => read(x.bytes)); assert.equal(all.reduce((k, x) => k + x.kicks, 0) > 0, true, 'the drawer did not open'); const pages = all.flatMap((x) => x.pages); assert.ok(pages.length >= 3, `only ${pages.length} papers`); for (const [i, x] of pages.entries()) await picture(x, 576, `${out}/print-sale-${i}.png`); await boss.tap1('Next customer');
});
await step('pay the table, split, bills, reprint', async () => {
  await boss.goto(url + '/tables'); await boss.shot('17-floor'); await boss.locator('.table.busy').first().click(); await boss.shot('18-order'); await boss.tap1('Split bill'); await boss.getByRole('button', { name: /more|add|\+/i }).first().click().catch(() => {}); await boss.shot('19-split'); await boss.keyboard.press('Escape'); await boss.waitForTimeout(200);
  if (!(await boss.locator('.sheet').count())) await boss.locator('.table.busy').first().click(); for (let i = 0; i < 2; i++) { await boss.locator('.sheet').getByRole('button', { name: 'Served', exact: true }).first().click(); await boss.waitForTimeout(400); }
  await boss.locator('.sheet').getByRole('button', { name: /^Pay/ }).click(); await boss.locator('.opt', { hasText: 'Card' }).click(); await boss.tap1('Finish and print'); await boss.getByText('Nothing to give back').waitFor(); await boss.tap1('Next customer');
  await boss.goto(url + '/bills'); await boss.locator('.list button').first().waitFor(); await boss.shot('20-bills'); await boss.locator('.list button').first().click(); await boss.shot('21-bill');
});
await step('sell without internet, and it is sent later', async () => {
  await boss.goto(url + '/sell'); await boss.waitForTimeout(1500); await boss.context().setOffline(true); await boss.reload(); await boss.getByText('No internet').first().waitFor(); await boss.fill1('Search dishes', 'mint'); await boss.locator('.dish').first().click(); if (await boss.locator('.sheet').count()) { await boss.locator('.portions .opt').first().click().catch(() => {}); await boss.locator('.sheet .main-btn').click(); }
  await boss.locator('.bill').getByRole('button', { name: /^Pay/ }).click(); await boss.getByRole('button', { name: /^Exact/ }).click(); await boss.tap1('Finish and print'); await boss.getByText('Saved on this device').waitFor(); await boss.shot('22-offline'); await boss.tap1('Next customer');
  await boss.context().setOffline(false); await boss.evaluate(() => dispatchEvent(new Event('online'))); await boss.waitForTimeout(2500); assert.equal(await boss.evaluate(() => JSON.parse(localStorage.getItem('outbox') ?? '[]').length), 0); assert.equal(await boss.evaluate(async () => (await (await fetch('/api/bills')).json()).length), 3);
});
await step('every other screen', async () => { for (const p of ['till', 'reserve', 'customers', 'reports', 'menu', 'settings/shop', 'settings/bill', 'settings/money', 'settings/kitchen', 'settings/tables', 'settings/whatsapp', 'settings/backup', 'settings/history']) { await boss.goto(`${url}/${p}`); await boss.waitForTimeout(600); await boss.shot('30-' + p.replace('/', '-')); } await boss.goto(url + '/menu'); await boss.locator('.list button').first().click(); await boss.shot('31-dish'); await boss.goto(url + '/menu'); await boss.tap1('Offers'); await boss.tap1('Add an offer'); await boss.shot('32-offer'); });
await step('the logo goes everywhere', async () => {
  const logo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="420"><g fill="#7a1230"><path d="M450 20 560 130 450 240 340 130Z"/><circle cx="450" cy="130" r="34" fill="#f0a51e"/><text x="450" y="350" font-size="110" font-family="sans-serif" font-weight="700" text-anchor="middle">TEST LOGO</text></g></svg>');
  await boss.goto(url + '/settings/shop'); await boss.locator('input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: await sharp(logo).png().toBuffer() }); await boss.getByText('Change picture').waitFor(); await boss.tap1('Save', true); await boss.getByText('Saved', { exact: true }).waitFor(); await boss.shot('34-logo');
  await boss.goto(url + '/bills'); await boss.locator('.list button').first().click(); const had = prints.length; await boss.tap1('Print again'); await boss.waitForTimeout(1200); assert.equal(prints.length, had + 1); await picture(read(prints.at(-1).bytes).pages[0], 576, `${out}/print-logo.png`);
});
await step('the logo that comes with the system', async () => {
  await boss.goto(url + '/settings/shop'); await boss.tap1('Use the Marhaba Mandi logo'); await boss.tap1('Save', true); await boss.getByText('Saved', { exact: true }).waitFor(); await boss.shot('35-own-logo');
  await boss.goto(url + '/bills'); await boss.locator('.list button').first().click(); const had = prints.length; await boss.tap1('Print again'); await boss.waitForTimeout(1200); assert.equal(prints.length, had + 1); await picture(read(prints.at(-1).bytes).pages[0], 576, `${out}/print-own-logo.png`);
  const page = await person('opening', 390, 780); await page.route('**/api/**', () => {}); await page.goto(url); await page.shot('36-opening');
  const link = await boss.evaluate(async () => { const b = await (await fetch('/api/bills')).json(), o = await (await fetch('/api/orders/' + b[0].id)).json(); return (o.order ?? o).token; });
  if (link) { await page.unroute('**/api/**'); await page.goto(`${url}/r/${link}`); await page.locator('canvas').waitFor(); await page.shot('37-customer-bill'); }
  for (const f of ['favicon.ico', 'icon-96.png', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-mask.png', 'share.png', 'logo.webp', 'symbol.webp', 'logo-print.png']) assert.match((await fetch(`${url}/${f}`)).headers.get('content-type'), /^image/, f);
});
await step('the owner chooses the bill numbers', async () => {
  await boss.goto(url + '/settings/numbers'); await boss.locator('.due b').filter({ hasText: /-\d{3}$/ }).waitFor(); await boss.getByRole('button', { name: 'Never' }).click(); await boss.fill1('Letters at the start', 'INV'); await boss.fill1('Number of the next bill', '1001'); await boss.locator('.due b', { hasText: /1001$/ }).waitFor(); await boss.shot('60-numbers'); await boss.tap1('Save', true); await boss.getByText('Saved', { exact: true }).waitFor();
});
await step('hold an order, and sell something that is not on the menu', async () => {
  await boss.goto(url + '/sell'); await boss.fill1('Search dishes', 'mint'); await boss.locator('.dish').first().click(); if (await boss.locator('.sheet').count()) { await boss.locator('.portions .opt').first().click().catch(() => {}); await boss.locator('.sheet .main-btn').click(); }
  await boss.tap1('Hold'); await boss.getByText('Tap a dish to start').waitFor(); await boss.tap1('Not on the menu'); await boss.fill1('What is it?', 'Whole lamb'); await boss.fill1('Price for one', '45000'); await boss.shot('61-own'); await boss.locator('.sheet .main-btn').click(); await boss.locator('.bill-line', { hasText: 'Whole lamb' }).waitFor(); await boss.shot('62-hold');
  await boss.locator('.bill').getByRole('button', { name: /^Pay/ }).click(); await boss.getByRole('button', { name: /^Exact/ }).click(); await boss.tap1('Finish and print'); await boss.getByText('Sale complete').waitFor(); await boss.getByText(/INV-.*1001/).first().waitFor();
});
await step('correct a paid bill, change how it was paid, cancel it and bring it back', async () => {
  await boss.tap1('Correct this bill'); await boss.getByText('What happened to this bill').waitFor().catch(() => {}); await boss.getByRole('button', { name: 'Change how it was paid' }).waitFor(); await boss.shot('63-bill');
  await boss.tap1('Change how it was paid'); await boss.locator('.sheet select').first().selectOption('card'); await boss.locator('.sheet .chip').first().click(); await boss.shot('64-payment'); await boss.tap1('Save', true); await boss.getByText('The payment is corrected').waitFor();
  await boss.tap1('Correct this bill'); await boss.locator('.sheet .chip').first().click(); await boss.shot('65-reopen'); await boss.tap1('Open the bill'); await boss.getByText('This bill is being corrected').waitFor(); await boss.shot('66-correcting');
  await boss.tap1('Add dishes'); await boss.fill1('Search dishes', 'mint'); await boss.locator('.dish').first().click(); if (await boss.locator('.sheet').count()) { await boss.locator('.portions .opt').first().click().catch(() => {}); await boss.locator('.sheet .main-btn').click(); } await boss.shot('67-add'); await boss.tap1('Add to the bill'); await boss.getByText('This bill is being corrected').waitFor();
  await boss.tap1('Cancel dishes or the order'); await boss.locator('.sheet').last().getByRole('button', { name: 'More' }).first().click(); await boss.locator('.sheet').last().locator('.chip').first().click(); await boss.shot('68-take-off'); await boss.tap1('Cancel these'); await boss.getByRole('button', { name: /^Give back/ }).click(); await boss.shot('69-give-back'); const had = prints.length; await boss.getByRole('button', { name: /and print$/ }).click(); await boss.getByText('Sale complete').waitFor(); await boss.waitForTimeout(900); assert.equal(prints.length, had + 1); await picture(read(prints.at(-1).bytes).pages[0], 576, `${out}/print-corrected.png`); await boss.shot('70-done');
  await boss.tap1('Next customer'); await boss.goto(url + '/bills'); await boss.locator('.list button').first().click(); await boss.tap1('Cancel this bill'); await boss.locator('.sheet .chip', { hasText: 'Sold out' }).click(); await boss.shot('71-cancel'); await boss.getByRole('button', { name: /^Cancel it and give back/ }).click(); await boss.getByRole('button', { name: 'Bring this order back' }).waitFor(); await boss.shot('72-cancelled');
  await boss.tap1('Bring this order back'); await boss.locator('.sheet .chip').first().click(); await boss.tap1('Bring it back'); await boss.getByRole('button', { name: /^Pay/ }).last().waitFor(); await boss.shot('73-back');
});
await step('messages', async () => { await boss.goto(url + '/customers'); await boss.waitForTimeout(500); await boss.locator('.list button').first().click(); await boss.shot('33-customer'); });
const till = await person('cashier', 1280, 800);
await step('a cashier with a PIN: offer, discount with the manager, 58 mm paper', async () => {
  await boss.goto(url + '/menu'); await boss.tap1('Offers'); await boss.tap1('Add an offer'); await boss.fill1('Name, as printed', 'Ramadan offer'); await boss.tap1('Save offer'); await boss.getByText('Running now').waitFor();
  await boss.goto(url + '/settings/staff'); await letIn(till, 'Counter 2', 'Ahamed', '2580'); assert.equal(await till.getByRole('button', { name: 'Reports' }).count(), 0); await till.goto(url + '/settings/printing'); await till.tap1('Add a printer'); await till.locator('.opt', { hasText: 'Printer on this Windows computer' }).click(); await till.tap1('Find the printers'); await till.tap1('XP-80C'); await till.locator('.sheet select').selectOption('58'); await till.tap1('Save printer');
  await till.goto(url + '/sell'); await till.fill1('Search dishes', 'mutton mandi'); await till.locator('.dish').first().click(); await till.locator('.portions .opt').nth(1).click(); await till.locator('.sheet .main-btn').click(); await till.getByText('Ramadan offer').waitFor(); await till.tap1('Discount'); await till.tap1('20%', true); await till.locator('.sheet .main-btn').click(); await till.shot('50-cashier');
  await till.locator('.bill').getByRole('button', { name: /^Pay/ }).click(); await till.getByRole('button', { name: /^Exact/ }).click(); const had = prints.length; await till.tap1('Finish and print'); await till.getByText('A manager has to allow this').waitFor(); await till.shot('51-manager'); await till.keyboard.type('7913'); await till.getByText('Sale complete').waitFor(); await till.waitForTimeout(1200);
  const all = prints.slice(had).map((x) => read(x.bytes)), pages = all.flatMap((x) => x.pages); assert.ok(pages.length >= 3); assert.ok(Math.max(...all.map((x) => x.wide)) <= 384, 'too wide for 58 mm'); await picture(pages[0], 576, `${out}/print-58.png`); await till.tap1('Next customer');
});
await step('delivery, cancel, money back', async () => {
  await till.goto(url + '/sell'); await till.tap1('Delivery'); await till.fill1('Search dishes', 'water'); await till.locator('.dish').first().click(); if (await till.locator('.sheet').count()) { await till.locator('.portions .opt').first().click().catch(() => {}); await till.locator('.sheet .main-btn').click(); } await till.tap1('Name and address'); await till.fill1('Phone', '0712223334'); await till.getByLabel('Name', { exact: true }).fill('Mr Silva'); await till.fill1('Address', '12 Kandy Road, Gampola'); await till.locator('.sheet').getByRole('button', { name: 'Save' }).click(); await till.getByText('Delivery', { exact: true }).nth(1).waitFor(); await till.tap1('To kitchen'); await till.getByText('is with the kitchen').waitFor();
  await boss.goto(url + '/tables'); await boss.locator('.order-card', { hasText: 'Delivery' }).click(); await boss.getByText('12 Kandy Road').waitFor(); await boss.tap1('Cancel dishes'); await boss.tap1('Choose everything'); await boss.tap1('Customer changed their mind'); await boss.tap1('Cancel the whole order'); await boss.getByText('is cancelled').waitFor(); assert.equal(await boss.locator('.order-card', { hasText: 'Delivery' }).count(), 0);
  await boss.goto(url + '/bills'); await boss.locator('.list button', { hasText: 'Fathima' }).click(); await boss.tap1('Give money back'); await boss.getByLabel(/Amount/).fill('250'); await boss.tap1('Food was not right'); await boss.locator('.sheet .danger-fill').click(); await boss.waitForTimeout(900); await boss.shot('52-refund');
});
await step('a dish with a picture, a booking, an offer message by hand, closing the drawer', async () => {
  await boss.goto(url + '/menu'); await boss.tap1('Add a dish'); await boss.locator('input[type=file]').setInputFiles('web/public/food/' + fs.readdirSync('web/public/food').find((f) => f.endsWith('.webp'))); await boss.getByText('Change picture').waitFor(); await boss.getByLabel('Name', { exact: true }).fill('Camel mandi'); await boss.getByLabel(/^Price of/).fill('9000'); await boss.tap1('Save dish'); await boss.locator('.list .b', { hasText: 'Camel mandi' }).waitFor(); await till.goto(url + '/sell'); await till.fill1('Search dishes', 'camel'); await till.locator('.dish', { hasText: 'Rs 9,000' }).waitFor();
  await boss.goto(url + '/reserve'); await boss.tap1('New reservation'); await boss.getByLabel('Name', { exact: true }).fill('Mrs Perera'); await boss.getByLabel('Table').selectOption({ index: 2 }); await boss.locator('.sheet').getByRole('button', { name: 'Save' }).click(); await boss.locator('.list', { hasText: 'Mrs Perera' }).waitFor(); await boss.goto(url + '/tables'); await boss.locator('.table.booked').waitFor();
  await boss.goto(url + '/customers'); await boss.locator('.list button', { hasText: 'Fathima' }).click(); await boss.getByText('Send offers on WhatsApp').click(); const sw = boss.getByRole('switch'); if (await sw.count() && (await sw.first().getAttribute('aria-checked')) === 'false') await sw.first().click(); await boss.tap1('Save customer'); await boss.waitForTimeout(400); await boss.tap1('WhatsApp messages'); await boss.getByText('1 customer said yes').waitFor(); await boss.shot('53-messages'); await boss.tap1('Start sending to 1'); await boss.getByText('Open WhatsApp and send').waitFor(); const href = await boss.getByRole('link', { name: 'Open WhatsApp and send' }).getAttribute('href'); assert.match(href, /^https:\/\/wa\.me\/94771234567\?text=Marhaba%20Fathima/); await boss.shot('54-send');
  await boss.goto(url + '/till'); await boss.tap1('Count and close'); await boss.getByLabel(/How many 5000/).fill('2'); await boss.shot('55-count'); await boss.locator('.sheet .main-btn').click(); await boss.getByText('The drawer is closed').waitFor(); await boss.shot('56-closed');
});
await step('on a phone', async () => {
  const state = await boss.context().storageState(), ph = await person('phone', 390, 844, { storageState: state, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  for (const p of ['reports', 'sell', 'tables', 'menu', 'settings', 'customers', 'settings/money']) { await ph.goto(`${url}/${p}`); await ph.waitForTimeout(600); await ph.shot('40-phone-' + p.replace('/', '-')); }
  await ph.goto(url + '/sell'); await ph.fill1('Search dishes', 'mint'); await ph.locator('.dish').first().click(); if (await ph.locator('.sheet').count()) { await ph.shot('41-phone-choose'); await ph.locator('.portions .opt').first().click().catch(() => {}); await ph.locator('.sheet .main-btn').click(); } await ph.locator('.bill-bar').click(); await ph.shot('42-phone-bill'); await ph.locator('.bill').getByRole('button', { name: /^Pay/ }).click(); await ph.shot('43-phone-pay');
  const t = await boss.evaluate(async () => { const b = (await (await fetch('/api/bills')).json()).at(-1); return (await (await fetch('/api/orders/' + b.id)).json()).order.token; }); await ph.goto(`${url}/r/${t}`); await ph.waitForTimeout(700); await ph.shot('44-phone-customer-bill');
});
if (errors.length) { console.log([...new Set(errors)].join('\n')); process.exitCode = 1; }
console.log(`${n} steps passed, pictures in ${out}`); await browser.close(); helper.close(); P.stop(); process.exit();
