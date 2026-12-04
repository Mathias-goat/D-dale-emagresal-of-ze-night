/* NEON DÉDALE — Laser maze (Nuit de l'Info · défi Laser Game Evolution)
   Moteur Canvas 2D optimisé : calque statique pré-rendu, sprites de lueur en cache,
   pool de particules, champ de flux BFS unique partagé par tous les drones,
   un seul AudioContext (SFX + musique synthwave générée en direct). */
(() => {
'use strict';

/* =========================================================
   CONFIG
   ========================================================= */
const T = 32, COLS = 31, ROWS = 19, W = COLS * T, H = ROWS * T;
const C = { cyan: '#22e6ff', mag: '#ff2bd6', vio: '#a06bff', blue: '#3d7bff', white: '#ece8ff', gold: '#ffc94d', red: '#ff3b6b', green: '#3dffb0' };
const KIND = {
  c: { col: C.cyan, glyph: '+', label: 'Bonus' },
  m: { col: C.mag, glyph: '−', label: 'Malus' },
  v: { col: C.vio, glyph: '~', label: 'Chaos' },
  x: { col: C.white, glyph: '?', label: 'Mystère' },
};
const KIND_KEYS = 'cmvx';
const PCOL = [C.cyan, C.gold];
const MODES = {
  arcade: { label: 'Arcade', time: 90 },
  chrono: { label: 'Contre-la-montre', levels: 5, cap: 600 },
  duel:   { label: 'Tournoi duel', time: 75 },
  campagne: { label: 'Campagne', time: 120, levels: 5 },
  carnage:  { label: 'Carnage', time: 45 },
};
const CHARS = {
  richard: { name: 'Richard', role: 'Assaut', icon: '🐓', color: '#22e6ff', power: 'Pistolet rapide (tire 1,6× plus vite) et +25 % sur tous les points gagnés.' },
  tony:    { name: 'Tony', role: 'Bagarreur', icon: '🐅', color: '#ff9a3d', power: 'Pas de laser : une frappe circulaire au corps-à-corps qui détruit tout autour de lui. Court 20 % plus vite.' },
  donjuan: { name: 'Don Juan', role: 'Briseur', icon: '🐴', color: '#ff5fd2', power: 'Chaque porte franchie lance une onde de choc qui coupe les drones proches. Sa brèche casse TOUS les murs fissurés, même blindés.' },
  rasmus:  { name: 'Rasmus', role: 'Sniper', icon: '🦉', color: '#b98cff', power: 'Laser perçant très rapide et longue portée : traverse les drones et en touche plusieurs d\'un coup. Tire plus lentement.' },
};
let selChar = 'richard';
try { const c = localStorage.getItem('neonDedale.char'); if (CHARS[c]) selChar = c; } catch (e) { /* rien */ }
const CHASE_RANGE = 13;   // distance (en cases) à laquelle un drone se met en chasse

const $ = s => document.querySelector(s);
const rnd = Math.random;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const idx = (x, y) => y * COLS + x;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = a => a[(rnd() * a.length) | 0];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = s => { s = Math.max(0, s); const m = (s / 60) | 0; return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`; };

/* =========================================================
   AUDIO — un seul contexte, SFX synthétisés + musique générative
   ========================================================= */
const Sound = (() => {
  let ac = null, master, sfxG, musG, noiseBuf, timer = null, nextT = 0, step = 0;
  let musicOn = true, sfxOn = true;
  const BPM = 118, S16 = 60 / BPM / 4;
  const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  function init() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { ac = new AC(); } catch (e) { return; }
    const comp = ac.createDynamicsCompressor();
    comp.connect(ac.destination);
    master = ac.createGain(); master.gain.value = 0.85; master.connect(comp);
    sfxG = ac.createGain(); sfxG.gain.value = sfxOn ? 0.55 : 0; sfxG.connect(master);
    musG = ac.createGain(); musG.gain.value = musicOn ? 0.22 : 0; musG.connect(master);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  }
  function tone(f1, f2, dur, type = 'square', vol = 0.2, when = 0, dest = sfxG, cutoff = 0) {
    if (!ac) return;
    const t = ac.currentTime + Math.max(0, when);
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f1, t);
    if (f2 !== f1) o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    if (cutoff) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; o.connect(f); f.connect(g); }
    else o.connect(g);
    g.connect(dest);
    o.start(t); o.stop(t + dur + 0.03);
  }
  function noise(dur, vol, freq = 2000, type = 'bandpass', when = 0, dest = sfxG) {
    if (!ac) return;
    const t = ac.currentTime + Math.max(0, when);
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, rnd() * 0.5); s.stop(t + dur + 0.02);
  }
  function playStep(s, t) {
    t = Math.max(0, t - ac.currentTime); // temps relatif
    const bar = (s / 16) | 0, st = s % 16, ch = CHORDS[bar % 4];
    if (st % 4 === 0) tone(150, 42, 0.22, 'sine', 0.55, t, musG);                          // kick
    if (st === 4 || st === 12) { noise(0.14, 0.3, 1800, 'bandpass', t, musG); tone(220, 160, 0.08, 'triangle', 0.12, t, musG); }
    if (st % 2 === 1) noise(0.04, 0.09, 8000, 'highpass', t, musG);                          // hat
    if (st % 2 === 0) tone(mtof(ch[0] - 24 + (st % 4 === 2 ? 12 : 0)), mtof(ch[0] - 24 + (st % 4 === 2 ? 12 : 0)), S16 * 1.7, 'sawtooth', 0.15, t, musG, 520);
    const n = ch[[0, 1, 2, 1][st % 4]] + 12 + (bar % 2 && st >= 8 ? 12 : 0);
    tone(mtof(n), mtof(n), S16 * 0.85, 'square', 0.045, t, musG, 2600);                       // arpège
    if (st === 0 && bar % 2 === 0) tone(mtof(ch[2] + 12), mtof(ch[2] + 12), S16 * 14, 'triangle', 0.05, t, musG, 1800); // nappe
  }
  function schedule() {
    if (!ac) return;
    while (nextT < ac.currentTime + 0.12) { playStep(step, nextT); nextT += S16; step = (step + 1) % 64; }
  }
  return {
    init,
    startMusic() { init(); if (!ac || timer) return; nextT = ac.currentTime + 0.06; step = 0; timer = setInterval(schedule, 25); },
    stopMusic() { clearInterval(timer); timer = null; },
    toggleMusic() { musicOn = !musicOn; if (musG) musG.gain.value = musicOn ? 0.22 : 0; return musicOn; },
    toggleSfx() { sfxOn = !sfxOn; if (sfxG) sfxG.gain.value = sfxOn ? 0.55 : 0; return sfxOn; },
    shoot() { tone(1500, 380, 0.09, 'square', 0.08); tone(3000, 900, 0.05, 'sine', 0.05); },
    breach() { tone(240, 80, 0.25, 'sawtooth', 0.14); },
    breachOk() { noise(0.4, 0.6, 700, 'lowpass'); tone(130, 38, 0.35, 'sine', 0.5); },
    breachFail() { tone(92, 88, 0.32, 'square', 0.14); tone(97, 93, 0.32, 'square', 0.12, 0.03); },
    droneHit() { tone(620, 90, 0.2, 'sawtooth', 0.14); noise(0.12, 0.25, 3200); },
    hurt() { tone(320, 55, 0.32, 'square', 0.18); noise(0.22, 0.3, 900); },
    bounce() { tone(2200, 1600, 0.04, 'sine', 0.06); },
    door(k) {
      if (k === 'c') [660, 880, 1320].forEach((f, i) => tone(f, f, 0.1, 'triangle', 0.14, i * 0.05));
      else if (k === 'm') { tone(440, 130, 0.28, 'sawtooth', 0.13); tone(445, 128, 0.28, 'sawtooth', 0.1); }
      else { tone(300, 1000, 0.14, 'sine', 0.15); tone(1000, 260, 0.16, 'sine', 0.12, 0.12); }
    },
    weird() {
      const r = (rnd() * 3) | 0;
      if (r === 0) { tone(140, 900, 0.25, 'sine', 0.3); tone(900, 110, 0.3, 'sine', 0.25, 0.25); }
      else if (r === 1) for (let i = 0; i < 3; i++) tone(760, 480, 0.08, 'sawtooth', 0.18, i * 0.11);
      else for (let i = 0; i < 8; i++) tone(200 + rnd() * 1800, 200 + rnd() * 1800, 0.06, 'square', 0.08, i * 0.05);
    },
    level() { [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, f, 0.14, 'square', 0.1, i * 0.07, sfxG, 3000)); },
    secret() { [784, 988, 1175, 1568, 1175, 1568, 1976, 2349].forEach((f, i) => tone(f, f, 0.12, 'triangle', 0.14, i * 0.05)); },
    tick() { tone(1200, 1200, 0.04, 'square', 0.07); },
    punch() { tone(260, 70, 0.14, 'sawtooth', 0.18); noise(0.1, 0.3, 500, 'lowpass'); },
    boss() { tone(110, 40, 1.2, 'sawtooth', 0.25); tone(116, 42, 1.2, 'square', 0.12); noise(0.8, 0.3, 300, 'lowpass'); },
    bossShot() { tone(180, 90, 0.18, 'square', 0.08); },
    go() { tone(880, 880, 0.12, 'square', 0.1); tone(1760, 1760, 0.2, 'square', 0.1, 0.12); },
  };
})();

/* =========================================================
   ÉTAT
   ========================================================= */
const G = {
  mode: 'arcade', state: 'menu',
  level: 1, grid: null, gridVer: 0,
  doors: [], doorAt: new Int16Array(COLS * ROWS),
  drones: [], players: [], bullets: [], texts: [],
  exit: 0, timer: 0, clock: 0, elapsed: 0, countdown: 0,
  screen: { fog: 0, mirror: 0, disco: 0 },
  shake: 0, flow: null, flowKey: '',
  lastTick: 0,
};
let secretsFound = new Set();
try { secretsFound = new Set(JSON.parse(localStorage.getItem('neonDedale.secrets') || '[]')); } catch (e) { /* stockage indispo */ }

/* =========================================================
   EFFETS DES PORTES
   ========================================================= */
const FX = {
  jackpot:  { k: 'c', name: 'Jackpot', icon: '◆', desc: '+250 points (multipliés par ton combo).', run: p => addScore(p, 250, true) },
  chronoP:  { k: 'c', name: 'Chrono +6 s', icon: '⏱', desc: '6 secondes de plus (en contre-la-montre : 6 s retirées du chrono).', run: p => addTime(p, 6) },
  turbo:    { k: 'c', name: 'Turbo', icon: '»', dur: 6, desc: 'Tu vas 60 % plus vite pendant 6 s.' },
  shield:   { k: 'c', name: 'Bouclier', icon: '⬡', dur: 8, desc: 'Le prochain tir qui te touche est annulé (8 s).' },
  triple:   { k: 'c', name: 'Triple laser', icon: '⫸', dur: 10, desc: 'Tu tires 3 lasers en éventail (10 s).' },
  rapid:    { k: 'c', name: 'Tir rapide', icon: '≋', dur: 9, desc: 'Tu tires 2,5 fois plus vite (9 s).' },
  ricochet: { k: 'c', name: 'Laser ricochet', icon: '↯', dur: 12, desc: 'Tes lasers rebondissent 3 fois sur les murs (12 s).' },
  radar:    { k: 'c', name: 'Radar', icon: '◎', dur: 10, desc: 'Montre la vraie couleur des portes et entoure en vert les murs qui cèdent (10 s).' },
  tax:      { k: 'm', name: 'Taxe −200', icon: '▼', desc: 'Tu perds 200 points.', run: p => addScore(p, -200, false) },
  reverse:  { k: 'm', name: 'Commandes inversées', icon: '⇄', dur: 6, desc: 'Haut/bas et gauche/droite sont inversés (6 s).' },
  slow:     { k: 'm', name: 'Ralenti', icon: '◌', dur: 5, desc: 'Tu avances presque deux fois moins vite (5 s).' },
  fog:      { k: 'm', name: 'Brouillard', icon: '▒', dur: 8, screen: true, desc: 'Tu ne vois plus que ce qui est autour de toi (8 s).' },
  freeze:   { k: 'm', name: 'Commandes perdues', icon: '✕', dur: 1.6, desc: 'Impossible de bouger ou de tirer (1,6 s).' },
  invert:   { k: 'm', name: 'Points inversés', icon: '±', dur: 7, desc: 'Les points gagnés deviennent des pertes, et l\'inverse (7 s).' },
  chronoM:  { k: 'm', name: 'Chrono −6 s', icon: '⌛', desc: '6 secondes de moins (en contre-la-montre : +6 s au chrono).', run: p => addTime(p, -6) },
  reinforce:{ k: 'm', name: 'Renforts drones', icon: '⚠', desc: '2 drones de plus apparaissent.', run: () => spawnDrones(2) },
  mirror:   { k: 'm', name: 'Miroir', icon: '⇋', dur: 6, screen: true, desc: 'L\'écran est retourné gauche/droite (6 s).' },
  tele:     { k: 'v', name: 'Téléportation', icon: '◈', desc: 'Tu es envoyé à un endroit au hasard du labyrinthe.', run: p => teleport(p) },
  disco:    { k: 'v', name: 'Disco', icon: '✺', dur: 7, screen: true, desc: 'Les couleurs deviennent folles (7 s).' },
  weird:    { k: 'v', name: 'Son étrange', icon: '♪', desc: 'Un bruit bizarre, puis +150 ou −150 points au hasard.', run: p => { Sound.weird(); addScore(p, rnd() < .5 ? 150 : -150, true); } },
  backfire: { k: 'v', name: 'Tir inversé', icon: '↶', dur: 8, desc: 'Tes lasers partent dans ton dos (8 s).' },
  tiny:     { k: 'v', name: 'Mini-moi', icon: '•', dur: 8, desc: 'Tu rétrécis (plus dur à toucher) et vas un peu plus vite (8 s).' },
  swap:     { k: 'v', name: 'Échange', icon: '⇅', desc: 'En duel tu échanges ta place avec l\'adversaire, en solo tu es téléporté.', run: p => swapPlayers(p) },
  gamble:   { k: 'v', name: 'Quitte ou double', icon: '⚄', desc: 'Pile : tu gagnes l\'équivalent de ton score (max 1500). Face : tu en perds la moitié.', run: p => { const v = clamp(p.score, 200, 1500); addScore(p, rnd() < .5 ? v : -((v / 2) | 0), false); } },
};
const FX_BY_KIND = { c: [], m: [], v: [] };
for (const id in FX) FX_BY_KIND[FX[id].k].push(id);

const SECRETS = [
  { seq: 'ccc', name: 'TRINITÉ', desc: '+750 pts', run: p => addScore(p, 750, true) },
  { seq: 'mcm', name: 'OVERDRIVE', desc: 'Tir rapide + turbo', run: p => { giveFx(p, 'rapid', 8); giveFx(p, 'turbo', 8); } },
  { seq: 'vvv', name: 'GLITCH', desc: 'Drones HS 6 s', run: () => G.drones.forEach(d => d.off = Math.max(d.off, 6)) },
  { seq: 'cmv', name: 'PRISME', desc: 'Triple + ricochet', run: p => { giveFx(p, 'triple', 10); giveFx(p, 'ricochet', 10); } },
];

function pickEffects() {
  const n = 1 + (rnd() < .55 ? 1 : 0) + (rnd() < .25 ? 1 : 0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = rnd();
    const k = r < .45 ? 'c' : r < .8 ? 'm' : 'v';
    let list = FX_BY_KIND[k];
    if (G.mode === 'duel') list = list.filter(id => id !== 'chronoP' && id !== 'chronoM');
    out.push(pick(list));
  }
  return out;
}
const doorFx = d => d.fx[Math.floor((G.elapsed + d.phase) / d.period) % d.fx.length];
function radarOn() { for (const p of G.players) if (p.fx.radar > 0) return true; return false; }
function shownKind(d) {
  if (d.shown !== undefined) return d.shown;              // vue visiteur
  const real = FX[doorFx(d)].k;
  if (radarOn()) return real;
  if (d.disguise) return 'x';
  if (d.liar) return d.lie === real ? 'x' : d.lie;
  return real;
}

/* =========================================================
   LABYRINTHE
   ========================================================= */
function genMaze() {
  const g = new Uint8Array(COLS * ROWS).fill(1);
  const stack = [[1, 1]];
  g[idx(1, 1)] = 0;
  const dirs = [[2, 0], [-2, 0], [0, 2], [0, -2]];
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    let moved = false;
    for (const [dx, dy] of shuffle(dirs.slice())) {
      const nx = cx + dx, ny = cy + dy;
      if (nx > 0 && nx < COLS - 1 && ny > 0 && ny < ROWS - 1 && g[idx(nx, ny)] === 1) {
        g[idx(cx + dx / 2, cy + dy / 2)] = 0; g[idx(nx, ny)] = 0;
        stack.push([nx, ny]); moved = true; break;
      }
    }
    if (!moved) stack.pop();
  }
  // Murs fins entre deux couloirs : on en ouvre (boucles), on en rend destructibles, d'autres sont des leurres
  const cand = [];
  for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
    if (g[idx(x, y)] !== 1) continue;
    const h = !g[idx(x - 1, y)] && !g[idx(x + 1, y)] && g[idx(x, y - 1)] && g[idx(x, y + 1)];
    const v = !g[idx(x, y - 1)] && !g[idx(x, y + 1)] && g[idx(x - 1, y)] && g[idx(x + 1, y)];
    if (h || v) cand.push(idx(x, y));
  }
  shuffle(cand);
  const nOpen = (cand.length * .12) | 0, nDes = (cand.length * .13) | 0, nFake = (cand.length * .07) | 0;
  for (let i = 0; i < nOpen + nDes + nFake; i++) g[cand[i]] = i < nOpen ? 0 : i < nOpen + nDes ? 2 : 3;
  return g;
}

function bfs(sources) {
  const N = COLS * ROWS, dist = new Int16Array(N).fill(-1), q = new Int16Array(N);
  let h = 0, t = 0;
  for (const s of sources) if (dist[s] < 0) { dist[s] = 0; q[t++] = s; }
  const g = G.grid;
  while (h < t) {
    const c = q[h++], d = dist[c] + 1;
    const n1 = c - 1, n2 = c + 1, n3 = c - COLS, n4 = c + COLS;
    if (g[n1] === 0 && dist[n1] < 0) { dist[n1] = d; q[t++] = n1; }
    if (g[n2] === 0 && dist[n2] < 0) { dist[n2] = d; q[t++] = n2; }
    if (g[n3] === 0 && dist[n3] < 0) { dist[n3] = d; q[t++] = n3; }
    if (g[n4] === 0 && dist[n4] < 0) { dist[n4] = d; q[t++] = n4; }
  }
  return dist;
}

const tileOf = e => idx((e.x / T) | 0, (e.y / T) | 0);
const centerOf = t => ({ x: (t % COLS + .5) * T, y: (((t / COLS) | 0) + .5) * T });
function solidAt(px, py) {
  if (px < 0 || py < 0 || px >= W || py >= H) return true;
  return G.grid[idx((px / T) | 0, (py / T) | 0)] !== 0;
}
const hitsWall = (x, y, r) => solidAt(x - r, y - r) || solidAt(x + r, y - r) || solidAt(x - r, y + r) || solidAt(x + r, y + r);

function buildLevel() {
  if (G.mode === 'duel' && G.duel) return buildArena();
  G.grid = genMaze(); G.gridVer++;
  const duel = G.mode === 'duel';
  const starts = duel ? [idx(1, 1), idx(COLS - 2, ROWS - 2)] : [idx(1, 1)];
  G.exit = duel ? idx(15, 9) : idx(COLS - 2, ROWS - 2);
  const dStart = bfs(starts), dExit = bfs([G.exit]);

  // Portes : sur des cases-couloirs, espacées, loin du départ
  G.doors = []; G.doorAt.fill(0);
  const want = duel ? 18 : Math.min(26, 13 + G.level * 2);
  const cand = [];
  for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
    const t = idx(x, y), g = G.grid;
    if (g[t] !== 0 || dStart[t] < 3 || dExit[t] < 2) continue;
    if (!g[t - 1] && !g[t + 1] && g[t - COLS] && g[t + COLS]) cand.push([x, y, 'h']);
    else if (!g[t - COLS] && !g[t + COLS] && g[t - 1] && g[t + 1]) cand.push([x, y, 'v']);
  }
  shuffle(cand);
  for (const [x, y, o] of cand) {
    if (G.doors.length >= want) break;
    if (G.doors.some(d => Math.abs(d.x - x) < 3 && Math.abs(d.y - y) < 3)) continue;
    const r = rnd();
    const d = { x, y, o, fx: pickEffects(), phase: rnd() * 20, period: 6 + rnd() * 5, cool: 0,
      disguise: r < .22, liar: r >= .22 && r < .32, lie: pick(['c', 'm', 'v']) };
    G.doors.push(d);
    G.doorAt[idx(x, y)] = G.doors.length;
  }

  // Joueurs : repositionnés au départ
  G.players.forEach((p, i) => {
    const c = centerOf(starts[i] ?? starts[0]);
    p.x = c.x; p.y = c.y; p.stun = 0; p.inv = 1.5; p.fx = {}; p.seq = []; p.tile = -1;
  });

  // Drones
  G.drones = [];
  const nDr = duel ? 3 : G.mode === 'chrono' ? 2 + G.level : G.mode === 'campagne' ? 2 + G.level : G.mode === 'carnage' ? Math.min(14, 2 + G.level * 2) : Math.min(9, 2 + G.level);
  spawnDrones(nDr, dStart);
  G.bullets = []; G.texts = []; Parts.clear();
  G.screen.fog = G.screen.mirror = G.screen.disco = 0;
  G.flowKey = '';
  G.exitDist = bfs([G.exit]);
  if (G.mode === 'carnage') { G.exit = -1; G.exitDist = null; }   // en carnage on ne sort pas : on survit
  staticDirty = true;
}


/* =========================================================
   DUEL : tournoi en manches, une arène et une règle par manche
   ========================================================= */
const ARENA_MAPS = {"hangar": ["################", "#...............", "#..##.......#...", "#..##.......#...", "#.......##......", "#.......##......", "#..#..........##", "#..#............", "#.......###.....", "#.A............."], "bases": ["################", "#.......#.......", "#.#####.#.#####.", "#.#.......%...#.", "#.#.###.###.#.#.", "#...#.......#...", "###.#.#%###.###.", "#.....#...#.....", "#.###.#.#.#.###.", "#K.A..%.#......."], "anneau": ["################", "#...............", "#.##########....", "#.#.........##..", "#.#.#######...#.", "#...#.....#.Z.#.", "#.#.#.Z...#...#.", "#.#.#.....###.#.", "#.#.##..........", "#A.............Z"], "miroirs": ["################", "#...............", "#..#....#....#..", "#.....#....#....", "#.#.......#....#", "#....#.#........", "#..#.......#..#.", "#......#........", "#.#..#.....#.#..", "#.A......#......"]};
const ARENAS = [
  { id: 'elim', name: 'Élimination', place: 'Le Hangar', map: 'hangar', target: 5, unit: 'touches',
    rules: ['Touche ton adversaire avec ton laser.', 'Le premier à 5 touches gagne la manche.', 'Pas de drones, pas de portes : que vous deux et des caisses pour se cacher.'] },
  { id: 'ctf', name: 'Capture du cristal', place: 'Les Deux Bases', map: 'bases', target: 2, unit: 'captures',
    rules: ['Va voler le cristal dans la base adverse : marche dessus.', 'Ramène-le sur ta base pour marquer. 2 captures pour gagner.', 'Touché en le portant : il retourne chez l\'adversaire. Tu es plus lent quand tu le portes.'] },
  { id: 'zone', name: 'Roi de la zone', place: 'L\'Anneau', map: 'anneau', target: 100, unit: '%',
    rules: ['Reste SEUL dans la zone lumineuse pour la remplir.', 'À deux dedans, elle est bloquée : chasse l\'autre au laser.', 'La zone change de place toutes les 12 s. 100 % pour gagner.'] },
  { id: 'orbs', name: 'Collecte d\'énergie', place: 'Le Labyrinthe', map: null, target: 10, unit: 'orbes',
    rules: ['Ramasse les orbes dorés en marchant dessus. 10 pour gagner.', 'Touché : tu perds 3 orbes, qui tombent par terre.', 'Les portes à effets sont actives et 2 drones tirent sur tout le monde.'] },
  { id: 'rico', name: 'Ricochet mortel', place: 'La Salle des miroirs', map: 'miroirs', target: 3, unit: 'touches',
    rules: ['Tous les lasers rebondissent 4 fois sur les murs.', 'Après un rebond, ton propre laser peut te toucher : point pour l\'adversaire !', 'Le premier à 3 touches gagne.'] },
];
const arenaId = () => (G.mode === 'duel' && G.duel && G.duel.arena >= 0) ? ARENAS[G.duel.arena].id : '';
const mirrorT = t => idx(COLS - 1 - (t % COLS), (t / COLS) | 0);
const MIRCH = { A: 'B', K: 'L' };
function fullMap(rows) {
  const top = rows.map(r => r + [...r.slice(0, 15)].reverse().map(c => MIRCH[c] || c).join(''));
  return top.concat(top.slice(0, 9).reverse());
}
function genSymMaze() {
  const g = new Uint8Array(COLS * ROWS).fill(1), HX = 15;
  const stack = [[1, 9]]; g[idx(1, 9)] = 0;
  const dirs = [[2, 0], [-2, 0], [0, 2], [0, -2]];
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    let moved = false;
    for (const [dx, dy] of shuffle(dirs.slice())) {
      const nx = cx + dx, ny = cy + dy;
      if (nx > 0 && nx <= HX && ny > 0 && ny < ROWS - 1 && g[idx(nx, ny)] === 1) {
        g[idx(cx + dx / 2, cy + dy / 2)] = 0; g[idx(nx, ny)] = 0; stack.push([nx, ny]); moved = true; break;
      }
    }
    if (!moved) stack.pop();
  }
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < HX; x++) g[idx(COLS - 1 - x, y)] = g[idx(x, y)];
  const cand = [];
  for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x <= HX; x++) {
    if (g[idx(x, y)] !== 1) continue;
    const h = !g[idx(x - 1, y)] && !g[idx(x + 1, y)] && g[idx(x, y - 1)] && g[idx(x, y + 1)];
    const v = !g[idx(x, y - 1)] && !g[idx(x, y + 1)] && g[idx(x - 1, y)] && g[idx(x + 1, y)];
    if (h || v) cand.push(idx(x, y));
  }
  shuffle(cand);
  const nO = (cand.length * .22) | 0, nD = (cand.length * .14) | 0;
  for (let i = 0; i < nO + nD; i++) { const v = i < nO ? 0 : 2; g[cand[i]] = v; g[mirrorT(cand[i])] = v; }
  return g;
}

function buildArena() {
  const D = G.duel, A = ARENAS[D.arena];
  G.doors = []; G.doorAt.fill(0); G.drones = []; G.bullets = []; G.texts = []; Parts.clear();
  G.screen.fog = G.screen.mirror = G.screen.disco = 0;
  D.bases = []; D.zoneSpots = []; D.orbs = []; D.crystals = []; D.zone = null; D.orbT = 0;
  let spawns = [idx(1, 9), idx(COLS - 2, 9)];
  if (A.map) {
    const rows = fullMap(ARENA_MAPS[A.map]);
    G.grid = new Uint8Array(COLS * ROWS);
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const ch = rows[y][x], t = idx(x, y);
      G.grid[t] = ch === '#' ? 1 : ch === '%' ? 2 : 0;
      if (ch === 'A') spawns[0] = t; else if (ch === 'B') spawns[1] = t;
      else if (ch === 'K') D.bases[0] = t; else if (ch === 'L') D.bases[1] = t;
      else if (ch === 'Z') D.zoneSpots.push(t);
    }
  } else {
    G.grid = genSymMaze();
  }
  G.gridVer++;
  G.exit = -1; G.exitDist = null;
  D.spawns = spawns; D.prog = [0, 0];
  const dStart = bfs(spawns);
  if (A.id === 'orbs') {
    // portes symétriques : même effet des deux côtés, pour que ce soit équitable
    const cand = [];
    for (let y = 1; y < ROWS - 1; y++) for (let x = 2; x < 14; x++) {
      const t = idx(x, y), g = G.grid;
      if (g[t] !== 0 || dStart[t] < 3) continue;
      if (!g[t - 1] && !g[t + 1] && g[t - COLS] && g[t + COLS]) cand.push([x, y, 'h']);
      else if (!g[t - COLS] && !g[t + COLS] && g[t - 1] && g[t + 1]) cand.push([x, y, 'v']);
    }
    shuffle(cand);
    for (const [x, y, o] of cand) {
      if (G.doors.length >= 12) break;
      if (G.doors.some(d => Math.abs(d.x - x) < 3 && Math.abs(d.y - y) < 3)) continue;
      const fx = pickEffects().map(id => id === 'reinforce' ? 'jackpot' : id), phase = rnd() * 20, period = 6 + rnd() * 5;
      for (const xx of [x, COLS - 1 - x]) {
        G.doors.push({ x: xx, y, o, fx, phase, period, cool: 0, disguise: false, liar: false, lie: 'c' });
        G.doorAt[idx(xx, y)] = G.doors.length;
      }
    }
    spawnDrones(2, dStart);
    for (let i = 0; i < 3; i++) spawnOrbPair();
  }
  if (A.id === 'ctf') D.crystals = [0, 1].map(i => { const c = centerOf(D.bases[i]); return { x: c.x, y: c.y, carrier: -1 }; });
  if (A.id === 'zone') D.zone = { t: pick(D.zoneSpots), timer: 12, owner: -1, contested: false };
  G.players.forEach((p, i) => {
    const c = centerOf(spawns[i]);
    p.x = c.x; p.y = c.y; p.stun = 0; p.inv = 1; p.fx = {}; p.seq = []; p.tile = -1;
    p.ax = i ? -1 : 1; p.ay = 0;
  });
  G.flowKey = '';
  staticDirty = true;
}
function freeFloor(t) { return G.grid[t] === 0 && !G.doorAt[t] && !G.duel.orbs.some(o => o.t === t); }
function spawnOrbPair() {
  for (let k = 0; k < 40; k++) {
    const x = 1 + ((rnd() * 14) | 0), y = 1 + ((rnd() * (ROWS - 2)) | 0), t = idx(x, y), m = mirrorT(t);
    if (!freeFloor(t) || !freeFloor(m)) continue;
    if (G.players.some(p => Math.abs(tileOf(p) % COLS - x) + Math.abs(((tileOf(p) / COLS) | 0) - y) < 3)) continue;
    for (const tt of [t, m]) { const c = centerOf(tt); G.duel.orbs.push({ t: tt, x: c.x, y: c.y }); }
    return;
  }
}
function dropOrbs(p, n) {
  const tx = (p.x / T) | 0, ty = (p.y / T) | 0, spots = [];
  for (let y = ty - 2; y <= ty + 2; y++) for (let x = tx - 2; x <= tx + 2; x++) {
    if (x < 1 || y < 1 || x >= COLS - 1 || y >= ROWS - 1) continue;
    const t = idx(x, y); if (freeFloor(t) && t !== tileOf(p)) spots.push(t);
  }
  shuffle(spots);
  for (let i = 0; i < n && i < spots.length; i++) { const c = centerOf(spots[i]); G.duel.orbs.push({ t: spots[i], x: c.x, y: c.y }); Parts.burst(c.x, c.y, C.gold, 8, 120); }
}
function carrying(p) { return arenaId() === 'ctf' && G.duel.crystals.some(c => c.carrier === p.i); }

function updateDuel(dt) {
  const D = G.duel; if (!D || D.phase !== 'play') return;
  const A = ARENAS[D.arena];
  if (A.id === 'ctf') {
    for (const p of G.players) {
      const enemy = D.crystals[1 - p.i];
      if (enemy.carrier < 0 && p.stun <= 0 && Math.hypot(p.x - enemy.x, p.y - enemy.y) < 20) {
        enemy.carrier = p.i; Sound.door('c');
        banner(`${p.name.toUpperCase()} VOLE LE CRISTAL`, p.color, 1.6);
        hint(`<b style="color:${p.color}">${esc(p.name)}</b> porte le cristal : ramène-le sur ta base ! L'autre doit le toucher pour le faire tomber.`, p.color, 'Cristal', true);
        log(`${p.name} vole le cristal`, p.color);
      }
      if (enemy.carrier === p.i) {
        enemy.x = p.x; enemy.y = p.y - 18;
        const home = centerOf(D.bases[p.i]);
        if (Math.hypot(p.x - home.x, p.y - home.y) < 22) {
          D.prog[p.i]++; enemy.carrier = -1;
          const c = centerOf(D.bases[1 - p.i]); enemy.x = c.x; enemy.y = c.y;
          Sound.secret(); Parts.burst(home.x, home.y, p.color, 40, 280);
          banner(`CAPTURE ! ${p.name.toUpperCase()} ${D.prog[p.i]}/${A.target}`, p.color, 2);
          log(`${p.name} capture le cristal (${D.prog[p.i]}/${A.target})`, p.color);
        }
      }
    }
  } else if (A.id === 'zone') {
    const z = D.zone;
    z.timer -= dt;
    if (z.timer <= 0) {
      const others = D.zoneSpots.filter(t => t !== z.t);
      z.t = pick(others); z.timer = 12; Sound.door('v');
      const c = centerOf(z.t); Parts.burst(c.x, c.y, C.white, 30, 220);
      hint('La zone a bougé ! Suis le cercle lumineux.', C.white, 'Zone');
    }
    const c = centerOf(z.t);
    const inside = G.players.filter(p => p.stun <= 0 && Math.hypot(p.x - c.x, p.y - c.y) < 52);
    z.contested = inside.length > 1;
    z.owner = inside.length === 1 ? inside[0].i : -1;
    if (inside.length === 1) D.prog[z.owner] = Math.min(A.target, D.prog[z.owner] + 7 * dt);
  } else if (A.id === 'orbs') {
    for (const p of G.players) {
      if (p.stun > 0) continue;
      for (let i = D.orbs.length - 1; i >= 0; i--) {
        const o = D.orbs[i];
        if (Math.hypot(p.x - o.x, p.y - o.y) < 18) {
          D.orbs.splice(i, 1); D.prog[p.i]++;
          Parts.burst(o.x, o.y, C.gold, 14, 160); Sound.tick();
          floatText(o.x, o.y - 10, `${D.prog[p.i]}/${A.target}`, p.color);
        }
      }
    }
    D.orbT -= dt;
    if (D.orbs.length < 6 && D.orbT <= 0) { spawnOrbPair(); D.orbT = 1.5; }
  }
  for (const p of G.players) if (D.prog[p.i] >= A.target) return endRound(p.i, `${p.name} atteint ${A.unit === '%' ? '100 %' : A.target + ' ' + A.unit}`);
}

