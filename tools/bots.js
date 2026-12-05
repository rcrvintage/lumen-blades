'use strict';
// Test bots: node tools/bots.js [count] [room] [url] [seconds]
// Each bot walks to the nearest enemy, slashes, blocks incoming bolts and uses its special.
const WebSocket = require('ws');
const N = parseInt(process.argv[2] || '4', 10);
const ROOM = process.argv[3] || 'MAIN';
const URL = process.argv[4] || 'ws://localhost:3000/ws';
const SECS = parseInt(process.argv[5] || '0', 10);

const stats = { snaps: 0, kills: 0, deflects: 0, downs: 0, banners: [], maxSec: 0, maxLoop: 0, bytes: 0 };
for (let k = 0; k < N; k++) {
  const ws = new WebSocket(URL);
  let id = 0, a = 0, s = 0, j = 0, tick = 0;
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name: 'Bot' + (k + 1), room: ROOM, hero: k % 4 })));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'welcome') id = m.id;
    // holding page: bots ready up right away, and jump into a match that's already running
    if (m.t === 'roster') { const me = m.players.find((p) => p.id === id); if (me && !me.inGame && !me.ready && m.st === 'lobby') ws.send(JSON.stringify({ t: 'ready', ready: true })); }
    if (m.t === 'lobby' && m.st !== 'lobby' && m.st !== 'victory') ws.send(JSON.stringify({ t: 'jumpin' }));
    if (m.t === 'error') { console.log('error', m.msg); process.exit(1); }
    if (m.t !== 's') return;
    tick++;
    if (k === 0) {
      stats.snaps++; stats.bytes += raw.length;
      for (const e of m.ev) {
        if (e.k === 'kill') stats.kills++;
        if (e.k === 'deflect') stats.deflects++;
        if (e.k === 'down') stats.downs++;
        if (e.k === 'banner') { stats.banners.push(e.text); console.log(`[${(stats.snaps / 30).toFixed(1)}s] ${e.text}`); }
      }
      stats.maxSec = Math.max(stats.maxSec, m.sec); stats.maxLoop = Math.max(stats.maxLoop, m.loop);
    }
    const me = m.p.find((p) => p.i === id);
    if (!me) return;
    const inp = { t: 'in', l: 0, r: 0, u: 0, d: 0, blk: 0, a, j, s };
    const threat = m.b.find((b) => b.o === 'e' && Math.abs(b.y - me.y) < 18 && Math.abs(b.x - me.x) < 140 && Math.sign(me.x - b.x) === Math.sign(Math.cos(b.a)));
    let tg = null, bd = 1e9;
    for (const e of m.e) { const d = Math.abs(e.x - me.x) + Math.abs(e.y - me.y) * 2; if (d < bd) { bd = d; tg = e; } }
    if (threat) {
      inp.blk = 1;
      if ((threat.x < me.x) !== (me.f < 0)) { inp.l = threat.x < me.x ? 1 : 0; inp.r = threat.x > me.x ? 1 : 0; }
    } else if (tg) {
      const side = me.x < tg.x ? -1 : 1;
      const wantX = tg.x + side * 55;
      if (wantX < me.x - 8) inp.l = 1; else if (wantX > me.x + 8) inp.r = 1;
      if (tg.y < me.y - 6) inp.u = 1; else if (tg.y > me.y + 6) inp.d = 1;
      if (Math.abs(tg.x - me.x) < 90 && Math.abs(tg.y - me.y) < 26) {
        if (me.f !== Math.sign(tg.x - me.x)) { inp.l = tg.x < me.x ? 1 : 0; inp.r = tg.x > me.x ? 1 : 0; }
        if (tick % 4 === 0) inp.a = ++a;
      }
      if (me.e >= 50 && bd < 200 && tick % 30 === k) inp.s = ++s;
      if (tg.ty === 'boss' && tg.s === 'charge' && tick % 10 === 0) inp.j = ++j;
    } else {
      inp.r = 1;
      const down = m.p.find((p) => p.s === 'down');
      if (down) { inp.r = down.x > me.x + 20 ? 1 : 0; inp.l = down.x < me.x - 20 ? 1 : 0; }
    }
    ws.send(JSON.stringify(inp));
  });
}
if (SECS) setTimeout(() => {
  console.log(JSON.stringify({ ...stats, banners: undefined, avgSnapBytes: Math.round(stats.bytes / stats.snaps) }));
  process.exit(0);
}, SECS * 1000);
