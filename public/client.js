'use strict';
// Lumen Blades browser client: lobby, input, interpolation, canvas rendering, effects, sound.
(() => {
  const W = 960, H = 540, GROUND_Y = 330, INTERP_MS = 70;
  const HEROES = [
    { name: 'Kael', color: '#4cc9ff', robe: '#2b4a6b', hair: '#d9c6a0', special: 'Pulse: shockwave that destroys every bot around you' },
    { name: 'Ryn', color: '#5dff7a', robe: '#2f5a3c', hair: '#3a2a1e', special: 'Blade Dash: rocket forward, cutting through everything' },
    { name: 'Vexa', color: '#c77dff', robe: '#4d2f66', hair: '#e8e8f0', special: 'Arc Storm: lightning strikes the 6 nearest bots' },
    { name: 'Tor', color: '#ffa53b', robe: '#6b4523', hair: '#1c1c1c', special: 'Quake: leap and slam, wrecking bots in a wide ring' },
  ];

  const cv = document.getElementById('c');
  const ctx = cv.getContext('2d');
  const $ = (id) => document.getElementById(id);

  const panorama = new Image();
  panorama.src = 'theed.webp';
  const limestone = new Image();
  limestone.src = 'limestone.webp';
  const figures = new Image();
  figures.src = 'fighters.webp';

  // Each crop is trimmed independently so boots and weapon grips align.
  const crops = [
    [40,0,351,436], [505,0,324,436], [936,0,342,436], [1367,0,385,436],
    [45,444,347,443], [495,437,342,450], [913,445,373,442], [1347,442,421,445]
  ];
  function figure(c, index, height) {
    if (!figures.naturalWidth) return;
    const [x,y,w,h] = crops[index];
    const width = w * height / h;
    c.drawImage(figures, x,y,w,h, -width / 2,-height,width,height);
  }

  // ---------- layout ----------
  function fit() {
    const s = Math.min(innerWidth / W, innerHeight / H);
    cv.style.width = W * s + 'px';
    cv.style.height = H * s + 'px';
    $('world').style.width = cv.style.width; $('world').style.height = cv.style.height;
  }
  addEventListener('resize', fit); fit();

  // ---------- lobby ----------
  const params = new URLSearchParams(location.search);
  $('name').value = localStorage.getItem('lb_name') || '';
  // Everyone shares one room by default. ?room=CODE still makes a separate private room.
  const roomParam = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  let chosenHero = parseInt(localStorage.getItem('lb_hero') || '0', 10) || 0;

  function buildHeroPicker(box, onPick) {
    box.innerHTML = '';
    HEROES.forEach((h, i) => {
      const d = document.createElement('div');
      d.className = 'hero' + (i === chosenHero ? ' sel' : '');
      d.style.setProperty('--c', h.color);
      const pc = document.createElement('canvas'); pc.width = 120; pc.height = 110;
      d.appendChild(pc);
      d.insertAdjacentHTML('beforeend', `<b>${h.name}</b><small>${h.special}</small>`);
      d.title = h.special;
      d.onclick = () => { chosenHero = i; localStorage.setItem('lb_hero', i); syncHeroPickers(); onPick && onPick(i); };
      box.appendChild(d);
      const pctx = pc.getContext('2d');
      pctx.translate(60, 100);
      drawHeroBody(pctx, i, { s: 'idle', f: 1, a: 0, at: 0, t: 0 }, 0, false);
    });
  }
  function syncHeroPickers() {
    for (const box of [$('heroes'), $('holdHeroes')]) [...box.children].forEach((c, j) => c.classList.toggle('sel', j === chosenHero));
  }
  function paintPickers() {
    buildHeroPicker($('heroes'));
    buildHeroPicker($('holdHeroes'), (i) => send({ t: 'hero', hero: i }));
  }
  paintPickers();
  figures.addEventListener('load', paintPickers);

  // ---------- sound (synthesized, no assets) ----------
  let actx = null, muted = localStorage.getItem('lb_mute') === '1', soundsThisFrame = 0;
  function initAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch { actx = null; } }
  function tone(f0, f1, dur, type = 'square', vol = 0.08, delay = 0) {
    if (!actx || muted || soundsThisFrame > 6) return; soundsThisFrame++;
    const t = actx.currentTime + delay, o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  let noiseBuf = null;
  function noise(dur, vol = 0.1, freq = 1000, type = 'bandpass') {
    if (!actx || muted || soundsThisFrame > 6) return; soundsThisFrame++;
    if (!noiseBuf) { noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const t = actx.currentTime, s = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
    s.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(actx.destination); s.start(t); s.stop(t + dur);
  }
  const SFX = {
    swing: (a) => { noise(0.14, 0.12, a === 3 ? 700 : 1400); tone(a === 3 ? 140 : 220, 70, 0.16, 'sawtooth', 0.04); },
    kill: () => { noise(0.3, 0.18, 600, 'lowpass'); tone(160, 40, 0.25, 'square', 0.06); },
    deflect: () => { tone(1500, 900, 0.12, 'sine', 0.09); tone(2200, 1800, 0.06, 'triangle', 0.04); },
    shot: () => tone(1000, 260, 0.13, 'square', 0.035),
    clang: () => { tone(620, 600, 0.18, 'triangle', 0.08); tone(930, 900, 0.14, 'triangle', 0.05); },
    hurt: () => tone(240, 70, 0.22, 'sawtooth', 0.07),
    special: () => { tone(90, 700, 0.45, 'sawtooth', 0.07); noise(0.5, 0.1, 400, 'lowpass'); },
    jump: () => tone(300, 520, 0.1, 'sine', 0.04),
    banner: () => { tone(520, 520, 0.1, 'triangle', 0.06); tone(780, 780, 0.16, 'triangle', 0.06, 0.1); },
    down: () => { tone(400, 60, 0.6, 'sawtooth', 0.08); },
    revive: () => { tone(400, 800, 0.2, 'sine', 0.07); tone(600, 1200, 0.25, 'sine', 0.05, 0.12); },
    quake: () => { noise(0.6, 0.25, 180, 'lowpass'); tone(80, 30, 0.5, 'square', 0.08); },
    rush: () => { noise(0.7, 0.15, 300, 'lowpass'); tone(60, 120, 0.6, 'sawtooth', 0.06); },
  };
  function setMute(m) { muted = m; localStorage.setItem('lb_mute', m ? '1' : '0'); $('mute').textContent = 'Sound: ' + (m ? 'off' : 'on'); }
  setMute(muted);
  $('mute').onclick = () => setMute(!muted);

  // ---------- networking ----------
  let ws = null, myId = 0, roomCode = '', maxPlayers = 6, roster = new Map(), connected = false, disconnected = false;
  const snaps = [];
  let ping = 0;

  let lobbyInfo = { st: 'lobby', cd: 0 }, rosterMsg = null, inGame = false, gameMap = null;
  const send = (o) => ws && ws.readyState === 1 && ws.send(JSON.stringify(o));

  $('join').onclick = join;
  $('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });

  function join() {
    initAudio();
    const name = $('name').value.trim() || 'Player';
    const room = roomParam || 'MAIN';
    localStorage.setItem('lb_name', name); localStorage.setItem('lb_hero', chosenHero);
    $('join').disabled = true; $('err').textContent = '';
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name, room, hero: chosenHero }));
    ws.onmessage = (ev) => onMsg(JSON.parse(ev.data));
    ws.onclose = () => {
      if (connected) { disconnected = true; $('status').innerHTML = '<b style="color:#ff7070">Disconnected from the server. Refresh the page to rejoin.</b>'; }
      else { $('join').disabled = false; if (!$('err').textContent) $('err').textContent = 'Could not connect to the server.'; }
      connected = false;
    };
  }

  function onMsg(m) {
    if (m.t === 'welcome') {
      myId = m.id; roomCode = m.code; maxPlayers = m.max; connected = true; gameMap = m.map;
      $('joinCard').style.display = 'none'; $('hold').style.display = 'block';
      $('chatLog').innerHTML = '';
      setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'ping', c: performance.now() })), 2000);
    } else if (m.t === 'error') {
      $('err').textContent = m.msg; $('join').disabled = false;
    } else if (m.t === 'roster') {
      roster = new Map(m.players.map((p) => [p.id, p]));
      rosterMsg = m;
      lobbyInfo.st = m.st;
      updateBar();
      renderHold();
    } else if (m.t === 'pong') {
      ping = performance.now() - m.c;
      updateBar();
    } else if (m.t === 'lobby') {
      lobbyInfo = m;
      renderStatus();
    } else if (m.t === 'chat') {
      addChat(m);
    } else if (m.t === 's') {
      m.time = performance.now();
      snaps.push(m);
      while (snaps.length > 30) snaps.shift();
      for (const e of m.ev) onEvent(e, m);
    }
  }
  function updateBar() {
    const inMatch = [...roster.values()].filter((p) => p.inGame).length;
    $('barText').textContent = `${roomCode === 'MAIN' ? '' : `Room ${roomCode} · `}${inMatch} in match · ${roster.size}/${maxPlayers} online${ping ? ` · ${Math.round(ping)} ms` : ''}`;
  }

  // ---------- holding page ----------
  function esc(t) { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; }
  function renderHold() {
    const me = roster.get(myId);
    if (!me) return;
    if (inGame !== !!me.inGame) {
      inGame = !!me.inGame;
      resetControls(true);
      if (inGame) cv.focus({preventScroll:true});
    }
    $('lobby').style.display = inGame ? 'none' : 'flex';
    $('bar').style.display = 'flex';
    $('leave').style.display = inGame ? '' : 'none';
    if (inGame) return;
    if (me.hero !== chosenHero) { chosenHero = me.hero; syncHeroPickers(); }
    $('plist').innerHTML = [...roster.values()].map((p) => {
      const h = HEROES[p.hero];
      const pill = p.inGame ? '<span class="pill game">IN MATCH</span>' : p.ready ? '<span class="pill ready">READY</span>' : '<span class="pill">NOT READY</span>';
      return `<li><span class="dot" style="background:${h.color};color:${h.color}"></span><span class="nm">${esc(p.name)}${p.id === myId ? ' (you)' : ''}<small>${h.name}</small></span>${pill}</li>`;
    }).join('');
    $('readyBtn').classList.toggle('on', !!me.ready);
    $('readyBtn').textContent = me.ready ? 'READY ✓ (click to cancel)' : 'READY';
    const r = rosterMsg && rosterMsg.results;
    $('results').style.display = r ? 'block' : 'none';
    if (r) {
      $('results').innerHTML = `<label>Last match: victory! Stage ${r.stage} cleared</label><table><tr><th>Player</th><th>KOs</th><th>Downs</th><th>Score</th></tr>` +
        r.players.map((p, i) => `<tr><td style="color:${HEROES[p.hero].color}">${i === 0 ? '★ ' : ''}${esc(p.name)}</td><td>${p.kills}</td><td>${p.downs}</td><td>${p.score}</td></tr>`).join('') + '</table>';
    }
    renderStatus();
  }
  function renderStatus() {
    if (!connected || inGame) return;
    const all = [...roster.values()];
    const playing = lobbyInfo.st && lobbyInfo.st !== 'lobby';
    $('readyBtn').style.display = playing ? 'none' : 'block';
    $('jumpBtn').style.display = playing && lobbyInfo.st !== 'victory' ? 'block' : 'none';
    $('hint').style.display = playing ? 'none' : 'block';
    let html;
    if (playing) {
      const n = all.filter((p) => p.inGame).length;
      html = `<b>Match in progress</b> · ${n} playing · Stage ${lobbyInfo.loop + 1}, ${lobbyInfo.boss ? 'fighting the boss' : `${lobbyInfo.cleared || 0}/${lobbyInfo.nz || 4} areas cleared`}. Jump in whenever you like.`;
    } else if (lobbyInfo.cd > 0) {
      html = `<span class="cd">Launching in ${lobbyInfo.cd}…</span>`;
    } else {
      const ready = all.filter((p) => p.ready).length;
      html = `<b>${ready}/${all.length} ready</b> · Next match: Stage ${(rosterMsg ? rosterMsg.loop : 0) + 1}. Pick a hero and press Ready.`;
    }
    $('status').innerHTML = html;
  }
  function addChat(m) {
    const log = $('chatLog');
    const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
    const d = document.createElement('div');
    if (m.sys) { d.className = 'sys'; d.textContent = m.text; }
    else {
      const n = document.createElement('b'); n.style.color = HEROES[m.hero].color; n.textContent = m.name + ': ';
      d.appendChild(n); d.appendChild(document.createTextNode(m.text));
    }
    log.appendChild(d);
    while (log.children.length > 60) log.removeChild(log.firstChild);
    if (atBottom) log.scrollTop = log.scrollHeight;
    if (!m.sys && inGame) banners.push({ text: `${m.name}: ${m.text}`, big: false, life: 3, ml: 3 });
  }
  $('readyBtn').onclick = () => { const me = roster.get(myId); send({ t: 'ready', ready: !(me && me.ready) }); };
  $('jumpBtn').onclick = () => send({ t: 'jumpin' });
  $('leave').onclick = () => send({ t: 'leave' });
  $('chatIn').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && $('chatIn').value.trim()) { send({ t: 'chat', text: $('chatIn').value }); $('chatIn').value = ''; }
  });

  $('copy').onclick = () => {
    const link = roomCode === 'MAIN' ? `${location.origin}/` : `${location.origin}/?room=${roomCode}`;
    (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(
      () => { $('copy').textContent = 'Copied!'; setTimeout(() => ($('copy').textContent = 'Copy invite link'), 1500); },
      () => prompt('Invite link:', link));
  };

  // ---------- input ----------
  // Movement is relative to the camera: W runs where the camera looks. The mouse turns the camera once it's locked to the game.
  const keys = new Set();
  const inp = { mx: 0, my: 0, yaw: 0, blk: 0, a: 0, j: 0, s: 0 };
  const view = { yaw: -Math.PI / 2, pitch: 0.32 };
  const SENS = 0.0024;
  const BIND = {
    l: ['ArrowLeft', 'KeyA'], r: ['ArrowRight', 'KeyD'], u: ['ArrowUp', 'KeyW'], d: ['ArrowDown', 'KeyS'],
    blk: ['KeyK', 'KeyX', 'ShiftLeft', 'ShiftRight'], a: ['KeyJ', 'KeyZ'], j: ['Space'], s: ['KeyL', 'KeyC'],
    tl: ['KeyQ'], tr: ['KeyE'],
  };
  const pressOf = (code) => ['a', 'j', 's'].find((k) => BIND[k].includes(code));
  const locked = () => document.pointerLockElement === cv;
  function lockMouse() { try { const r = cv.requestPointerLock({ unadjustedMovement: true }); if (r && r.catch) r.catch(() => cv.requestPointerLock()); } catch { try { cv.requestPointerLock(); } catch {} } }
  addEventListener('keydown', (e) => {
    if (!connected || !inGame) return;
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    if (!e.repeat && e.code === 'KeyM') setMute(!muted);
    if (Object.values(BIND).some((b) => b.includes(e.code))) e.preventDefault();
    if (!e.repeat) { const p = pressOf(e.code); if (p) inp[p]++; }
    keys.add(e.code);
    pollInput(performance.now());
  });
  addEventListener('keyup', (e) => { if (keys.delete(e.code) && inGame) pollInput(performance.now()); });
  // mouse: first click locks the mouse to the game; then left click slashes and holding right click blocks
  let mouseBlock = false;
  const onBar = (e) => e.target && e.target.closest && e.target.closest('#bar');
  addEventListener('mousedown', (e) => {
    if (!connected || !inGame || onBar(e)) return;
    if (!locked()) { if (e.button === 0) { lockMouse(); e.preventDefault(); return; } }
    if (e.button === 0) { inp.a++; e.preventDefault(); }
    if (e.button === 2) { mouseBlock = true; e.preventDefault(); }
    pollInput(performance.now());
  });
  addEventListener('mouseup', (e) => { if (e.button === 2 && mouseBlock) { mouseBlock = false; pollInput(performance.now()); } });
  addEventListener('mousemove', (e) => {
    if (!inGame || !locked()) return;
    view.yaw += e.movementX * SENS;
    view.pitch = Math.max(-0.15, Math.min(1.15, view.pitch + e.movementY * SENS));
  });
  addEventListener('contextmenu', (e) => { if (inGame && !onBar(e)) e.preventDefault(); });
  function resetControls(newMatch = false) {
    keys.clear(); mouseBlock = false;
    Object.assign(inp, { mx: 0, my: 0, blk: 0 });
    if (newMatch) Object.assign(inp, { a: 0, j: 0, s: 0 });
    lastSent = '';
    if (inGame) send({ t: 'in', ...inp });
    if (!inGame && locked()) document.exitPointerLock();
  }
  addEventListener('blur', () => resetControls());
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetControls(); });

  const padPrev = {};
  let lastSent = '', lastSendT = 0, lastPoll = 0;
  function pollInput(now) {
    const dt = Math.min(0.05, Math.max(0, (now - lastPoll) / 1000)); lastPoll = now;
    const held = (k) => BIND[k].some((c) => keys.has(c));
    let fwd = (held('u') ? 1 : 0) - (held('d') ? 1 : 0), side = (held('r') ? 1 : 0) - (held('l') ? 1 : 0);
    let blk = held('blk') || mouseBlock;
    if (held('tl')) view.yaw -= 2.6 * dt;
    if (held('tr')) view.yaw += 2.6 * dt;
    let pads = [];
    try { if (document.hasFocus()) pads = navigator.getGamepads?.() || []; } catch {}
    for (const gp of pads) {
      if (!gp || gp.mapping !== 'standard') continue;
      const dz = (v) => (Math.abs(v) < 0.2 ? 0 : v);
      const b = (i) => gp.buttons[i] && gp.buttons[i].pressed;
      side += dz(gp.axes[0] || 0) + (b(15) ? 1 : 0) - (b(14) ? 1 : 0);
      fwd += -dz(gp.axes[1] || 0) + (b(12) ? 1 : 0) - (b(13) ? 1 : 0);
      view.yaw += dz(gp.axes[2] || 0) * 3 * dt;
      view.pitch = Math.max(-0.15, Math.min(1.15, view.pitch + dz(gp.axes[3] || 0) * 2 * dt));
      blk = blk || b(4) || b(5) || b(6) || b(7);
      for (const [btn, k] of [[0, 'j'], [2, 'a'], [3, 's'], [1, 's']]) {
        const id = gp.index + ':' + btn;
        if (b(btn) && !padPrev[id]) inp[k]++;
        padPrev[id] = b(btn);
      }
    }
    const len = Math.hypot(fwd, side);
    if (len > 1) { fwd /= len; side /= len; }
    const cy = Math.cos(view.yaw), sy2 = Math.sin(view.yaw);
    // forward = (cos yaw, sin yaw); screen-right = (-sin yaw, cos yaw)
    inp.mx = Math.round((cy * fwd - sy2 * side) * 100) / 100;
    inp.my = Math.round((sy2 * fwd + cy * side) * 100) / 100;
    inp.yaw = Math.round(view.yaw * 100) / 100;
    inp.blk = +blk;
    const s = JSON.stringify(inp);
    if (ws && ws.readyState === 1 && ((s !== lastSent && now - lastSendT > 30) || now - lastSendT > 250)) {
      ws.send(JSON.stringify({ t: 'in', ...inp }));
      lastSent = s; lastSendT = now;
    }
  }

  // ---------- effects ----------
  const parts = [], rings = [], bolts2 = [], pops = [], banners = [];
  let shake = 0;
  function sparks(x, y, z, color, n = 10, spd = 220) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = spd * (0.3 + Math.random());
      parts.push({ x, y, z, vx: Math.cos(a) * s, vy: (Math.random() - 0.5) * s, vz: Math.sin(a) * s * 0.8 + 80, life: 0.35 + Math.random() * 0.3, max: 0.6, c: color, sz: 2 });
    }
  }
  function debris(x, y, color, n = 12) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 120 + Math.random() * 220;
      parts.push({ x, y, z: 30 + Math.random() * 30, vx: Math.cos(a) * s, vy: Math.sin(a) * s, vz: 200 + Math.random() * 260, life: 0.7 + Math.random() * 0.5, max: 1.2, c: Math.random() < 0.4 ? color : '#6b6f7a', sz: 3 + Math.random() * 4, grav: true, rot: Math.random() * 6 });
    }
  }
  function onEvent(e) {
    const me = e.pid === myId;
    switch (e.k) {
      case 'swing': SFX.swing(e.a); break;
      case 'kill': debris(e.x, e.y, e.c, e.ty === 'boss' ? 60 : e.ty === 'brute' ? 20 : 12); sparks(e.x, e.y, 40, e.c, 14, 260); SFX.kill(); if (me) pops.push({ x: e.x, y: e.y, z: 80, text: e.ty === 'boss' ? '+2000' : e.ty === 'brute' ? '+250' : '+100', c: e.c, life: 0.9 }); if (e.ty === 'boss') shake = 1.2; break;
      case 'hit': sparks(e.x, e.y, e.z, e.c, 8); SFX.clang(); break;
      case 'deflect': sparks(e.x, e.y, e.z, e.c, 12, 260); rings.push({ x: e.x, y: e.y, z: e.z, r: 4, max: 30, c: e.c, life: 0.2, ml: 0.2, flat: false }); SFX.deflect(); if (me) pops.push({ x: e.x, y: e.y, z: e.z + 30, text: e.aimed ? 'REFLECT!' : 'DEFLECT', c: e.c, life: 0.6 }); break;
      case 'clang': sparks(e.x, e.y, e.z, '#ffe08a', 10, 180); SFX.clang(); break;
      case 'shot': SFX.shot(); break;
      case 'hurt': if (me) shake = Math.max(shake, 0.25); SFX.hurt(); break;
      case 'down': SFX.down(); break;
      case 'revive': rings.push({ x: e.x, y: e.y, z: 0, r: 10, max: 70, c: '#9dffb0', life: 0.5, ml: 0.5, flat: true }); SFX.revive(); break;
      case 'jump': if (me) SFX.jump(); break;
      case 'special': {
        SFX.special();
        const c = HEROES[(roster.get(e.pid) || {}).hero || 0].color;
        if (e.sp === 'pulse') { rings.push({ x: e.x, y: e.y, z: 40, r: 10, max: 210, c, life: 0.45, ml: 0.45, flat: true, thick: 8 }); shake = Math.max(shake, 0.35); }
        if (e.sp === 'dash') rings.push({ x: e.x, y: e.y, z: 40, r: 6, max: 50, c, life: 0.25, ml: 0.25 });
        break;
      }
      case 'storm': {
        const c = HEROES[(roster.get(e.pid) || {}).hero || 0].color;
        for (const [tx, ty] of e.tg) { bolts2.push({ x0: e.x, y0: e.y, x1: tx, y1: ty, c, life: 0.35 }); sparks(tx, ty, 40, c, 10); }
        shake = Math.max(shake, 0.3);
        break;
      }
      case 'quake': rings.push({ x: e.x, y: e.y, z: 0, r: 10, max: e.small ? 90 : 230, c: '#ffcf8a', life: 0.5, ml: 0.5, flat: true, thick: 10 }); shake = Math.max(shake, e.small ? 0.4 : 0.6); SFX.quake(); for (let i = 0; i < 18; i++) debris(e.x + (Math.random() - 0.5) * 200, e.y + (Math.random() - 0.5) * 60, '#8a6a4a', 1); break;
      case 'rush': SFX.rush(); shake = Math.max(shake, 0.3); break;
      case 'banner': banners.push({ text: e.text, big: !!e.big, life: e.big ? 2.6 : 1.8, ml: e.big ? 2.6 : 1.8 }); SFX.banner(); break;
      case 'go': break;
    }
  }

  // ---------- interpolation ----------
  function lerpList(a, b, t) {
    if (!a) return b;
    const map = new Map(a.map((o) => [o.i, o]));
    return b.map((o) => {
      const p = map.get(o.i);
      if (!p) return o;
      let r = o.r;
      if (r !== undefined && p.r !== undefined) { let d = (o.r - p.r) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; r = p.r + d * t; }
      return { ...o, x: p.x + (o.x - p.x) * t, y: p.y + (o.y - p.y) * t, z: p.z + (o.z - p.z) * t, r };
    });
  }
  function sample(now) {
    if (!snaps.length) return null;
    const rt = now - INTERP_MS;
    let i = snaps.length - 1;
    while (i > 0 && snaps[i - 1].time > rt) i--;
    const b = snaps[i], a = snaps[i - 1];
    if (!a || b.time <= rt) return b;
    const t = Math.max(0, Math.min(1, (rt - a.time) / (b.time - a.time)));
    return { ...b, cam: a.cam + (b.cam - a.cam) * t, p: lerpList(a.p, b.p, t), e: lerpList(a.e, b.e, t), b: lerpList(a.b, b.b, t) };
  }

  // ---------- drawing helpers ----------
  const sx = (x, cam) => x - cam;
  const sy = (y, z = 0) => GROUND_Y + y - z;
  function glowLine(c, x0, y0, x1, y1, w, color) {
    c.lineCap = 'round';
    c.strokeStyle = color; c.globalAlpha *= 0.25; c.lineWidth = w * 3; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    c.globalAlpha *= 2.4; c.lineWidth = w * 1.6; c.stroke();
    c.globalAlpha /= 0.6; c.strokeStyle = '#ffffff'; c.lineWidth = w * 0.6; c.stroke();
  }
  function shadow(x, y, w) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(x, y, w, w * 0.32, 0, 0, Math.PI * 2); ctx.fill();
  }

  // blade angle in local space (facing right), negative = up
  function bladeAngle(p) {
    // a parry swats the blade out toward the shot, then it settles back to guard
    if (p.s === 'block') return p.pr ? -1.45 + Math.min(1, p.pr / 0.3) * 1.0 : -1.45;
    if (p.s === 'attack') {
      const t = Math.min(1, p.at * 1.25), ease = 1 - Math.pow(1 - t, 3);
      const arcs = { 1: [-2.3, 0.7], 2: [0.8, -2.1], 3: [-2.9, 1.3], 4: [-1.4, 2.0] };
      const [a0, a1] = arcs[p.a] || arcs[1];
      return a0 + (a1 - a0) * ease;
    }
    if (p.s === 'special') return -1.57;
    if (p.s === 'hurt') return -0.3;
    if (p.s === 'run') return -0.9;
    return -1.15;
  }

  // draws a hero with feet at (0,0) on context c
  function drawHeroBody(c, heroIdx, p, now, isMe) {
    const h = HEROES[heroIdx] || HEROES[0];
    c.save();
    c.scale(p.f || 1, 1);
    if (p.s === 'down') {
      c.rotate(-Math.PI / 2 * 0.95); c.translate(-6, 0);
    }
    const run = p.s === 'run' ? Math.sin(now * 0.016) : 0;
    const bob = p.s === 'run' ? Math.abs(run) * 2 : Math.sin(now * 0.004) * 1;
    c.translate(0, -bob);
    const lean = p.s === 'attack' ? 0.13 * Math.sin(p.at * Math.PI) : p.s === 'block' ? -0.08 : run * 0.035;
    c.rotate(lean);
    c.scale(1 + Math.abs(run) * 0.025, 1 - Math.abs(run) * 0.025);
    figure(c, heroIdx, 80);
    const ang = bladeAngle(p);
    const hx = [26,25,25,29][heroIdx] || 25, hy = -51;
    const len = p.a === 3 && p.s === 'attack' ? 62 : 54;
    // swing trail
    if (p.s === 'attack' && p.at < 0.9) {
      const arcs = { 1: -2.3, 2: 0.8, 3: -2.9, 4: -1.4 };
      const a0 = arcs[p.a] || -2.3;
      c.fillStyle = h.color; c.globalAlpha = 0.22 * (1 - p.at);
      c.beginPath(); c.moveTo(hx, hy); c.arc(hx, hy, len + 6, Math.min(a0, ang), Math.max(a0, ang)); c.closePath(); c.fill();
      c.globalAlpha = 1;
    }
    c.strokeStyle = '#9aa0ad'; c.lineWidth = 4; c.beginPath(); c.moveTo(hx - Math.cos(ang) * 8, hy - Math.sin(ang) * 8); c.lineTo(hx, hy); c.stroke();
    glowLine(c, hx, hy, hx + Math.cos(ang) * len, hy + Math.sin(ang) * len, 3.2, h.color);
    if (p.s === 'block') { c.globalAlpha = 0.18 + 0.08 * Math.sin(now * 0.03); c.fillStyle = h.color; c.beginPath(); c.ellipse(24, -45, 8, 34, 0, 0, Math.PI * 2); c.fill(); c.globalAlpha = 1; }
    c.restore();
  }

  function drawPlayer(p, cam, now) {
    const info = roster.get(p.i) || { hero: 0, name: '?' };
    const h = HEROES[info.hero];
    const x = sx(p.x, cam), gy = sy(p.y);
    if (p.s === 'dead') return;
    shadow(x, gy, 18 - Math.min(10, p.z / 12));
    ctx.save();
    ctx.translate(x, gy - p.z);
    if (p.inv && p.s !== 'down' && Math.floor(now / 80) % 2) ctx.globalAlpha = 0.45;
    if (p.s === 'special' && h) { ctx.shadowColor = h.color; ctx.shadowBlur = 24; }
    drawHeroBody(ctx, info.hero, p, now + p.i * 300, p.i === myId);
    ctx.restore();
    // name tag
    ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(info.name, x + 1, gy - p.z - 87);
    ctx.fillStyle = h.color; ctx.fillText(info.name, x, gy - p.z - 88);
    if (p.i === myId) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(x - 5, gy - p.z - 104); ctx.lineTo(x + 5, gy - p.z - 104); ctx.lineTo(x, gy - p.z - 98); ctx.fill(); }
    if (p.s === 'down') {
      ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(x, gy - 45, 20, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#9dffb0'; ctx.beginPath(); ctx.arc(x, gy - 45, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p.rv); ctx.stroke();
      ctx.fillStyle = '#ff8080'; ctx.font = 'bold 13px system-ui'; ctx.fillText(p.dt, x, gy - 40);
      ctx.fillStyle = '#fff'; ctx.font = '11px system-ui'; ctx.fillText('REVIVE ME', x, gy - 72);
    }
  }

  function drawEnemy(e, cam, now) {
    const x = sx(e.x, cam), gy = sy(e.y), f = e.f || 1;
    const flash = e.fl;
    if (e.ty === 'boss') return drawBoss(e, x, gy, now);
    shadow(x, gy, e.ty === 'brute' ? 26 : 17);
    ctx.save(); ctx.translate(x, gy - e.z);
    const step = e.s === 'move' ? Math.sin(now * 0.014 + e.i) : 0;
    const tele = e.s === 'windup' || e.s === 'aim';
    const heavy = e.ty === 'brute';
    ctx.save();
    ctx.scale(f, 1);
    ctx.translate(0, -Math.abs(step) * 2);
    ctx.rotate(e.s === 'windup' ? -0.15 : e.s === 'swing' ? 0.2 : step * 0.035);
    if (flash) ctx.filter = 'brightness(2.8)';
    figure(ctx, heavy ? 6 : e.ty === 'gunner' ? 5 : 4, heavy ? 89 : 72);
    ctx.restore();
    if (heavy && e.sh) {
      ctx.fillStyle = 'rgba(87,184,255,0.36)';
      ctx.strokeStyle = '#a2eaff';
      ctx.beginPath(); ctx.ellipse(f * 30, -47, 7, 31, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    if (tele) { ctx.fillStyle = '#ff4040'; ctx.font = 'bold 18px system-ui'; ctx.textAlign = 'center'; ctx.fillText('!', 0, (e.ty === 'brute' ? -94 : -78)); }
    ctx.restore();
    if (e.ty === 'gunner' && e.s === 'aim') {
      ctx.strokeStyle = 'rgba(255,60,60,' + (0.25 + 0.5 * Math.min(1, e.t / 0.55)) + ')'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x + f * 24, gy - 42); ctx.lineTo(f > 0 ? W + 20 : -20, gy - 42); ctx.stroke();
    }
  }

  function drawBoss(e, x, gy, now) {
    shadow(x, gy, 60);
    ctx.save(); ctx.translate(x, gy);
    const f = e.f || -1, fl = e.fl;
    const shakeX = e.s === 'charge' ? Math.sin(now * 0.08) * 3 : 0;
    ctx.translate(shakeX, 0);
    if (e.s === 'stunned') { ctx.rotate(Math.sin(now * 0.02) * 0.06); }
    ctx.save();
    ctx.scale(f, 1);
    if (fl) ctx.filter = 'brightness(2.8)';
    figure(ctx, 7, 152);
    ctx.restore();
    if (e.s === 'stunned') { ctx.fillStyle = '#ffe066'; ctx.font = 'bold 16px system-ui'; ctx.textAlign = 'center'; ctx.fillText('STUNNED', 0, -162); }
    ctx.restore();
    if (e.s === 'charge') {
      ctx.fillStyle = 'rgba(255,40,40,' + (0.12 + 0.12 * Math.sin(now * 0.03)) + ')';
      ctx.fillRect(0, gy - 30, x, 30);
    }
  }

  function drawBolt(b, cam) {
    const x = sx(b.x, cam), y = sy(b.y, b.z);
    const c = b.o === 'e' ? '#ff4545' : b.c || '#ffffff';
    const dx = Math.cos(b.a) * 13, dy = Math.sin(b.a) * 13 * 0.6;
    ctx.save(); glowLine(ctx, x - dx, y - dy, x + dx, y + dy, 2.6, c); ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x - 8, sy(b.y) - 1, 16, 2);
  }

  // ---------- background ----------
  function hash(n) { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); }
  function drawBackground(cam, now, s) {
    const edge = GROUND_Y - 16;
    ctx.fillStyle = '#87bfc7'; ctx.fillRect(0, 0, W, edge);
    if (panorama.naturalWidth) {
      const crop = 1560;
      const progress = Math.max(0, Math.min(1, cam / (3 * W)));
      ctx.drawImage(panorama, (panorama.width - crop) * progress, 56, crop, 650, 0, -28, W, edge + 28);
    }
    // The near parapet travels faster than the city across the river.
    const rail = cam * 0.88;
    ctx.fillStyle = '#b4a486'; ctx.fillRect(0, edge-23,W,4);
    ctx.fillStyle = '#f2deb6'; ctx.fillRect(0, edge-25,W,2);
    for (let i=Math.floor(rail/42); i<=Math.ceil((rail+W)/42); i++) {
      const x=i*42-rail;
      ctx.fillStyle='#b6a990'; ctx.fillRect(x,edge-20,6,20);
      ctx.fillStyle='#e7d4b0'; ctx.fillRect(x,edge-20,3,20);
      if (i%6 === 0) {
        ctx.fillStyle='#8d806c'; ctx.fillRect(x-5,edge-36,15,36);
        ctx.fillStyle='#dec8a4'; ctx.fillRect(x-5,edge-36,10,36);
        ctx.fillStyle='#eee0c5'; ctx.fillRect(x-8,edge-39,21,4);
        const district=Math.floor(i*42/(W*0.88));
        if (district === 1 || district >= 3) {
          ctx.fillStyle=district===1?'#245c53':'#84453d';
          ctx.beginPath(); ctx.moveTo(x-9,edge-66); ctx.lineTo(x+9,edge-66);
          ctx.lineTo(x+9,edge-46); ctx.lineTo(x,edge-40); ctx.lineTo(x-9,edge-46); ctx.fill();
          ctx.fillStyle='#e5c57e'; ctx.fillRect(x-1,edge-63,2,13);
        }
      }
    }
    const stone = ctx.createLinearGradient(0,edge,0,H);
    stone.addColorStop(0,'#d4c7ad'); stone.addColorStop(0.58,'#b4a996'); stone.addColorStop(1,'#8e887b');
    ctx.fillStyle=stone; ctx.fillRect(0,edge,W,H-edge);
    // Project staggered limestone courses toward the same vanishing point.
    const rows=[edge,edge+10,edge+25,edge+47,edge+79,edge+124,edge+184,H];
    for(let r=0;r<rows.length-1;r++) {
      const top=rows[r], bottom=rows[r+1];
      const near=0.68+(top-edge)/235, far=0.68+(bottom-edge)/235;
      const tile=122, offset=(cam+(r%2)*tile/2)%tile;
      if (limestone.naturalWidth) {
        const span = tile * near * 4;
        const phase = ((cam + r * 71) * near - W / 2) % span;
        ctx.save();
        ctx.globalAlpha = 0.6;
        for (let x = -phase - span; x < W; x += span) {
          ctx.drawImage(limestone, 0, (r * 59) % 390, 512, 120, x, top, span + 1, bottom - top);
        }
        ctx.restore();
      }
      for(let i=-8;i<=8;i++) {
        const base=i*tile-offset, x=W/2+base*near, end=W/2+base*far;
        ctx.fillStyle='rgba(255,245,218,'+(0.035+hash(i+Math.floor(cam/tile)+r*13)*0.09)+')';
        ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x+tile*near,top);ctx.lineTo(end+tile*far,bottom);ctx.lineTo(end,bottom);ctx.fill();
        ctx.strokeStyle='rgba(66,63,52,.23)';ctx.lineWidth=1;
        ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(end,bottom);ctx.stroke();
      }
      ctx.fillStyle='rgba(66,63,52,.23)';ctx.fillRect(0,top,W,1);
    }
    ctx.fillStyle='#827452';ctx.fillRect(0,edge+6,W,2);
    // section gate (locked arena wall on the right)
    if (s && s.locked) {
      const gx = s.mc + W - cam;
      ctx.fillStyle = 'rgba(255,60,60,' + (0.25 + 0.1 * Math.sin(now * 0.008)) + ')';
      ctx.fillRect(gx - 8, GROUND_Y - 30, 8, H - GROUND_Y + 30);
    }
    if (s && !s.locked && s.st === 'play' && s.cam < s.mc - 2) {
      ctx.globalAlpha = 0.5 + 0.5 * Math.sin(now * 0.008);
      ctx.fillStyle = '#ffe066'; ctx.font = 'bold 40px system-ui'; ctx.textAlign = 'right';
      ctx.fillText('GO  ➜', W - 30, 90); ctx.globalAlpha = 1;
    }
  }

  // ---------- HUD ----------
  function drawHUD(s, now) {
    // player panels along the bottom
    const ps = s.p;
    const n = Math.max(ps.length, 1), pw = Math.min(230, (W - 20) / n - 8);
    ps.forEach((p, idx) => {
      const info = roster.get(p.i) || { hero: 0, name: '?' };
      const h = HEROES[info.hero];
      const x = 10 + idx * (pw + 8), y = H - 50;
      ctx.fillStyle = 'rgba(10,12,22,0.75)'; ctx.fillRect(x, y, pw, 42);
      ctx.fillStyle = h.color; ctx.fillRect(x, y, 3, 42);
      if (p.i === myId) { ctx.strokeStyle = h.color; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, pw - 1, 41); }
      ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'left'; ctx.fillStyle = '#fff';
      ctx.fillText(info.name, x + 9, y + 14);
      ctx.textAlign = 'right'; ctx.fillStyle = '#aab'; ctx.font = '11px system-ui';
      ctx.fillText(`${p.k} KO · ${p.sc}`, x + pw - 6, y + 14);
      // hp
      ctx.fillStyle = '#331a1e'; ctx.fillRect(x + 9, y + 20, pw - 16, 7);
      ctx.fillStyle = p.h > 30 ? '#4ee07a' : '#ff5a5a'; ctx.fillRect(x + 9, y + 20, (pw - 16) * p.h / 100, 7);
      // energy
      ctx.fillStyle = '#1a1f33'; ctx.fillRect(x + 9, y + 31, pw - 16, 5);
      ctx.fillStyle = p.e >= 50 ? h.color : '#5d6a94'; ctx.fillRect(x + 9, y + 31, (pw - 16) * p.e / 100, 5);
      ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.fillRect(x + 9 + (pw - 16) / 2, y + 30, 1, 7);
      if (p.s === 'down' || p.s === 'dead') {
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(x, y, pw, 42);
        ctx.fillStyle = '#ff8080'; ctx.textAlign = 'center'; ctx.font = 'bold 12px system-ui';
        ctx.fillText(p.s === 'down' ? `DOWN · ${p.dt}s` : 'OUT · back next wave', x + pw / 2, y + 26);
      }
    });
    // top info
    const me = ps.find((p) => p.i === myId);
    drawObjective(s, me);
    drawMinimap(s, me);
    if (me && me.e >= 50 && me.s !== 'down') {
      ctx.fillStyle = HEROES[(roster.get(myId) || {}).hero || 0].color;
      ctx.globalAlpha = 0.6 + 0.4 * Math.sin(now * 0.01);
      ctx.fillText('SPECIAL READY [L]', 12, 94); ctx.globalAlpha = 1;
    }
    // boss bar
    const boss = s.e.find((e) => e.ty === 'boss');
    if (boss) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(W / 2 - 200, 30, 400, 16);
      ctx.fillStyle = '#e04050'; ctx.fillRect(W / 2 - 198, 32, 396 * Math.max(0, boss.h) / boss.m, 12);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center';
      ctx.fillText('WARDEN MK-IV', W / 2, 26);
    }
    // banners
    let by = 150;
    for (const b of banners) {
      const a = Math.min(1, b.life / 0.4, (b.ml - b.life) / 0.2 + 0.2);
      ctx.globalAlpha = Math.max(0, a);
      ctx.textAlign = 'center';
      ctx.font = b.big ? 'bold 46px system-ui' : 'bold 22px system-ui';
      ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(b.text, W / 2 + 2, by + 2);
      ctx.fillStyle = b.big ? '#ffe9a8' : '#fff'; ctx.fillText(b.text, W / 2, by);
      by += b.big ? 54 : 30;
    }
    ctx.globalAlpha = 1;
    if (me && me.s === 'dead' && s.st === 'play') { ctx.textAlign = 'center'; ctx.font = 'bold 18px system-ui'; ctx.fillStyle = '#ffb0b0'; ctx.fillText('You are out. You come back when your team clears a wave (watching a teammate).', W / 2, H - 70); }
    else if (me && me.s === 'down') { ctx.textAlign = 'center'; ctx.font = 'bold 18px system-ui'; ctx.fillStyle = '#ffb0b0'; ctx.fillText(`You're down! A teammate standing next to you revives you (${me.dt}s)`, W / 2, H - 70); }
    if (inGame && !document.pointerLockElement && s.st === 'play') {
      ctx.fillStyle = 'rgba(8,14,14,0.72)'; ctx.fillRect(W / 2 - 250, H / 2 + 40, 500, 56);
      ctx.textAlign = 'center'; ctx.fillStyle = '#ffe9a8'; ctx.font = 'bold 16px system-ui';
      ctx.fillText('Click the game to control the camera with your mouse', W / 2, H / 2 + 63);
      ctx.fillStyle = '#ddd'; ctx.font = '12px system-ui';
      ctx.fillText('WASD move · Left click slash · Hold right click block · Space jump · L special · Esc frees the mouse', W / 2, H / 2 + 84);
    }
    if (s.st === 'gameover') overlay('MISSION FAILED', 'Everyone is down. Regrouping at the plaza…', '#ff7070');
    if (s.st === 'victory') overlay('VICTORY!', scoreLine(s), '#ffe066');
    if (disconnected) overlay('DISCONNECTED', 'Lost connection to the server. Refresh to rejoin.', '#ff7070');
  }
  const ZONE_COL = ['#e2bd76', '#ff5a4a', '#7fe08e'];
  function drawObjective(s, me) {
    if (!gameMap) return;
    const regular = gameMap.zones.filter((z) => !z.boss);
    const done = regular.filter((z) => s.zs[z.id] === 2).length;
    let line = s.gate ? 'The palace gate is open: head north and defeat the Warden' : `Explore and clear the areas: ${done}/${regular.length}`;
    // tell the player what's going on in the area they are standing in
    let here = null;
    if (me) for (const z of gameMap.zones) if (Math.hypot(me.x - z.x, me.y - z.y) < z.r * 1.3) here = z;
    ctx.textAlign = 'left'; ctx.font = 'bold 14px system-ui';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(10,20,20,0.8)';
    ctx.strokeText(`Stage ${s.loop + 1} · ${line}`, 12, 54); ctx.fillStyle = '#fff6dd'; ctx.fillText(`Stage ${s.loop + 1} · ${line}`, 12, 54);
    if (here) {
      const st = s.zs[here.id], t = st === 2 ? `${here.name}: cleared` : st === 1 ? `${here.name}: wave ${s.zw[here.id]}` : here.name;
      ctx.font = 'bold 13px system-ui'; ctx.strokeText(t, 12, 74); ctx.fillStyle = ZONE_COL[st]; ctx.fillText(t, 12, 74);
    }
  }
  function drawMinimap(s, me) {
    if (!gameMap) return;
    const mw = 190, k = mw / gameMap.w, mh = gameMap.h * k, ox = W - mw - 12, oy = 40;
    ctx.save();
    ctx.fillStyle = 'rgba(12,22,22,0.7)'; ctx.fillRect(ox - 4, oy - 4, mw + 8, mh + 8);
    ctx.fillStyle = 'rgba(232,214,176,0.35)'; ctx.fillRect(ox, oy, mw, mh);
    for (const o of gameMap.obstacles) {
      if (o.id === 'gate') { ctx.fillStyle = s.gate ? 'rgba(127,224,142,0.9)' : 'rgba(150,118,74,1)'; }
      else ctx.fillStyle = o.kind === 'tree' || o.kind === 'hedge' ? 'rgba(60,100,70,0.9)' : 'rgba(90,80,64,0.9)';
      if (o.t === 'rect') ctx.fillRect(ox + o.x0 * k, oy + o.y0 * k, Math.max(1, (o.x1 - o.x0) * k), Math.max(1, (o.y1 - o.y0) * k));
      else { ctx.beginPath(); ctx.arc(ox + o.x * k, oy + o.y * k, Math.max(1, o.r * k), 0, 7); ctx.fill(); }
    }
    for (const z of gameMap.zones) {
      if (z.boss && !s.gate) continue;
      ctx.strokeStyle = ZONE_COL[s.zs[z.id] || 0]; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(ox + z.x * k, oy + z.y * k, z.r * k, 0, 7); ctx.stroke();
    }
    ctx.fillStyle = '#ff4a3a';
    for (const e of s.e) ctx.fillRect(ox + e.x * k - 1.5, oy + e.y * k - 1.5, e.ty === 'boss' ? 6 : 3, e.ty === 'boss' ? 6 : 3);
    for (const p of s.p) {
      if (p.s === 'dead') continue;
      ctx.fillStyle = HEROES[(roster.get(p.i) || {}).hero || 0].color;
      ctx.beginPath(); ctx.arc(ox + p.x * k, oy + p.y * k, p.i === myId ? 4 : 3, 0, 7); ctx.fill();
    }
    if (me) {
      // camera view cone
      const cx = ox + me.x * k, cy2 = oy + me.y * k;
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.beginPath(); ctx.moveTo(cx, cy2); ctx.arc(cx, cy2, 26, view.yaw - 0.5, view.yaw + 0.5); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  function scoreLine(s) {
    const best = [...s.p].sort((a, b) => b.sc - a.sc)[0];
    return best ? `MVP: ${(roster.get(best.i) || {}).name || '?'} with ${best.k} KOs · next stage starting…` : '';
  }
  function overlay(title, sub, color) {
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.font = 'bold 60px system-ui'; ctx.fillStyle = color; ctx.fillText(title, W / 2, H / 2 - 10);
    ctx.font = '18px system-ui'; ctx.fillStyle = '#ddd'; ctx.fillText(sub, W / 2, H / 2 + 26);
  }

  // ---------- main loop ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    soundsThisFrame = 0;
    if (connected && inGame) pollInput(now);
    if (!inGame && snaps.length) snaps.length = 0;
    const s = inGame ? sample(now) : null;
    shake = Math.max(0, shake - dt * 2);
    const cam = 0;
    ctx.save();
    if (shake > 0) ctx.translate((Math.random() - 0.5) * 14 * shake, (Math.random() - 0.5) * 10 * shake);
    ctx.clearRect(-20,-20,W+40,H+40);
    const arena = window.powerArena;
    if (s && arena) {
      arena.render(s, roster, myId, now, bladeAngle, view, gameMap);
      ctx.lineJoin = 'round';
      for (const p of s.p) {
        if (p.s === 'dead') continue;
        const tag = arena.project(p.x,p.y,p.z+(p.s==='down'?38:96));
        if (tag.behind) continue;
        const member=roster.get(p.i);
        ctx.textAlign='center';ctx.font='bold 12px system-ui';
        ctx.lineWidth=3;ctx.strokeStyle='#182122';
        const name=(p.i===myId?'▼ ':'')+(member?.name || '?');
        ctx.strokeText(name,tag.x,tag.y);ctx.fillStyle=HEROES[member?.hero || 0].color;ctx.fillText(name,tag.x,tag.y);
        if(p.s==='down') { ctx.strokeText('REVIVE '+Math.round(100*p.rv)+'% · '+p.dt+'s',tag.x,tag.y-15); ctx.fillText('REVIVE '+Math.round(100*p.rv)+'% · '+p.dt+'s',tag.x,tag.y-15); }
      }
      for (const e of s.e) {
        const cue = e.s==='aim'||e.s==='windup'||e.s==='charge'?'!':e.s==='stunned'?'STUNNED':'';
        if (!cue) continue;
        const tag=arena.project(e.x,e.y,e.z+(e.ty==='boss'?166:98));
        if (tag.behind) continue;
        ctx.font='bold 18px system-ui';ctx.textAlign='center';ctx.lineWidth=3;ctx.strokeStyle='#182122';ctx.strokeText(cue,tag.x,tag.y);ctx.fillStyle='#ffcf82';ctx.fillText(cue,tag.x,tag.y);
      }
      for (const r of rings) drawRing(r,cam);
      drawParticles(cam,dt);
    } else if (s) {
      ctx.fillStyle = '#142321'; ctx.fillRect(0, 0, W, H);
      ctx.textAlign = 'center'; ctx.fillStyle = '#ffe9a8'; ctx.font = 'bold 22px system-ui';
      ctx.fillText('This version of Power Battles needs 3D graphics (WebGL).', W / 2, H / 2 - 10);
      ctx.font = '15px system-ui'; ctx.fillStyle = '#ddd';
      ctx.fillText('Try Chrome, Edge or Firefox with hardware acceleration turned on.', W / 2, H / 2 + 20);
    }
    ctx.restore();
    if (s) drawHUD(s, now);
    tickFx(dt);
    requestAnimationFrame(frame);
  }
  function screenPoint(x,y,z,cam) {
    return window.powerArena?.project(x,y,z) || {x:sx(x,cam),y:sy(y,z)};
  }
  const OFF = { x: -9999, y: -9999 };
  const vis = (pt) => (pt.behind ? OFF : pt);
  function drawRing(r, cam) {
    const t = 1 - r.life / r.ml, rad = r.r + (r.max - r.r) * t;
    ctx.globalAlpha = Math.max(0, r.life / r.ml);
    ctx.strokeStyle = r.c; ctx.lineWidth = r.thick || 3;
    ctx.beginPath();
    if(window.powerArena) {
      for(let i=0;i<=48;i++) {
        const a=i*Math.PI/24, offset=rad*Math.sin(a);
        const point=screenPoint(r.x+rad*Math.cos(a),r.y+(r.flat?offset:0),(r.z||0)+(r.flat?0:offset),cam);
        if(point.behind) { ctx.stroke(); ctx.beginPath(); continue; }
        if(i===0) ctx.moveTo(point.x,point.y); else ctx.lineTo(point.x,point.y);
      }
    } else if (r.flat) ctx.ellipse(sx(r.x, cam), sy(r.y), rad, rad * 0.35, 0, 0, Math.PI * 2);
    else ctx.arc(sx(r.x, cam), sy(r.y, r.z), rad, 0, Math.PI * 2);
    ctx.stroke(); ctx.globalAlpha = 1;
  }
  function drawParticles(cam, dt) {
    for (const p of parts) {
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / 0.3));
      ctx.fillStyle = p.c;
      const {x,y} = vis(screenPoint(p.x,p.y,p.z,cam));
      if (p.grav) { ctx.save(); ctx.translate(x, y); ctx.rotate(p.rot); ctx.fillRect(-p.sz / 2, -p.sz / 2, p.sz, p.sz); ctx.restore(); }
      else ctx.fillRect(x - 1, y - 1, p.sz, p.sz);
    }
    ctx.globalAlpha = 1;
    for (const l of bolts2) {
      ctx.globalAlpha = l.life / 0.35;
      ctx.save();
      const {x:x0,y:y0}=screenPoint(l.x0,l.y0,70,cam), {x:x1,y:y1}=screenPoint(l.x1,l.y1,40,cam);
      ctx.beginPath(); ctx.moveTo(x0, y0);
      for (let i = 1; i < 8; i++) { const t = i / 8; ctx.lineTo(x0 + (x1 - x0) * t + (Math.random() - 0.5) * 24, y0 + (y1 - y0) * t + (Math.random() - 0.5) * 24); }
      ctx.lineTo(x1, y1);
      ctx.strokeStyle = l.c; ctx.lineWidth = 6; ctx.globalAlpha *= 0.4; ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.globalAlpha /= 0.4; ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    for (const p of pops) {
      ctx.globalAlpha = Math.min(1, p.life / 0.3);
      ctx.font = 'bold 14px system-ui'; ctx.textAlign = 'center'; ctx.fillStyle = p.c;
      const point=vis(screenPoint(p.x,p.y,p.z,cam));ctx.fillText(p.text,point.x,point.y);
    }
    ctx.globalAlpha = 1;
  }
  function tickFx(dt) {
    for (const p of parts) { p.life -= dt; p.x += p.vx * dt; p.y += (p.vy || 0) * dt; p.z += p.vz * dt; p.vx *= 0.96; if (p.vy) p.vy *= 0.96; p.vz -= (p.grav ? 900 : 500) * dt; if (p.z < 0) { p.z = 0; p.vz *= -0.3; p.vx *= 0.6; } if (p.rot !== undefined) p.rot += dt * 8; }
    for (const r of rings) r.life -= dt;
    for (const l of bolts2) l.life -= dt;
    for (const p of pops) { p.life -= dt; p.z += 40 * dt; }
    for (const b of banners) b.life -= dt;
    const prune = (arr) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i].life <= 0) arr.splice(i, 1); };
    prune(parts); prune(rings); prune(bolts2); prune(pops); prune(banners);
    while (banners.length > 4) banners.shift();
    if (parts.length > 600) parts.splice(0, parts.length - 600);
  }
  requestAnimationFrame(frame);
})();
