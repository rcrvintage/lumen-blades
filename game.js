'use strict';
// Server-authoritative game simulation. One Room = one co-op match on an open map.
// World: x = east/west, y = north/south (ground plane), z = height. Angles are atan2(dy, dx) on the ground plane.

const { buildMap, pushOut, pointBlocked, clearLine } = require('./map');

const TICK = 30;
const DT = 1 / TICK;
const GRAV = 1700;
const JUMP_V = 580;
const P_RADIUS = 16;
const MAX_PLAYERS = Math.max(1, Math.min(8, parseInt(process.env.MAX_PLAYERS || '6', 10) || 6));

const HEROES = [
  { name: 'Kael', color: '#4cc9ff', special: 'pulse' },
  { name: 'Ryn', color: '#5dff7a', special: 'dash' },
  { name: 'Vexa', color: '#c77dff', special: 'storm' },
  { name: 'Tor', color: '#ffa53b', special: 'quake' },
];
const RADIUS = { scrapper: 16, gunner: 15, brute: 22, boss: 48 };
const SPECIAL_COST = 50;

let nextId = 1;
const nid = () => nextId++;
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const r1 = (v) => Math.round(v);
const r2 = (v) => Math.round(v * 100) / 100;
const angDiff = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return Math.abs(d); };
const turnToward = (a, target, maxStep) => {
  let d = (target - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2;
  return a + clamp(d, -maxStep, maxStep);
};
const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) ? clamp(v, lo, hi) : 0);

class Room {
  constructor(code) {
    this.code = code;
    this.clients = new Map(); // id -> ws (everyone connected)
    this.members = new Map(); // id -> { id, name, hero, ready } (everyone in the holding page or the match)
    this.players = new Map(); // id -> player (only people currently in the match)
    this.chatLog = [];
    this.lastResults = null;
    this.loop = 0; // how many times the stage has been beaten (difficulty)
    this.resetStage();
    this.state = 'lobby';
    this.countdown = 0;
    this.lobbyTick = 0;
    this.timer = setInterval(() => this.tick(), 1000 / TICK);
  }

  stop() { clearInterval(this.timer); }
  get size() { return this.members.size; }

  resetStage() {
    this.map = buildMap();
    this.obstacles = this.map.obstacles;
    this.gate = this.obstacles.find((o) => o.id === 'gate');
    this.zones = this.map.zones.map((z) => ({ ...z, state: 'idle', wave: -1, delay: 0, queue: [], away: 0 }));
    this.enemies = [];
    this.bolts = [];
    this.events = [];
    this.state = 'play';
    this.stateT = 0;
  }

  mapInfo() {
    return { w: this.map.w, h: this.map.h, obstacles: this.obstacles, zones: this.map.zones.map(({ waves, ...z }) => z), spawn: this.map.spawn };
  }

  // ---------- holding page (lobby) ----------
  addMember(ws, name, hero) {
    const id = nid();
    const m = { id, name, hero: clamp(hero | 0, 0, HEROES.length - 1), ready: false };
    this.members.set(id, m);
    this.clients.set(id, ws);
    this.send(ws, { t: 'welcome', id, code: this.code, max: MAX_PLAYERS, heroes: HEROES, map: this.mapInfo() });
    for (const c of this.chatLog) this.send(ws, c);
    this.system(`${name} joined`);
    this.sendRoster();
    return id;
  }

  removeMember(id) {
    const m = this.members.get(id);
    this.members.delete(id);
    this.players.delete(id);
    this.clients.delete(id);
    if (m) { this.system(`${m.name} left`); if (this.state !== 'lobby') this.ev({ k: 'banner', text: `${m.name} left` }); }
    this.sendRoster();
  }

  setHero(id, hero) {
    const m = this.members.get(id);
    if (!m || this.players.has(id)) return;
    m.hero = clamp(hero | 0, 0, HEROES.length - 1);
    this.sendRoster();
  }

  setReady(id, ready) {
    const m = this.members.get(id);
    if (!m) return;
    m.ready = !!ready;
    this.sendRoster();
  }

  chat(id, text) {
    const m = this.members.get(id);
    text = String(text || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 140);
    if (!m || !text) return;
    const now = Date.now();
    if (m.lastChat && now - m.lastChat < 400) return;
    m.lastChat = now;
    this.pushChat({ t: 'chat', name: m.name, hero: m.hero, text });
  }

  system(text) { this.pushChat({ t: 'chat', sys: true, text }); }

  pushChat(msg) {
    this.chatLog.push(msg);
    if (this.chatLog.length > 40) this.chatLog.shift();
    for (const ws of this.clients.values()) this.send(ws, msg);
  }

  // join a match that is already running
  jumpIn(id) {
    const m = this.members.get(id);
    if (!m || this.state === 'lobby' || this.players.has(id) || this.state === 'victory') return;
    this.addPlayer(m);
    this.ev({ k: 'banner', text: `${m.name} jumped in` });
    this.sendRoster();
  }

  // go back to the holding page from a running match
  leaveMatch(id) {
    const m = this.members.get(id);
    if (!m || !this.players.has(id)) return;
    this.players.delete(id);
    m.ready = false;
    this.ev({ k: 'banner', text: `${m.name} went back to the holding page` });
    this.sendRoster();
  }

