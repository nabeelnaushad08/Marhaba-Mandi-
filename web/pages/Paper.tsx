import { useEffect, useRef } from 'react';
import { type Op, PAPERS, draw } from '../print/roll';

/** A bill on the screen, drawn by the same code that prints it. */
export function Paper({ ops, paper = '80', large = false }: { ops: Op[]; paper?: string; large?: boolean }) {
  const box = useRef<HTMLDivElement>(null), key = JSON.stringify(ops) + paper + large;
  useEffect(() => { let on = true; const t = setTimeout(() => void draw(ops, PAPERS[paper].dots, large, 2).then((c) => { if (on) { c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'The bill as it prints'); box.current?.replaceChildren(c); } }), 60); return () => { on = false; clearTimeout(t); }; }, [key]);
  return <div className="paper" ref={box} style={{ minHeight: 200 }} />;
}
