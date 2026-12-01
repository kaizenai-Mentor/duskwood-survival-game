// Duskwood — Survive the Night.
// A complete 2D survival game written for the make.fun best-survival-game bounty.
// Top-down canvas game: gather wood, stone and berries by day, build a campfire
// and a shelter, eat to keep hunger up, and survive the wolves that hunt at
// night. Survive all 3 days to win. No libraries, no network requests, all art
// is procedural Canvas 2D and all sound is synthesized WebAudio.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280;
const H = 720;
const WORLD_W = 2400;
const WORLD_H = 1600;
const DAY_LEN = 90; // seconds per full day/night cycle
const WIN_DAYS = 3;

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 7) >>> 0;
const shot = params.get('shot') || null;

// ---- deterministic random ----
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(seed);
function rr(min, max) { return min + rand() * (max - min); }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }
function lerp(a, b, t) { return a + (b - a) * t; }

// ---- audio (synthesized, no assets) ----
let audioCtx = null;
let muted = false;
function ac() {
  if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
function tone(freq, dur, type, vol, slideTo) {
  if (muted) return;
  const c = ac(); if (!c) return;
  const o = c.createOscillator(); const g = c.createGain();
  o.type = type || 'sine'; o.frequency.setValueAtTime(freq, c.currentTime);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, c.currentTime + dur);
  g.gain.setValueAtTime(vol || 0.12, c.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
  o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + dur);
}
function noiseBurst(dur, vol, low) {
  if (muted) return;
  const c = ac(); if (!c) return;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = low || 1200;
  const g = c.createGain(); g.gain.value = vol || 0.15;
  src.connect(f).connect(g).connect(c.destination); src.start();
}
const sfx = {
  pickup() { tone(660, 0.12, 'sine', 0.12, 990); },
  chop() { noiseBurst(0.09, 0.2, 900); tone(140, 0.08, 'triangle', 0.15); },
  eat() { tone(300, 0.08, 'square', 0.07); setTimeout(() => tone(380, 0.08, 'square', 0.07), 90); },
  build() { tone(220, 0.1, 'triangle', 0.14); setTimeout(() => tone(330, 0.12, 'triangle', 0.14), 110); setTimeout(() => tone(440, 0.16, 'triangle', 0.14), 230); },
  hurt() { tone(180, 0.25, 'sawtooth', 0.14, 90); },
  swing() { noiseBurst(0.12, 0.1, 2400); },
  wolfDie() { tone(320, 0.3, 'sawtooth', 0.1, 60); },
  howl() { tone(520, 0.9, 'sine', 0.08, 780); setTimeout(() => tone(700, 0.7, 'sine', 0.06, 500), 350); },
  win() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.25, 'triangle', 0.14), i * 140)); },
  lose() { [400, 340, 280, 200].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'triangle', 0.12), i * 160)); },
};

// ---- input ----
const keys = {};
let mouse = { x: 0, y: 0, clicked: false };
addEventListener('keydown', (e) => {
  keys[e.key.toLowerCase()] = true;
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(e.key.toLowerCase())) e.preventDefault();
  if (e.key.toLowerCase() === 'm') muted = !muted;
  if (e.key === 'Enter' && state.phase === 'title') startGame();
  if (e.key.toLowerCase() === 'r' && (state.phase === 'over' || state.phase === 'win')) resetWorld();
  if (e.key.toLowerCase() === 'p' && state.phase === 'play') state.phase = 'pause';
  else if (e.key.toLowerCase() === 'p' && state.phase === 'pause') state.phase = 'play';
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('click', (e) => {
  const r = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - r.left) * (W / r.width);
  mouse.y = (e.clientY - r.top) * (H / r.height);
  mouse.clicked = true;
});