function onDuelHit(victim, by) {
  const D = G.duel; if (!D || D.phase !== 'play') return;
  const A = ARENAS[D.arena];
  if (A.id === 'elim' || A.id === 'rico') {
    const scorer = by === victim.i ? 1 - victim.i : by;
    if (scorer >= 0) {
      D.prog[scorer]++;
      const s = G.players[scorer];
      floatText(s.x, s.y - 30, `${D.prog[scorer]}/${A.target}`, s.color, 18);
      if (by === victim.i) { log(`${victim.name} se touche tout seul ! Point pour ${s.name}`, C.mag); hint('Auto-touche : ton laser a rebondi sur toi. Point pour l\'adversaire.', C.mag, 'Ricochet', true); }
    }
  } else if (A.id === 'ctf') {
    const c = D.crystals[1 - victim.i];
    if (c.carrier === victim.i) {
      c.carrier = -1; const h = centerOf(D.bases[1 - victim.i]); c.x = h.x; c.y = h.y;
      log(`${victim.name} lâche le cristal, il retourne à sa base`, C.mag);
      banner('CRISTAL RENDU', G.players[1 - victim.i].color, 1.4);
    }
  } else if (A.id === 'orbs') {
    const n = Math.min(3, D.prog[victim.i]);
    if (n > 0) { D.prog[victim.i] -= n; dropOrbs(victim, n); floatText(victim.x, victim.y - 30, `−${n} orbes`, C.red, 15); }
  }
}