  launch() {
    this.resetStage();
    this.players.clear();
    for (const m of this.members.values()) { this.addPlayer(m); m.ready = false; }
    this.lastResults = null;
    this.system(`Match launched: Stage ${this.loop + 1}`);
    this.ev({ k: 'banner', text: `Stage ${this.loop + 1}`, big: true });
    this.ev({ k: 'banner', text: 'Explore Theed and clear all four areas' });
    this.sendRoster();
  }

  toLobby(results) {
    if (results) this.lastResults = results;
    this.resetStage();
    this.state = 'lobby';
    this.countdown = 0;
    this.players.clear();
    for (const m of this.members.values()) m.ready = false;
    this.system(results ? `Victory! Back at the holding page. Next launch: Stage ${this.loop + 1}` : 'Everyone left the match. Back at the holding page.');
    this.sendRoster();
  }

  sendLobby() {
    const regular = this.zones.filter((z) => !z.boss);
    const msg = {
      t: 'lobby', st: this.state, cd: this.countdown > 0 ? Math.ceil(this.countdown) : 0, loop: this.loop,
      cleared: regular.filter((z) => z.state === 'cleared').length, nz: regular.length,
      boss: this.zones.some((z) => z.boss && z.state === 'active'),
    };
    for (const ws of this.clients.values()) this.send(ws, msg);
  }

  // ---------- players ----------
  spawnPoint() {
    // next to a teammate who is still fighting, otherwise the plaza
    const buddies = [...this.players.values()].filter((p) => this.standing(p));
    const base = buddies.length ? buddies[Math.floor(Math.random() * buddies.length)] : this.map.spawn;
    for (let i = 0; i < 12; i++) {
      const a = rand(0, Math.PI * 2), d = buddies.length ? rand(50, 90) : rand(0, 120);
      const pt = { x: clamp(base.x + Math.cos(a) * d, 60, this.map.w - 60), y: clamp(base.y + Math.sin(a) * d, 60, this.map.h - 60) };
      if (!pointBlocked(pt.x, pt.y, 0, this.obstacles)) { pushOut(pt, P_RADIUS, this.obstacles); return pt; }
    }
    return { x: this.map.spawn.x, y: this.map.spawn.y };
  }

  addPlayer(m) {
    const { id, name, hero } = m;
    const n = this.players.size;
    const sp = this.map.spawn;
    const p = {
      id, name, hero,
      x: sp.x - 120 + (n % 4) * 80, y: sp.y + Math.floor(n / 4) * 60, z: 0, vz: 0, kx: 0, ky: 0, a: -Math.PI / 2,
      hp: 100, en: 0, st: 'idle', t: 0,
      atk: 0, atkT: 0, atkDur: 0, combo: 0, buf: 0, hit: new Set(),
      inv: 2, downT: 0, rev: 0, kills: 0, score: 0, downs: 0,
      input: { a: 0, j: 0, s: 0 }, lastA: 0, lastJ: 0, lastS: 0, spT: 0, spLanded: false,
    };
    if (this.state !== 'lobby' && n > 0) Object.assign(p, this.spawnPoint());
    this.players.set(id, p);
    return p;
  }

  setInput(id, m) {
    const p = this.players.get(id);
    if (!p) return;
    let mx = num(m.mx, -1, 1), my = num(m.my, -1, 1);
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    p.input = { mx, my, yaw: num(m.yaw, -100, 100), blk: !!m.blk, a: m.a | 0, j: m.j | 0, s: m.s | 0 };
  }

  sendRoster() {
    const msg = {
      t: 'roster', code: this.code, max: MAX_PLAYERS, st: this.state, loop: this.loop, results: this.lastResults,
      players: [...this.members.values()].map((m) => ({ id: m.id, name: m.name, hero: m.hero, ready: m.ready, inGame: this.players.has(m.id) })),
    };
    for (const ws of this.clients.values()) this.send(ws, msg);
  }

