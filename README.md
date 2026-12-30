# Marhaba Mandi

The restaurant's own system: orders, bills, kitchen tickets, cash drawer, customers, offers and reports. It runs on Cloudflare and opens in any browser on a computer, tablet or phone.

The menu that comes with it is a sample. Its prices are examples, and its photos are free ones from Unsplash (`web/public/food/CREDITS.md`). Change both under Menu.

## Who sees what

| Login | Sees |
| --- | --- |
| Owner, manager | Everything: reports, menu, offers, staff, settings, and all orders live |
| Cashier | New order, tables, online orders and deliveries, bills, cash drawer, bookings, customers |
| Rider | Only the deliveries to bring, on their own phone |
| Waiter | Tables, new order, bookings. Tickets and bills print at the counter |
| Kitchen | The kitchen screen |

The owner can switch single permissions on or off for each person in Settings, Staff and devices.

## Online orders and delivery

- Customers order at `/order` and follow their order at a private link, `/t/...`. It opens only after Settings, Online orders and delivery is filled in: the place on the map, fees by distance, ways to pay and the bank account.
- Every online order waits until someone at the counter accepts it. Phone orders for delivery are on the same board.
- Payment is cash, the bank's own card machine (only the slip number is kept) or a bank transfer with a slip. Someone confirms each one, and the system keeps who and when. Payment check compares each day with the card machine and the bank.
- Riders sign in on their phone. Their place is shared only while they are on the way and the page is on the screen. A web page cannot do that behind another app.
- Slips and map places are deleted after 60 days, a rider's place after an hour.
- Maps come from OpenStreetMap, directions from Google Maps.

## Put it online the first time

You need Node 22.12 or newer (Wrangler is fixed at 4.172.1 because later ones need Node 22.19) and the restaurant's Cloudflare account. The free plan is enough to start.

```
npm install
npx wrangler login
npx wrangler d1 create marhaba-mandi-db
```

Put the `database_id` it prints into `wrangler.jsonc`. Then:

```
npm run deploy
npx wrangler secret put SETUP_CODE
npx wrangler secret put VAULT_KEY
```

`SETUP_CODE` is asked once, when the owner makes their login. `VAULT_KEY` is any long random text. It locks the WhatsApp and Google keys, so keep a copy somewhere safe and do not change it.

Later changes go online with `npm run deploy`.

## Printers

Settings, Printing. Each device has its own printers, and sends 80, 76, 58 or 44 mm.

- **Windows:** press Install printing, open the file once, then tap the printer in the list. USB printers work without the maker's driver. Office printers, and brands with their own language, print through their Windows driver. For a Wi-Fi printer, type its address.
- **How many print:** one bill and one kitchen ticket. The same page sets more copies, asks each time, or prints one ticket for each place in the kitchen.
- **Android:** install RawBT and connect the printer in it.
- **Mac, Chromebook, some Android:** USB straight from Chrome.
- **Anything else:** the normal print window. This one cannot open the cash drawer.

The cash drawer's cable goes into the printer, and the printer opens it.

## Bill numbers

`MM-261228-014` is the 14th order of 28 December 2026. Counting starts again every day at 4 in the morning. A bill made without internet has the device's letters, such as `MM-261228-AB-1`.

## Without internet

A device that was signed in keeps selling, printing and opening the drawer for paid orders, and sends the bills when it is back. Orders to other screens, and orders already open, wait for the connection.

## Backup

Settings, Backup connects Google Drive. Every night at 4:30 it writes one file for the month's bills and one for the menu, customers and settings. `scripts/restore.mjs` explains how to put them back.

## Working on it

```
npm run dev          # http://localhost:8787, with SETUP_CODE and VAULT_KEY in .dev.vars
npm test             # the arithmetic
npm run test:api     # the server, with pretend WhatsApp and Google
npm run test:ui      # the screens in Chrome, with a pretend printer
```

## Logo

The logo files in `web/public` (sign-in page, side bar, bills, icons, link preview) are all made from one picture: `node scripts/logo.mjs "logo with a see-through background.png"`. After changing them, raise the number after `shell-` in `web/public/sw.js` so devices fetch the new ones. The link preview uses the full web address in `web/index.html`. The owner can use another logo in Settings, Restaurant and logo.

## Correcting bills

A paid bill is never edited in silence. "Correct this bill" opens it again (`orders.fixed` counts how often, `orders.was` keeps the total before), the usual order tools change it, and paying it again collects or gives back only the difference. Sales are always `paid - refunded` of paid bills. `orders.let_go` is money given back as a kindness, which is not asked for again. Every step is in `audit` with the bill's id. The permission is `correct`: managers have it, and the owner can give it to others under Staff.

Bill numbers follow `sales.numbers` in the settings (`src/numbers.ts`). `day_numbers` holds one count for each day, month or year, or `all`.

## Takeaway brought by PickMe, Uber or a delivery person

On a takeaway order, tap who brings it. The name goes on the bill and the kitchen ticket, and the charge is added to the same bill. The names and usual charges are in Settings, Payments and charges. "Our rider" is for the restaurant's own riders, with address and tracking.

## The Marhaba app for Android

The app is this same system in its own window, and it prints by itself: over Wi-Fi, by USB cable or by Bluetooth. No computer is needed. Get it on an Android device in Settings, Printing, or at `/marhaba.apk`.

- The first printer saved in the app makes that device the printing place for every other phone, iPhones included. It goes on in the background and starts again after a restart. Android shows a small notice while it runs.
- A Wi-Fi printer is saved once. Every other device with the app then prints on it directly, also when all other devices are off or the internet is gone.
- Source: `android/`. Build: `android/build.sh <address> <out.apk> <keystore>`. Updates must be signed with the same key, which is not in this repository. Raise `VERSION` in `Main.java` and `APP` in `web/print/printers.ts` together.
- Tests: `node test/run.mjs program` with `APP_CLASSES`, and `.github/workflows/app.yml`, which runs the real app on a simulated tablet when the branch `app-test` is pushed.

## Printing from phones

Phones and tablets need no printer setup. Their bills and kitchen tickets go to the printing program on the counter computer (Settings, Printing, Install printing). No browser has to be open there, but the computer must be on, with someone signed in to Windows. Without the program they print only while the system is open on that computer. Papers older than 30 minutes no longer come out by themselves.

A phone can also have its own printer (Settings, Printing). It then opens one print window with the bill and, under a line to tear along, the kitchen ticket. Through the counter computer both print in the same moment and each is cut by itself.

## Two printers

Settings, Printing, "What prints where" gives each paper its printer, such as bills at the cashier and kitchen tickets in the kitchen. The cash drawer opens through the printer it is wired to. Remove takes a printer away completely, and the last one left takes over its work.