let selArena = 'all';
function startDuelMatch() {
  const order = selArena === 'all' ? [0, 1, 2, 3, 4] : [+selArena];
  G.duel = { round: 0, order, wins: [0, 0], arena: order[0], prog: [0, 0], phase: 'intro', history: [] };
  startRound();
}
function startRound() {
  const D = G.duel;
  D.arena = D.order[D.round]; D.phase = 'intro';
  G.level = D.round + 1;
  buildArena();
  G.timer = MODES.duel.time;
  G.countdown = 6;
  const A = ARENAS[D.arena];
  $('#rcTop').textContent = D.order.length > 1 ? `Manche ${D.round + 1} / ${D.order.length}` : 'Manche unique';
  $('#rcTitle').textContent = A.name;
  $('#rcPlace').textContent = `Arène : ${A.place}`;
  $('#rcRules').innerHTML = A.rules.map(r => `<li>${esc(r)}</li>`).join('');
  $('#rcScore').innerHTML = D.order.length > 1 ? `<span style="color:${PCOL[0]}">${esc(G.players[0].name)} ${D.wins[0]}</span> – <span style="color:${PCOL[1]}">${D.wins[1]} ${esc(G.players[1].name)}</span>` : '';
  $('#roundCard').classList.remove('hidden', 'result');
  $('#goalText').innerHTML = `<b>${esc(A.name)}</b> : ${esc(A.rules[0])} ${esc(A.rules[1])}`;
  $('#gbMode').textContent = `Duel · ${A.name}`;
  log(`Manche ${D.round + 1} : ${A.name}`, C.vio);
}
function endRound(w, reason) {
  const D = G.duel; if (!D || D.phase !== 'play') return;
  D.phase = 'end';
  if (w >= 0) D.wins[w]++;
  D.history.push({ arena: D.arena, winner: w });
  G.countdown = 4;
  G.bullets = [];
  const win = w >= 0 ? G.players[w] : null;
  Sound.level();
  $('#rcTop').textContent = `Fin de la manche ${D.round + 1}`;
  $('#rcTitle').textContent = win ? `${win.name} gagne la manche` : 'Égalité';
  $('#rcTitle').style.color = win ? win.color : '';
  $('#rcPlace').textContent = reason;
  $('#rcRules').innerHTML = '';
  $('#rcScore').innerHTML = `<span style="color:${PCOL[0]}">${esc(G.players[0].name)} ${D.wins[0]}</span> – <span style="color:${PCOL[1]}">${D.wins[1]} ${esc(G.players[1].name)}</span>`;
  $('#roundCard').classList.remove('hidden'); $('#roundCard').classList.add('result');
  log(win ? `${win.name} remporte la manche` : 'Manche nulle', win ? win.color : C.white);
}
function onCountdownEnd() {
  const D = G.duel;
  if (G.mode !== 'duel' || !D) return Sound.go();
  if (D.phase === 'intro') { D.phase = 'play'; $('#roundCard').classList.add('hidden'); $('#rcTitle').style.color = ''; Sound.go(); banner(`GO · ${ARENAS[D.arena].name.toUpperCase()}`, C.cyan, 1.2); return; }
  if (D.phase === 'end') {
    D.round++;
    const need = Math.floor(D.order.length / 2) + 1;
    $('#rcTitle').style.color = '';
    if (D.wins[0] >= need || D.wins[1] >= need || D.round >= D.order.length) { $('#roundCard').classList.add('hidden'); return endGame(true); }
    startRound();
  }
}
function timeoutRound() {
  const D = G.duel, [a, b] = D.prog;
  const A = ARENAS[D.arena], f = v => A.unit === '%' ? `${v | 0} %` : `${v} ${A.unit}`;
  if (a === b || (A.unit === '%' && (a | 0) === (b | 0))) return endRound(-1, `Temps écoulé à égalité (${f(a)} partout) : personne ne marque.`);
  const w = a > b ? 0 : 1;
  endRound(w, `Temps écoulé : ${G.players[w].name} mène ${f(Math.max(a, b))} contre ${f(Math.min(a, b))}.`);
}

function drawDuel() {
  const D = G.duel; if (!D || G.mode !== 'duel') return;
  const A = ARENAS[D.arena], t = G.elapsed;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (A.id === 'ctf' && D.bases && D.bases.length === 2) {
    for (let i = 0; i < 2; i++) {
      const h = centerOf(D.bases[i]), col = PCOL[i];
      ctx.globalCompositeOperation = 'lighter'; drawGlow(col, h.x, h.y, 30); ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.lineDashOffset = t * 20;
      ctx.beginPath(); ctx.arc(h.x, h.y, 14, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = col; ctx.font = '700 8px Orbitron, sans-serif'; ctx.fillText('BASE', h.x, h.y - 22);
    }
    (D.crystals || []).forEach((c, i) => {
      const col = PCOL[i], y = c.y + Math.sin(t * 4 + i) * 2;
      ctx.globalCompositeOperation = 'lighter'; drawGlow(col, c.x, y, 22); ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(c.x, y - 9); ctx.lineTo(c.x + 6, y); ctx.lineTo(c.x, y + 9); ctx.lineTo(c.x - 6, y); ctx.closePath(); ctx.fill(); ctx.stroke();
    });
  }
  if (A.id === 'zone' && D.zone) {
    const z = D.zone, c = centerOf(z.t);
    const blink = z.timer < 2 && ((t * 8) | 0) % 2 === 0;
    const col = z.contested ? C.white : z.owner >= 0 ? PCOL[z.owner] : C.green;
    if (!blink) {
      ctx.fillStyle = hexA(col, .12); ctx.beginPath(); ctx.arc(c.x, c.y, 52, 0, 6.283); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.setLineDash([10, 6]); ctx.lineDashOffset = -t * 30;
      ctx.beginPath(); ctx.arc(c.x, c.y, 52, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.strokeStyle = hexA(col, .9); ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(c.x, c.y, 58, -1.57, -1.57 + 6.283 * (z.timer / 12)); ctx.stroke();
    ctx.fillStyle = col; ctx.font = '700 10px Orbitron, sans-serif';
    ctx.fillText(z.contested ? 'CONTESTÉ' : 'ZONE', c.x, c.y - 66);
  }
  if (A.id === 'orbs') {
    ctx.globalCompositeOperation = 'lighter';
    for (const o of D.orbs) drawGlow(C.gold, o.x, o.y, 16);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#fff6d6';
    for (const o of D.orbs) { ctx.beginPath(); ctx.arc(o.x, o.y + Math.sin(t * 5 + o.t) * 1.5, 4, 0, 6.283); ctx.fill(); }
  }
  // barres de progression en haut de l'arène
  const bw = 220, bh = 8, y = 8;
  for (let i = 0; i < 2; i++) {
    const p = G.players[i]; if (!p) continue;
    const x = i ? W - bw - 40 : 40, pct = clamp(D.prog[i] / A.target, 0, 1);
    ctx.fillStyle = 'rgba(5,4,15,.75)'; ctx.fillRect(x - 4, y - 3, bw + 8, bh + 6);
    ctx.fillStyle = hexA(p.color, .25); ctx.fillRect(x, y, bw, bh);
    ctx.fillStyle = p.color; ctx.fillRect(i ? x + bw * (1 - pct) : x, y, bw * pct, bh);
  }
}

function spawnDrones(n, dStart) {
  const ds = dStart || bfs(G.players.map(tileOf));
  const spots = [];
  for (let t = 0; t < ds.length; t++) if (ds[t] >= 9 && t !== G.exit) spots.push(t);
  shuffle(spots);
  for (let i = 0; i < n && i < spots.length; i++) {
    const c = centerOf(spots[i]);
    G.drones.push({ x: c.x, y: c.y, tx: c.x, ty: c.y, last: -1, off: dStart ? 0 : 0.6, cd: 1.2 + rnd() * 1.5,
      warn: 0, ang: 0, bob: rnd() * 6, speed: Math.min(150, 78 + G.level * 7) });
    if (!dStart) Parts.burst(c.x, c.y, C.red, 18, 160);
  }
}

/* =========================================================
   JOUEURS
   ========================================================= */
function makePlayer(i, name) {
  return { i, name, color: PCOL[i], x: 0, y: 0, r: 10, ax: 1, ay: 0, stun: 0, inv: 0, cd: 0, bcd: 0,
    score: 0, combo: 1, comboT: 0, doors: 0, shots: 0, hits: 0, tagged: 0, breaches: 0, fx: {}, seq: [], tile: -1, char: null };
}
function giveFx(p, id, dur) { p.fx[id] = Math.max(p.fx[id] || 0, 0) + dur; }
function bumpCombo(p) { p.combo = Math.min(8, p.combo + 1); p.comboT = 4; }
function addScore(p, v, mult) {
  if (v > 0 && mult) v *= p.combo;
  if (v > 0 && p.char === 'richard') v = Math.round(v * 1.25);
  if (p.fx.invert > 0) v = -v;
  p.score += v;
  floatText(p.x, p.y - 18, (v >= 0 ? '+' : '') + v, v >= 0 ? C.cyan : C.mag);
  return v;
}
function addTime(p, s) {
  if (G.mode === 'chrono') G.clock = Math.max(0, G.clock - s);
  else if (G.mode === 'arcade' || G.mode === 'campagne' || G.mode === 'carnage') G.timer = Math.max(0, G.timer + s);
  else { addScore(p, s > 0 ? 150 : -150, false); return; }
  floatText(p.x, p.y - 32, (s > 0 ? '+' : '') + s + ' s', s > 0 ? C.green : C.red);
}
function teleport(p) {
  const far = bfs(G.drones.filter(d => d.off <= 0).map(tileOf));
  const spots = [];
  for (let t = 0; t < far.length; t++) if (G.grid[t] === 0 && !G.doorAt[t] && t !== G.exit && (far[t] < 0 || far[t] > 4)) spots.push(t);
  const c = centerOf(pick(spots));
  Parts.burst(p.x, p.y, C.vio, 24, 200);
  p.x = c.x; p.y = c.y; p.tile = tileOf(p); p.inv = Math.max(p.inv, 1);
  Parts.burst(p.x, p.y, C.vio, 24, 200);
}
function swapPlayers(p) {
  const o = G.players.find(q => q !== p);
  if (!o) return teleport(p);
  [p.x, o.x] = [o.x, p.x]; [p.y, o.y] = [o.y, p.y];
  p.tile = tileOf(p); o.tile = tileOf(o);
  Parts.burst(p.x, p.y, C.vio, 20, 180); Parts.burst(o.x, o.y, C.vio, 20, 180);
}

/* =========================================================
   ENTRÉES
   ========================================================= */
const keys = new Set();
const tapped = new Set();   // appuis brefs entre deux frames : jamais perdus
const BIND = [
  { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], fire: ['Space'], breach: ['KeyE'] },
  { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], fire: ['Enter', 'NumpadEnter', 'Numpad0', 'ShiftRight'], breach: ['ControlRight', 'Numpad1', 'Slash'] },
];
const SOLO = { up: [...BIND[0].up, ...BIND[1].up], down: [...BIND[0].down, ...BIND[1].down], left: [...BIND[0].left, ...BIND[1].left],
  right: [...BIND[0].right, ...BIND[1].right], fire: ['Space', 'Enter', 'NumpadEnter'], breach: ['KeyE', 'ShiftLeft', 'ShiftRight'] };
const any = list => list.some(k => keys.has(k) || tapped.has(k));
const mouse = { on: false, x: 0, y: 0, down: false, right: false, tapL: false, tapR: false };
const touch = { x: 0, y: 0, fire: false, breach: false, active: false };

function inputFor(p) {
  const b = G.mode === 'duel' ? BIND[p.i] : SOLO;
  let dx = (any(b.right) ? 1 : 0) - (any(b.left) ? 1 : 0);
  let dy = (any(b.down) ? 1 : 0) - (any(b.up) ? 1 : 0);
  let fire = any(b.fire), breach = any(b.breach);
  if (p.i === 0 && G.mode !== 'duel') {
    if (touch.active) { dx = touch.x; dy = touch.y; }
    if (tapped.has('touch-fire')) fire = true;
    if (tapped.has('touch-breach')) breach = true;
    fire = fire || touch.fire || mouse.down || mouse.tapL;
    breach = breach || touch.breach || mouse.right || mouse.tapR;
  }
  return { dx, dy, fire, breach };
}

addEventListener('keydown', e => {
  if (rulesOpen) { if (['Escape', 'KeyH', 'Enter', 'Space'].includes(e.code)) { e.preventDefault(); closeRules(); } return; }
  if (e.target.tagName === 'INPUT') { if (e.code === 'Enter') startGame(); return; }
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.repeat) return;
  tapped.add(e.code);
  if (G.state === 'play' && G.mode === 'duel' && G.duel && G.duel.phase !== 'play' && ['Space', 'Enter', 'NumpadEnter'].includes(e.code)) { G.countdown = Math.min(G.countdown, .3); return; }
  if (e.code === 'KeyR' && (G.state === 'play' || G.state === 'over')) startGame();
  else if ((e.code === 'Escape' || e.code === 'KeyP') && G.state === 'play') setPause(true);
  else if ((e.code === 'Escape' || e.code === 'KeyP') && G.state === 'pause') setPause(false);
  else if (e.code === 'KeyH') openRules();
  else if (e.code === 'KeyF') { perf.show = !perf.show; $('#fps').classList.toggle('hidden', !perf.show); try { localStorage.setItem('neonDedale.fps', perf.show ? '1' : '0'); } catch (err) { /* rien */ } }
  else if (e.code === 'KeyM') toggleMusic();
  else if (e.code === 'KeyN') toggleSfx();
  else if (e.code === 'Enter' && G.state === 'menu') startGame();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); mouse.down = mouse.right = false; });

const canvas = $('#game');
function toGame(ev) {
  const r = canvas.getBoundingClientRect();
  let x = (ev.clientX - r.left) / r.width * W;
  if (G.screen.mirror > 0) x = W - x;
  return { x, y: (ev.clientY - r.top) / r.height * H };
}
canvas.addEventListener('pointermove', e => { if (e.pointerType !== 'mouse') return; const p = toGame(e); mouse.x = p.x; mouse.y = p.y; mouse.on = true; });
canvas.addEventListener('pointerleave', () => { mouse.on = false; mouse.down = mouse.right = false; });
canvas.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'mouse') return;
  const p = toGame(e); mouse.x = p.x; mouse.y = p.y; mouse.on = true;
  if (e.button === 2) mouse.right = mouse.tapR = true; else mouse.down = mouse.tapL = true;
});
addEventListener('pointerup', e => { if (e.pointerType === 'mouse') { if (e.button === 2) mouse.right = false; else mouse.down = false; } });
canvas.addEventListener('contextmenu', e => e.preventDefault());

