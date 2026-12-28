// The page a customer sees when they open their bill from WhatsApp.
import { useEffect, useState } from 'react';
import { receipt } from '../print/docs';
import { paint } from '../store';
import { Paper } from './Paper';

export default function CustomerBill() {
  const [d, set] = useState<any>(null), [bad, fail] = useState('');
  useEffect(() => { fetch(location.pathname + '?data=1').then(async (r) => { const x = await r.json(); if (!r.ok) throw new Error(x.error); paint(x.shop.colour); document.title = `Your bill from ${x.shop.name}`; set(x); }).catch((e) => fail(e.message)); }, []);
  return <main style={{ minHeight: '100dvh', overflowY: 'auto', background: 'var(--brand-dark)', padding: '28px 16px 40px' }}><div style={{ maxWidth: 400, margin: '0 auto' }}>{d ? <Paper ops={receipt(d.order, d, { colour: true })} /> : <p style={{ color: '#fff', textAlign: 'center', paddingTop: 60 }}>{bad || 'Opening your bill'}</p>}</div></main>;
}
