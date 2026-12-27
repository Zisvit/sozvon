#!/usr/bin/env node
// Simple signaling load test (no real WebRTC media). Simulates N guest WS clients.
// Usage: node scripts/load-test.mjs --url https://host:8443/call --room <roomId> --token <token> --n 50
import { WebSocket } from 'ws';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => a.startsWith('--') ? [a.slice(2), arr[i+1] && !arr[i+1].startsWith('--') ? arr[i+1] : 'true'] : null).filter(Boolean));
const base = (args.url || 'http://127.0.0.1:18090/call').replace(/\/$/, '');
const token = args.token;
const n = Number(args.n || 10);
const delayMs = Number(args.delay || 200);
if (!token) { console.error('Missing --token'); process.exit(2); }
const wsBase = base.replace(/^http/, 'ws') + '/ws';

let ok = 0, fail = 0, closed = 0;
const sockets = [];

function one(i) {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsBase, { headers: { origin: base.replace(/\/call$/, '') } });
    let done = false;
    const finish = (tag) => { if (done) return; done = true; if (tag === 'ok') ok++; else fail++; resolve(); };
    const t = setTimeout(() => { try { ws.close(); } catch {} finish('timeout'); }, 15000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'guest.join', token, name: `Load_${i}` }));
    });
    ws.on('message', (buf) => {
      let msg; try { msg = JSON.parse(String(buf)); } catch { return; }
      if (msg.type === 'join.pending') { clearTimeout(t); finish('ok'); /* stay connected */ }
      if (msg.type === 'join.accepted') { clearTimeout(t); finish('ok'); }
      if (msg.type === 'join.declined' || msg.type === 'error') { clearTimeout(t); finish(msg.type + ':' + (msg.reason || msg.code)); }
    });
    ws.on('close', () => { closed++; if (!done) { clearTimeout(t); finish('closed'); } });
    ws.on('error', () => {});
    sockets.push(ws);
  });
}

for (let i = 0; i < n; i++) {
  await one(i);
  if (delayMs) await new Promise(r => setTimeout(r, delayMs));
  if ((i+1) % 10 === 0) console.log(`progress ${i+1}/${n} ok=${ok} fail=${fail}`);
}
console.log(`RESULT total=${n} ok=${ok} fail=${fail} closed=${closed}`);
console.log('Sockets held open for 10s to observe server...');
await new Promise(r => setTimeout(r, 10000));
for (const ws of sockets) try { ws.close(); } catch {}
process.exit(fail ? 1 : 0);