// Joystick tactile
if ('ontouchstart' in window || navigator.maxTouchPoints > 0) document.body.classList.add('is-touch');
{
  const stick = $('#stick'), knob = $('#knob');
  let id = null;
  const set = e => {
    const r = stick.getBoundingClientRect();
    let x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2);
    const m = Math.hypot(x, y), max = r.width / 2 - 10;
    if (m > max) { x = x / m * max; y = y / m * max; }
    knob.style.transform = `translate(${x}px,${y}px)`;
    touch.x = Math.abs(x) > 10 ? x / max : 0; touch.y = Math.abs(y) > 10 ? y / max : 0;
  };
  stick.addEventListener('pointerdown', e => { id = e.pointerId; stick.setPointerCapture(id); touch.active = true; set(e); });
  stick.addEventListener('pointermove', e => { if (e.pointerId === id) set(e); });
  const end = e => { if (e.pointerId !== id) return; id = null; touch.active = false; touch.x = touch.y = 0; knob.style.transform = ''; };
  stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
  const hold = (el, k) => {
    el.addEventListener('pointerdown', e => { e.preventDefault(); touch[k] = true; tapped.add('touch-' + k); Sound.init(); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(t => el.addEventListener(t, () => touch[k] = false));
  };
  hold($('#tFire'), 'fire'); hold($('#tBreach'), 'breach');
}

/* =========================================================
   PARTICULES (pool)
   ========================================================= */
const Parts = (() => {
  const MAX = 900, P = [];
  for (let i = 0; i < MAX; i++) P.push({ x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, col: '', s: 2 });
  let n = 0;
  return {
    clear() { n = 0; },
    add(x, y, vx, vy, life, col, s) { if (n >= MAX) return; const p = P[n++]; p.x = x; p.y = y; p.vx = vx; p.vy = vy; p.life = p.max = life; p.col = col; p.s = s; },
    burst(x, y, col, count, spd) {
      for (let i = 0; i < count; i++) { const a = rnd() * 6.283, v = spd * (.3 + rnd() * .7); this.add(x, y, Math.cos(a) * v, Math.sin(a) * v, .35 + rnd() * .45, col, 1.5 + rnd() * 2.5); }
    },
    update(dt) {
      for (let i = n - 1; i >= 0; i--) {
        const p = P[i]; p.life -= dt;
        if (p.life <= 0) { const t = P[--n]; P[n] = p; P[i] = t; continue; }
        p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= .92; p.vy *= .92;
      }
    },
    draw(c) {
      for (let i = 0; i < n; i++) {
        const p = P[i]; c.globalAlpha = p.life / p.max; c.fillStyle = p.col;
        c.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
      }
      c.globalAlpha = 1;
    },
  };
})();
function floatText(x, y, txt, col, size = 14) { G.texts.push({ x, y, txt, col, life: 1.1, size }); if (G.texts.length > 30) G.texts.shift(); }

let bannerT = 0;
function banner(txt, col = C.vio, dur = 1.6) {
  const b = $('#banner'); b.textContent = txt; b.style.setProperty('--c', col); b.classList.add('show'); bannerT = dur;
}
function log(txt, col) {
  const ul = $('#log');
  if (ul.firstElementChild?.classList.contains('muted')) ul.innerHTML = '';
  const li = document.createElement('li'); li.textContent = txt; if (col) li.style.setProperty('--c', col);
  ul.prepend(li);
  while (ul.children.length > 7) ul.lastElementChild.remove();
}

/* =========================================================
   AIDE : astuces contextuelles + règles
   ========================================================= */
const hintsSeen = new Set();
let hintT = 0;
function hint(html, col = C.cyan, tag = 'Astuce', force = false, onceKey = null) {
  if (onceKey) { if (hintsSeen.has(onceKey)) return; hintsSeen.add(onceKey); }
  if (!force && hintT > 2.5 && !onceKey) return;
  const el = $('#hint');
  el.style.setProperty('--hc', col);
  $('#hintTag').textContent = tag;
  $('#hintText').innerHTML = html;
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
  hintT = 5;
}
function near(p, test, radius) {
  const tx = (p.x / T) | 0, ty = (p.y / T) | 0;
  for (let y = ty - radius; y <= ty + radius; y++) for (let x = tx - radius; x <= tx + radius; x++) {
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
    const r = test(idx(x, y)); if (r) return r;
  }
  return null;
}
function contextHints() {
  if (hintT > 0) return;            // on laisse le temps de lire
  const p = G.players[0];
  if (!p) return;
  if (!hintsSeen.has('door')) {
    const di = near(p, t => G.doorAt[t], 2);
    if (di) {
      const k = shownKind(G.doors[di - 1]);
      return hint(`Une <b>porte</b> devant toi (${KIND[k].label.toLowerCase()}). Passe dedans pour déclencher son effet. Cyan = bonus, rose = malus, violet = chaos, blanc = mystère.`, KIND[k].col, 'Porte', false, 'door');
    }
  }
  if (!hintsSeen.has('drone')) {
    const d = G.drones.find(d => d.off <= 0 && Math.hypot(d.x - p.x, d.y - p.y) < 300 && lineOfSight(d.x, d.y, p.x, p.y));
    if (d) return hint('<b>Drone repéré !</b> Tire-lui dessus (clic ou Espace) : +150 pts. Son œil devient blanc juste avant qu\'il tire.', C.red, 'Danger', false, 'drone');
  }
  if (!hintsSeen.has('crack') && near(p, t => G.grid[t] === 2 || G.grid[t] === 3, 1)) {
    return hint('<b>Mur fissuré</b> à côté de toi. Vise-le et appuie sur <kbd>E</kbd> (ou clic droit) : il peut céder et ouvrir un raccourci… ou être blindé (−3 s).', C.vio, 'Brèche', false, 'crack');
  }
  if (!hintsSeen.has('combo') && p.combo >= 3) return hint(`<b>Combo x${p.combo}</b> : tes points sont multipliés. Enchaîne portes et drones en moins de 4 s pour le garder.`, C.gold, 'Combo', false, 'combo');
  if (!hintsSeen.has('late') && G.mode === 'arcade' && G.timer < 15) return hint('Plus que 15 secondes ! En arcade, atteindre la sortie rend 12 s.', C.mag, 'Temps', false, 'late');
  if (!hintsSeen.has('exitnear') && G.exitDist && G.exitDist[tileOf(p)] >= 0 && G.exitDist[tileOf(p)] <= 6) return hint('La <b class="exit-word">EXIT</b> est toute proche : fonce dedans pour passer au labyrinthe suivant.', C.green, 'Sortie', false, 'exitnear');
}

let rulesOpen = false, rulesFromPlay = false;
function renderRulesFx() {
  const names = { c: 'Portes bonus', m: 'Portes malus', v: 'Portes chaos' };
  $('#rulesFx').innerHTML = ['c', 'm', 'v'].map(k => `<div class="fx-col" style="--c:${KIND[k].col}"><h4>${names[k]}</h4><dl>${
    FX_BY_KIND[k].map(id => `<dt><span>${FX[id].icon}</span>${esc(FX[id].name)}</dt><dd>${esc(FX[id].desc)}</dd>`).join('')}</dl></div>`).join('');
}
function renderRulesDuel() {
  $('#rulesDuel').innerHTML = ARENAS.map((A, i) => `<div class="arena-rule"><h4><i>${i + 1}</i>${esc(A.name)} <small>${esc(A.place)}</small></h4><ul>${A.rules.map(r => `<li>${esc(r)}</li>`).join('')}</ul></div>`).join('');
}
function openRules() {
  if (rulesOpen) return;
  rulesFromPlay = G.state === 'play';
  if (rulesFromPlay) setPause(true);
  rulesOpen = true;
  $('#rules').classList.remove('hidden');
  $('.rules-box').scrollTop = 0;
  $('#btnRulesOk').focus({ preventScroll: true });
}
function closeRules() {
  rulesOpen = false;
  $('#rules').classList.add('hidden');
  try { localStorage.setItem('neonDedale.seenRules', '1'); } catch (e) { /* rien */ }
  if (rulesFromPlay && G.state === 'pause') setPause(false);
  rulesFromPlay = false;
}
function goalText() {
  if (G.boss) return '<b>Boss final</b> : vide la barre de vie du Gardien avant la fin du temps. Esquive ses anneaux de lasers.';
  if (G.mode === 'campagne') return `Étage ${G.level} sur ${MODES.campagne.levels} : atteins la <b class="exit-word">EXIT</b>. Chaque étage rend 20 s. Au bout : le boss.`;
  if (G.mode === 'carnage') return `Vague ${G.level} : détruis tous les drones. Chaque drone détruit = +2 s, chaque vague finie = +8 s. Tiens le plus longtemps possible.`;
  if (G.mode === 'chrono') return `Labyrinthe ${G.level} sur ${MODES.chrono.levels} : atteins la sortie verte <b class="exit-word">EXIT</b> le plus vite possible.`;
  if (G.mode === 'duel') return 'Sois le premier sur la <b class="exit-word">EXIT</b> au centre (+600) et touche ton adversaire (+200). 2 minutes.';
  return 'Atteins la sortie verte <b class="exit-word">EXIT</b> (en bas à droite) avant la fin du temps, en marquant un max de points.';
}

/* =========================================================
   LOGIQUE
   ========================================================= */
function moveEntity(e, dx, dy, r) {
  if (dx) { const nx = e.x + dx; if (!hitsWall(nx, e.y, r)) e.x = nx; else if (!dy) slide(e, 'y', dx, r); }
  if (dy) { const ny = e.y + dy; if (!hitsWall(e.x, ny, r)) e.y = ny; else if (!dx) slide(e, 'x', dy, r); }
}
// Aide aux virages : on recentre doucement sur le couloir si l'ouverture est juste à côté
function slide(e, axis, d, r) {
  const step = Math.abs(d);
  if (axis === 'y') {
    const cy = (((e.y / T) | 0) + .5) * T;
    if (solidAt(e.x + Math.sign(d) * (r + 4), cy)) return;
    const diff = cy - e.y; if (Math.abs(diff) < .5) return;
    const ny = e.y + Math.sign(diff) * Math.min(step, Math.abs(diff)); if (!hitsWall(e.x, ny, r)) e.y = ny;
  } else {
    const cx = (((e.x / T) | 0) + .5) * T;
    if (solidAt(cx, e.y + Math.sign(d) * (r + 4))) return;
    const diff = cx - e.x; if (Math.abs(diff) < .5) return;
    const nx = e.x + Math.sign(diff) * Math.min(step, Math.abs(diff)); if (!hitsWall(nx, e.y, r)) e.x = nx;
  }
}

function fire(p, breach) {
  let ax = p.ax, ay = p.ay;
  if (p.fx.backfire > 0) { ax = -ax; ay = -ay; }
  if (breach) {
    p.bcd = 0.9; p.breaches++;
    G.bullets.push({ x: p.x + ax * 12, y: p.y + ay * 12, vx: ax * 380, vy: ay * 380, owner: p.i, life: 2, bounce: 0, breach: true });
    Sound.breach(); return;
  }
  if (p.char === 'tony') return melee(p);
  p.cd = p.fx.rapid > 0 ? 0.1 : p.char === 'richard' ? 0.16 : p.char === 'rasmus' ? 0.42 : 0.26; p.shots++;
  const snipe = p.char === 'rasmus';
  const angs = p.fx.triple > 0 ? [-0.2, 0, 0.2] : [0];
  const base = Math.atan2(ay, ax);
  const rico = arenaId() === 'rico';
  if (rico) p.cd = Math.max(p.cd, 0.4);
  for (const da of angs) {
    const a = base + da, sp = rico ? 480 : snipe ? 980 : 640;
    G.bullets.push({ x: p.x + Math.cos(a) * 14, y: p.y + Math.sin(a) * 14, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      owner: p.i, life: rico ? 2.4 : snipe ? 1.2 : 1.1, bounce: rico ? 4 : p.fx.ricochet > 0 ? 3 : 0, breach: false, pierce: snipe, hitList: snipe ? [] : null });
  }
  Parts.add(p.x + ax * 16, p.y + ay * 16, 0, 0, .08, '#fff', 7);
  Sound.shoot();
}

function melee(p) {
  p.cd = p.fx.rapid > 0 ? 0.2 : 0.38; p.shots++;
  const R = 64;
  for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283; Parts.add(p.x + Math.cos(a) * 14, p.y + Math.sin(a) * 14, Math.cos(a) * 420, Math.sin(a) * 420, .16, '#ff9a3d', 3); }
  G.shake = Math.max(G.shake, .18);
  Sound.punch();
  let hit = false;
  for (const d of G.drones) if (d.off <= 0 && !d.dead && Math.hypot(d.x - p.x, d.y - p.y) < R) { droneHit(d, p); hit = true; }
  if (G.boss && G.boss.hp > 0 && Math.hypot(G.boss.x - p.x, G.boss.y - p.y) < G.boss.r + R - 14) { bossHit(3, p); hit = true; }
  if (hit) floatText(p.x, p.y - 26, 'K.O. !', '#ff9a3d', 16);
}

function hitPlayer(p, by) {
  if (p.inv > 0 || G.countdown > 0) return;
  if (p.fx.shield > 0) { p.fx.shield = 0; p.inv = 0.8; floatText(p.x, p.y - 20, 'BOUCLIER', C.cyan); Parts.burst(p.x, p.y, C.cyan, 20, 220); Sound.bounce(); return; }
  p.stun = G.mode === 'duel' ? 1.2 : 0.9; p.inv = 2.2; p.tagged++; p.combo = 1;
  if (G.mode === 'duel') {
    const DUEL_HIT = { elim: 'un point pour l\'adversaire', ctf: 'si tu portais le cristal, il retourne chez l\'adversaire', zone: 'tu ne remplis plus la zone tant que tu es bloqué', orbs: 'tu perds 3 orbes, ramasse-les vite', rico: 'un point pour l\'adversaire' };
    hint(`<b>${esc(p.name)}</b> touché : bloqué 1 s, ${DUEL_HIT[arenaId()] || ''}.`, p.color, 'Touché', false, 'hit' + p.i);
  } else hint('Touché ! Tu es bloqué 1 s, tu perds 100 pts et ton combo retombe à x1. Surveille l\'œil des drones : il devient blanc juste avant le tir.', C.red, 'Touché', false, 'hit');
  addScore(p, -100, false);
  Parts.burst(p.x, p.y, p.color, 26, 260);
  G.shake = Math.max(G.shake, .35);
  Sound.hurt();
  if (by >= 0 && by !== p.i) {
    const s = G.players[by]; s.hits++; bumpCombo(s); addScore(s, 200, true);
    log(`${s.name} touche ${p.name} !`, s.color);
  }
  if (G.mode === 'duel') onDuelHit(p, by);
}

function droneHit(d, p) {
  d.off = 5; d.warn = 0; p.hits++; bumpCombo(p); addScore(p, 150, true);
  if (G.mode === 'carnage' || (G.boss && G.boss.hp > 0)) { d.dead = true; if (G.mode === 'carnage') { G.timer += 2; floatText(d.x, d.y - 16, '+2 s', C.green, 13); } }
  Parts.burst(d.x, d.y, C.red, 22, 240); Parts.burst(d.x, d.y, '#fff', 8, 120);
  Sound.droneHit();
}

function breachHit(b, ox, oy) {
  const tx = (b.x / T) | 0, ty = (b.y / T) | 0;
  const t = idx(tx, ty), p = G.players[b.owner];
  const border = tx <= 0 || ty <= 0 || tx >= COLS - 1 || ty >= ROWS - 1;
  if (!border && (G.grid[t] === 2 || (G.grid[t] === 3 && p.char === 'donjuan'))) {
    G.grid[t] = 0; G.gridVer++; staticDirty = true; G.flowKey = ''; G.exitDist = bfs([G.exit]);
    const c = centerOf(t);
    Parts.burst(c.x, c.y, C.vio, 40, 300); Parts.burst(c.x, c.y, C.cyan, 20, 200);
    G.shake = Math.max(G.shake, .4);
    addScore(p, 80, true); floatText(c.x, c.y - 14, 'RACCOURCI !', C.green, 16);
    log(`${p.name} ouvre un raccourci`, C.green);
    hint('Raccourci ouvert : ce mur fissuré était destructible (+80 pts).', C.green, 'Brèche', false, 'breachok');
    Sound.breachOk();
  } else {
    Parts.burst(ox, oy, '#8a86b8', 14, 140);
    floatText(ox, oy - 10, 'MUR BLINDÉ −3 s', C.red, 13);
    addTime(p, -3);
    hint(G.grid[t] === 3 ? 'Raté : ce mur fissuré était blindé (−3 s). Les vrais murs destructibles se ressemblent : c\'est un pari.' : 'Raté : la brèche ne marche que sur les murs fissurés, et seulement certains cèdent (−3 s).', C.red, 'Brèche', false, 'breachko');
    Sound.breachFail();
  }
}

function crossDoor(p, d) {
  d.cool = 9; p.doors++;
  const id = doorFx(d), fx = FX[id];
  bumpCombo(p);
  addScore(p, 50, true);
  if (fx.dur) { if (fx.screen) G.screen[id] = Math.max(G.screen[id], 0) + fx.dur; else giveFx(p, id, fx.dur); }
  if (fx.run) fx.run(p);
  if (p.char === 'donjuan') {
    let n = 0;
    for (const dr of G.drones) if (dr.off <= 0 && !dr.dead && Math.hypot(dr.x - p.x, dr.y - p.y) < 150) { dr.off = 5; dr.warn = 0; n++; addScore(p, 80, true); }
    for (let i = 0; i < 30; i++) { const a = i / 30 * 6.283; Parts.add(p.x, p.y, Math.cos(a) * 520, Math.sin(a) * 520, .3, '#ff5fd2', 3); }
    if (n) floatText(p.x, p.y - 48, `Onde de choc ×${n}`, '#ff5fd2', 14);
  }
  const col = KIND[fx.k].col;
  floatText(p.x, p.y - 34, `${fx.icon} ${fx.name}`, col, 15);
  banner(`${KIND[fx.k].label.toUpperCase()} · ${fx.name}`, col, 1.8);
  hint(`<b style="color:${col}">${fx.icon} ${esc(fx.name)}</b> — ${esc(fx.desc)}`, col, 'Porte ' + KIND[fx.k].label.toLowerCase(), true);
  log(`${p.name} · ${fx.name}`, col);
  Sound.door(fx.k);
  Parts.burst((d.x + .5) * T, (d.y + .5) * T, col, 26, 220);
  // Séquences secrètes (vraie couleur des portes)
  p.seq.push(fx.k); if (p.seq.length > 3) p.seq.shift();
  const sec = SECRETS.find(s => s.seq === p.seq.join(''));
  if (sec) {
    p.seq = []; sec.run(p);
    banner(`SÉQUENCE ${sec.name}`, C.gold, 2.2);
    hint(`<b style="color:${C.gold}">Séquence secrète ${sec.name}</b> : 3 portes ${[...sec.seq].map(k => KIND[k].label.toLowerCase()).join(' → ')} = ${esc(sec.desc)}.`, C.gold, 'Secret', true);
    log(`★ ${p.name} déclenche ${sec.name}`, C.gold);
    Sound.secret();
    if (!secretsFound.has(sec.seq)) {
      secretsFound.add(sec.seq);
      try { localStorage.setItem('neonDedale.secrets', JSON.stringify([...secretsFound])); } catch (e) { /* rien */ }
      renderSecrets();
    }
  }
  // La porte mute parfois après passage
  if (rnd() < .35) d.fx = pickEffects();
}

