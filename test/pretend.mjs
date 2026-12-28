// Stands in for Meta (WhatsApp) and Google (sign-in and Drive) while testing.
import http from 'node:http';
export function pretend(port) {
  const seen = { templates: new Map(), sent: [], files: new Map(), approve: true };
  const s = http.createServer(async (q, r) => {
    const parts = []; for await (const p of q) parts.push(p);
    const raw = Buffer.concat(parts), u = new URL(q.url, 'http://x'), json = () => JSON.parse(raw.toString() || '{}'), out = (d, st = 200) => { r.writeHead(st, { 'content-type': 'application/json' }); r.end(JSON.stringify(d)); };
    if (u.pathname === '/token') return out({ access_token: 'a', refresh_token: 'r' });
    if (u.pathname === '/drive/v3/about') return out({ user: { emailAddress: 'owner@example.com' } });
    if (u.pathname === '/drive/v3/files' && q.method === 'POST') { seen.files.set('folder', { name: json().name }); return out({ id: 'folder' }); }
    if (u.pathname === '/drive/v3/files') { const n = /name = '([^']+)'/.exec(u.searchParams.get('q'))[1]; return out({ files: seen.files.has(n) ? [{ id: encodeURIComponent(n) }] : [] }); }
    if (u.pathname.startsWith('/drive/v3/files/')) return out({ trashed: false });
    if (u.pathname.startsWith('/upload/')) { const n = /"name":"([^"]+)"/.exec(raw.toString('latin1'))[1], a = raw.indexOf(Buffer.from([0x1f, 0x8b])); seen.files.set(n, { gz: raw.subarray(a, raw.lastIndexOf('\r\n--')), times: (seen.files.get(n)?.times ?? 0) + 1 }); return out({ id: n }); }
    if (q.headers.authorization !== 'Bearer good') return out({ error: { code: 190, message: 'Bad token' } }, 401);
    if (u.pathname.endsWith('/message_templates')) { if (q.method === 'GET') { const t = seen.templates.get(u.searchParams.get('name')); return out({ data: t ? [t] : [] }); } const t = { ...json(), status: seen.approve ? 'APPROVED' : 'PENDING' }; seen.templates.set(t.name, t); return out({ status: t.status }); }
    if (u.pathname.endsWith('/messages')) { const m = json(); if (m.to === '94770000009') return out({ error: { code: 131026, message: 'Not on WhatsApp' } }, 400); seen.sent.push(m); return out({ messages: [{ id: 'wamid.' + seen.sent.length }] }); }
    out({ display_phone_number: '+94 77 000 0000', verified_name: 'Marhaba Mandi' });
  });
  return new Promise((ok) => s.listen(port, '127.0.0.1', () => ok({ seen, stop: () => s.close() })));
}
