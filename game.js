'use strict';
// Server-authoritative game simulation. One Room = one co-op match.
// World: x = left/right along the stage, y = depth (0 = back, DEPTH = front), z = height.

const TICK = 30;
const DT = 1 / TICK;
const VIEW_W = 960;
const DEPTH = 160;
const SECTION_W = 960;
const GRAV = 1700;
const JUMP_V = 580;
const MAX_PLAYERS = Math.max(1, Math.min(8, parseInt(process.env.MAX_PLAYERS || '6', 10) || 6));

const HEROES = [
  { name: 'Kael', color: '#4cc9ff', special: 'pulse' },
  { name: 'Ryn', color: '#5dff7a', special: 'dash' },
  { name: 'Vexa', color: '#c77dff', special: 'storm' },
  { name: 'Tor', color: '#ffa53b', special: 'quake' },
];

// The stage: each section locks the camera until all its waves are cleared.
const STAGE = [
  { name: 'Theed River Gate', waves: [{ scrapper: 3 }, { scrapper: 2, gunner: 2 }] },
  { name: 'Royal Garden Walk', waves: [{ gunner: 4 }, { scrapper: 3, gunner: 2 }, { brute: 1, scrapper: 2 }] },
  { name: 'Palace Causeway', waves: [{ brute: 2, gunner: 3 }, { scrapper: 4, gunner: 3, brute: 1 }] },
  { name: 'Sovereign Terrace', waves: [{ boss: 1 }] },
];

const SPECIAL_COST = 50;

