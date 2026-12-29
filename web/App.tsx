import { LOGO } from '../shared/settings';
import { useEffect, useRef, useState } from 'react';
import { Armchair, BarChart3, Bike, Globe, BookOpenText, CalendarDays, ChefHat, LogOut, Menu as More, ReceiptText, Settings as Cog, UtensilsCrossed, UsersRound, Vault, Wallet } from 'lucide-react';
import type { Perm } from '../shared/access';
import type { Order } from '../shared/types';
import { can, go, listeners, now, oops, refresh, set, signOut, toast, use } from './store';
import { stationsHere } from './print/printers';
import { place } from './print/docs';
import { Approval, Sheet, Toasts, sound } from './ui';
import AskCopies, { NextPaper } from './pages/Copies';
import Door from './pages/Door';
import Sell from './pages/Sell';
import Floor from './pages/Floor';
import Kitchen from './pages/Kitchen';
import Bills from './pages/Bills';
import Till from './pages/Till';
import Reserve from './pages/Reserve';
import Customers from './pages/Customers';
import Reports, { ExpensesPage } from './pages/Reports';
import Menu from './pages/Menu';
import Settings from './pages/Settings';
import CustomerBill from './pages/Bill';
import Online, { useBell } from './pages/Online';
import Ride from './pages/Ride';

const PAGES: { path: string; name: string; icon: typeof Cog; need: Perm | null; page: () => React.ReactNode }[] = [
  { path: '/sell', name: 'New order', icon: UtensilsCrossed, need: 'order', page: () => <Sell /> }, { path: '/tables', name: 'Tables', icon: Armchair, need: 'order', page: () => <Floor /> }, { path: '/online', name: 'Online', icon: Globe, need: 'online', page: () => <Online /> }, { path: '/ride', name: 'Deliveries', icon: Bike, need: 'deliver', page: () => <Ride /> }, { path: '/kitchen', name: 'Kitchen', icon: ChefHat, need: 'kitchen', page: () => <Kitchen /> },
  { path: '/bills', name: 'Bills', icon: ReceiptText, need: 'pay', page: () => <Bills /> }, { path: '/till', name: 'Cash', icon: Vault, need: 'till', page: () => <Till /> }, { path: '/reserve', name: 'Bookings', icon: CalendarDays, need: 'reserve', page: () => <Reserve /> },
  { path: '/customers', name: 'Customers', icon: UsersRound, need: 'customers', page: () => <Customers /> }, { path: '/reports', name: 'Reports', icon: BarChart3, need: 'reports', page: () => <Reports /> }, { path: '/expenses', name: 'Expenses', icon: Wallet, need: 'expenses', page: () => <ExpensesPage /> },
  { path: '/menu', name: 'Menu', icon: BookOpenText, need: 'menu', page: () => <Menu /> }, { path: '/settings', name: 'Settings', icon: Cog, need: null, page: () => <Settings /> },
];
const stations = () => now().start?.settings.kitchen.stations ?? [];
const HOME = { owner: '/reports', manager: '/sell', cashier: '/sell', waiter: '/tables', kitchen: '/kitchen', rider: '/ride' };