  send(ws, obj) {
    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  ev(e) { this.events.push(e); }

  standing(p) { return p.st !== 'down' && p.st !== 'dead'; }

  revive(p, hp) {
    p.st = 'idle'; p.t = 0; p.hp = hp; p.inv = 2; p.rev = 0; p.downT = 0; p.z = 0; p.vz = 0;
    this.ev({ k: 'revive', x: r1(p.x), y: r1(p.y), pid: p.id });
  }

  respawnDead() {
    for (const p of this.players.values()) {
      if (p.st === 'dead') { Object.assign(p, this.spawnPoint()); this.revive(p, 60); }
    }
  }

  // ---------- main loop ----------
  tick() {
    if (this.members.size === 0) return;

    if (this.state === 'lobby') {
      const all = [...this.members.values()];
      if (all.length && all.every((m) => m.ready)) {
        if (this.countdown <= 0) this.countdown = 3.999;
        this.countdown -= DT;
        if (this.countdown <= 0) { this.countdown = 0; this.launch(); }
      } else {
        this.countdown = 0;
      }
      if (this.lobbyTick++ % 6 === 0) this.sendLobby();
      return;
    }
    if (this.players.size === 0) { this.toLobby(null); return; }
    if (this.lobbyTick++ % 15 === 0) this.sendLobby();

    if (this.state === 'gameover') {
      this.stateT -= DT;
      if (this.stateT <= 0) this.regroup();
    } else if (this.state === 'victory') {
      this.stateT -= DT;
      this.updatePlayers();
      this.updateBolts();
      if (this.stateT <= 0) {
        const results = [...this.players.values()]
          .map((p) => ({ name: p.name, hero: p.hero, kills: p.kills, score: p.score, downs: p.downs }))
          .sort((a, b) => b.score - a.score);
        this.loop++;
        this.toLobby({ stage: this.loop, players: results });
        return;
      }
    } else {
      this.updatePlayers();
      this.updateEnemies();
      this.updateBolts();
      this.enemies = this.enemies.filter((e) => !e.dead);
      this.updateZones();

      const ps = [...this.players.values()];
      if (ps.length && ps.every((p) => !this.standing(p))) {
        this.state = 'gameover';
        this.stateT = 5;
        this.ev({ k: 'banner', text: 'MISSION FAILED', big: true });
      }
    }
    this.broadcast();
  }

  // everyone went down: back to the plaza, unfinished areas reset, cleared ones stay cleared
  regroup() {
    this.enemies = [];
    this.bolts = [];
    for (const z of this.zones) if (z.state === 'active') { z.state = 'idle'; z.wave = -1; z.queue = []; }
    this.state = 'play';
    let i = 0;
    const sp = this.map.spawn;
    for (const p of this.players.values()) {
      p.x = sp.x - 120 + (i % 4) * 80; p.y = sp.y + Math.floor(i / 4) * 60; i++;
      this.revive(p, 100);
    }
    this.ev({ k: 'banner', text: 'Regroup at the plaza!', big: true });
  }

  // ---------- areas ----------
  updateZones() {
    const regular = this.zones.filter((z) => !z.boss);
    for (const z of this.zones) {
      if (z.boss && this.gate && !this.gate.off) continue;
      const near = [...this.players.values()].some((p) => this.standing(p) && Math.hypot(p.x - z.x, p.y - z.y) < z.r);
      if (z.state === 'idle') {
        if (near) {
          z.state = 'active'; z.wave = -1; z.delay = 0.8; z.away = 0;
          this.ev({ k: 'banner', text: z.name, big: true });
          this.ev({ k: 'zone', z: z.id });
        }
        continue;
      }
      if (z.state !== 'active') continue;

      // if the whole team wanders far away, the area resets
      const close = [...this.players.values()].some((p) => this.standing(p) && Math.hypot(p.x - z.x, p.y - z.y) < z.r * 2.6);
      z.away = close ? 0 : z.away + DT;
      if (z.away > 8 && !z.boss) {
        z.state = 'idle'; z.wave = -1; z.queue = [];
        for (const e of this.enemies) if (e.zone === z.id) e.dead = true;
        this.ev({ k: 'banner', text: `${z.name}: the bots regrouped` });
        continue;
      }

      if (z.queue.length) {
        z.queue[0].delay -= DT;
        if (z.queue[0].delay <= 0) this.spawnEnemy(z.queue.shift().type, z);
      }
      const alive = this.enemies.some((e) => !e.dead && e.zone === z.id);
      if (!alive && !z.queue.length) {
        if (z.delay > 0) {
          z.delay -= DT;
          if (z.delay <= 0) {
            z.wave++;
            if (z.wave < z.waves.length) {
              this.spawnWave(z, z.waves[z.wave]);
              this.ev({ k: 'banner', text: z.boss ? 'THE WARDEN APPROACHES' : `${z.name}: wave ${z.wave + 1}/${z.waves.length}` });
            } else {
              z.state = 'cleared';
              this.ev({ k: 'zone', z: z.id });
              this.respawnDead();
              if (z.boss) {
                this.state = 'victory'; this.stateT = 8;
                this.ev({ k: 'banner', text: 'VICTORY!', big: true });
              } else {
                const done = regular.filter((q) => q.state === 'cleared').length;
                this.ev({ k: 'banner', text: `${z.name} cleared! (${done}/${regular.length})`, big: true });
                if (done === regular.length && this.gate) {
                  this.gate.off = true;
                  this.ev({ k: 'gate' });
                  this.ev({ k: 'banner', text: 'The palace gate is open! Head north.', big: true });
                }
              }
            }
          }
        } else {
          z.delay = 1.5;
          if (z.wave >= 0) this.respawnDead();
        }
      }
    }
  }

  scale() {
    const n = this.players.size;
    return (1 + 0.45 * (n - 1)) * (1 + 0.25 * this.loop);
  }

  spawnWave(z, w) {
    const list = [];
    for (const [type, c] of Object.entries(w)) {
      const count = type === 'boss' ? 1 : Math.max(1, Math.round(c * this.scale()));
      for (let i = 0; i < count; i++) list.push(type);
    }
    list.sort(() => Math.random() - 0.5);
    list.forEach((type, i) => z.queue.push({ type, delay: i === 0 ? 0 : 0.35 }));
  }

  spawnEnemy(type, z, at) {
    let pt = at;
    if (!pt) {
      for (let i = 0; i < 16; i++) {
        const a = rand(0, Math.PI * 2), d = type === 'boss' ? 0 : z.r * rand(0.75, 1.0);
        pt = { x: z.x + Math.cos(a) * d, y: z.y + Math.sin(a) * d };
        if (type === 'boss') { pt = { x: z.x, y: z.y - 120 }; break; }
        if (!pointBlocked(pt.x, pt.y, 0, this.obstacles)) break;
      }
      pushOut(pt, RADIUS[type], this.obstacles);
    }
    const e = {
      id: nid(), type, zone: z.id, x: pt.x, y: pt.y, z: 0, kx: 0, ky: 0,
      a: Math.atan2(z.y - pt.y, z.x - pt.x), st: 'move', t: 0, hp: 1, maxHp: 1, flash: 0, shield: type === 'brute',
      cool: rand(0.6, 1.6), pat: 0, volley: 0, aim: 0, rad: RADIUS[type],
    };
    if (type === 'boss') {
      e.st = 'idle'; e.a = Math.PI / 2;
      e.hp = e.maxHp = Math.round((50 + 25 * (this.players.size - 1)) * (1 + 0.25 * this.loop));
    }
    this.ev({ k: 'spawn', x: r1(e.x), y: r1(e.y) });
    this.enemies.push(e);
    return e;
  }

  nearestPlayer(e, range = 900) {
    let best = null, bd = range;
    for (const p of this.players.values()) {
      if (!this.standing(p)) continue;
      const d = Math.hypot(p.x - e.x, p.y - e.y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  // ---------- player update ----------
  updatePlayers() {
    for (const p of this.players.values()) {
      p.inv = Math.max(0, p.inv - DT);
      p.par = Math.max(0, (p.par || 0) - DT);
      const I = p.input;
      if (p.st === 'dead') continue;

      if (p.st === 'down') {
        p.downT -= DT;
        let helped = false;
        for (const q of this.players.values()) {
          if (q !== p && this.standing(q) && Math.hypot(q.x - p.x, q.y - p.y) < 75) helped = true;
        }
        p.rev = helped ? p.rev + DT : Math.max(0, p.rev - DT * 0.5);
        if (p.rev >= 1.6) this.revive(p, 50);
        else if (p.downT <= 0) { p.st = 'dead'; this.ev({ k: 'dead', pid: p.id }); }
        continue;
      }

      const mx = I.mx || 0, my = I.my || 0, moving = Math.hypot(mx, my) > 0.15;
      const atkPress = I.a !== undefined && I.a !== p.lastA; p.lastA = I.a;
      const jumpPress = I.j !== undefined && I.j !== p.lastJ; p.lastJ = I.j;
      const spPress = I.s !== undefined && I.s !== p.lastS; p.lastS = I.s;
      p.buf = atkPress ? 0.25 : Math.max(0, p.buf - DT);
      p.t += DT;

      if (p.st === 'hurt' && p.t >= 0.28) p.st = 'idle';
      if (p.st === 'special') this.updateSpecial(p);
      if (p.st === 'attack') {
        p.atkT += DT;
        this.attackActive(p);
        if (p.atkT >= p.atkDur) { p.st = 'idle'; p.combo = 0.35; }
      } else {
        p.combo = Math.max(0, p.combo - DT);
      }

      const free = p.st === 'idle' || p.st === 'run' || p.st === 'block';
      if (spPress && free && p.en >= SPECIAL_COST) { p.a = I.yaw; this.startSpecial(p); }
      else if (p.buf > 0 && (free || (p.st === 'attack' && p.atk < 3 && p.atkT > p.atkDur * 0.55))) { p.a = I.yaw; this.startAttack(p); }
      else if (jumpPress && free && p.z === 0) { p.vz = JUMP_V; this.ev({ k: 'jump', pid: p.id }); }

      if (p.st === 'idle' || p.st === 'run' || p.st === 'block') {
        p.st = I.blk && p.z === 0 ? 'block' : moving ? 'run' : 'idle';
        // blocking faces where you're looking, running faces where you're going
        // just after a parry the hero keeps facing the shot for a moment, then turns back to the camera
        if (p.st === 'block') { if (!(p.par > 0.12)) p.a = turnToward(p.a, I.yaw, 18 * DT); }
        else if (moving) p.a = turnToward(p.a, Math.atan2(my, mx), 14 * DT);
      }
      let sp = 0;
      if (p.st === 'run' || p.st === 'idle') sp = 1;
      else if (p.st === 'block') sp = 0.55;
      else if (p.st === 'attack') sp = p.z > 0 ? 0.9 : 0.15;
      p.x += mx * 250 * sp * DT;
      p.y += my * 250 * sp * DT;
      p.x += p.kx * DT; p.y += p.ky * DT; p.kx *= 0.82; p.ky *= 0.82;

      if (p.z > 0 || p.vz > 0) {
        p.z += p.vz * DT; p.vz -= GRAV * DT;
        if (p.z <= 0) { p.z = 0; p.vz = 0; }
      }
      this.collide(p, P_RADIUS);
    }
  }

  collide(ent, r) {
    pushOut(ent, r, this.obstacles, ent.z);
    ent.x = clamp(ent.x, 30 + r, this.map.w - 30 - r);
    ent.y = clamp(ent.y, 30 + r, this.map.h - 30 - r);
  }

  startAttack(p) {
    if (p.z > 0) p.atk = 4; // air slash
    else p.atk = (p.combo > 0 || p.st === 'attack') && p.atk > 0 && p.atk < 3 ? p.atk + 1 : 1;
    p.st = 'attack'; p.atkT = 0; p.atkDur = [0, 0.22, 0.22, 0.34, 0.3][p.atk];
    p.hit = new Set(); p.buf = 0; p.combo = 0;
    if (p.atk !== 4) { const k = p.atk === 3 ? 260 : 130; p.kx = Math.cos(p.a) * k; p.ky = Math.sin(p.a) * k; }
    this.ev({ k: 'swing', pid: p.id, a: p.atk });
  }

  attackActive(p) {
    if (p.atkT < 0.04 || p.atkT > p.atkDur - 0.04) return;
    const reach = p.atk === 3 ? 105 : p.atk === 4 ? 85 : 82;
    const arc = p.atk === 3 ? 1.5 : p.atk === 4 ? Math.PI : 1.05; // finisher is a wide sweep, air slash hits all around
    for (const e of this.enemies) {
      if (e.dead || p.hit.has(e.id)) continue;
      const dx = e.x - p.x, dy = e.y - p.y, d = Math.hypot(dx, dy);
      if (d > reach + e.rad || p.z > (e.type === 'boss' ? 160 : 90)) continue;
      if (d > e.rad && angDiff(Math.atan2(dy, dx), p.a) > arc) continue;
      p.hit.add(e.id);
      this.hitEnemy(e, p, 'blade', p.atk >= 3);
    }
    // a swinging blade also bats bolts away
    const fx = p.x + Math.cos(p.a) * 32, fy = p.y + Math.sin(p.a) * 32;
    for (const b of this.bolts) {
      if (b.o !== 'e') continue;
      if (Math.hypot(b.x - fx, b.y - fy) < 48 && Math.abs(b.z - p.z - 40) < 50) this.deflectBolt(b, p, false);
    }
  }

  hitEnemy(e, p, kind, finisher) {
    if (e.dead) return false;
    if (e.type === 'brute' && kind === 'blade' && !finisher && e.shield && p && p.z === 0 &&
        angDiff(Math.atan2(p.y - e.y, p.x - e.x), e.a) < 1.25) {
      this.ev({ k: 'clang', x: r1((e.x + p.x) / 2), y: r1((e.y + p.y) / 2), z: 40 });
      p.kx = -Math.cos(p.a) * 240; p.ky = -Math.sin(p.a) * 240;
      return false;
    }
    if (e.type === 'boss') {
      const dmg = kind === 'bolt' ? 2 : kind === 'special' ? 4 : 1;
      e.hp -= dmg; e.flash = 0.12;
      this.ev({ k: 'hit', x: r1(e.x), y: r1(e.y), z: 70, c: p ? HEROES[p.hero].color : '#fff' });
      if (p) p.score += 20 * dmg;
      if (e.hp <= 0) {
        this.kill(e, p);
        for (const o of this.enemies) if (!o.dead && o.zone === e.zone) this.kill(o, null);
        this.bolts = [];
      }
      return true;
    }
    this.kill(e, p);
    return true;
  }

  kill(e, p) {
    e.dead = true;
    this.ev({ k: 'kill', x: r1(e.x), y: r1(e.y), ty: e.type, c: p ? HEROES[p.hero].color : '#ffffff', pid: p ? p.id : 0 });
    if (p) {
      p.kills++;
      p.score += e.type === 'boss' ? 2000 : e.type === 'brute' ? 250 : 100;
      p.en = Math.min(100, p.en + 9);
    }
  }

  // ---------- specials ----------
  startSpecial(p) {
    p.en -= SPECIAL_COST;
    p.st = 'special'; p.t = 0; p.inv = 0.7; p.hit = new Set(); p.spLanded = false;
    const kind = HEROES[p.hero].special;
    this.ev({ k: 'special', pid: p.id, sp: kind, x: r1(p.x), y: r1(p.y), r: r2(p.a) });
    if (kind === 'pulse') {
      for (const e of this.enemies) if (Math.hypot(e.x - p.x, e.y - p.y) < 210 + e.rad) this.hitEnemy(e, p, 'special');
      for (const b of this.bolts) if (b.o === 'e' && Math.hypot(b.x - p.x, b.y - p.y) < 230) this.deflectBolt(b, p, false, true);
    } else if (kind === 'storm') {
      const targets = this.enemies
        .filter((e) => !e.dead && Math.hypot(e.x - p.x, e.y - p.y) < 560)
        .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))
        .slice(0, 6);
      this.ev({ k: 'storm', pid: p.id, x: r1(p.x), y: r1(p.y), tg: targets.map((e) => [r1(e.x), r1(e.y)]) });
      for (const e of targets) this.hitEnemy(e, p, 'special');
    } else if (kind === 'quake') {
      p.vz = 520;
    }
  }

  updateSpecial(p) {
    const kind = HEROES[p.hero].special;
    const dur = { pulse: 0.4, dash: 0.3, storm: 0.45, quake: 0.7 }[kind];
    if (kind === 'dash') {
      p.x += Math.cos(p.a) * 1100 * DT; p.y += Math.sin(p.a) * 1100 * DT;
      for (const e of this.enemies) {
        if (!e.dead && !p.hit.has(e.id) && Math.hypot(e.x - p.x, e.y - p.y) < 45 + e.rad) {
          p.hit.add(e.id);
          this.hitEnemy(e, p, 'special');
        }
      }
    }
    if (kind === 'quake' && !p.spLanded && p.t > 0.1 && p.z === 0) {
      p.spLanded = true;
      this.ev({ k: 'quake', x: r1(p.x), y: r1(p.y) });
      for (const e of this.enemies) if (Math.hypot(e.x - p.x, e.y - p.y) < 220 + e.rad) this.hitEnemy(e, p, 'special');
    }
    if (p.t >= dur && (kind !== 'quake' || p.spLanded)) { p.st = 'idle'; p.t = 0; }
  }

  // ---------- damage ----------
  hurtPlayer(p, dmg, fromX, fromY, heavy) {
    if (p.inv > 0 || !this.standing(p) || p.st === 'special') return false;
    const away = Math.atan2(p.y - fromY, p.x - fromX);
    const toward = Math.atan2(fromY - p.y, fromX - p.x);
    if (p.st === 'block' && angDiff(toward, p.a) < 2.3) {
      p.a = toward; p.par = 0.3;
      this.ev({ k: 'clang', x: r1(p.x + Math.cos(p.a) * 20), y: r1(p.y + Math.sin(p.a) * 20), z: 45 });
      const k = heavy ? 320 : 160; p.kx = Math.cos(away) * k; p.ky = Math.sin(away) * k;
      if (!heavy) return true;
      dmg = Math.round(dmg * 0.5); // heavy hits push through the guard
    }
    p.hp -= dmg;
    this.ev({ k: 'hurt', pid: p.id, x: r1(p.x), y: r1(p.y) });
    if (p.hp <= 0) {
      p.hp = 0; p.st = 'down'; p.downT = 12; p.rev = 0; p.downs++; p.z = 0; p.vz = 0;
      this.ev({ k: 'down', pid: p.id, x: r1(p.x), y: r1(p.y) });
    } else {
      p.st = 'hurt'; p.t = 0; p.inv = 0.5;
      p.kx = Math.cos(away) * 260; p.ky = Math.sin(away) * 260;
    }
    return true;
  }

  // ---------- bolts ----------
  fire(e, a, speed, z) {
    const x = e.x + Math.cos(a) * (e.rad + 10), y = e.y + Math.sin(a) * (e.rad + 10);
    this.bolts.push({ id: nid(), x, y, z, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, o: 'e', src: e.id, pid: 0, dmg: 10, ttl: 3 });
  }

  deflectBolt(b, p, aimed, outward) {
    b.o = 'p'; b.pid = p.id; b.ttl = 2.5;
    const speed = 660;
    let tx = null, ty = null;
    const src = aimed && this.enemies.find((e) => e.id === b.src && !e.dead);
    let tg = src ? src.id : 0;
    if (src) { tx = src.x; ty = src.y; }
    else if (!outward) {
      // nearest bot roughly in front of the deflecting hero
      let bd = Infinity;
      for (const e of this.enemies) {
        if (e.dead) continue;
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d > 700 || (!aimed && angDiff(Math.atan2(e.y - p.y, e.x - p.x), p.a) > 0.9)) continue;
        if (d < bd) { bd = d; tx = e.x; ty = e.y; tg = e.id; }
      }
    }
    let dx, dy;
    if (tx !== null) { dx = tx - b.x; dy = ty - b.y; }
    else if (outward) { dx = b.x - p.x || 1; dy = b.y - p.y; }
    else { dx = Math.cos(p.a); dy = Math.sin(p.a); }
    const len = Math.hypot(dx, dy) || 1;
    b.vx = (dx / len) * speed; b.vy = (dy / len) * speed;
    b.tg = tg;
    // send it back at the height of the target's chest
    if (tg) b.z = 40;
    p.en = Math.min(100, p.en + 6);
    p.score += 10;
    this.ev({ k: 'deflect', x: r1(b.x), y: r1(b.y), z: r1(b.z), c: HEROES[p.hero].color, pid: p.id, aimed: !!src });
  }

  updateBolts() {
    for (const b of this.bolts) {
      if (b.o === 'p' && b.tg) {
        // returned bolts curve gently toward their target so they don't miss a moving shooter
        const t = this.enemies.find((e) => e.id === b.tg && !e.dead);
        if (t) {
          const cur = Math.atan2(b.vy, b.vx), want = Math.atan2(t.y - b.y, t.x - b.x), sp = Math.hypot(b.vx, b.vy);
          const a = turnToward(cur, want, 5 * DT);
          b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp;
        } else b.tg = 0;
      }
      b.x += b.vx * DT; b.y += b.vy * DT; b.ttl -= DT;
      if (b.ttl <= 0 || pointBlocked(b.x, b.y, b.z, this.obstacles)) { b.gone = true; continue; }
      if (b.o === 'e') {
        for (const p of this.players.values()) {
          if (!this.standing(p)) continue;
          const d = Math.hypot(b.x - p.x, b.y - p.y), dz = Math.abs(b.z - (p.z + 40));
          const fromA = Math.atan2(-b.vy, -b.vx); // direction the bolt came from
          // a held guard catches bolts from any side, a little before they reach you
          if (p.st === 'block' && d < 50 && dz < 60) {
            // only bolts still coming in (not ones already past)
            if ((p.x - b.x) * b.vx + (p.y - b.y) * b.vy > 0) {
              p.a = fromA; p.par = 0.3;
              this.deflectBolt(b, p, true); break;
            }
          }
          if (d < 24 && dz < 45) {
            if (p.st === 'attack' && angDiff(fromA, p.a) < 1.9 && p.atkT >= 0.04) { this.deflectBolt(b, p, false); break; }
            if (this.hurtPlayer(p, b.dmg, b.x - b.vx * 0.05, b.y - b.vy * 0.05, false)) b.gone = true;
            break;
          }
        }
      } else {
        const owner = this.players.get(b.pid);
        for (const e of this.enemies) {
          if (e.dead) continue;
          if (Math.hypot(b.x - e.x, b.y - e.y) < e.rad + 8) {
            // reflected bolts ignore brute shields: that's the trick to beating them at range
            this.hitEnemy(e, owner, 'bolt');
            b.gone = true;
            break;
          }
        }
      }
    }
    this.bolts = this.bolts.filter((b) => !b.gone);
  }

  // ---------- enemy AI ----------
  updateEnemies() {
    const hard = 1 + 0.15 * this.loop;
    for (const e of this.enemies) {
      if (e.dead) continue;
      e.t += DT;
      e.flash = Math.max(0, e.flash - DT);
      const tg = this.nearestPlayer(e, e.type === 'boss' ? 1400 : 900);
      if (e.type === 'scrapper') this.aiMelee(e, tg, { sp: 135, range: 58, wind: 0.45 / hard, dmg: 10, reach: 80, rec: 0.7, heavy: false });
      else if (e.type === 'brute') this.aiMelee(e, tg, { sp: 80, range: 68, wind: 0.7 / hard, dmg: 18, reach: 96, rec: 0.9, heavy: true });
      else if (e.type === 'gunner') this.aiGunner(e, tg, hard);
      else if (e.type === 'boss') this.aiBoss(e, tg, hard);

      e.x += e.kx * DT; e.y += e.ky * DT; e.kx *= 0.85; e.ky *= 0.85;
      if (e.type !== 'boss') {
        for (const o of this.enemies) {
          if (o === e || o.dead) continue;
          const dx = e.x - o.x, dy = e.y - o.y, d = Math.hypot(dx, dy), min = e.rad + o.rad;
          if (d < min && d > 0.01) { e.x += (dx / d) * (min - d) * 0.5; e.y += (dy / d) * (min - d) * 0.5; }
        }
      }
      if (e.st !== 'rush') this.collide(e, e.rad);
    }
  }

  // walk toward a point, sliding along obstacles
  step(e, tx, ty, speed) {
    const dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy);
    if (d < 4) return d;
    const s = Math.min(speed * DT, d);
    e.x += (dx / d) * s; e.y += (dy / d) * s;
    return d;
  }