// ---- world ----
function makeNode(kind) {
  return {
    kind, x: rr(80, WORLD_W - 80), y: rr(80, WORLD_H - 80),
    amount: kind === 'tree' ? 3 : kind === 'log' ? 3 : kind === 'bush' ? 3 : 2,
    max: kind === 'tree' ? 3 : kind === 'log' ? 3 : kind === 'bush' ? 3 : 2,
    r: kind === 'tree' ? 26 : kind === 'rock' ? 24 : 20,
    respawn: 0, sway: rr(0, Math.PI * 2),
  };
}
function makeWorld() {
  const nodes = [];
  for (let i = 0; i < 46; i++) nodes.push(makeNode('tree'));
  for (let i = 0; i < 16; i++) nodes.push(makeNode('bush'));
  for (let i = 0; i < 14; i++) nodes.push(makeNode('rock'));
  for (let i = 0; i < 10; i++) nodes.push(makeNode('log'));
  // A pond, purely decorative, top-left area.
  const pond = { x: rr(300, 700), y: rr(250, 500), rx: 150, ry: 95 };
  // Keep nodes out of the pond.
  for (const n of nodes) {
    if (Math.abs(n.x - pond.x) < pond.rx + 40 && Math.abs(n.y - pond.y) < pond.ry + 40) {
      n.x = clamp(n.x + 320, 80, WORLD_W - 80); n.y = clamp(n.y + 260, 80, WORLD_H - 80);
    }
  }
  return { nodes, pond };
}

let world = makeWorld();
let state = null;

function freshState() {
  return {
    phase: 'title', // title | play | pause | over | win
    day: 1,
    cycleT: 18, // seconds into the current day; 0-55 day, 55-65 dusk, 65-90 night
    health: 100,
    hunger: 100,
    inv: { wood: 0, stone: 0, berries: 0 },
    built: { campfire: null, shelter: null }, // {x,y} each
    player: { x: WORLD_W / 2, y: WORLD_H / 2, vx: 0, vy: 0, dir: 1, swing: 0, swingCd: 0, gather: 0, gatherTarget: null, hurtCd: 0 },
    wolves: [],
    wolvesSpawnedToday: 0,
    msg: '',
    msgT: 0,
    cam: { x: 0, y: 0 },
    time: 0,
    birdT: 4,
    cricketT: 2,
    fireT: 0,
  };
}
state = freshState();

function startGame() { state.phase = 'play'; ac(); toast('Gather wood, stone and berries — build a campfire before night!'); }
function resetWorld() {
  world = makeWorld();
  state = freshState();
  state.phase = 'play';
  applyShot();
}
function toast(m) { state.msg = m; state.msgT = 3.2; }
function daylight() {
  const f = state.cycleT / DAY_LEN;
  if (f < 0.6) return 1;
  if (f < 0.72) return lerp(1, 0.12, (f - 0.6) / 0.12);
  if (f < 0.94) return 0.12;
  return lerp(0.12, 1, (f - 0.94) / 0.06);
}
function isNight() { return daylight() < 0.5; }
function timeLabel() {
  const f = state.cycleT / DAY_LEN;
  if (f < 0.6) return 'Day';
  if (f < 0.72) return 'Dusk';
  if (f < 0.94) return 'Night';
  return 'Dawn';
}

// ---- shot scenes (deterministic setups for the screenshots) ----
function applyShot() {
  if (!shot) return;
  const p = state.player;
  if (shot === 'start') { state.phase = 'title'; state.cycleT = 20; return; }
  state.phase = 'play';
  if (shot === 'day') {
    state.cycleT = 22; state.inv = { wood: 4, stone: 2, berries: 3 };
    p.x = WORLD_W / 2; p.y = WORLD_H / 2;
    const t = world.nodes.find((n) => n.kind === 'tree' && n.amount > 0);
    if (t) { t.x = p.x + 90; t.y = p.y - 40; }
    const b = world.nodes.find((n) => n.kind === 'bush' && n.amount > 0);
    if (b) { b.x = p.x - 130; b.y = p.y + 90; }
  } else if (shot === 'night') {
    state.cycleT = 74; state.inv = { wood: 6, stone: 4, berries: 2 };
    state.health = 78; state.hunger = 64;
    state.built.campfire = { x: p.x + 110, y: p.y + 60 };
    state.wolves.push({ x: p.x + 260, y: p.y - 90, hp: 3, cd: 0, flash: 0, howled: true });
    state.wolves.push({ x: p.x - 300, y: p.y + 140, hp: 3, cd: 0, flash: 0, howled: true });
  } else if (shot === 'build') {
    state.cycleT = 30; state.inv = { wood: 8, stone: 5, berries: 6 };
    state.built.campfire = { x: p.x + 120, y: p.y + 70 };
    state.built.shelter = { x: p.x - 150, y: p.y - 80 };
    const t = world.nodes.find((n) => n.kind === 'tree' && n.amount > 0);
    if (t) { t.x = p.x + 200; t.y = p.y - 120; }
  }
  // Keep the player in open ground for the shot: push any node crowding them out.
  for (const n of world.nodes) {
    const d = dist(p.x, p.y, n.x, n.y);
    if (d < 150 && d > 0.01) {
      n.x = p.x + ((n.x - p.x) / d) * 175;
      n.y = p.y + ((n.y - p.y) / d) * 175;
    }
  }
}
applyShot();

