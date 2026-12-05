'use strict';
// Lumen Blades server: serves the browser client and runs co-op rooms over WebSockets.
// Run with:  npm start   (PORT and MAX_PLAYERS can be set as environment variables)
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const { Room, MAX_PLAYERS } = require('./game');

const PORT = parseInt(process.env.PORT || '3000', 10);
const PUB = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

const rooms = new Map();

const server = http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, rooms: rooms.size, players: [...rooms.values()].reduce((s, r) => s + r.size, 0) }));
  }
  if (url === '/') url = '/index.html';
  if (url === '/vendor/three.module.js' || url === '/vendor/three.core.js') {
    const library = path.join(__dirname, 'node_modules', 'three', 'build', path.basename(url));
    fs.readFile(library, (error, bytes) => {
      res.writeHead(error ? 404 : 200, { 'Content-Type': MIME['.js'] });
      res.end(error ? 'Missing renderer dependency' : bytes);
    });
    return;
  }
  const file = path.join(PUB, path.normalize(url));
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

wss.on('connection', (ws) => {
  let room = null;
  let pid = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (data) => {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'join' && !room) {
      const code = String(m.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'MAIN';
      const name = String(m.name || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Player';
      let r = rooms.get(code);
      if (r && r.size >= MAX_PLAYERS) {
        return ws.send(JSON.stringify({ t: 'error', msg: `Room ${code} is full (${MAX_PLAYERS} players).` }));
      }
      if (!r) { r = new Room(code); rooms.set(code, r); console.log(`[room ${code}] created`); }
      room = r;
      pid = room.addMember(ws, name, m.hero);
      console.log(`[room ${code}] ${name} joined (${room.size}/${MAX_PLAYERS})`);
    } else if (m.t === 'in' && room) {
      room.setInput(pid, m);
    } else if (m.t === 'hero' && room) {
      room.setHero(pid, m.hero);
    } else if (m.t === 'ready' && room) {
      room.setReady(pid, m.ready);
    } else if (m.t === 'chat' && room) {
      room.chat(pid, m.text);
    } else if (m.t === 'jumpin' && room) {
      room.jumpIn(pid);
    } else if (m.t === 'leave' && room) {
      room.leaveMatch(pid);
    } else if (m.t === 'ping') {
      ws.send(JSON.stringify({ t: 'pong', c: m.c }));
    }
  });

  ws.on('close', () => {
    if (!room) return;
    room.removeMember(pid);
    console.log(`[room ${room.code}] player left (${room.size}/${MAX_PLAYERS})`);
    if (room.size === 0) { room.stop(); rooms.delete(room.code); console.log(`[room ${room.code}] closed`); }
  });
});

// drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 10000);

server.listen(PORT, () => {
  console.log(`Lumen Blades server running. Max ${MAX_PLAYERS} players per room.`);
  console.log(`  On this machine:   http://localhost:${PORT}`);
  for (const ifs of Object.values(os.networkInterfaces())) {
    for (const i of ifs || []) if (i.family === 'IPv4' && !i.internal) console.log(`  On your network:   http://${i.address}:${PORT}`);
  }
  console.log('  Friends over the internet: forward this port on your router, then share http://<your-public-ip>:' + PORT);
});