  homeOf(e) { return this.zones[e.zone]; }

  aiMelee(e, tg, o) {
    if (e.type === 'brute') e.shield = e.st !== 'recover';
    if (!tg) { e.st = 'move'; const z = this.homeOf(e); this.step(e, z.x, z.y, o.sp * 0.6); return; }
    const toT = Math.atan2(tg.y - e.y, tg.x - e.x), d = Math.hypot(tg.x - e.x, tg.y - e.y);
    if (e.st === 'move') {
      e.a = turnToward(e.a, toT, 8 * DT);
      if (d > o.range) this.step(e, tg.x - Math.cos(toT) * (o.range - 6), tg.y - Math.sin(toT) * (o.range - 6), o.sp);
      if (d < o.range + 12 && e.t > 0.3 && angDiff(e.a, toT) < 0.5) { e.st = 'windup'; e.t = 0; }
    } else if (e.st === 'windup') {
      e.a = turnToward(e.a, toT, 3 * DT); // can be side-stepped late in the wind-up
      if (e.t >= o.wind) {
        e.st = 'swing'; e.t = 0;
        this.ev({ k: 'eswing', x: r1(e.x), y: r1(e.y), heavy: o.heavy });
        for (const p of this.players.values()) {
          if (!this.standing(p)) continue;
          const pd = Math.hypot(p.x - e.x, p.y - e.y);
          if (pd < o.reach + P_RADIUS && angDiff(Math.atan2(p.y - e.y, p.x - e.x), e.a) < 0.95 && p.z < 55) this.hurtPlayer(p, o.dmg, e.x, e.y, o.heavy);
        }
      }
    } else if (e.st === 'swing') {
      if (e.t >= 0.15) { e.st = 'recover'; e.t = 0; }
    } else if (e.st === 'recover') {
      if (e.t >= o.rec) { e.st = 'move'; e.t = 0; }
    }
  }