function reachExit(p) {
  Sound.level();
  if (G.mode === 'arcade') {
    addScore(p, 500, true); addTime(p, 12);
    banner(`NIVEAU ${G.level + 1}`, C.cyan); log(`Sortie ! Niveau ${G.level + 1}`, C.cyan);
  } else if (G.mode === 'campagne') {
    addScore(p, 600, true);
    if (G.level >= MODES.campagne.levels) return startBoss(p);
    addTime(p, 20);
    banner(`ÉTAGE ${G.level + 1} / ${MODES.campagne.levels}`, C.cyan); log(`Étage ${G.level} nettoyé (+20 s)`, C.cyan);
  } else if (G.mode === 'chrono') {
    if (G.level >= MODES.chrono.levels) { addScore(p, 500, true); return endGame(true); }
    banner(`LABYRINTHE ${G.level + 1} / ${MODES.chrono.levels}`, C.cyan); log(`Labyrinthe ${G.level} bouclé en ${fmtTime(G.clock)}`, C.cyan);
  } else {
    addScore(p, 600, true);
    banner(`${p.name.toUpperCase()} CAPTURE LA SORTIE`, p.color); log(`${p.name} capture la sortie (+600)`, p.color);
  }
  G.level++;
  buildLevel();
  G.countdown = 0.9;
  $('#goalText').innerHTML = goalText();
}

/* ---------- BOSS (fin de campagne) ---------- */
function startBoss(p) {
  const rows = fullMap(ARENA_MAPS.hangar).map(r => r.replace('B', '.'));
  G.grid = new Uint8Array(COLS * ROWS);
  let spawn = idx(2, 9);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const ch = rows[y][x], t = idx(x, y);
    G.grid[t] = ch === '#' ? 1 : 0;
    if (ch === 'A') spawn = t;
  }
  G.gridVer++; staticDirty = true; G.flowKey = '';
  G.doors = []; G.doorAt.fill(0); G.drones = []; G.bullets = []; G.texts = [];
  G.exit = -1; G.exitDist = null;
  G.screen.fog = G.screen.mirror = G.screen.disco = 0;
  const c = centerOf(spawn); p.x = c.x; p.y = c.y; p.fx = {}; p.inv = 1.5; p.stun = 0; p.tile = -1;
  const m = centerOf(idx(22, 9));
  G.boss = { x: m.x, y: m.y, r: 30, hp: 45, max: 45, shootT: 1.5, aimT: 3, summonT: 8, moveT: 0, tx: m.x, ty: m.y, ang: 0, flash: 0, deadT: 0 };
  G.timer += 40;
  G.countdown = 1.6;
  banner('BOSS FINAL : LE GARDIEN', C.red, 2.4);
  hint('<b>Boss final</b> : tire-lui dessus jusqu\'à vider sa barre de vie. Il tire des anneaux de lasers : passe entre les trous. Sous 50 % il s\'énerve et appelle des drones.', C.red, 'Boss', true);
  log('Le Gardien apparaît !', C.red);
  $('#goalText').innerHTML = goalText();
  Sound.boss();
}
function bossHit(dmg, p) {
  const b = G.boss; if (!b || b.hp <= 0) return;
  b.hp = Math.max(0, b.hp - dmg); b.flash = .1; p.hits++;
  addScore(p, 25 * dmg, true);
  Parts.burst(b.x + (rnd() - .5) * 30, b.y + (rnd() - .5) * 30, '#fff', 6, 160);
  if (b.hp <= 0) {
    b.deadT = 1.8; addScore(p, 3000, true);
    Parts.burst(b.x, b.y, C.red, 80, 420); Parts.burst(b.x, b.y, C.gold, 60, 320);
    G.shake = 1; G.bullets = G.bullets.filter(q => q.owner >= 0);
    banner('GARDIEN VAINCU !', C.gold, 2.5); log('Le Gardien est vaincu (+3000)', C.gold);
    Sound.secret(); Sound.breachOk();
  } else Sound.bounce();
}
function updateBoss(dt) {
  const b = G.boss; if (!b) return;
  if (b.flash > 0) b.flash -= dt;
  if (b.hp <= 0) { b.deadT -= dt; if (b.deadT <= 0) { G.boss = null; endGame(true); } return; }
  const p = G.players[0], rage = b.hp < b.max / 2;
  b.ang += dt * (rage ? 1.6 : 0.9);
  // déplacement lent dans la moitié droite de l'arène
  b.moveT -= dt;
  if (b.moveT <= 0) { b.moveT = 2.5; b.tx = W * (.45 + rnd() * .42); b.ty = H * (.25 + rnd() * .5); }
  const vx = b.tx - b.x, vy = b.ty - b.y, m = Math.hypot(vx, vy);
  if (m > 2) { b.x += vx / m * 45 * dt; b.y += vy / m * 45 * dt; }
  // anneaux de lasers
  b.shootT -= dt;
  if (b.shootT <= 0) {
    b.shootT = rage ? 1.0 : 1.5;
    const n = rage ? 16 : 12;
    for (let i = 0; i < n; i++) { const a = b.ang + i * 6.283 / n; G.bullets.push({ x: b.x, y: b.y, vx: Math.cos(a) * 170, vy: Math.sin(a) * 170, owner: -1, life: 4, bounce: 0, breach: false, big: true }); }
    Sound.bossShot();
  }
  if (rage) {
    b.aimT -= dt;
    if (b.aimT <= 0) {
      b.aimT = 2.2;
      const a0 = Math.atan2(p.y - b.y, p.x - b.x);
      for (const da of [-.15, 0, .15]) G.bullets.push({ x: b.x, y: b.y, vx: Math.cos(a0 + da) * 300, vy: Math.sin(a0 + da) * 300, owner: -1, life: 3, bounce: 0, breach: false, big: true });
    }
    b.summonT -= dt;
    if (b.summonT <= 0 && G.drones.filter(d => !d.dead).length < 4) {
      b.summonT = 10;
      for (let i = 0; i < 2; i++) {
        const d = { x: b.x, y: b.y, tx: b.x, ty: b.y, last: -1, off: 0.8, cd: 2, warn: 0, ang: 0, bob: rnd() * 6, speed: 110 };
        const c = centerOf(tileOf(d)); d.x = d.tx = c.x; d.y = d.ty = c.y;
        if (G.grid[tileOf(d)] === 0) G.drones.push(d);
      }
      log('Le Gardien appelle des drones', C.red);
    }
  }
  if (Math.hypot(p.x - b.x, p.y - b.y) < b.r + p.r) hitPlayer(p, -1);
}
function drawBoss() {
  const b = G.boss; if (!b) return;
  const t = G.elapsed, dead = b.hp <= 0;
  ctx.globalCompositeOperation = 'lighter';
  drawGlow(C.red, b.x, b.y, 80 + Math.sin(t * 6) * 6);
  ctx.globalCompositeOperation = 'source-over';
  ctx.save(); ctx.translate(b.x, b.y);
  if (dead) { ctx.globalAlpha = Math.max(0, b.deadT / 1.8); ctx.scale(1 + (1.8 - b.deadT) * .4, 1 + (1.8 - b.deadT) * .4); }
  ctx.rotate(b.ang);
  ctx.strokeStyle = b.flash > 0 ? '#fff' : C.red; ctx.lineWidth = 3; ctx.setLineDash([14, 8]);
  ctx.beginPath(); ctx.arc(0, 0, b.r + 10, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) { const a = i * .785, r = i % 2 ? b.r * .78 : b.r; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  ctx.closePath(); ctx.fillStyle = b.flash > 0 ? '#ffd6e0' : '#22081c'; ctx.fill();
  ctx.strokeStyle = b.flash > 0 ? '#fff' : '#ff6b8f'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.rotate(-b.ang * 2);
  for (let i = 0; i < 4; i++) { const a = i * 1.571; ctx.fillStyle = C.red; ctx.fillRect(Math.cos(a) * 16 - 3, Math.sin(a) * 16 - 3, 6, 6); }
  ctx.restore();
  const p = G.players[0], a = p ? Math.atan2(p.y - b.y, p.x - b.x) : 0;
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(b.x + Math.cos(a) * 5, b.y + Math.sin(a) * 5, 7, 0, 6.283); ctx.fill();
  ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(b.x + Math.cos(a) * 7, b.y + Math.sin(a) * 7, 3.5, 0, 6.283); ctx.fill();
  // barre de vie
  const bw = 420, x = (W - bw) / 2, y = 10, pct = b.hp / b.max;
  ctx.fillStyle = 'rgba(5,4,15,.85)'; ctx.fillRect(x - 6, y - 4, bw + 12, 22);
  ctx.fillStyle = 'rgba(255,59,107,.25)'; ctx.fillRect(x, y, bw, 14);
  ctx.fillStyle = pct < .5 ? C.mag : C.red; ctx.fillRect(x, y, bw * pct, 14);
  ctx.fillStyle = '#fff'; ctx.font = '700 10px Orbitron, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(`LE GARDIEN · ${b.hp} / ${b.max}`, W / 2, y + 7.5);
}

/* ---------- CARNAGE : vagues ---------- */
function updateCarnage() {
  if (G.mode !== 'carnage') return;
  if (G.drones.some(d => d.dead)) G.drones = G.drones.filter(d => !d.dead);
  if (G.drones.length === 0 && G.countdown <= 0) {
    G.level++;
    const p = G.players[0];
    G.timer += 8; addScore(p, 300 * G.level, false);
    for (const d of G.doors) d.cool = 0;
    spawnDrones(Math.min(14, 2 + G.level * 2));
    G.drones.forEach(d => d.speed = Math.min(170, 80 + G.level * 9));
    banner(`VAGUE ${G.level}`, C.red, 1.8);
    log(`Vague ${G.level} : ${G.drones.length} drones (+8 s)`, C.red);
    Sound.level();
  }
}

let flowA = -1, flowB = -1, flowV = -1;
function updateFlow() {
  const a = tileOf(G.players[0]), b = G.players[1] ? tileOf(G.players[1]) : -1;
  if (G.flowKey === '' || a !== flowA || b !== flowB || flowV !== G.gridVer) {
    flowA = a; flowB = b; flowV = G.gridVer; G.flowKey = 'ok';
    G.flow = bfs(b >= 0 ? [a, b] : [a]);
  }
}

function lineOfSight(x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0, n = Math.ceil(Math.hypot(dx, dy) / 10);
  for (let i = 1; i < n; i++) if (solidAt(x0 + dx * i / n, y0 + dy * i / n)) return false;
  return true;
}

function updateDrones(dt) {
  const flow = G.flow;
  for (const d of G.drones) {
    d.bob += dt * 3;
    if (d.off > 0) { d.off -= dt; d.ang += dt * 3; continue; }
    // déplacement case par case
    if (Math.abs(d.x - d.tx) < 1 && Math.abs(d.y - d.ty) < 1) {
      d.x = d.tx; d.y = d.ty;
      const t = tileOf(d), nbs = [t - 1, t + 1, t - COLS, t + COLS].filter(n => G.grid[n] === 0);
      let next = -1;
      if (flow[t] >= 0 && flow[t] <= CHASE_RANGE) {
        let bd = flow[t];
        for (const n of nbs) if (flow[n] >= 0 && flow[n] < bd) { bd = flow[n]; next = n; }
      } else {
        const opts = nbs.filter(n => n !== d.last);
        next = pick(opts.length ? opts : nbs) ?? -1;
      }
      d.last = t;
      if (next >= 0) { const c = centerOf(next); d.tx = c.x; d.ty = c.y; }
    }
    const vx = d.tx - d.x, vy = d.ty - d.y, m = Math.hypot(vx, vy);
    if (m > 0) { const s = Math.min(m, d.speed * dt * (d.warn > 0 ? .3 : 1)); d.x += vx / m * s; d.y += vy / m * s; d.ang = Math.atan2(vy, vx); }

    // Tir
    let target = null, best = 320;
    for (const p of G.players) {
      const dist = Math.hypot(p.x - d.x, p.y - d.y);
      if (dist < 22) hitPlayer(p, -1);
      if (dist < best && p.inv <= 0 && lineOfSight(d.x, d.y, p.x, p.y)) { best = dist; target = p; }
    }
    d.cd -= dt;
    if (d.warn > 0) {
      d.warn -= dt;
      if (d.warn <= 0 && d.target) {
        const a = Math.atan2(d.target.y - d.y, d.target.x - d.x);
        G.bullets.push({ x: d.x, y: d.y, vx: Math.cos(a) * 300, vy: Math.sin(a) * 300, owner: -1, life: 1.6, bounce: 0, breach: false });
        d.cd = Math.max(0.9, 2.1 - G.level * 0.08) + rnd() * .7;
      }
    } else if (d.cd <= 0 && target && G.countdown <= 0) { d.warn = 0.4; d.target = target; }
  }
}

function updateBullets(dt) {
  const B = G.bullets;
  for (let i = B.length - 1; i >= 0; i--) {
    const b = B[i];
    b.life -= dt;
    let dead = b.life <= 0;
    const spd = Math.hypot(b.vx, b.vy), steps = Math.max(1, Math.ceil(spd * dt / 7)), h = dt / steps;
    for (let s = 0; s < steps && !dead; s++) {
      const ox = b.x, oy = b.y;
      b.x += b.vx * h; b.y += b.vy * h;
      if (solidAt(b.x, b.y)) {
        if (b.breach) { breachHit(b, ox, oy); dead = true; break; }
        if (b.bounce > 0) {
          b.bounce--; b.bounced = true;
          const wx = solidAt(b.x, oy), wy = solidAt(ox, b.y);
          b.x = ox; b.y = oy;
          if (wx) b.vx = -b.vx; if (wy) b.vy = -b.vy; if (!wx && !wy) { b.vx = -b.vx; b.vy = -b.vy; }
          Parts.burst(ox, oy, C.cyan, 5, 120); Sound.bounce();
          continue;
        }
        Parts.burst(ox, oy, b.owner < 0 ? C.red : PCOL[b.owner], 6, 130);
        dead = true; break;
      }
      if (b.breach) continue;
      if (b.owner >= 0) {
        const p = G.players[b.owner];
        for (const d of G.drones) if (d.off <= 0 && !d.dead && (d.x - b.x) ** 2 + (d.y - b.y) ** 2 < 196) {
          if (b.pierce) { if (b.hitList.includes(d)) continue; b.hitList.push(d); droneHit(d, p); continue; }
          droneHit(d, p); dead = true; break;
        }
        const bo = G.boss;
        if (!dead && bo && bo.hp > 0 && (bo.x - b.x) ** 2 + (bo.y - b.y) ** 2 < (bo.r + 4) ** 2) {
          if (!b.pierce) { bossHit(1, p); dead = true; }
          else if (!b.hitList.includes(bo)) { b.hitList.push(bo); bossHit(2, p); }
        }
        if (!dead && G.mode === 'duel') for (const q of G.players) {
          if ((q !== p || b.bounced) && (q.x - b.x) ** 2 + (q.y - b.y) ** 2 < (q.r + 4) ** 2) { hitPlayer(q, p.i); dead = true; break; }
        }
      } else {
        for (const q of G.players) if ((q.x - b.x) ** 2 + (q.y - b.y) ** 2 < (q.r + 3) ** 2) { hitPlayer(q, -1); dead = true; break; }
      }
    }
    if (dead) { B[i] = B[B.length - 1]; B.pop(); }
  }
}

function updatePlayer(p, dt) {
  for (const k in p.fx) { p.fx[k] -= dt; if (p.fx[k] <= 0) delete p.fx[k]; }
  if (p.inv > 0) p.inv -= dt;
  if (p.cd > 0) p.cd -= dt;
  if (p.bcd > 0) p.bcd -= dt;
  if (p.comboT > 0) { p.comboT -= dt; if (p.comboT <= 0) p.combo = 1; }
  p.r = p.fx.tiny > 0 ? 6 : 10;
  if (p.stun > 0) { p.stun -= dt; return; }
  if (p.fx.freeze > 0 || G.countdown > 0) return;

  let { dx, dy, fire: f, breach } = inputFor(p);
  if (p.fx.reverse > 0) { dx = -dx; dy = -dy; }
  const m = Math.hypot(dx, dy);
  if (m > 1) { dx /= m; dy /= m; }
  let spd = 165 * (p.fx.turbo > 0 ? 1.6 : 1) * (p.fx.slow > 0 ? .55 : 1) * (p.fx.tiny > 0 ? 1.2 : 1) * (carrying(p) ? .85 : 1) * (p.char === 'tony' ? 1.2 : 1);
  // sous-pas pour éviter de traverser un coin
  const total = spd * dt, n = Math.max(1, Math.ceil(total / 4));
  for (let i = 0; i < n; i++) moveEntity(p, dx * total / n, dy * total / n, p.r);

  // visée
  if (p.i === 0 && G.mode !== 'duel' && mouse.on) {
    const ax = mouse.x - p.x, ay = mouse.y - p.y, l = Math.hypot(ax, ay);
    if (l > 4) { p.ax = ax / l; p.ay = ay / l; }
  } else if (touch.active && p.i === 0 && G.mode !== 'duel') {
    // assistance de visée tactile : drone visible le plus proche
    let best = 260, tgt = null;
    for (const d of G.drones) { const dd = Math.hypot(d.x - p.x, d.y - p.y); if (d.off <= 0 && dd < best && lineOfSight(p.x, p.y, d.x, d.y)) { best = dd; tgt = d; } }
    if (tgt) { p.ax = (tgt.x - p.x) / best; p.ay = (tgt.y - p.y) / best; }
    else if (m > .1) { p.ax = dx / Math.hypot(dx, dy); p.ay = dy / Math.hypot(dx, dy); }
  } else if (m > .1) { const l = Math.hypot(dx, dy); p.ax = dx / l; p.ay = dy / l; }

  if (f && p.cd <= 0) fire(p, false);
  if (breach && p.bcd <= 0) fire(p, true);

  // Portes & sortie
  const t = tileOf(p);
  if (t !== p.tile) {
    p.tile = t;
    const di = G.doorAt[t];
    if (di && G.doors[di - 1].cool <= 0) crossDoor(p, G.doors[di - 1]);
    if (t === G.exit) reachExit(p);
  }
}

function update(dt) {
  G.elapsed += dt;
  if (G.countdown > 0) { G.countdown -= dt; if (G.countdown <= 0) { onCountdownEnd(); if (G.state !== 'play') return; } }
  if (G.shake > 0) G.shake -= dt;
  if (bannerT > 0) { bannerT -= dt; if (bannerT <= 0) $('#banner').classList.remove('show'); }
  if (hintT > 0) hintT -= dt;

  if (G.countdown <= 0 && !(G.mode === 'duel' && G.duel && G.duel.phase !== 'play')) {
    if (G.mode === 'chrono') {
      G.clock += dt;
      if (G.clock >= MODES.chrono.cap) return endGame(false);
    } else {
      const prev = Math.ceil(G.timer);
      G.timer -= dt;
      if (G.timer <= 10 && Math.ceil(G.timer) !== prev && G.timer > 0) Sound.tick();
      if (G.timer <= 0) { G.timer = 0; return G.mode === 'duel' ? timeoutRound() : endGame(false); }
    }
  }
  for (const k in G.screen) if (G.screen[k] > 0) G.screen[k] -= dt;
  for (const d of G.doors) if (d.cool > 0) d.cool -= dt;

  for (const p of G.players) { updatePlayer(p, dt); if (G.state !== 'play') return; }
  contextHints();
  tapped.clear(); mouse.tapL = mouse.tapR = false;
  updateDuel(dt);
  if (G.state !== 'play') return;
  if (G.countdown <= 0) updateBoss(dt);
  if (G.state !== 'play') return;
  updateCarnage();
  updateFlow();
  updateDrones(dt);
  updateBullets(dt);
  if (G.boss && G.drones.some(d => d.dead)) G.drones = G.drones.filter(d => !d.dead);
  Parts.update(dt);
  for (let i = G.texts.length - 1; i >= 0; i--) { const t = G.texts[i]; t.life -= dt; t.y -= 28 * dt; if (t.life <= 0) G.texts.splice(i, 1); }
}

/* =========================================================
   RENDU
   ========================================================= */
const ctx = canvas.getContext('2d');
let DPR = 1, staticDirty = true, maxDPR = 1.5;
const stat = document.createElement('canvas'), sctx = stat.getContext('2d');
const fogC = document.createElement('canvas'), fctx = fogC.getContext('2d');
function resize() {
  const r = canvas.getBoundingClientRect();
  DPR = clamp(Math.round((r.width * (window.devicePixelRatio || 1)) / W * 100) / 100, 1, maxDPR);
  for (const c of [canvas, stat]) { c.width = Math.round(W * DPR); c.height = Math.round(H * DPR); }
  fogC.width = W / 4; fogC.height = H / 4;   // le brouillard est flou : 1/16 des pixels suffit
  staticDirty = true;
}
new ResizeObserver(resize).observe(canvas);

const glowCache = new Map();
function hexA(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
function glow(col, r) {
  const key = col + r;
  let c = glowCache.get(key);
  if (c) return c;
  c = document.createElement('canvas'); c.width = c.height = r * 2;
  const g = c.getContext('2d'), gr = g.createRadialGradient(r, r, 0, r, r, r);
  gr.addColorStop(0, hexA(col, .85)); gr.addColorStop(.22, hexA(col, .35)); gr.addColorStop(1, hexA(col, 0));
  g.fillStyle = gr; g.fillRect(0, 0, r * 2, r * 2);
  glowCache.set(key, c);
  return c;
}
const drawGlow = (col, x, y, r) => { if (perf.quality > 0 || r > 20) ctx.drawImage(glow(col, r), x - r, y - r); };

function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; }

function renderStatic() {
  const c = sctx, g = G.grid;
  c.setTransform(DPR, 0, 0, DPR, 0, 0);
  const bg = c.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * .7);
  bg.addColorStop(0, '#140c3c'); bg.addColorStop(1, '#05040f');
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  // trame du sol
  c.strokeStyle = 'rgba(110,110,255,.07)'; c.lineWidth = 1; c.beginPath();
  for (let x = 0; x <= W; x += T) { c.moveTo(x + .5, 0); c.lineTo(x + .5, H); }
  for (let y = 0; y <= H; y += T) { c.moveTo(0, y + .5); c.lineTo(W, y + .5); }
  c.stroke();
  c.fillStyle = 'rgba(150,130,255,.16)';
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (!g[idx(x, y)]) c.fillRect(x * T + T / 2 - 1, y * T + T / 2 - 1, 2, 2);
  if (!g) return;
  // blocs
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (!g[idx(x, y)]) continue;
    const grd = c.createLinearGradient(x * T, y * T, x * T, y * T + T);
    grd.addColorStop(0, '#1a1048'); grd.addColorStop(1, '#0b0726');
    c.fillStyle = grd; c.fillRect(x * T, y * T, T, T);
  }
  // arêtes néon (uniquement côté couloir)
  c.beginPath();
  const open = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS && !g[idx(x, y)];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (!g[idx(x, y)]) continue;
    const px = x * T, py = y * T;
    if (open(x, y - 1)) { c.moveTo(px, py); c.lineTo(px + T, py); }
    if (open(x, y + 1)) { c.moveTo(px, py + T); c.lineTo(px + T, py + T); }
    if (open(x - 1, y)) { c.moveTo(px, py); c.lineTo(px, py + T); }
    if (open(x + 1, y)) { c.moveTo(px + T, py); c.lineTo(px + T, py + T); }
  }
  const lg = c.createLinearGradient(0, 0, W, H);
  lg.addColorStop(0, '#c44dff'); lg.addColorStop(.5, '#6a5cff'); lg.addColorStop(1, '#22c8ff');
  c.save(); c.shadowColor = '#7f5cff'; c.shadowBlur = 16; c.strokeStyle = lg; c.lineWidth = 3; c.stroke(); c.stroke(); c.restore();
  c.strokeStyle = 'rgba(240,232,255,.9)'; c.lineWidth = 1; c.stroke();
  // fissures (identiques pour murs destructibles ET leurres)
  c.strokeStyle = 'rgba(200,170,255,.45)'; c.lineWidth = 1; c.beginPath();
  for (let t = 0; t < g.length; t++) {
    if (g[t] !== 2 && g[t] !== 3) continue;
    const px = (t % COLS) * T, py = ((t / COLS) | 0) * T;
    let x = px + 6 + hash(t) * 8, y = py + 4;
    c.moveTo(x, y);
    for (let k = 1; k <= 4; k++) { x = px + 8 + hash(t * 7 + k) * 16; y = py + 4 + k * 6; c.lineTo(x, y); }
    c.moveTo(px + 16, py + 14); c.lineTo(px + 26, py + 10 + hash(t * 3) * 8);
  }
  c.stroke();
}

