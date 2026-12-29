import { useEffect, useState } from 'react';
import { type Copies, onAsk, onNext } from '../print/printers';
import { Sheet, Step } from '../ui';

// How many copies, when the settings say to ask each time.
export default function AskCopies() {
  const [q, set] = useState<{ bill: number | null; ticket: number | null; done: (c: Copies) => void } | null>(null), [n, setN] = useState<Copies>({ bill: 1, ticket: 1 });
  useEffect(() => { onAsk((x) => { setN({ bill: x.bill ?? 0, ticket: x.ticket ?? 0 }); set(x); }); return () => onAsk(null); }, []);
  if (!q) return null;
  const end = (c: Copies) => { set(null); q.done(c); };
  return <Sheet title="How many to print?" onClose={() => end({ bill: 0, ticket: 0 })} foot={<><button className="btn lg" onClick={() => end({ bill: 0, ticket: 0 })}>Do not print</button><button className="btn main-btn lg grow" autoFocus disabled={!n.bill && !n.ticket} onClick={() => end(n)}>Print</button></>}>
    {q.bill !== null && <div className="row"><span className="b grow">Bill</span><Step n={n.bill} min={0} max={9} set={(bill) => setN({ ...n, bill })} lg /></div>}{q.ticket !== null && <div className="row"><span className="b grow">Kitchen ticket (KOT)</span><Step n={n.ticket} min={0} max={9} set={(ticket) => setN({ ...n, ticket })} lg /></div>}</Sheet>;
}
/** On a phone with its own print window: the bill has gone to it, now the kitchen ticket. */
export function NextPaper() {
  const [q, set] = useState<{ duty: string; done: () => void; } | null>(null);
  useEffect(() => { onNext(set); return () => onNext(null); }, []);
  if (!q) return null;
  const name = q.duty === 'receipt' ? 'bill' : 'kitchen ticket (KOT)', end = () => { set(null); q.done(); };
  return <Sheet title={`Now the ${name}`} onClose={end} foot={<button className="btn main-btn lg grow" autoFocus onClick={end}>Print the {name}</button>}><p>When the first paper is out, print the {name}.</p></Sheet>;
}