  aiGunner(e, tg, hard) {
    if (!tg) { e.st = 'move'; const z = this.homeOf(e); this.step(e, z.x, z.y, 70); return; }
    const toT = Math.atan2(tg.y - e.y, tg.x - e.x), d = Math.hypot(tg.x - e.x, tg.y - e.y);
    if (e.st === 'move') {
      e.a = turnToward(e.a, toT, 6 * DT);
      // keep a firing distance, circling a little
      const want = 300, side = (e.id % 2 ? 1 : -1) * 0.6;
      const a2 = toT + Math.PI + (d < want + 60 ? side : 0);
      const tx = tg.x + Math.cos(a2) * want, ty = tg.y + Math.sin(a2) * want;
      this.step(e, tx, ty, 105);
      e.cool -= DT;
      if (e.cool <= 0 && d < 560 && angDiff(e.a, toT) < 0.3 && clearLine(e.x, e.y, tg.x, tg.y, 42, this.obstacles)) {
        e.st = 'aim'; e.t = 0; e.aim = toT; e.a = toT;
      }
    } else if (e.st === 'aim') {
      // the aim locks in when the red line appears: step out of it, or block
      if (e.t >= 0.6) {
        this.fire(e, e.aim, 380, 42);
        this.ev({ k: 'shot', x: r1(e.x), y: r1(e.y) });
        e.cool = rand(1.6, 2.8) / hard;
        e.st = 'move'; e.t = 0;
      }
    }
  }