function drawExit() {
  if (G.exit < 0) return;
  const { x, y } = centerOf(G.exit), t = G.elapsed;
  ctx.globalCompositeOperation = 'lighter';
  drawGlow(C.green, x, y, 46 + Math.sin(t * 4) * 4);
  ctx.globalCompositeOperation = 'source-over';
  ctx.lineWidth = 2;
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = i === 1 ? C.cyan : C.green;
    ctx.setLineDash([6 + i * 2, 5]);
    ctx.lineDashOffset = (i % 2 ? -1 : 1) * t * 30;
    ctx.beginPath(); ctx.arc(x, y, 6 + i * 4.5, 0, 6.283); ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.fillStyle = '#eafff6'; ctx.font = '700 9px Orbitron, sans-serif'; ctx.textAlign = 'center';
  ctx.fillText('EXIT', x, y - 20);
}

function drawDoors() {
  const t = G.elapsed, radar = G.players.some(p => p.fx && p.fx.radar > 0);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '700 11px Orbitron, sans-serif';
  for (const d of G.doors) {
    let k = shownKind(d);
    // les portes déguisées « glitchent »
    if (k === 'x' && ((t * 9 + d.phase * 3) | 0) % 23 === 0) k = pick('cmv');
    const col = KIND[k].col, cx = (d.x + .5) * T, cy = (d.y + .5) * T, cool = d.cool > 0;
    ctx.globalAlpha = cool ? .25 : 1;
    if (!cool) { ctx.globalCompositeOperation = 'lighter'; drawGlow(col, cx, cy, 26 + Math.sin(t * 5 + d.phase) * 3); ctx.globalCompositeOperation = 'source-over'; }
    ctx.strokeStyle = col; ctx.lineWidth = 2;
    ctx.beginPath();
    const half = T / 2 - 3;
    for (let i = -1; i <= 1; i++) {
      const off = i * 3 + Math.sin(t * 18 + i * 2 + d.phase) * 1.2;
      if (d.o === 'h') { ctx.moveTo(cx + off, cy - half); ctx.lineTo(cx + off, cy + half); }
      else { ctx.moveTo(cx - half, cy + off); ctx.lineTo(cx + half, cy + off); }
    }
    ctx.stroke();
    ctx.fillStyle = col;
    if (d.o === 'h') { ctx.fillRect(cx - 6, cy - half - 2, 12, 3); ctx.fillRect(cx - 6, cy + half - 1, 12, 3); }
    else { ctx.fillRect(cx - half - 2, cy - 6, 3, 12); ctx.fillRect(cx + half - 1, cy - 6, 3, 12); }
    // badge
    ctx.fillStyle = '#07051a'; ctx.beginPath(); ctx.moveTo(cx, cy - 8); ctx.lineTo(cx + 8, cy); ctx.lineTo(cx, cy + 8); ctx.lineTo(cx - 8, cy); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = col; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = col; ctx.fillText(KIND[k].glyph, cx, cy + .5);
    if (cool && d.cool < 9) { ctx.globalAlpha = .9; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(cx, cy, 12, -1.57, -1.57 + 6.283 * (1 - d.cool / 9)); ctx.stroke(); }
    ctx.globalAlpha = 1;
  }
  if (radar) { // le radar révèle aussi les murs destructibles
    ctx.strokeStyle = hexA(C.green, .5 + Math.sin(t * 8) * .3); ctx.lineWidth = 2;
    for (let i = 0; i < G.grid.length; i++) if (G.grid[i] === 2) ctx.strokeRect((i % COLS) * T + 3, ((i / COLS) | 0) * T + 3, T - 6, T - 6);
  }
}

function drawBullets() {
  ctx.lineCap = 'round';
  for (const b of G.bullets) {
    const col = b.owner < 0 ? C.red : b.breach ? C.vio : PCOL[b.owner];
    if (b.breach) { drawGlow(col, b.x, b.y, 18); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(b.x, b.y, 4, 0, 6.283); ctx.fill(); continue; }
    if (b.big) { drawGlow(C.red, b.x, b.y, 14); ctx.fillStyle = '#ffd0dc'; ctx.beginPath(); ctx.arc(b.x, b.y, 4, 0, 6.283); ctx.fill(); continue; }
    const tl = b.owner < 0 ? 0.035 : b.pierce ? 0.05 : 0.028;
    ctx.strokeStyle = col; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(b.x - b.vx * tl, b.y - b.vy * tl); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(b.x - b.vx * tl * .5, b.y - b.vy * tl * .5); ctx.lineTo(b.x, b.y); ctx.stroke();
    drawGlow(col, b.x, b.y, 10);
  }
}

function drawDrones() {
  for (const d of G.drones) {
    const off = d.off > 0, y = d.y + Math.sin(d.bob) * 2;
    if (!off && d.warn > 0 && d.target) { // ligne de visée : le joueur voit d'où vient le tir
      ctx.strokeStyle = hexA(C.red, .55); ctx.lineWidth = 1; ctx.setLineDash([4, 6]);
      ctx.beginPath(); ctx.moveTo(d.x, y); ctx.lineTo(d.target.x, d.target.y); ctx.stroke(); ctx.setLineDash([]);
    }
    if (!off) { ctx.globalCompositeOperation = 'lighter'; drawGlow(d.warn > 0 ? '#ffffff' : C.red, d.x, y, d.warn > 0 ? 30 : 22); ctx.globalCompositeOperation = 'source-over'; }
    ctx.save(); ctx.translate(d.x, y);
    ctx.globalAlpha = off ? .4 : 1;
    ctx.rotate(off ? d.ang : 0);
    // rotors
    ctx.strokeStyle = off ? '#5a5688' : '#ff8aa8'; ctx.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      const a = .785 + i * 1.571, rx = Math.cos(a) * 11, ry = Math.sin(a) * 11;
      ctx.beginPath(); ctx.ellipse(rx, ry, 5, 1.6, G.elapsed * 30 + i, 0, 6.283); ctx.stroke();
    }
    // coque hexagonale
    ctx.beginPath();
    for (let i = 0; i < 6; i++) { const a = i * 1.047; ctx.lineTo(Math.cos(a) * 9, Math.sin(a) * 9); }
    ctx.closePath(); ctx.fillStyle = '#150a26'; ctx.fill();
    ctx.strokeStyle = off ? '#5a5688' : C.red; ctx.lineWidth = 2; ctx.stroke();
    // œil
    ctx.fillStyle = off ? '#3a3660' : d.warn > 0 ? '#fff' : C.red;
    ctx.beginPath(); ctx.arc(Math.cos(d.ang) * 2, Math.sin(d.ang) * 2, d.warn > 0 ? 4.5 : 3, 0, 6.283); ctx.fill();
    ctx.restore();
    if (off) { ctx.fillStyle = '#8b86c0'; ctx.font = '700 9px Orbitron, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(Math.ceil(d.off), d.x, d.y - 16); }
  }
  ctx.globalAlpha = 1;
}

function drawPlayer(p) {
  const blink = p.inv > 0 && ((G.elapsed * 14) | 0) % 2 === 0;
  ctx.globalCompositeOperation = 'lighter';
  drawGlow(p.color, p.x, p.y, 34);
  ctx.globalCompositeOperation = 'source-over';
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.globalAlpha = blink ? .35 : 1;
  const a = Math.atan2(p.ay, p.ax), r = p.r;
  // canon
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(Math.cos(a) * r * .4, Math.sin(a) * r * .4); ctx.lineTo(Math.cos(a) * (r + 9), Math.sin(a) * (r + 9)); ctx.stroke();
  ctx.strokeStyle = p.color; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); ctx.lineTo(Math.cos(a) * (r + 9), Math.sin(a) * (r + 9)); ctx.stroke();
  // gilet
  ctx.fillStyle = '#0b0a22'; ctx.beginPath(); ctx.arc(0, 0, r, 0, 6.283); ctx.fill();
  ctx.strokeStyle = p.color; ctx.lineWidth = 3; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, r * .35, 0, 6.283); ctx.fill();
  // capteurs du gilet
  for (let i = 0; i < 3; i++) {
    const b = G.elapsed * 2 + i * 2.094;
    ctx.fillStyle = p.stun > 0 ? C.red : p.color;
    ctx.fillRect(Math.cos(b) * (r + 4) - 1.5, Math.sin(b) * (r + 4) - 1.5, 3, 3);
  }
  if (p.fx && p.fx.shield > 0) { ctx.strokeStyle = hexA(C.cyan, .5 + Math.sin(G.elapsed * 10) * .3); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r + 8, 0, 6.283); ctx.stroke(); }
  if (p.stun > 0) { ctx.strokeStyle = C.red; ctx.setLineDash([4, 4]); ctx.lineDashOffset = G.elapsed * 40; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r + 6, 0, 6.283); ctx.stroke(); ctx.setLineDash([]); }
  ctx.restore();
  if (G.mode === 'duel' || G.state === 'spectate') {
    ctx.fillStyle = p.color; ctx.font = '700 10px Rajdhani, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText(p.name, p.x, p.y - r - 12);
  }
}