// ---- gameplay ----
function nearestNode(maxD) {
  const p = state.player;
  let best = null; let bd = maxD;
  for (const n of world.nodes) {
    if (n.amount <= 0) continue;
    const d = dist(p.x, p.y, n.x, n.y);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}
function tryGather(dt) {
  const p = state.player;
  const target = nearestNode(78);
  if (!target) { p.gather = 0; p.gatherTarget = null; return; }
  const want = keys['e'] || mouse.clicked;
  if (want) {
    p.gatherTarget = target;
    p.gather += dt;
    if (p.gather >= 0.55) {
      p.gather = 0;
      target.amount -= 1;
      if (target.amount <= 0) target.respawn = 45;
      if (target.kind === 'tree' || target.kind === 'log') { state.inv.wood += target.kind === 'log' ? 3 : 2; toast(target.kind === 'log' ? '+3 wood' : '+2 wood'); }
      if (target.kind === 'bush') { state.inv.berries += 2; toast('+2 berries'); }
      if (target.kind === 'rock') { state.inv.stone += 2; toast('+2 stone'); }
      sfx.chop(); sfx.pickup();
    }
  } else { p.gather = 0; p.gatherTarget = null; }
}
function tryBuild() {
  if (!keys['b']) return;
  keys['b'] = false;
  const p = state.player;
  if (!state.built.campfire) {
    if (state.inv.wood >= 3 && state.inv.stone >= 2) {
      state.inv.wood -= 3; state.inv.stone -= 2;
      state.built.campfire = { x: p.x + 70, y: p.y + 40 };
      toast('Campfire built — wolves keep their distance from the flames');
      sfx.build();
    } else toast('Campfire needs 3 wood + 2 stone');
  } else if (!state.built.shelter) {
    if (state.inv.wood >= 6) {
      state.inv.wood -= 6;
      state.built.shelter = { x: p.x - 90, y: p.y - 60 };
      toast('Shelter built — rest near it at night to recover health');
      sfx.build();
    } else toast('Shelter needs 6 wood');
  } else toast('Everything is built — survive the night!');
}
function spawnWolves() {
  const count = 1 + state.day; // 2 on day 1, up to 4 on day 3
  for (let i = 0; i < count; i++) {
    const a = rr(0, Math.PI * 2);
    const p = state.player;
    state.wolves.push({ x: p.x + Math.cos(a) * rr(500, 700), y: p.y + Math.sin(a) * rr(400, 600), hp: 3, cd: 0, flash: 0, howled: false });
  }
  sfx.howl();
  toast('Wolves are hunting tonight — stay near your campfire!');
}
function update(dt) {
  const p = state.player;
  state.time += dt;
  if (state.msgT > 0) state.msgT -= dt;
  state.cycleT += dt;
  if (state.cycleT >= DAY_LEN) {
    state.cycleT -= DAY_LEN;
    if (isNight()) { /* night just ended at wrap */ }
    state.day += 1;
    state.wolvesSpawnedToday = 0;
    if (state.day > WIN_DAYS) { state.phase = 'win'; sfx.win(); return; }
  }
  const wasNight = isNight();
  // Nightfall: spawn wolves once.
  if (isNight() && state.wolvesSpawnedToday < 1) {
    state.wolvesSpawnedToday = 1;
    spawnWolves();
  }
  // Dawn: wolves flee.
  if (!isNight() && state.wolves.length > 0 && state.cycleT < 10) state.wolves = [];

  // Movement
  let mx = (keys['d'] || keys['arrowright'] ? 1 : 0) - (keys['a'] || keys['arrowleft'] ? 1 : 0);
  let my = (keys['s'] || keys['arrowdown'] ? 1 : 0) - (keys['w'] || keys['arrowup'] ? 1 : 0);
  if (mx || my) {
    const len = Math.hypot(mx, my); mx /= len; my /= len;
    p.dir = mx !== 0 ? Math.sign(mx) : p.dir;
    p.x += mx * 230 * dt; p.y += my * 230 * dt;
  }
  p.x = clamp(p.x, 40, WORLD_W - 40); p.y = clamp(p.y, 40, WORLD_H - 40);
  // Collide with solid nodes (trees, rocks).
  for (const n of world.nodes) {
    if ((n.kind === 'tree' || n.kind === 'rock') && n.amount > 0) {
      const d = dist(p.x, p.y, n.x, n.y);
      const min = n.r + 16;
      if (d < min && d > 0.01) { p.x += ((p.x - n.x) / d) * (min - d); p.y += ((p.y - n.y) / d) * (min - d); }
    }
  }
  // Node respawn.
  for (const n of world.nodes) {
    if (n.amount <= 0) { n.respawn -= dt; if (n.respawn <= 0) n.amount = n.max; }
  }
  // Gather / build / eat / swing.
  tryGather(dt);
  tryBuild();
  if (keys['f']) {
    keys['f'] = false;
    if (state.inv.berries > 0) {
      state.inv.berries -= 1;
      state.hunger = clamp(state.hunger + 30, 0, 100);
      state.health = clamp(state.health + 4, 0, 100);
      toast('Ate berries (+30 hunger)');
      sfx.eat();
    } else toast('No berries — gather from bushes');
  }
  if (p.swingCd > 0) p.swingCd -= dt;
  if (p.swing > 0) p.swing -= dt;
  if ((keys[' '] || mouse.clicked) && p.swingCd <= 0) {
    p.swing = 0.22; p.swingCd = 0.45; sfx.swing();
    // Hit wolves in front.
    for (const w of state.wolves) {
      const d = dist(p.x, p.y, w.x, w.y);
      const facing = Math.sign(w.x - p.x) === p.dir || Math.abs(w.x - p.x) < 30;
      if (d < 85 && facing) { w.hp -= 1; w.flash = 0.15; if (w.hp <= 0) sfx.wolfDie(); }
    }
  }
  mouse.clicked = false;

  // Wolves.
  const fire = state.built.campfire;
  for (const w of state.wolves) {
    if (w.flash > 0) w.flash -= dt;
    if (w.cd > 0) w.cd -= dt;
    const d = dist(w.x, w.y, p.x, p.y);
    const fireD = fire ? dist(w.x, w.y, fire.x, fire.y) : 9999;
    let tx = p.x; let ty = p.y;
    if (fireD < 170) { // circle the fire, don't charge through it
      const a = Math.atan2(w.y - fire.y, w.x - fire.x) + dt * 0.7;
      tx = fire.x + Math.cos(a) * 190; ty = fire.y + Math.sin(a) * 190;
    }
    const dd = dist(w.x, w.y, tx, ty);
    if (dd > 1) {
      const sp = fireD < 170 ? 120 : 165;
      w.x += ((tx - w.x) / dd) * sp * dt;
      w.y += ((ty - w.y) / dd) * sp * dt;
    }
    if (d < 34 && w.cd <= 0) {
      w.cd = 1.1;
      state.health -= 8;
      p.hurtCd = 0.4;
      toast('A wolf bit you! (-8 health)');
      sfx.hurt();
    }
  }
  state.wolves = state.wolves.filter((w) => w.hp > 0);
  if (p.hurtCd > 0) p.hurtCd -= dt;

  // Hunger / health.
  state.hunger = clamp(state.hunger - 0.65 * dt, 0, 100);
  if (state.hunger <= 0) state.health -= 2 * dt;
  else if (state.hunger > 60 && !isNight()) state.health = clamp(state.health + 1.5 * dt, 0, 100);
  // Shelter rest.
  const sh = state.built.shelter;
  if (sh && isNight() && dist(p.x, p.y, sh.x, sh.y) < 120) state.health = clamp(state.health + 2 * dt, 0, 100);
  if (state.health <= 0) { state.health = 0; state.phase = 'over'; sfx.lose(); }

  // Ambient sound.
  if (!muted) {
    if (!isNight()) {
      state.birdT -= dt;
      if (state.birdT <= 0) { state.birdT = rr(3, 8); tone(rr(1800, 2600), 0.12, 'sine', 0.03, rr(2400, 3200)); }
    } else {
      state.cricketT -= dt;
      if (state.cricketT <= 0) { state.cricketT = 0.4; tone(4200, 0.05, 'sine', 0.015); }
    }
  }
  state.fireT += dt;

  // Camera follows the player.
  state.cam.x = clamp(p.x - W / 2, 0, WORLD_W - W);
  state.cam.y = clamp(p.y - H / 2, 0, WORLD_H - H);
}

// ---- rendering ----
function drawTree(x, y, s, t) {
  ctx.fillStyle = '#6b4a2a';
  ctx.fillRect(x - 5, y - 6, 10, 18);
  const sway = Math.sin(t * 0.8 + s) * 2;
  ctx.fillStyle = '#2d6b34';
  ctx.beginPath(); ctx.arc(x + sway, y - 26, 24, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#3a8a42';
  ctx.beginPath(); ctx.arc(x + sway - 6, y - 34, 16, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#57a75a';
  ctx.beginPath(); ctx.arc(x + sway + 4, y - 38, 10, 0, Math.PI * 2); ctx.fill();
}
function drawBush(x, y, amount) {
  ctx.fillStyle = '#2f7a37';
  ctx.beginPath(); ctx.arc(x, y, 20, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#3f9a48';
  ctx.beginPath(); ctx.arc(x - 8, y - 5, 11, 0, Math.PI * 2); ctx.fill();
  if (amount > 0) {
    ctx.fillStyle = '#e5484d';
    for (let i = 0; i < amount; i++) {
      ctx.beginPath(); ctx.arc(x - 10 + i * 10, y + 4 - (i % 2) * 6, 3.5, 0, Math.PI * 2); ctx.fill();
    }
  }
}
function drawRock(x, y) {
  ctx.fillStyle = '#8a8f98';
  ctx.beginPath();
  ctx.moveTo(x - 22, y + 8); ctx.lineTo(x - 12, y - 14); ctx.lineTo(x + 10, y - 16);
  ctx.lineTo(x + 22, y + 4); ctx.lineTo(x + 8, y + 12); ctx.lineTo(x - 14, y + 12);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#a9adb6';
  ctx.beginPath(); ctx.moveTo(x - 12, y - 14); ctx.lineTo(x + 10, y - 16); ctx.lineTo(x + 4, y - 2); ctx.lineTo(x - 10, y - 2); ctx.closePath(); ctx.fill();
}
function drawLog(x, y) {
  ctx.fillStyle = '#7a5230';
  ctx.fillRect(x - 24, y - 9, 48, 18);
  ctx.fillStyle = '#9c6b3f';
  ctx.beginPath(); ctx.arc(x - 24, y, 9, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#c89a6b';
  ctx.beginPath(); ctx.arc(x - 24, y, 5, 0, Math.PI * 2); ctx.fill();
}
function drawCampfire(x, y, t) {
  ctx.fillStyle = '#7d7d7d';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * 20, y + Math.sin(a) * 14, 6, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = '#5a3a22';
  ctx.fillRect(x - 16, y - 2, 32, 6);
  ctx.fillRect(x - 14, y + 2, 28, 5);
  const fl = 1 + Math.sin(t * 9) * 0.15 + Math.sin(t * 23) * 0.08;
  ctx.fillStyle = '#ff7b24';
  ctx.beginPath(); ctx.moveTo(x - 10, y + 4); ctx.quadraticCurveTo(x - 12, y - 22 * fl, x, y - 30 * fl); ctx.quadraticCurveTo(x + 12, y - 22 * fl, x + 10, y + 4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd23f';
  ctx.beginPath(); ctx.moveTo(x - 5, y + 4); ctx.quadraticCurveTo(x - 6, y - 12 * fl, x, y - 18 * fl); ctx.quadraticCurveTo(x + 6, y - 12 * fl, x + 5, y + 4); ctx.closePath(); ctx.fill();
}
function drawShelter(x, y) {
  ctx.fillStyle = '#8a6a45';
  ctx.beginPath(); ctx.moveTo(x - 34, y + 18); ctx.lineTo(x, y - 30); ctx.lineTo(x + 34, y + 18); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#6d5236';
  ctx.beginPath(); ctx.moveTo(x - 34, y + 18); ctx.lineTo(x, y - 30); ctx.lineTo(x, y + 18); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2b1d12';
  ctx.beginPath(); ctx.moveTo(x - 10, y + 18); ctx.lineTo(x, y - 6); ctx.lineTo(x + 10, y + 18); ctx.closePath(); ctx.fill();
}
function drawWolf(x, y, flash, t) {
  ctx.fillStyle = flash > 0 ? '#ffffff' : '#6e7681';
  ctx.beginPath(); ctx.ellipse(x, y, 24, 14, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + 20, y - 8, 11, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x + 14, y - 16); ctx.lineTo(x + 17, y - 26); ctx.lineTo(x + 21, y - 15); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x + 22, y - 16); ctx.lineTo(x + 26, y - 25); ctx.lineTo(x + 29, y - 14); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x - 22, y + 4); ctx.quadraticCurveTo(x - 34, y + 2, x - 36, y - 8); ctx.quadraticCurveTo(x - 28, y - 4, x - 20, y + 2); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e5484d';
  ctx.beginPath(); ctx.arc(x + 24, y - 10, 2.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#3c4048';
  for (let i = 0; i < 3; i++) { ctx.fillRect(x - 14 + i * 12, y + 8, 5, 10); }
}
function drawPlayer(x, y, dir, hurtCd, t) {
  const bob = Math.sin(t * 10) * 1.5;
  ctx.fillStyle = '#3b2d1e';
  ctx.beginPath(); ctx.arc(x, y + 14, 8, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + dir * 8, y + 14, 8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = hurtCd > 0 && Math.floor(t * 12) % 2 === 0 ? '#ff8a80' : '#4a7c59';
  ctx.beginPath(); ctx.arc(x, y + bob, 17, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f2c89b';
  ctx.beginPath(); ctx.arc(x, y - 12 + bob, 11, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#7a4a21';
  ctx.beginPath(); ctx.arc(x, y - 15 + bob, 11, Math.PI, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#222';
  ctx.beginPath(); ctx.arc(x + dir * 4, y - 12 + bob, 2, 0, Math.PI * 2); ctx.fill();
  // Spear in hand.
  ctx.strokeStyle = '#8a6a45'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x + dir * 14, y + 8); ctx.lineTo(x + dir * 26, y - 22); ctx.stroke();
  ctx.fillStyle = '#cfd6dd';
  ctx.beginPath(); ctx.moveTo(x + dir * 26, y - 22); ctx.lineTo(x + dir * 30, y - 30); ctx.lineTo(x + dir * 22, y - 28); ctx.closePath(); ctx.fill();
}
function bar(x, y, w, h, frac, color, label) {
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  ctx.fillStyle = '#222';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w * clamp(frac, 0, 1), h);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 12px sans-serif';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(label, x + 6, y + h / 2 + 0.5);
}
function drawHUD() {
  const light = daylight();
  // Top bar.
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(0, 0, W, 46);
  ctx.fillStyle = '#ffd23f';
  ctx.font = 'bold 20px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillText(`Day ${state.day} / ${WIN_DAYS}  ·  ${timeLabel()}`, 16, 24);
  // Sun / moon dial.
  const cx = 250; const cy = 23;
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, 13, 0, Math.PI * 2); ctx.stroke();
  const ang = -Math.PI / 2 + (state.cycleT / DAY_LEN) * Math.PI * 2;
  const px = cx + Math.cos(ang) * 13; const py = cy + Math.sin(ang) * 13;
  ctx.fillStyle = light > 0.5 ? '#ffd23f' : '#cfd6ff';
  ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill();
  bar(300, 14, 200, 18, state.health / 100, state.health > 30 ? '#e5484d' : '#ff2222', `HP ${Math.ceil(state.health)}`);
  bar(520, 14, 200, 18, state.hunger / 100, '#ffa726', `Food ${Math.ceil(state.hunger)}`);
  // Inventory (bottom-left).
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(12, H - 58, 330, 46);
  ctx.font = 'bold 17px sans-serif'; ctx.fillStyle = '#fff'; ctx.textAlign = 'left';
  ctx.fillText(`🪵 Wood ${state.inv.wood}    🪨 Stone ${state.inv.stone}    🫐 Berries ${state.inv.berries}`, 24, H - 34);
  // Built (bottom-right).
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(W - 330, H - 58, 318, 46);
  ctx.fillStyle = '#ffd23f';
  ctx.fillText(`🔥 Campfire: ${state.built.campfire ? 'built' : '—'}    ⛺ Shelter: ${state.built.shelter ? 'built' : '—'}`, W - 318, H - 34);
  // Objective + message.
  ctx.font = '15px sans-serif'; ctx.fillStyle = '#ffe9b0'; ctx.textAlign = 'center';
  const obj = state.phase === 'play'
    ? (isNight() ? 'Night: stay by the fire — wolves are hunting' : 'Day: gather wood, stone and berries (E) · build with B · eat with F')
    : '';
  ctx.fillText(obj, W / 2, 66);
  if (state.msgT > 0) {
    ctx.fillStyle = '#fff'; ctx.font = 'bold 18px sans-serif';
    ctx.fillText(state.msg, W / 2, 92);
  }
  // Controls hint, centred between the two bottom boxes.
  ctx.font = '13px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillText('WASD move · E gather · B build · F eat · Space attack · P pause · M mute', W / 2, H - 34);
}
function drawWorld() {
  const t = state.time;
  const cam = state.cam;
  // Grass.
  ctx.fillStyle = '#2c5a2e';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(-cam.x, -cam.y);
  // Grass speckles (deterministic pseudo-random by position).
  ctx.fillStyle = '#356b35';
  for (let gx = 0; gx < WORLD_W; gx += 90) {
    for (let gy = 0; gy < WORLD_H; gy += 90) {
      const h = ((gx * 31 + gy * 17) % 97) / 97;
      if (h > 0.55) { ctx.beginPath(); ctx.arc(gx + h * 60, gy + ((gx * 13 + gy * 7) % 60), 5, 0, Math.PI * 2); ctx.fill(); }
    }
  }
  // Pond.
  ctx.fillStyle = '#2f6fb2';
  ctx.beginPath(); ctx.ellipse(world.pond.x, world.pond.y, world.pond.rx, world.pond.ry, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#4a90d9';
  ctx.beginPath(); ctx.ellipse(world.pond.x - 20, world.pond.y - 12, world.pond.rx - 34, world.pond.ry - 26, 0, 0, Math.PI * 2); ctx.fill();
  // Campfire and shelter (under the player).
  if (state.built.shelter) drawShelter(state.built.shelter.x, state.built.shelter.y);
  if (state.built.campfire) drawCampfire(state.built.campfire.x, state.built.campfire.y, t);
  // Nodes, sorted by y for depth.
  const sorted = [...world.nodes].sort((a, b) => a.y - b.y);
  for (const n of sorted) {
    if (n.amount <= 0) continue;
    if (n.kind === 'tree') drawTree(n.x, n.y, n.sway, t);
    else if (n.kind === 'bush') drawBush(n.x, n.y, n.amount);
    else if (n.kind === 'rock') drawRock(n.x, n.y);
    else if (n.kind === 'log') drawLog(n.x, n.y);
  }
  // Gather progress ring.
  const p = state.player;
  if (p.gatherTarget && p.gather > 0) {
    ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(p.gatherTarget.x, p.gatherTarget.y - 34, 16, -Math.PI / 2, -Math.PI / 2 + (p.gather / 0.55) * Math.PI * 2); ctx.stroke();
  }
  // Wolves.
  for (const w of state.wolves) drawWolf(w.x, w.y, w.flash, t);
  // Player + swing arc.
  if (p.swing > 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(p.x, p.y, 55, p.dir > 0 ? -0.9 : Math.PI - 0.9, p.dir > 0 ? 0.9 : Math.PI + 0.9); ctx.stroke();
  }
  drawPlayer(p.x, p.y, p.dir, p.hurtCd, t);
  // "E" prompt over nearest gatherable.
  const near = nearestNode(78);
  if (near && state.phase === 'play') {
    ctx.fillStyle = '#fff'; ctx.font = 'bold 14px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`E — gather ${near.kind}`, near.x, near.y - 44);
  }
  ctx.restore();
  // Night darkness + light pools.
  const light = daylight();
  if (light < 1) {
    ctx.fillStyle = `rgba(4,8,28,${(1 - light) * 0.72})`;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const px = state.player.x - cam.x; const py = state.player.y - cam.y;
    let g = ctx.createRadialGradient(px, py, 20, px, py, 190);
    g.addColorStop(0, 'rgba(255,220,140,0.20)'); g.addColorStop(1, 'rgba(255,220,140,0)');
    ctx.fillStyle = g; ctx.fillRect(px - 190, py - 190, 380, 380);
    if (state.built.campfire) {
      const fx = state.built.campfire.x - cam.x; const fy = state.built.campfire.y - cam.y;
      const fl = 240 + Math.sin(t * 9) * 18;
      g = ctx.createRadialGradient(fx, fy, 20, fx, fy, fl);
      g.addColorStop(0, 'rgba(255,150,50,0.34)'); g.addColorStop(1, 'rgba(255,150,50,0)');
      ctx.fillStyle = g; ctx.fillRect(fx - fl, fy - fl, fl * 2, fl * 2);
    }
    ctx.restore();
  }
}
function drawTitle() {
  drawWorld();
  ctx.fillStyle = 'rgba(0,0,0,0.62)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd23f';
  ctx.font = 'bold 72px sans-serif';
  ctx.fillText('DUSKWOOD', W / 2, 190);
  ctx.fillStyle = '#fff';
  ctx.font = '28px sans-serif';
  ctx.fillText('Survive the night.', W / 2, 240);
  ctx.font = '19px sans-serif';
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText('Gather wood, stone and berries by day. Build a campfire and a shelter.', W / 2, 300);
  ctx.fillText('Eat to keep hunger up. When night falls, the wolves come out.', W / 2, 330);
  ctx.fillText('Survive all 3 days to win.', W / 2, 360);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('WASD / arrows — move      E — gather      B — build      F — eat      Space — swing spear', W / 2, 430);
  ctx.fillStyle = Math.floor(state.time * 2) % 2 === 0 ? '#ffd23f' : '#fff';
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText('Press ENTER to begin', W / 2, 500);
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.font = '15px sans-serif';
  ctx.fillText('P pause · M mute · R restart', W / 2, 540);
}
function drawEnd(win) {
  drawWorld();
  ctx.fillStyle = 'rgba(0,0,0,0.66)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = win ? '#ffd23f' : '#e5484d';
  ctx.font = 'bold 64px sans-serif';
  ctx.fillText(win ? 'YOU SURVIVED!' : 'THE WOODS CLAIM YOU', W / 2, 260);
  ctx.fillStyle = '#fff';
  ctx.font = '24px sans-serif';
  ctx.fillText(win
    ? `Three days and three nights — dawn breaks over Duskwood.`
    : `You lasted ${state.day - 1} day${state.day - 1 === 1 ? '' : 's'}. The forest keeps its secrets.`, W / 2, 320);
  ctx.font = '19px sans-serif';
  ctx.fillText(`Wood ${state.inv.wood} · Stone ${state.inv.stone} · Berries ${state.inv.berries} · Campfire ${state.built.campfire ? 'built' : 'not built'} · Shelter ${state.built.shelter ? 'built' : 'not built'}`, W / 2, 370);
  ctx.fillStyle = '#ffd23f';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText('Press R to play again', W / 2, 440);
}
function render() {
  ctx.clearRect(0, 0, W, H);
  if (state.phase === 'title') drawTitle();
  else if (state.phase === 'over') drawEnd(false);
  else if (state.phase === 'win') drawEnd(true);
  else {
    drawWorld();
    drawHUD();
    if (state.phase === 'pause') {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 48px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('PAUSED', W / 2, H / 2);
      ctx.font = '20px sans-serif';
      ctx.fillText('Press P to resume', W / 2, H / 2 + 44);
    }
  }
}

// ---- main loop ----
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (state.phase === 'play') update(dt);
  else state.time += dt;
  render();
  window.__ready = true;
  requestAnimationFrame(frame);
}
window.__game = {
  get phase() { return state.phase; },
  get day() { return state.day; },
  get health() { return state.health; },
  get hunger() { return state.hunger; },
  get inv() { return { ...state.inv }; },
  get built() { return { campfire: !!state.built.campfire, shelter: !!state.built.shelter }; },
  get wolves() { return state.wolves.length; },
  get timeOfDay() { return timeLabel(); },
  get player() { return { x: Math.round(state.player.x), y: Math.round(state.player.y) }; },
};
requestAnimationFrame(frame);
