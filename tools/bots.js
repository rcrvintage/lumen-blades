'use strict';
// Test bots: node tools/bots.js [count] [room] [url] [seconds]
// Each bot heads for the nearest unfinished area, fights the nearest bot, blocks incoming bolts and uses its special.
const WebSocket = require('ws');
const N = parseInt(process.argv[2] || '4', 10);
const ROOM = process.argv[3] || 'MAIN';
const URL = process.argv[4] || 'ws://localhost:3000/ws';
const SECS = parseInt(process.argv[5] || '0', 10);

const stats = { snaps: 0, kills: 0, deflects: 0, downs: 0, maxCleared: 0, maxLoop: 0, bytes: 0 };
for (let k = 0; k < N; k++) {
  const ws = new WebSocket(URL);
  let id = 0, a = 0, s = 0, j = 0, tick = 0, map = null, stuck = 0, last = null, detour = 0;
  ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name: 'Bot' + (k + 1), room: ROOM, hero: k % 4 })));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'welcome') { id = m.id; map = m.map; }
    if (m.t === 'error') { console.log('error', m.msg); process.exit(1); }
    // holding page: bots ready up right away, and jump into a match that's already running
    if (m.t === 'roster') { const me = m.players.find((p) => p.id === id); if (me && !me.inGame && !me.ready && m.st === 'lobby') ws.send(JSON.stringify({ t: 'ready', ready: true })); }
    if (m.t === 'lobby' && m.st !== 'lobby' && m.st !== 'victory') ws.send(JSON.stringify({ t: 'jumpin' }));
    if (m.t !== 's') return;
    tick++;
    if (k === 0) {
      stats.snaps++; stats.bytes += raw.length;
      for (const e of m.ev) {
        if (e.k === 'kill') stats.kills++;
        if (e.k === 'deflect') stats.deflects++;
        if (e.k === 'down') stats.downs++;
        if (e.k === 'banner') console.log(`[${(stats.snaps / 30).toFixed(1)}s] ${e.text}`);
      }
      stats.maxCleared = Math.max(stats.maxCleared, m.zs.filter((v, i) => v === 2 && i < 4).length); stats.maxLoop = Math.max(stats.maxLoop, m.loop);
    }
    const me = m.p.find((p) => p.i === id);
    if (!me) return;
    const inp = { t: 'in', mx: 0, my: 0, yaw: me.r, blk: 0, a, j, s };
    const go = (tx, ty, slow) => { const dx = tx - me.x, dy = ty - me.y, d = Math.hypot(dx, dy); if (d > 6) { inp.mx = dx / d * (slow || 1); inp.my = dy / d * (slow || 1); } return d; };
    const threat = m.b.find((b) => b.o === 'e' && Math.hypot(b.x - me.x, b.y - me.y) < 150 &&
      (Math.cos(b.a) * (me.x - b.x) + Math.sin(b.a) * (me.y - b.y)) > 0);
    let tg = null, bd = 1e9;
    for (const e of m.e) { const d = Math.hypot(e.x - me.x, e.y - me.y); if (d < bd) { bd = d; tg = e; } }
    if (threat) {
      inp.blk = 1; inp.yaw = Math.atan2(threat.y - me.y, threat.x - me.x);
    } else if (tg && bd < 700) {
      inp.yaw = Math.atan2(tg.y - me.y, tg.x - me.x);
      if (bd > 60) go(tg.x, tg.y);
      if (bd < 95 && tick % 4 === 0) inp.a = ++a;
      if (me.e >= 50 && bd < 180 && tick % 30 === k) inp.s = ++s;
      if (tg.ty === 'boss' && tg.s === 'charge' && tick % 10 === 0) inp.j = ++j;
    } else {
      const down = m.p.find((p) => p.s === 'down');
      let dest;
      if (down) dest = down;
      else {
        const open = map.zones.filter((z, i) => m.zs[i] !== 2 && (!z.boss || m.gate));
        open.sort((p, q) => Math.hypot(p.x - me.x, p.y - me.y) - Math.hypot(q.x - me.x, q.y - me.y));
        dest = open[0] || map.spawn;
      }
      // crude navigation: if not making progress, sidestep for a while
      if (last && Math.hypot(me.x - last.x, me.y - last.y) < 2) stuck++; else stuck = 0;
      last = { x: me.x, y: me.y };
      if (stuck > 8) { detour = 25; stuck = 0; }
      if (detour > 0) { detour--; const ang = Math.atan2(dest.y - me.y, dest.x - me.x) + (k % 2 ? 1.6 : -1.6); inp.mx = Math.cos(ang); inp.my = Math.sin(ang); }
      else go(dest.x, dest.y);
      inp.yaw = Math.atan2(inp.my, inp.mx) || me.r;
    }
    ws.send(JSON.stringify(inp));
  });
}
if (SECS) setTimeout(() => {
  console.log(JSON.stringify({ ...stats, avgSnapBytes: Math.round(stats.bytes / stats.snaps) }));
  process.exit(0);
}, SECS * 1000);
