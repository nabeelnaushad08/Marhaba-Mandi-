// The front door. Customers who order get a small program of their own, and the restaurant gets the full system.
import '@fontsource-variable/readex-pro';
import './style.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

const p = location.pathname, customer = /^\/(order|t)(\/|$)/.test(p), show = (el: React.ReactNode) => createRoot(document.getElementById('root')!).render(<StrictMode>{el}</StrictMode>);
if (customer) {
  document.querySelector('link[rel=manifest]')?.remove(); // so a phone does not offer customers the restaurant's own app
  void (p.startsWith('/t/') ? import('./shop/Track') : import('./shop/Shop')).then((m) => show(<m.default />));
} else {
  void import('./App').then((m) => show(<m.default />));
  if ('serviceWorker' in navigator && import.meta.env.PROD) void navigator.serviceWorker.register('/sw.js');
}