function App() {
  const s = use((x) => x.start), door = use((x) => x.door), path = use((x) => x.path), online = use((x) => x.online), outbox = use((x) => x.outbox.length), [more, showMore] = useState(false), me = useRef(s?.user);
  me.current = s?.user; const wants = useBell();
  useEffect(() => { void refresh().catch((e) => { oops(e); set({ door: true }); }); }, []);
  useEffect(() => {
    // A sound and a line when the kitchen has something for this person, or gets something new.
    listeners.order = (o: Order, old?: Order) => {
      const u = me.current; if (!u) return;
      const before = new Map(old?.tickets.map((t) => [t.id, t.state]));
      if (can('kitchen') && location.pathname === '/kitchen' && o.tickets.some((t) => t.state === 'new' && !before.has(t.id))) sound('new');
      if (can('order') && o.tickets.some((t) => t.state === 'ready' && before.has(t.id) && before.get(t.id) !== 'ready') && (u.role !== 'waiter' || o.opened_by_id === u.id)) { const done = o.tickets.filter((t) => t.state === 'ready' && before.get(t.id) !== 'ready').map((t) => stations().find((k) => k.id === t.station)?.name ?? 'Kitchen'); sound('ready'); toast(`${done.join(' and ')}: order ${o.no} is ready for ${place(o)}`); }
    };
  }, []);
  if (door || !s) return door ? <><Door /><Toasts /></> : <><div className="splash"><img src={LOGO.full} alt="Marhaba Mandi" width={702} height={900} /></div><Toasts /></>;
  const mine = PAGES.filter((p) => (!p.need || can(p.need)) && !(p.path === '/expenses' && can('reports')) && !(p.path === '/kitchen' && !s.settings.kitchen.use_screen) && !(p.path === '/ride' && ['owner', 'manager'].includes(s.user.role))), at = mine.find((p) => path === p.path || path.startsWith(p.path + '/')) ?? mine.find((p) => p.path === HOME[s.user.role]) ?? mine[0];
  const ready = s.orders.filter((o) => o.tickets.some((t) => t.state === 'ready')).length, cook = s.orders.filter((o) => o.tickets.some((t) => t.state === 'new')).length, badge = (p: string) => (p === '/tables' ? ready : p === '/kitchen' ? cook : p === '/online' ? wants : 0);
  const out = () => signOut().catch(oops), first = mine.slice(0, mine.length > 5 ? 4 : 5), rest = mine.slice(first.length), shop = s.settings.shop;
  const stuck = s.waiting > 0 && can('pay') && s.settings.kitchen.print_tickets && s.settings.kitchen.stations.some((k) => !stationsHere().includes(k.id));
  return <div className="app">
    <aside className="rail"><div className="mark"><img src={shop.logo || LOGO.symbol} alt={shop.name} /></div>
      <nav aria-label="Main">{mine.map((p) => <button key={p.path} className={p === at ? 'on' : ''} aria-current={p === at ? 'page' : undefined} onClick={() => go(p.path)}><p.icon size={23} />{p.name}{!!badge(p.path) && <span className="count">{badge(p.path)}</span>}</button>)}</nav>
      <button className="me" onClick={out} title="Sign out"><LogOut size={20} /><span className="cut" style={{ maxWidth: 72 }}>{s.user.name}</span></button></aside>
    <div className="main">
      {!online && <div className="strip">No internet. {can('pay') ? 'You can still sell and print. Bills are saved here and sent later.' : 'Orders cannot be sent until it is back.'}</div>}
      {online && !!outbox && <div className="strip">{outbox} {outbox === 1 ? 'bill' : 'bills'} made without internet still to send. <button onClick={() => go('/bills')}>Look at them</button></div>}
      {stuck && <div className="strip bad">{s.waiting} {s.waiting === 1 ? 'kitchen ticket is' : 'kitchen tickets are'} waiting for a printer. <button onClick={() => go('/settings/printing')}>Set up the printer</button></div>}
      {!!wants && at.path !== '/online' && <div className="strip">{wants === 1 ? 'An online order is' : `${wants} online orders are`} waiting for you. <button onClick={() => go('/online')}>Look now</button></div>}
      {at.page()}</div>
    <nav className="tab-bar" aria-label="Main">{first.map((p) => <button key={p.path} className={p === at ? 'on' : ''} onClick={() => go(p.path)}><p.icon size={22} />{p.name}{!!badge(p.path) && <span className="count">{badge(p.path)}</span>}</button>)}<button onClick={() => showMore(true)} className={rest.includes(at) ? 'on' : ''}><More size={22} />More</button></nav>
    {more && <Sheet title={s.user.name} onClose={() => showMore(false)}><div className="card flush list">{rest.map((p) => <button key={p.path} onClick={() => { go(p.path); showMore(false); }}><p.icon size={22} />{p.name}</button>)}<button onClick={() => { showMore(false); void out(); }}><LogOut size={22} />Sign out</button></div></Sheet>}
    <Approval /><AskCopies /><NextPaper /><Toasts /></div>;
}

export default function Main() { return location.pathname.startsWith('/r/') ? <CustomerBill /> : <App />; }