  aiBoss(e, tg, hard) {
    const z = this.homeOf(e);
    const pattern = ['fan', 'charge', 'summon', 'fan', 'charge', 'fan'];
    if (!tg) { e.st = 'idle'; this.step(e, z.x, z.y, 120); return; }
    const toT = Math.atan2(tg.y - e.y, tg.x - e.x);
    if (e.st === 'idle') {
      e.a = turnToward(e.a, toT, 3 * DT);
      if (Math.hypot(e.x - z.x, e.y - z.y) > 150) this.step(e, z.x, z.y, 120);
      if (e.t >= 1.3 / hard) { e.st = pattern[e.pat++ % pattern.length]; e.t = 0; e.volley = 0; }
    } else if (e.st === 'fan') {
      e.a = turnToward(e.a, toT, 4 * DT);
      if (e.t >= 0.45 && e.volley < 3) {
        e.t = 0; e.volley++;
        for (let i = 0; i < 5; i++) this.fire(e, toT + (i - 2) * 0.17, 300, 70);
        this.ev({ k: 'shot', x: r1(e.x), y: r1(e.y), big: true });
      }
      if (e.volley >= 3 && e.t >= 0.5) { e.st = 'idle'; e.t = 0; }
    } else if (e.st === 'charge') {
      // telegraph: track the target, then lock the direction and rush
      if (e.t < 0.55) { e.a = turnToward(e.a, toT, 5 * DT); e.aim = e.a; }
      else if (e.t >= 0.9) {
        e.st = 'rush'; e.t = 0; e.hitSet = new Set(); e.rx = e.x; e.ry = e.y;
        this.ev({ k: 'rush', x: r1(e.x), y: r1(e.y) });
      }
    } else if (e.st === 'rush') {
      e.x += Math.cos(e.aim) * 760 * DT; e.y += Math.sin(e.aim) * 760 * DT;
      for (const p of this.players.values()) {
        if (!this.standing(p) || e.hitSet.has(p.id)) continue;
        if (Math.hypot(p.x - e.x, p.y - e.y) < e.rad + 22 && p.z < 70) {
          e.hitSet.add(p.id);
          // the charge is unblockable: jump over it or get out of its path
          if (p.st === 'block') p.st = 'idle';
          this.hurtPlayer(p, 22, e.x, e.y, true);
        }
      }
      const bx = e.x, by = e.y;
      this.collide(e, e.rad);
      const hitWall = Math.hypot(bx - e.x, by - e.y) > 1;
      if (hitWall || Math.hypot(e.x - e.rx, e.y - e.ry) > 750) {
        e.st = 'stunned'; e.t = 0;
        this.ev({ k: 'quake', x: r1(e.x), y: r1(e.y), small: true });
      }
    } else if (e.st === 'stunned') {
      // vulnerable window after the charge
      if (e.t >= 1.4) { e.st = 'idle'; e.t = 0; }
    } else if (e.st === 'summon') {
      if (e.t >= 0.8) {
        const minions = this.enemies.filter((o) => !o.dead && o.type !== 'boss').length;
        if (minions < 4 + this.players.size) {
          this.spawnEnemy('scrapper', z);
          this.spawnEnemy('gunner', z);
          if (this.players.size > 2) this.spawnEnemy('scrapper', z);
        }
        this.ev({ k: 'banner', text: 'The Warden calls for backup!' });
        e.st = 'idle'; e.t = 0;
      }
    }
  }