let nextId = 1;
const nid = () => nextId++;
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sgn = (v) => (v < 0 ? -1 : 1);
const r1 = (v) => Math.round(v);
const r2 = (v) => Math.round(v * 100) / 100;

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
    this.enemies = [];
    this.bolts = [];
    this.events = [];
    this.queue = [];
    this.camX = 0;
    this.maxCam = 0;
    this.sec = 0;
    this.secStarted = false;
    this.wave = -1;
    this.waveDelay = 0;
    this.state = 'play';
    this.stateT = 0;
  }

  // ---------- holding page (lobby) ----------
  addMember(ws, name, hero) {
    const id = nid();
    const m = { id, name, hero: clamp(hero | 0, 0, HEROES.length - 1), ready: false };
    this.members.set(id, m);
    this.clients.set(id, ws);
    this.send(ws, { t: 'welcome', id, code: this.code, max: MAX_PLAYERS, heroes: HEROES });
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
    const msg = {
      t: 'lobby', st: this.state, cd: this.countdown > 0 ? Math.ceil(this.countdown) : 0,
      sec: this.sec, nsec: STAGE.length, wave: this.wave, nw: STAGE[this.sec].waves.length, loop: this.loop,
    };
    for (const ws of this.clients.values()) this.send(ws, msg);
  }

  // ---------- players ----------
  addPlayer(m) {
    const { id, name, hero } = m;
    const n = this.players.size;
    const p = {
      id, name, hero,
      x: this.camX + 100 + 45 * n, y: 30 + (n * 37) % 110, z: 0, vz: 0, kx: 0, f: 1,
      hp: 100, en: 0, st: 'idle', t: 0,
      atk: 0, atkT: 0, atkDur: 0, combo: 0, buf: 0, hit: new Set(),
      inv: 2, downT: 0, rev: 0, kills: 0, score: 0, downs: 0,
      input: {a:0,j:0,s:0}, lastA: 0, lastJ: 0, lastS: 0, spT: 0, spLanded: false,
    };
    this.players.set(id, p);
    return p;
  }

  setInput(id, m) {
    const p = this.players.get(id);
    if (!p) return;
    p.input = {
      l: !!m.l, r: !!m.r, u: !!m.u, d: !!m.d, blk: !!m.blk,
      a: m.a | 0, j: m.j | 0, s: m.s | 0,
    };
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
    let i = 0;
    for (const p of this.players.values()) {
      if (p.st === 'dead') {
        p.x = this.camX + 80 + 40 * i++; p.y = rand(40, 120);
        this.revive(p, 60);
      }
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
      if (this.stateT <= 0) this.restartSection();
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
      this.updateProgress();
      this.updateCamera();

      const ps = [...this.players.values()];
      if (ps.length && ps.every((p) => !this.standing(p))) {
        this.state = 'gameover';
        this.stateT = 5;
        this.ev({ k: 'banner', text: 'MISSION FAILED', big: true });
      }
    }
    this.broadcast();
  }

  restartSection() {
    this.enemies = [];
    this.bolts = [];
    this.queue = [];
    this.state = 'play';
    this.secStarted = false;
    this.wave = -1;
    let i = 0;
    for (const p of this.players.values()) {
      p.x = this.camX + 120 + 50 * i++; p.y = rand(40, 120);
      this.revive(p, 100);
    }
    this.ev({ k: 'banner', text: 'Regroup! Section restarting', big: true });
  }

  updateProgress() {
    const section = STAGE[this.sec];
    if (!this.secStarted && this.camX >= this.sec * SECTION_W - 1) {
      this.secStarted = true;
      this.wave = -1;
      this.waveDelay = 1.0;
      this.ev({ k: 'banner', text: section.name, big: true });
    }
    if (!this.secStarted) return;

    // trickle queued spawns in
    if (this.queue.length) {
      this.queue[0].delay -= DT;
      if (this.queue[0].delay <= 0) this.spawnEnemy(this.queue.shift().type);
    }

    if (this.enemies.length === 0 && this.queue.length === 0) {
      if (this.waveDelay > 0) {
        this.waveDelay -= DT;
        if (this.waveDelay <= 0) {
          this.wave++;
          if (this.wave < section.waves.length) {
            this.spawnWave(section.waves[this.wave]);
            this.ev({ k: 'banner', text: section.waves[this.wave].boss ? 'THE WARDEN APPROACHES' : `Wave ${this.wave + 1}/${section.waves.length}` });
          } else {
            this.clearSection();
          }
        }
      } else {
        this.waveDelay = 1.5;
        if (this.wave >= 0) this.respawnDead();
      }
    }
  }

  clearSection() {
    if (this.sec === STAGE.length - 1) {
      this.state = 'victory';
      this.stateT = 8;
      this.ev({ k: 'banner', text: 'VICTORY!', big: true });
      return;
    }
    this.sec++;
    this.maxCam = this.sec * SECTION_W;
    this.secStarted = false;
    this.ev({ k: 'go' });
    this.ev({ k: 'banner', text: 'GO →' });
  }

  updateCamera() {
    const alive = [...this.players.values()].filter((p) => p.st !== 'dead');
    if (!alive.length) return;
    const cx = alive.reduce((s, p) => s + p.x, 0) / alive.length;
    const target = Math.min(cx - VIEW_W / 2 + 120, this.maxCam);
    if (target > this.camX) this.camX = Math.min(this.camX + 260 * DT, target);
  }

  scale() {
    const n = this.players.size;
    return (1 + 0.45 * (n - 1)) * (1 + 0.25 * this.loop);
  }

  spawnWave(w) {
    const list = [];
    for (const [type, c] of Object.entries(w)) {
      const count = type === 'boss' ? 1 : Math.max(1, Math.round(c * this.scale()));
      for (let i = 0; i < count; i++) list.push(type);
    }
    list.sort(() => Math.random() - 0.5);
    list.forEach((type, i) => this.queue.push({ type, delay: i === 0 ? 0 : 0.4 }));
  }

  spawnEnemy(type, at) {
    const side = Math.random() < 0.5 ? -1 : 1;
    const e = {
      id: nid(), type,
      x: at ? at.x : side < 0 ? this.camX - 50 : this.camX + VIEW_W + 50,
      y: at ? at.y : rand(10, DEPTH - 10), z: 0, kx: 0,
      f: -side, st: 'move', t: 0, hp: 1, maxHp: 1, flash: 0, shield: type === 'brute',
      cool: rand(0.6, 1.6), pat: 0, volley: 0,
    };
    if (type === 'boss') {
      e.x = this.camX + VIEW_W + 90; e.y = DEPTH / 2; e.f = -1; e.st = 'enter';
      e.hp = e.maxHp = Math.round((50 + 25 * (this.players.size - 1)) * (1 + 0.25 * this.loop));
    }
    this.enemies.push(e);
    return e;
  }

  nearestPlayer(e) {
    let best = null, bd = Infinity;
    for (const p of this.players.values()) {
      if (!this.standing(p)) continue;
      const d = Math.abs(p.x - e.x) + Math.abs(p.y - e.y) * 1.5;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  // ---------- player update ----------
  updatePlayers() {
    for (const p of this.players.values()) {
      p.inv = Math.max(0, p.inv - DT);
      const I = p.input;
      if (p.st === 'dead') continue;

      if (p.st === 'down') {
        p.downT -= DT;
        let helped = false;
        for (const q of this.players.values()) {
          if (q !== p && this.standing(q) && Math.abs(q.x - p.x) < 70 && Math.abs(q.y - p.y) < 45) helped = true;
        }
        p.rev = helped ? p.rev + DT : Math.max(0, p.rev - DT * 0.5);
        if (p.rev >= 1.6) this.revive(p, 50);
        else if (p.downT <= 0) { p.st = 'dead'; this.ev({ k: 'dead', pid: p.id }); }
        this.clampPlayer(p);
        continue;
      }

      const mx = (I.r ? 1 : 0) - (I.l ? 1 : 0);
      const my = (I.d ? 1 : 0) - (I.u ? 1 : 0);
      if (mx && (p.st === 'idle' || p.st === 'run' || p.st === 'block')) p.f = mx;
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
      if (spPress && free && p.en >= SPECIAL_COST) this.startSpecial(p);
      else if (p.buf > 0 && (free || (p.st === 'attack' && p.atk < 3 && p.atkT > p.atkDur * 0.55))) this.startAttack(p);
      else if (jumpPress && free && p.z === 0) { p.vz = JUMP_V; this.ev({ k: 'jump', pid: p.id }); }

      if (p.st === 'idle' || p.st === 'run' || p.st === 'block') {
        p.st = I.blk && p.z === 0 ? 'block' : mx || my ? 'run' : 'idle';

      }
      let sp = 0;
      if (p.st === 'run' || p.st === 'idle') sp = 1;
      else if (p.st === 'block') sp = 0.25;
      else if (p.st === 'attack') sp = p.z > 0 ? 0.9 : 0.15;
      p.x += mx * 235 * sp * DT;
      p.y += my * 145 * sp * DT;
      p.x += p.kx * DT; p.kx *= 0.82;

      if (p.z > 0 || p.vz > 0) {
        p.z += p.vz * DT; p.vz -= GRAV * DT;
        if (p.z <= 0) { p.z = 0; p.vz = 0; }
      }
      this.clampPlayer(p);
    }
  }

  clampPlayer(p) {
    p.x = clamp(p.x, this.camX + 20, this.camX + VIEW_W - 20);
    p.y = clamp(p.y, 0, DEPTH);
  }

  startAttack(p) {
    if (p.z > 0) p.atk = 4; // air slash
    else p.atk = (p.combo > 0 || p.st === 'attack') && p.atk > 0 && p.atk < 3 ? p.atk + 1 : 1;
    p.st = 'attack'; p.atkT = 0; p.atkDur = [0, 0.22, 0.22, 0.34, 0.3][p.atk];
    p.hit = new Set(); p.buf = 0; p.combo = 0;
    if (p.atk !== 4) p.kx = p.f * (p.atk === 3 ? 260 : 130);
    this.ev({ k: 'swing', pid: p.id, a: p.atk });
  }

  attackActive(p) {
    if (p.atkT < 0.04 || p.atkT > p.atkDur - 0.04) return;
    const reach = p.atk === 3 ? 105 : p.atk === 4 ? 85 : 80;
    for (const e of this.enemies) {
      if (e.dead || p.hit.has(e.id)) continue;
      const big = e.type === 'boss';
      const dx = (e.x - p.x) * p.f;
      const dy = Math.abs(e.y - p.y);
      if (dx > -18 && dx < reach + (big ? 40 : 0) && dy < (big ? 46 : 30) && p.z < (big ? 160 : 90)) {
        p.hit.add(e.id);
        this.hitEnemy(e, p, 'blade', p.atk >= 3);
      }
    }
    // a swinging blade also bats bolts away
    for (const b of this.bolts) {
      if (b.o !== 'e') continue;
      if (Math.abs(b.x - (p.x + p.f * 30)) < 46 && Math.abs(b.y - p.y) < 28 && Math.abs(b.z - p.z - 40) < 50) {
        this.deflectBolt(b, p, false);
      }
    }
  }

  hitEnemy(e, p, kind, finisher) {
    if (e.dead) return false;
    if (e.type === 'brute' && kind === 'blade' && !finisher && e.shield && p && (p.x - e.x) * e.f > 0 && p.z === 0) {
      this.ev({ k: 'clang', x: r1((e.x + p.x) / 2), y: r1(e.y), z: 40 });
      p.kx = -p.f * 240;
      return false;
    }
    if (e.type === 'boss') {
      const dmg = kind === 'bolt' ? 2 : kind === 'special' ? 4 : 1;
      e.hp -= dmg; e.flash = 0.12;
      this.ev({ k: 'hit', x: r1(e.x), y: r1(e.y), z: 70, c: p ? HEROES[p.hero].color : '#fff' });
      if (p) p.score += 20 * dmg;
      if (e.hp <= 0) {
        this.kill(e, p);
        for (const o of this.enemies) if (!o.dead) this.kill(o, null);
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
    this.ev({ k: 'special', pid: p.id, sp: kind, x: r1(p.x), y: r1(p.y), f: p.f });
    if (kind === 'pulse') {
      for (const e of this.enemies) {
        if (Math.hypot(e.x - p.x, (e.y - p.y) * 1.6) < 200) this.hitEnemy(e, p, 'special');
      }
      for (const b of this.bolts) {
        if (b.o === 'e' && Math.hypot(b.x - p.x, (b.y - p.y) * 1.6) < 220) this.deflectBolt(b, p, false, true);
      }
    } else if (kind === 'storm') {
      const targets = this.enemies
        .filter((e) => !e.dead && Math.abs(e.x - p.x) < 560)
        .sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x))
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
      p.x += p.f * 1100 * DT;
      for (const e of this.enemies) {
        if (!e.dead && !p.hit.has(e.id) && Math.abs(e.x - p.x) < 50 + (e.type === 'boss' ? 40 : 0) && Math.abs(e.y - p.y) < 34 + (e.type === 'boss' ? 16 : 0)) {
          p.hit.add(e.id);
          this.hitEnemy(e, p, 'special');
        }
      }
    }
    if (kind === 'quake' && !p.spLanded && p.t > 0.1 && p.z === 0) {
      p.spLanded = true;
      this.ev({ k: 'quake', x: r1(p.x), y: r1(p.y) });
      for (const e of this.enemies) {
        if (Math.hypot(e.x - p.x, (e.y - p.y) * 1.6) < 220) this.hitEnemy(e, p, 'special');
      }
    }
    if (p.t >= dur && (kind !== 'quake' || p.spLanded)) { p.st = 'idle'; p.t = 0; }
  }

  // ---------- damage ----------
  hurtPlayer(p, dmg, fromX, heavy) {
    if (p.inv > 0 || !this.standing(p) || p.st === 'special') return false;
    if (p.st === 'block' && (fromX - p.x) * p.f > 0) {
      this.ev({ k: 'clang', x: r1(p.x + p.f * 20), y: r1(p.y), z: 45 });
      p.kx = -p.f * (heavy ? 320 : 160);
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
      p.kx = sgn(p.x - fromX) * 260;
    }
    return true;
  }

  // ---------- bolts ----------
  fire(e, x, y, z, vx, vy) {
    this.bolts.push({ id: nid(), x, y, z, vx, vy, o: 'e', src: e.id, pid: 0, dmg: 10, ttl: 4 });
  }

  deflectBolt(b, p, aimed, outward) {
    b.o = 'p'; b.pid = p.id; b.ttl = 2.5;
    const speed = 640;
    let tx = null, ty = null;
    const src = aimed && this.enemies.find((e) => e.id === b.src && !e.dead);
    if (src) { tx = src.x; ty = src.y; }
    else if (!outward) {
      let bd = Infinity;
      for (const e of this.enemies) {
        if (e.dead || (e.x - p.x) * p.f < 0) continue;
        const d = Math.abs(e.x - p.x) + Math.abs(e.y - p.y) * 3;
        if (d < bd) { bd = d; tx = e.x; ty = e.y; }
      }
    }
    let dx, dy;
    if (tx !== null) { dx = tx - b.x; dy = (ty - b.y); }
    else if (outward) { dx = b.x - p.x || p.f; dy = b.y - p.y; }
    else { dx = p.f; dy = 0; }
    const len = Math.hypot(dx, dy) || 1;
    b.vx = (dx / len) * speed; b.vy = (dy / len) * speed;
    p.en = Math.min(100, p.en + 6);
    p.score += 10;
    this.ev({ k: 'deflect', x: r1(b.x), y: r1(b.y), z: r1(b.z), c: HEROES[p.hero].color, pid: p.id, aimed: !!src });
  }

  updateBolts() {
    for (const b of this.bolts) {
      b.x += b.vx * DT; b.y += b.vy * DT; b.ttl -= DT;
      if (b.ttl <= 0 || b.y < -15 || b.y > DEPTH + 15 || b.x < this.camX - 120 || b.x > this.camX + VIEW_W + 120) { b.gone = true; continue; }
      if (b.o === 'e') {
        for (const p of this.players.values()) {
          if (!this.standing(p)) continue;
          if (Math.abs(b.x - p.x) < 20 && Math.abs(b.y - p.y) < 16 && Math.abs(b.z - (p.z + 40)) < 40) {
            const inFront = (b.x - p.x) * p.f > -6 || sgn(b.vx) === -p.f;
            if (p.st === 'block' && inFront) { this.deflectBolt(b, p, true); break; }
            if (p.st === 'attack' && inFront && p.atkT >= 0.04) { this.deflectBolt(b, p, false); break; }
            if (this.hurtPlayer(p, b.dmg, b.x - sgn(b.vx) * 10, false)) { b.gone = true; }
            break;
          }
        }
      } else {
        const owner = this.players.get(b.pid);
        for (const e of this.enemies) {
          if (e.dead) continue;
          const big = e.type === 'boss';
          if (Math.abs(b.x - e.x) < (big ? 60 : 24) && Math.abs(b.y - e.y) < (big ? 40 : 20)) {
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
      const tg = this.nearestPlayer(e);
      if (e.type === 'scrapper') this.aiMelee(e, tg, { sx: 125, sy: 85, range: 58, wind: 0.45 / hard, dmg: 10, reach: 76, rec: 0.7, heavy: false });
      else if (e.type === 'brute') this.aiMelee(e, tg, { sx: 70, sy: 55, range: 70, wind: 0.7 / hard, dmg: 18, reach: 92, rec: 0.9, heavy: true });
      else if (e.type === 'gunner') this.aiGunner(e, tg, hard);
      else if (e.type === 'boss') this.aiBoss(e, tg, hard);

      e.x += e.kx * DT; e.kx *= 0.85;
      if (e.type !== 'boss') {
        for (const o of this.enemies) {
          if (o === e || o.dead || o.type === 'boss') continue;
          const dx = e.x - o.x, dy = e.y - o.y;
          if (Math.abs(dx) < 30 && Math.abs(dy) < 18) { e.x += (dx >= 0 ? 1 : -1) * 40 * DT; e.y += (dy >= 0 ? 1 : -1) * 30 * DT; }
        }
      }
      e.y = clamp(e.y, 0, DEPTH);
      e.x = clamp(e.x, this.camX - 80, this.camX + VIEW_W + (e.type === 'boss' ? 140 : 80));
    }
  }

  aiMelee(e, tg, o) {
    if (e.type === 'brute') e.shield = e.st !== 'recover';
    if (!tg) { e.st = 'move'; return; }
    if (e.st === 'move') {
      const side = sgn(e.x - tg.x);
      const wantX = tg.x + side * o.range;
      const dx = wantX - e.x, dy = tg.y - e.y;
      e.f = sgn(tg.x - e.x);
      if (Math.abs(dx) > 6) e.x += sgn(dx) * Math.min(o.sx * DT, Math.abs(dx));
      if (Math.abs(dy) > 4) e.y += sgn(dy) * Math.min(o.sy * DT, Math.abs(dy));
      if (Math.abs(dx) < 14 && Math.abs(dy) < 10 && e.t > 0.3) { e.st = 'windup'; e.t = 0; }
    } else if (e.st === 'windup') {
      if (e.t >= o.wind) {
        e.st = 'swing'; e.t = 0;
        this.ev({ k: 'eswing', x: r1(e.x), y: r1(e.y), heavy: o.heavy });
        for (const p of this.players.values()) {
          if (!this.standing(p)) continue;
          const dx = (p.x - e.x) * e.f;
          if (dx > -10 && dx < o.reach && Math.abs(p.y - e.y) < 24 && p.z < 55) this.hurtPlayer(p, o.dmg, e.x, o.heavy);
        }
      }
    } else if (e.st === 'swing') {
      if (e.t >= 0.15) { e.st = 'recover'; e.t = 0; }
    } else if (e.st === 'recover') {
      if (e.t >= o.rec) { e.st = 'move'; e.t = 0; }
    }
  }

  aiGunner(e, tg, hard) {
    if (!tg) { e.st = 'move'; return; }
    if (e.st === 'move') {
      const side = sgn(e.x - tg.x);
      let wantX = clamp(tg.x + side * 290, this.camX + 30, this.camX + VIEW_W - 30);
      const dx = wantX - e.x, dy = tg.y - e.y;
      e.f = sgn(tg.x - e.x);
      if (Math.abs(dx) > 8) e.x += sgn(dx) * Math.min(105 * DT, Math.abs(dx));
      if (Math.abs(dy) > 4) e.y += sgn(dy) * Math.min(90 * DT, Math.abs(dy));
      e.cool -= DT;
      const onScreen = e.x > this.camX + 10 && e.x < this.camX + VIEW_W - 10;
      if (e.cool <= 0 && Math.abs(dy) < 16 && onScreen) { e.st = 'aim'; e.t = 0; }
    } else if (e.st === 'aim') {
      if (e.t >= 0.55) {
        this.fire(e, e.x + e.f * 24, e.y, 42, e.f * 360, 0);
        this.ev({ k: 'shot', x: r1(e.x), y: r1(e.y) });
        e.cool = rand(1.6, 2.8) / hard;
        e.st = 'move'; e.t = 0;
      }
    }
  }

  aiBoss(e, tg, hard) {
    const home = this.camX + VIEW_W - 170;
    const pattern = ['fan', 'charge', 'summon', 'fan', 'charge', 'fan'];
    if (e.st === 'enter') {
      e.x -= 120 * DT;
      if (e.x <= home) { e.st = 'idle'; e.t = 0; }
      return;
    }
    if (!tg) { e.st = 'idle'; return; }
    if (e.st === 'idle') {
      e.f = sgn(tg.x - e.x);
      const dy = tg.y - e.y;
      if (Math.abs(dy) > 4) e.y += sgn(dy) * Math.min(60 * DT, Math.abs(dy));
      if (Math.abs(home - e.x) > 4) e.x += sgn(home - e.x) * 150 * DT;
      if (e.t >= 1.3 / hard) { e.st = pattern[e.pat++ % pattern.length]; e.t = 0; e.volley = 0; }
    } else if (e.st === 'fan') {
      if (e.t >= 0.45 && e.volley < 3) {
        e.t = 0; e.volley++;
        const base = Math.atan2((tg.y - e.y) * 1, tg.x - e.x);
        const n = 5;
        for (let i = 0; i < n; i++) {
          const a = base + (i - (n - 1) / 2) * 0.16;
          this.fire(e, e.x + e.f * 50, e.y, 70, Math.cos(a) * 300, Math.sin(a) * 300);
        }
        this.ev({ k: 'shot', x: r1(e.x), y: r1(e.y), big: true });
      }
      if (e.volley >= 3 && e.t >= 0.5) { e.st = 'idle'; e.t = 0; }
    } else if (e.st === 'charge') {
      // telegraph: track target depth, then lock in and rush
      if (e.t < 0.55) {
        const dy = tg.y - e.y;
        e.y += sgn(dy) * Math.min(140 * DT, Math.abs(dy));
        e.f = -1;
      } else if (e.t >= 0.9) {
        e.st = 'rush'; e.t = 0; e.hitSet = new Set();
        this.ev({ k: 'rush', x: r1(e.x), y: r1(e.y) });
      }
    } else if (e.st === 'rush') {
      e.x -= 760 * DT;
      for (const p of this.players.values()) {
        if (!this.standing(p) || e.hitSet.has(p.id)) continue;
        if (Math.abs(p.x - e.x) < 60 && Math.abs(p.y - e.y) < 40 && p.z < 70) {
          e.hitSet.add(p.id);
          // the charge is unblockable: jump over it or step out of its lane
          const wasBlock = p.st === 'block'; if (wasBlock) p.st = 'idle';
          this.hurtPlayer(p, 22, e.x + 40, true);
        }
      }
      if (e.x <= this.camX + 90) { e.st = 'stunned'; e.t = 0; this.ev({ k: 'quake', x: r1(e.x), y: r1(e.y), small: true }); }
    } else if (e.st === 'stunned') {
      // vulnerable window after slamming into the wall
      if (e.t >= 1.4) { e.st = 'idle'; e.t = 0; }
    } else if (e.st === 'summon') {
      if (e.t >= 0.8) {
        const minions = this.enemies.filter((o) => !o.dead && o.type !== 'boss').length;
        if (minions < 4 + this.players.size) {
          this.spawnEnemy('scrapper');
          this.spawnEnemy('gunner');
          if (this.players.size > 2) this.spawnEnemy('scrapper');
        }
        this.ev({ k: 'banner', text: 'The Warden calls for backup!' });
        e.st = 'idle'; e.t = 0;
      }
    }
  }

  // ---------- networking ----------
  broadcast() {
    const snap = {
      t: 's',
      cam: r1(this.camX), mc: this.maxCam, st: this.state, sec: this.sec, nsec: STAGE.length,
      wave: this.wave, nw: STAGE[this.sec].waves.length, loop: this.loop,
      locked: this.camX >= this.maxCam - 1 && (this.enemies.length > 0 || this.queue.length > 0),
      p: [...this.players.values()].map((p) => ({
        i: p.id, x: r1(p.x), y: r1(p.y), z: r1(p.z), f: p.f, s: p.st, h: p.hp, e: Math.floor(p.en),
        a: p.atk, at: p.st === 'attack' ? r2(p.atkT / p.atkDur) : 0, t: r2(p.t),
        rv: p.st === 'down' ? r2(p.rev / 1.6) : 0, dt: p.st === 'down' ? Math.ceil(p.downT) : 0,
        k: p.kills, sc: p.score, inv: p.inv > 0 ? 1 : 0,
      })),
      e: this.enemies.map((e) => ({
        i: e.id, ty: e.type, x: r1(e.x), y: r1(e.y), z: r1(e.z), f: e.f, s: e.st, t: r2(e.t),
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

module.exports = { Room, MAX_PLAYERS, HEROES, STAGE, TICK };