function drawFog() {
  if (G.screen.fog <= 0) return;
  fctx.setTransform(.25, 0, 0, .25, 0, 0);
  fctx.globalCompositeOperation = 'source-over';
  fctx.fillStyle = 'rgba(4,3,14,.97)'; fctx.fillRect(0, 0, W, H);
  fctx.globalCompositeOperation = 'destination-out';
  for (const p of G.players) {
    const g = fctx.createRadialGradient(p.x, p.y, 20, p.x, p.y, 120);
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    fctx.fillStyle = g; fctx.fillRect(p.x - 120, p.y - 120, 240, 240);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(fogC, 0, 0, W, H);
}

const stageEl = $('#stage');
let lastMirror = false;
function draw() {
  if (!G.grid) return;
  if (staticDirty) { renderStatic(); staticDirty = false; }
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = '#05040f'; ctx.fillRect(0, 0, W, H);
  if (G.shake > 0) ctx.translate((rnd() - .5) * G.shake * 16, (rnd() - .5) * G.shake * 16);
  ctx.drawImage(stat, 0, 0, W, H);
  drawExit();
  drawDoors();
  drawDuel();
  drawBoss();
  ctx.globalCompositeOperation = 'lighter';
  Parts.draw(ctx);
  drawBullets();
  ctx.globalCompositeOperation = 'source-over';
  drawDrones();
  for (const p of G.players) drawPlayer(p);
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  for (const t of G.texts) {
    ctx.globalAlpha = Math.min(1, t.life * 1.5); ctx.fillStyle = t.col; ctx.font = `700 ${t.size}px Rajdhani, sans-serif`;
    ctx.fillText(t.txt, t.x, t.y);
  }
  ctx.globalAlpha = 1;
  drawFog();
  if (G.screen.disco > 0) {
    ctx.globalCompositeOperation = 'hue'; ctx.globalAlpha = .7;
    ctx.fillStyle = `hsl(${(G.elapsed * 220) % 360},100%,55%)`; ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  }
  if (G.countdown > 0 && G.state === 'play' && G.mode !== 'duel') {
    ctx.fillStyle = 'rgba(5,4,15,.35)'; ctx.fillRect(0, 0, W, H);
    ctx.font = '900 44px Orbitron, sans-serif'; ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
    ctx.shadowColor = C.vio; ctx.shadowBlur = 24;
    ctx.fillText(G.countdown > .35 ? 'READY' : 'GO !', W / 2, H / 2);
    ctx.shadowBlur = 0;
  }
  const mir = G.screen.mirror > 0;
  if (mir !== lastMirror) { stageEl.classList.toggle('fx-mirror', mir); lastMirror = mir; }
}

/* =========================================================
   HUD / PANNEAUX (mis à jour seulement si la valeur change)
   ========================================================= */
const hudCache = {};
function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; document.getElementById(id).textContent = v; } }
function setClass(el, cls, on) { const k = el.id + cls; if (hudCache[k] !== on) { hudCache[k] = on; el.classList.toggle(cls, on); } }
function updateHud() {
  const p = G.players[0]; if (!p) return;
  if (G.mode === 'duel' && G.duel && G.duel.arena >= 0) {
    const D = G.duel, A = ARENAS[D.arena], f = v => A.unit === '%' ? `${v | 0} %` : `${v}/${A.target}`;
    setText('hLevel', `${Math.min(D.round + 1, D.order.length)}/${D.order.length}`);
    setText('hTime', String(Math.ceil(G.timer)));
    setClass($('#hTime').parentElement, 'warn', G.timer <= 10);
    setText('hScore', f(D.prog[0])); setText('hScore2', f(D.prog[1]));
    setText('hCombo', `${D.wins[0]} – ${D.wins[1]}`);
    setClass($('#hCombo').parentElement, 'hot', false);
    setText('hDoors', A.unit === '%' ? '100 %' : `${A.target} ${A.unit}`);
    if (D.phase !== 'play' && G.countdown > 0 && G.state === 'play') {
      setText('rcCd', D.phase === 'intro' ? `Départ dans ${Math.ceil(G.countdown)}…  (Espace ou Entrée pour lancer)` : `Suite dans ${Math.ceil(G.countdown)}…`);
    }
    return;
  }
  setText('hLevel', G.boss ? 'BOSS' : G.mode === 'chrono' ? `${G.level}/${MODES.chrono.levels}` : G.mode === 'campagne' ? `${G.level}/${MODES.campagne.levels}` : String(G.level));
  if (G.mode === 'carnage' && G.state === 'play') { setText('goalPre', 'Reste'); setText('goalDist', String(G.drones.filter(d => !d.dead).length)); setText('goalPost', 'drones'); }
  else if (G.boss && G.state === 'play') { setText('goalPre', 'Boss'); setText('goalDist', String(G.boss.hp)); setText('goalPost', 'PV'); }
  const tv = G.mode === 'chrono' ? fmtTime(G.clock) : String(Math.ceil(G.timer));
  setText('hTime', tv);
  setClass($('#hTime').parentElement, 'warn', G.mode !== 'chrono' && G.timer <= 10);
  setText('hScore', String(p.score));
  setText('hCombo', 'x' + p.combo);
  setClass($('#hCombo').parentElement, 'hot', p.combo >= 4);
  setText('hDoors', String(G.players.reduce((s, q) => s + q.doors, 0)));
  if (G.players[1]) setText('hScore2', String(G.players[1].score));
  if (G.exitDist && G.state === 'play') {
    const ds = G.players.map(q => G.exitDist[tileOf(q)]).filter(v => v >= 0);
    setText('goalDist', ds.length ? String(Math.min(...ds)) : '—');
  }
}
let fxTimer = 0, fxSig = '';
function renderFx() {
  const rows = [];
  for (const p of G.players) for (const id in p.fx) rows.push({ id, f: FX[id], rem: p.fx[id], who: G.mode === 'duel' ? p.name : '' });
  for (const id in G.screen) if (G.screen[id] > 0) rows.push({ id, f: FX[id], rem: G.screen[id], who: 'écran' });
  const el = $('#fxList');
  const sig = rows.map(r => r.id + r.who).join('|');
  if (sig !== fxSig) {   // on ne reconstruit le HTML que si la liste change
    fxSig = sig;
    el.innerHTML = rows.length ? rows.map(({ f, who }) =>
      `<div class="fx" style="--c:${KIND[f.k].col}"><span>${f.icon}</span><span>${esc(f.name)} ${who ? `<span class="who">· ${esc(who)}</span>` : ''}</span><b></b><div class="bar"><i></i></div></div>`
    ).join('') : '<span class="muted">Aucun effet. Franchis une porte…</span>';
  }
  const nodes = el.children;
  rows.forEach((r, i) => {
    const n = nodes[i]; if (!n) return;
    n.children[2].textContent = r.rem.toFixed(1) + ' s';
    n.lastElementChild.firstElementChild.style.width = clamp(r.rem / r.f.dur * 100, 0, 100) + '%';
  });
}
function renderSecrets() {
  $('#secCount').textContent = `${secretsFound.size}/${SECRETS.length}`;
  $('#secList').innerHTML = SECRETS.map((s, i) => {
    const f = secretsFound.has(s.seq);
    const dots = [...s.seq].map(k => `<i style="--c:${KIND[k].col}"></i>`).join('');
    return `<li class="${f ? 'found' : ''}"><span class="dots">${dots}</span><span>${f ? s.name : 'Séquence #' + (i + 1)}</span><small>${f ? s.desc : '???'}</small></li>`;
  }).join('');
}

/* =========================================================
   CLASSEMENT (local + serveur si disponible)
   ========================================================= */
const LB_KEY = 'neonDedale.scores.v1';
let lbTab = 'arcade';
const LB_MODES = ['arcade', 'chrono', 'campagne', 'carnage'];
function loadLB() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(LB_KEY)); } catch (e) { /* rien */ }
  if (!v || typeof v !== 'object') v = {};
  for (const m of LB_MODES) if (!Array.isArray(v[m])) v[m] = [];
  return v;
}
function saveLB(v) { try { localStorage.setItem(LB_KEY, JSON.stringify(v)); } catch (e) { /* rien */ } }
const sortLB = (mode, list) => list.sort(mode === 'chrono' ? (a, b) => a.time - b.time || b.score - a.score : (a, b) => b.score - a.score).slice(0, 20);
function submitScore(entry) {
  const lb = loadLB();
  lb[entry.mode] = sortLB(entry.mode, [...lb[entry.mode], entry]);
  saveLB(lb);
  if (Net.online) Net.sock.emit('score', entry);
  const list = Net.lb ? sortLB(entry.mode, [...(Net.lb[entry.mode] || []), entry]) : lb[entry.mode];
  return list.findIndex(e => e === entry || (e.name === entry.name && e.score === entry.score && e.time === entry.time)) + 1;
}
function renderLB() {
  const data = (Net.lb || loadLB())[lbTab] || [];
  $('#lbSource').textContent = Net.lb ? 'serveur' : 'local';
  $('#lb').innerHTML = data.length ? data.slice(0, 10).map(e =>
    `<li><span>${esc(e.name)} <span class="muted">· ${lbTab === 'carnage' ? 'vague ' + (e.level | 0) : lbTab === 'campagne' ? (e.win ? 'boss vaincu' : 'étage ' + (e.level | 0)) : (e.doors | 0) + ' portes'}${e.char && CHARS[e.char] ? ' · ' + CHARS[e.char].name : ''}</span></span><b>${lbTab === 'chrono' ? fmtTime(+e.time) : (e.score | 0) + ' pts'}</b></li>`
  ).join('') : '<li class="empty">Aucun score. À toi d\'ouvrir le bal.</li>';
}
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === b));
  lbTab = b.dataset.tab; renderLB();
}));

/* =========================================================
   RÉSEAU (Socket.IO, optionnel) — classement serveur + vue visiteur
   ========================================================= */
const Net = { sock: null, online: false, lb: null, watching: null, sendT: 0 };
(function initNet() {
  if (!/^https?:$/.test(location.protocol)) return;
  const s = document.createElement('script');
  s.src = '/socket.io/socket.io.js';
  s.onload = () => {
    if (typeof io !== 'function') return;
    const sock = io({ transports: ['websocket', 'polling'] });
    Net.sock = sock;
    sock.on('connect', () => {
      Net.online = true; $('#netChip').classList.add('on'); $('#netText').textContent = 'En ligne';
      $('#btnSpectate').classList.remove('hidden');
      if (/spectate/.test(location.search + location.hash) && G.state === 'menu') enterSpectate();
    });
    sock.on('disconnect', () => { Net.online = false; $('#netChip').classList.remove('on'); $('#netText').textContent = 'Hors ligne'; });
    sock.on('leaderboard', lb => { if (lb && lb.arcade && lb.chrono) { for (const m of LB_MODES) if (!Array.isArray(lb[m])) lb[m] = []; Net.lb = lb; renderLB(); } });
    sock.on('games', list => renderLive(Array.isArray(list) ? list : []));
    sock.on('state', applySnapshot);
  };
  s.onerror = () => {};
  document.head.appendChild(s);
})();

let gridStrCache = { v: -1, s: '' };
function snapshot() {
  if (gridStrCache.v !== G.gridVer) gridStrCache = { v: G.gridVer, s: Array.from(G.grid).join('') };
  return {
    n: G.players.map(p => p.name).join(' vs '), m: G.mode, l: G.level,
    t: G.mode === 'chrono' ? +G.clock.toFixed(1) : Math.ceil(G.timer), g: gridStrCache.s, x: G.exit,
    d: G.doors.map(d => [d.x, d.y, d.o === 'h' ? 1 : 0, KIND_KEYS.indexOf(shownKind(d)), d.cool > 0 ? 1 : 0]),
    e: G.drones.map(d => [d.x | 0, d.y | 0, d.off > 0 ? 1 : 0, d.warn > 0 ? 1 : 0, +d.ang.toFixed(2)]),
    p: G.players.map(p => [p.x | 0, p.y | 0, +p.ax.toFixed(2), +p.ay.toFixed(2), p.i, p.stun > 0 ? 1 : 0, p.score, p.name, p.fx.shield > 0 ? 1 : 0, p.r, p.doors]),
    b: G.bullets.map(b => [b.x | 0, b.y | 0, b.vx | 0, b.vy | 0, b.owner, b.breach ? 1 : 0]),
    s: [G.screen.fog > 0 ? 1 : 0, G.screen.mirror > 0 ? 1 : 0, G.screen.disco > 0 ? 1 : 0],
    u: G.mode === 'duel' && G.duel ? { a: G.duel.arena, r: G.duel.round, n: G.duel.order.length, w: G.duel.wins, p: G.duel.prog.map(v => +v.toFixed(1)), b: G.duel.bases,
      c: (G.duel.crystals || []).map(c => [c.x | 0, c.y | 0]), z: G.duel.zone ? [G.duel.zone.t, G.duel.zone.owner, G.duel.zone.contested ? 1 : 0, +G.duel.zone.timer.toFixed(1)] : null,
      o: (G.duel.orbs || []).map(o => o.t) } : null,
  };
}
function applySnapshot(s) {
  if (G.state !== 'spectate' || !s || typeof s.g !== 'string' || s.g.length !== COLS * ROWS) return;
  if (gridStrCache.s !== s.g) { G.grid = Uint8Array.from(s.g, ch => +ch || 0); gridStrCache = { v: -2, s: s.g }; G.gridVer++; staticDirty = true; }
  G.mode = MODES[s.m] ? s.m : 'arcade'; G.level = s.l | 0; G.exit = s.x | 0;
  if (G.mode === 'chrono') G.clock = +s.t || 0; else G.timer = +s.t || 0;
  G.doors = (s.d || []).map(a => ({ x: a[0], y: a[1], o: a[2] ? 'h' : 'v', shown: KIND_KEYS[a[3]] || 'x', cool: a[4] ? 5 : 0, phase: a[0] + a[1] }));
  G.drones = (s.e || []).map(a => ({ x: a[0], y: a[1], off: a[2] ? 1 : 0, warn: a[3] ? 1 : 0, ang: +a[4] || 0, bob: a[0] * .1 }));
  G.players = (s.p || []).map(a => ({ x: a[0], y: a[1], ax: +a[2] || 1, ay: +a[3] || 0, i: a[4] ? 1 : 0, color: PCOL[a[4] ? 1 : 0], stun: a[5], inv: 0,
    score: a[6] | 0, name: String(a[7] || '?').slice(0, 14), fx: a[8] ? { shield: 1 } : {}, r: +a[9] || 10, doors: a[10] | 0, combo: 1 }));
  G.bullets = (s.b || []).map(a => ({ x: a[0], y: a[1], vx: a[2], vy: a[3], owner: a[4] < 0 ? -1 : a[4] ? 1 : 0, breach: !!a[5] }));
  const sc = s.s || [];
  G.screen.fog = sc[0] ? 1 : 0; G.screen.mirror = sc[1] ? 1 : 0; G.screen.disco = sc[2] ? 1 : 0;
  document.body.classList.toggle('duel', G.mode === 'duel');
  const u = s.u;
  if (u && ARENAS[u.a]) {
    G.duel = { arena: u.a | 0, round: u.r | 0, order: { length: u.n | 0 }, wins: u.w || [0, 0], prog: u.p || [0, 0], phase: 'play', bases: u.b || [],
      crystals: (u.c || []).map(a => ({ x: a[0], y: a[1] })), zone: u.z ? { t: u.z[0], owner: u.z[1], contested: !!u.z[2], timer: u.z[3] } : null,
      orbs: (u.o || []).map(t => ({ t, ...centerOf(t) })) };
    const A = ARENAS[u.a];
    setText('lvlLabel', 'Manche'); setText('comboLabel', 'Manches'); setText('doorsLabel', 'But');
    setText('scoreLabel', G.players[0]?.name || 'J1'); setText('score2Label', G.players[1]?.name || 'J2');
    setText('gbMode', `Vue visiteur · ${A.name}`);
    if (hudCache.goalArena !== u.a) { hudCache.goalArena = u.a; $('#goalText').innerHTML = `<b>${esc(A.name)}</b> : ${esc(A.rules[0])} ${esc(A.rules[1])}`; $('#goalDistRow').classList.add('hidden'); }
  } else G.duel = null;
}
function renderLive(list) {
  if (G.state !== 'spectate') return;
  const ul = $('#liveList');
  if (!list.length) { ul.innerHTML = '<li class="muted">Aucune partie en cours…</li>'; return; }
  ul.innerHTML = list.map(g => `<li><button data-id="${esc(g.id)}" class="${g.id === Net.watching ? 'on' : ''}">${esc(g.n)} · ${esc(MODES[g.m]?.label || '')} · niv. ${g.l | 0}</button></li>`).join('');
  if (!Net.watching || !list.some(g => g.id === Net.watching)) watch(list[0].id);
}
$('#liveList').addEventListener('click', e => { const b = e.target.closest('button[data-id]'); if (b) watch(b.dataset.id); });
function watch(id) { Net.watching = id; Net.sock.emit('watch', id); document.querySelectorAll('#liveList button').forEach(b => b.classList.toggle('on', b.dataset.id === id)); }
function enterSpectate() {
  if (!Net.online) return;
  G.state = 'spectate'; G.players = []; G.drones = []; G.bullets = []; G.doors = [];
  $('#menu').classList.add('hidden'); $('#spect').classList.remove('hidden');
  document.body.classList.add('spectating'); $('#gbMode').textContent = 'Vue visiteur';
  Net.sock.emit('watch', null);
  log('Mode visiteur : choisis une partie', C.vio);
}
function leaveSpectate() {
  Net.watching = null; if (Net.sock) Net.sock.emit('watch', null);
  $('#spect').classList.add('hidden'); document.body.classList.remove('spectating'); showMenu();
}