  // ---------- networking ----------
  broadcast() {
    const snap = {
      t: 's', st: this.state, loop: this.loop, gate: this.gate && this.gate.off ? 1 : 0,
      zs: this.zones.map((z) => (z.state === 'cleared' ? 2 : z.state === 'active' ? 1 : 0)),
      zw: this.zones.map((z) => (z.state === 'active' ? `${Math.max(1, z.wave + 1)}/${z.waves.length}` : '')),
      p: [...this.players.values()].map((p) => ({
        i: p.id, x: r1(p.x), y: r1(p.y), z: r1(p.z), r: r2(p.a), s: p.st, h: p.hp, e: Math.floor(p.en),
        a: p.atk, at: p.st === 'attack' ? r2(p.atkT / p.atkDur) : 0, t: r2(p.t),
        rv: p.st === 'down' ? r2(p.rev / 1.6) : 0, dt: p.st === 'down' ? Math.ceil(p.downT) : 0,
        k: p.kills, sc: p.score, inv: p.inv > 0 ? 1 : 0, pr: p.par > 0 ? r2(p.par) : 0,
      })),
      e: this.enemies.map((e) => ({
        i: e.id, ty: e.type, x: r1(e.x), y: r1(e.y), z: r1(e.z), r: r2(e.st === 'aim' || e.st === 'rush' || e.st === 'charge' ? e.aim : e.a), s: e.st, t: r2(e.t),
        fl: e.flash > 0 ? 1 : 0, sh: e.shield ? 1 : 0, h: e.hp, m: e.maxHp,
      })),
      b: this.bolts.map((b) => ({ i: b.id, x: r1(b.x), y: r1(b.y), z: r1(b.z), o: b.o, a: r2(Math.atan2(b.vy, b.vx)), c: b.o === 'p' ? (this.players.get(b.pid) ? HEROES[this.players.get(b.pid).hero].color : '#fff') : 0 })),
      ev: this.events,
    };
    const msg = JSON.stringify(snap);
    for (const id of this.players.keys()) {
      const ws = this.clients.get(id);
      if (ws && ws.readyState === 1) ws.send(msg);
    }
    this.events = [];
  }
}

module.exports = { Room, MAX_PLAYERS, HEROES, TICK };
