// Starts a throwaway server with an empty database, runs one test file against it, then stops it.
// WhatsApp and Google always go to a pretend service on this computer, never to the real ones.
// node test/run.mjs api        node test/run.mjs ui <folder for pictures>
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
const [name, ...rest] = process.argv.slice(2), port = Number(process.env.TEST_PORT) || 20000 + Math.floor(Math.random() * 20000), dir = `.wrangler/test-${name}`, wr = 'node_modules/wrangler/bin/wrangler.js';
fs.rmSync(dir, { recursive: true, force: true });
execFileSync(process.execPath, [wr, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', dir], { stdio: 'ignore', env: { ...process.env, CI: '1' } });
const s = spawn(process.execPath, [wr, 'dev', '--test-scheduled', '--port', port, '--inspector-port', port + 1000, '--persist-to', dir, ...['SETUP_CODE:TEST-CODE', 'VAULT_KEY:test-vault', `TEST_GRAPH:http://127.0.0.1:${port + 3000}`, `TEST_GOOGLE:http://127.0.0.1:${port + 3000}`].flatMap((v) => ['--var', v]), '--show-interactive-dev-session=false'], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; for (const o of [s.stdout, s.stderr]) o.on('data', (d) => (log += d));
const url = `http://localhost:${port}`;
for (let i = 0; i < 150; i++) { try { if ((await fetch(url + '/api/health', { signal: AbortSignal.timeout(3000) })).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 200)); }
const t = spawn(process.execPath, ['--no-warnings', `test/${name}.mjs`, url, ...rest], { stdio: 'inherit' });
const code = await new Promise((r) => t.on('exit', r));
const bad = log.split('\n').filter((l) => /Request failed|Uncaught/.test(l)); if (bad.length) console.log(bad.join('\n'));
if (process.platform === 'win32') { try { execFileSync('taskkill', ['/T', '/F', '/PID', String(s.pid)], { stdio: 'ignore' }); } catch { s.kill(); } } else s.kill();
process.exit(code || (bad.length ? 1 : 0));