/* =========================================================
   FLUX DE PARTIE
   ========================================================= */
let selMode = 'arcade';
document.querySelectorAll('.mode').forEach(b => b.addEventListener('click', () => {
  selMode = b.dataset.mode;
  document.querySelectorAll('.mode').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-checked', x === b); });
  document.body.classList.toggle('duel', selMode === 'duel');
  $('#ctrlHint').textContent = selMode === 'duel'
    ? 'J1 : ZQSD · Espace tir · E brèche  —  J2 : flèches · Entrée tir · Ctrl droit brèche'
    : 'ZQSD / flèches : bouger · Souris ou Espace : tirer · E / clic droit : brèche';
}));

function renderChars() {
  $('#charList').innerHTML = Object.entries(CHARS).map(([id, c]) =>
    `<button class="char ${id === selChar ? 'active' : ''}" data-char="${id}" style="--c:${c.color}" role="radio" aria-checked="${id === selChar}"><span class="ci">${c.icon}</span><b>${esc(c.name)}</b><small>${esc(c.role)}</small></button>`).join('');
  $('#charPower').textContent = CHARS[selChar].power;
}
$('#charList').addEventListener('click', e => {
  const b = e.target.closest('[data-char]'); if (!b) return;
  selChar = b.dataset.char;
  try { localStorage.setItem('neonDedale.char', selChar); } catch (err) { /* rien */ }
  renderChars();
});
document.querySelectorAll('.arena-btn').forEach(b => b.addEventListener('click', () => {
  selArena = b.dataset.arena;
  document.querySelectorAll('.arena-btn').forEach(x => x.classList.toggle('active', x === b));
}));
function startGame() {
  Sound.init(); Sound.startMusic();
  if (Net.watching && Net.sock) { Net.watching = null; Net.sock.emit('watch', null); }
  $('#spect').classList.add('hidden'); document.body.classList.remove('spectating');
  G.mode = selMode;
  document.body.classList.toggle('duel', G.mode === 'duel');
  const n1 = ($('#name1').value.trim() || 'Agent').slice(0, 14), n2 = ($('#name2').value.trim() || 'Rival').slice(0, 14);
  G.players = G.mode === 'duel' ? [makePlayer(0, n1), makePlayer(1, n2)] : [makePlayer(0, n1)];
  if (G.mode !== 'duel') { G.players[0].char = selChar; G.players[0].color = CHARS[selChar].color; }
  G.boss = null;
  G.level = 1; G.elapsed = 0; G.clock = 0;
  G.timer = MODES[G.mode].time || 0;
  G.duel = null;
  $('#roundCard').classList.add('hidden');
  if (G.mode === 'duel') startDuelMatch();
  else { buildLevel(); G.countdown = 1.2; }
  G.state = 'play';
  ['#menu', '#pause', '#over'].forEach(s => $(s).classList.add('hidden'));
  $('#lvlLabel').textContent = G.mode === 'chrono' ? 'Labyrinthe' : G.mode === 'duel' ? 'Manche' : G.mode === 'campagne' ? 'Étage' : G.mode === 'carnage' ? 'Vague' : 'Niveau';
  setText('goalPre', 'Sortie à'); setText('goalPost', 'cases');
  if (G.mode !== 'duel') $('#gbMode').textContent = `${MODES[G.mode].label} · ${CHARS[selChar].icon} ${CHARS[selChar].name}`;
  $('#pauseIco').textContent = '❚❚'; $('#pauseLbl').textContent = 'Pause';
  $('#timeLabel').textContent = G.mode === 'chrono' ? 'Chrono' : 'Temps';
  $('#scoreLabel').textContent = G.mode === 'duel' ? n1 : 'Score';
  $('#comboLabel').textContent = G.mode === 'duel' ? 'Manches' : 'Combo';
  $('#doorsLabel').textContent = G.mode === 'duel' ? 'But' : 'Portes';
  $('#goalDistRow').classList.toggle('hidden', G.mode === 'duel');
  $('#score2Label').textContent = n2;
  $('#log').innerHTML = '';
  log(`${MODES[G.mode].label} lancé`, C.vio);
  hintsSeen.clear(); hintT = 0;
  if (G.mode !== 'duel') $('#goalText').innerHTML = goalText();
  hint(G.mode === 'duel'
    ? 'J1 : <kbd>Z</kbd><kbd>Q</kbd><kbd>S</kbd><kbd>D</kbd> + <kbd>Espace</kbd> tir + <kbd>E</kbd> brèche · J2 : flèches + <kbd>Entrée</kbd> tir + <kbd>Ctrl</kbd> droit brèche. Lis la règle de la manche !'
    : `${G.mode === 'carnage' ? 'Détruis tous les drones de la vague.' : 'Va vers la sortie verte <b class="exit-word">EXIT</b> en bas à droite.'} Bouge avec <kbd>Z</kbd><kbd>Q</kbd><kbd>S</kbd><kbd>D</kbd>, vise à la souris, clic pour ${selChar === 'tony' ? 'frapper' : 'tirer'}. <b>${CHARS[selChar].icon} ${CHARS[selChar].name}</b> : ${esc(CHARS[selChar].power)}`, CHARS[selChar].color, 'Objectif', true);
  hintT = 7;
  hintT = 6;
  canvas.focus?.();
}
function setPause(on) {
  tapped.clear(); keys.clear(); mouse.down = mouse.right = false;
  G.state = on ? 'pause' : 'play';
  $('#pause').classList.toggle('hidden', !on);
  $('#pauseIco').textContent = on ? '▶' : '❚❚';
  $('#pauseLbl').textContent = on ? 'Reprendre' : 'Pause';
  if (on) $('#btnResume').focus({ preventScroll: true });
  if (on) Sound.stopMusic(); else Sound.startMusic();
  if (!on) canvas.focus?.();
}
// Ferme TOUT ce qui peut rester à l'écran (carte de manche, pause, fin, règles, bandeau…)
function closeOverlays() {
  ['#pause', '#over', '#roundCard', '#spect', '#rules'].forEach(s => $(s).classList.add('hidden'));
  rulesOpen = false; rulesFromPlay = false;
  $('#banner').classList.remove('show'); bannerT = 0;
  $('#rcTitle').style.color = '';
  G.screen.fog = G.screen.mirror = G.screen.disco = 0;
  stageEl.classList.remove('fx-mirror'); lastMirror = false;
  document.body.classList.remove('spectating');
  keys.clear(); tapped.clear(); mouse.down = mouse.right = false;
}
function resetHudLabels() {
  $('#lvlLabel').textContent = 'Niveau'; $('#timeLabel').textContent = 'Temps';
  $('#scoreLabel').textContent = 'Score'; $('#comboLabel').textContent = 'Combo'; $('#doorsLabel').textContent = 'Portes';
  $('#goalDistRow').classList.remove('hidden');
  $('#goalPre').textContent = 'Sortie à'; $('#goalPost').textContent = 'cases';
  $('#goalText').innerHTML = 'Atteins la sortie verte <b class="exit-word">EXIT</b> avant la fin du temps.';
  for (const k in hudCache) delete hudCache[k];
}
function showMenu() {
  closeOverlays();
  G.state = 'menu';
  G.duel = null; G.boss = null; G.bullets = []; G.texts = [];
  resetHudLabels();
  $('#menu').classList.remove('hidden');
  document.body.classList.toggle('duel', selMode === 'duel');
  if (Net.online) Net.sock.emit('end');
}
function endGame(win) {
  G.state = 'over';
  Sound.stopMusic();
  $('#banner').classList.remove('show'); bannerT = 0;
  if (Net.online) Net.sock.emit('end');
  const ps = G.players, p = ps[0];
  const acc = p.shots ? Math.round(p.hits / p.shots * 100) : 0;
  let title, sub, rank = 0;
  if (G.mode === 'duel') {
    const [a, b] = ps, wv = G.duel ? G.duel.wins : [0, 0];
    title = wv[0] === wv[1] ? 'ÉGALITÉ' : `${(wv[0] > wv[1] ? a : b).name.toUpperCase()} REMPORTE LE DUEL`;
    sub = `Manches gagnées : ${a.name} ${wv[0]} – ${wv[1]} ${b.name}`;
  } else if (G.mode === 'chrono') {
    title = win ? 'MISSION ACCOMPLIE' : 'TEMPS DÉPASSÉ';
    sub = win ? `5 labyrinthes en ${fmtTime(G.clock)}` : 'Le chrono a dépassé 10 minutes.';
    if (win) rank = submitScore({ mode: 'chrono', name: p.name, score: p.score, time: +G.clock.toFixed(2), doors: p.doors, level: G.level, acc, at: Date.now() });
  } else if (G.mode === 'campagne') {
    title = win ? 'COMPLEXE NETTOYÉ' : 'TEMPS ÉCOULÉ';
    sub = win ? `${p.name} a vaincu le Gardien avec ${Math.ceil(G.timer)} s d'avance` : G.boss ? `Le Gardien avait encore ${G.boss.hp} PV` : `${p.name} s'arrête à l'étage ${G.level} / ${MODES.campagne.levels}`;
    if (win) addScore(p, Math.ceil(G.timer) * 20, false);
    rank = submitScore({ mode: 'campagne', name: p.name, score: p.score, time: +G.elapsed.toFixed(1), doors: p.doors, level: G.level, acc, win: !!win, char: p.char, at: Date.now() });
  } else if (G.mode === 'carnage') {
    title = 'FIN DU CARNAGE';
    sub = `${p.name} a tenu jusqu'à la vague ${G.level}`;
    rank = submitScore({ mode: 'carnage', name: p.name, score: p.score, time: +G.elapsed.toFixed(1), doors: p.doors, level: G.level, acc, char: p.char, at: Date.now() });
  } else {
    title = 'TEMPS ÉCOULÉ';
    sub = `${p.name} atteint le niveau ${G.level}`;
    rank = submitScore({ mode: 'arcade', name: p.name, score: p.score, time: +G.elapsed.toFixed(1), doors: p.doors, level: G.level, acc, char: p.char, at: Date.now() });
  }
  G.boss = null;
  const cells = G.mode === 'duel'
    ? [...(G.duel ? G.duel.history.map((h, i) => [`M${i + 1} · ${ARENAS[h.arena].name}`, h.winner >= 0 ? ps[h.winner].name : 'Nulle']) : []),
       ...ps.flatMap(q => [[`${q.name} · touches données`, q.hits], [`${q.name} · tirs`, q.shots]])]
    : [['Score', p.score], ...(G.mode === 'chrono' ? [['Chrono', fmtTime(G.clock)]] : G.mode === 'carnage' ? [['Vagues', G.level]] : G.mode === 'campagne' ? [['Étage', win ? 'Boss vaincu' : G.level + ' / 5']] : [['Niveau', G.level]]),
       ['Personnage', p.char ? CHARS[p.char].name : '—'], ['Portes', p.doors],
       ['Tirs (clics)', p.shots], ['Précision', acc + ' %'], ['Touché', p.tagged + ' fois'], ['Brèches', p.breaches], ['Classement', rank ? '#' + rank : '—']];
  $('#overTitle').textContent = title;
  $('#overSub').textContent = sub;
  $('#results').innerHTML = cells.map(([k, v]) => `<div><small>${esc(k)}</small><b>${esc(v)}</b></div>`).join('');
  $('#over').classList.remove('hidden');
  if (G.mode !== 'duel') { lbTab = G.mode; document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x.dataset.tab === lbTab)); }
  renderLB();
}
function toggleMusic() { const on = Sound.toggleMusic(); $('#btnMusic').setAttribute('aria-pressed', on); }
function toggleSfx() { const on = Sound.toggleSfx(); $('#btnSfx').setAttribute('aria-pressed', on); }

$('#btnStart').addEventListener('click', startGame);
$('#btnAgain').addEventListener('click', startGame);
$('#btnMenu').addEventListener('click', showMenu);
$('#btnResume').addEventListener('click', () => setPause(false));
function quitGame() {
  if (rulesOpen) closeRules();
  if (G.state === 'spectate') return leaveSpectate();
  if (G.state !== 'play' && G.state !== 'pause') return;
  Sound.stopMusic();
  $('#banner').classList.remove('show'); bannerT = 0;
  G.screen.fog = G.screen.mirror = G.screen.disco = 0;
  log('Partie quittée (score non enregistré)', C.mag);
  showMenu();
}
$('#btnQuit').addEventListener('click', quitGame);
$('#btnExit').addEventListener('click', e => { e.currentTarget.blur(); quitGame(); });
$('#btnPause').addEventListener('click', e => { e.currentTarget.blur(); if (G.state === 'play') setPause(true); else if (G.state === 'pause') setPause(false); });
$('#btnMusic').addEventListener('click', () => { Sound.init(); toggleMusic(); });
$('#btnSfx').addEventListener('click', () => { Sound.init(); toggleSfx(); });
$('#btnSpectate').addEventListener('click', enterSpectate);
['#btnRules', '#btnRules2', '#btnRules3'].forEach(id => $(id).addEventListener('click', openRules));
$('#btnRulesClose').addEventListener('click', closeRules);
$('#btnRulesOk').addEventListener('click', closeRules);
$('#rules').addEventListener('click', e => { if (e.target.id === 'rules') closeRules(); });
$('#btnSpectClose').addEventListener('click', leaveSpectate);
document.addEventListener('visibilitychange', () => { if (document.hidden && G.state === 'play') setPause(true); });

/* =========================================================
   BOUCLE
   ========================================================= */
let last = performance.now();
const perf = { frames: 0, acc: 0, fps: 60, quality: 2, low: 0, show: false, playing: null };
try { perf.show = localStorage.getItem('neonDedale.fps') === '1'; } catch (e) { /* rien */ }
function setQuality(q) {
  perf.quality = q;
  maxDPR = q >= 2 ? 1.5 : 1;
  document.body.classList.toggle('lowfx', q <= 1);
  document.body.classList.toggle('minfx', q <= 0);
  resize();
}
function measure(raw) {
  perf.frames++; perf.acc += raw;
  if (perf.acc < 1) return;
  perf.fps = Math.round(perf.frames / perf.acc);
  perf.frames = 0; perf.acc = 0;
  if (perf.show) $('#fps').textContent = perf.fps + ' FPS';
  // Qualité auto : si ça rame 2 s d'affilée en jeu, on allège
  if (G.state === 'play' && document.hasFocus()) {
    perf.low = perf.fps < 50 ? perf.low + 1 : 0;
    if (perf.low >= 2 && perf.quality > 0) {
      perf.low = 0; setQuality(perf.quality - 1);
      log(perf.quality === 1 ? 'Graphismes allégés pour la fluidité' : 'Mode performance activé', C.vio);
    }
  }
}
function loop(now) {
  const raw = (now - last) / 1000;
  const dt = Math.min(raw, 1 / 30);
  last = now;
  measure(Math.min(raw, .5));
  const playing = G.state === 'play';
  if (playing !== perf.playing) { perf.playing = playing; document.body.classList.toggle('playing', playing); }
  const ingame = G.state === 'play' || G.state === 'pause' || G.state === 'spectate';
  if (ingame !== perf.ingame) { perf.ingame = ingame; document.body.classList.toggle('ingame', ingame); }
  if (G.state === 'play') {
    update(dt);
    if (Net.online && (Net.sendT -= dt) <= 0) { Net.sendT = 1 / 15; Net.sock.volatile.emit('state', snapshot()); }
  } else if (G.state === 'spectate' || G.state === 'menu') {
    G.elapsed += dt;
    if (G.state === 'menu') { Parts.update(dt); for (const d of G.drones) { d.bob += dt * 3; } }
  }
  draw();
  updateHud();
  if ((fxTimer -= dt) <= 0) { fxTimer = .15; renderFx(); }
  requestAnimationFrame(loop);
}

// Écran d'accueil : un labyrinthe vivant derrière le menu
G.players = [];
G.grid = genMaze();
G.exit = idx(COLS - 2, ROWS - 2);
G.doors = [];
{
  const saveMode = G.mode; G.mode = 'arcade'; G.level = 2; buildLevel(); G.mode = saveMode;
}
renderSecrets();
renderLB();
renderRulesFx();
renderRulesDuel();
renderChars();
$('#rulesChars').innerHTML = Object.values(CHARS).map(c => `<div class="arena-rule" style="--c:${c.color}"><h4 style="color:${c.color}"><span>${c.icon}</span>${esc(c.name)} <small>${esc(c.role)}</small></h4><p class="small">${esc(c.power)}</p></div>`).join('');
resize();
$('#fps').classList.toggle('hidden', !perf.show);
try { if (!localStorage.getItem('neonDedale.seenRules')) openRules(); } catch (e) { openRules(); }
if (/[?&]debug/.test(location.search)) window.__nd = { G, crossDoor, reachExit, hitPlayer, FX, endGame, draw, update, renderFx, updateHud, Parts };
requestAnimationFrame(loop);
})();
