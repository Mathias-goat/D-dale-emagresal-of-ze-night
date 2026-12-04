// NEON DÉDALE — serveur optionnel : classement partagé + vue visiteur en direct
// Lancement : npm install && npm start  →  http://localhost:3000
// Vue visiteur directe : http://localhost:3000/?spectate
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const DB = path.join(__dirname, 'scores.json');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 64 * 1024 });

let scores = { arcade: [], chrono: [], campagne: [], carnage: [] };
try { const s = JSON.parse(fs.readFileSync(DB, 'utf8')); for (const k in scores) if (Array.isArray(s[k])) scores[k] = s[k]; } catch { /* premier lancement */ }
let saveTimer = null;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => fs.writeFile(DB, JSON.stringify(scores), () => {}), 500); };

const num = (v, min, max) => { v = Number(v); return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0; };
const sorters = {
  arcade: (a, b) => b.score - a.score,
  chrono: (a, b) => a.time - b.time || b.score - a.score,
  campagne: (a, b) => b.score - a.score,
  carnage: (a, b) => b.score - a.score,
};

const live = new Map(); // socket.id -> résumé de la partie en cours

io.on('connection', socket => {
  socket.emit('leaderboard', scores);

  socket.on('score', d => {
    if (!d || !sorters[d.mode]) return;
    const entry = {
      mode: d.mode,
      name: String(d.name || 'Agent').slice(0, 14),
      score: Math.round(num(d.score, -1e6, 1e7)),
      time: num(d.time, 0, 3600),
      doors: Math.round(num(d.doors, 0, 9999)),
      level: Math.round(num(d.level, 1, 999)),
      acc: Math.round(num(d.acc, 0, 100)),
      win: !!d.win,
      char: ['richard', 'tony', 'donjuan', 'rasmus'].includes(d.char) ? d.char : null,
      at: Date.now(),
    };
    if (entry.mode === 'chrono' && entry.time < 5) return; // anti-triche minimal
    scores[entry.mode] = [...scores[entry.mode], entry].sort(sorters[entry.mode]).slice(0, 50);
    save();
    io.emit('leaderboard', scores);
  });

  socket.on('state', st => {
    if (!st || typeof st !== 'object' || typeof st.g !== 'string') return;
    live.set(socket.id, { id: socket.id, n: String(st.n || '?').slice(0, 32), m: st.m, l: Number(st.l) || 1, at: Date.now() });
    socket.to('w:' + socket.id).volatile.emit('state', st);
  });

  socket.on('end', () => live.delete(socket.id));

  socket.on('watch', id => {
    for (const r of socket.rooms) if (r.startsWith('w:')) socket.leave(r);
    if (typeof id === 'string' && id) socket.join('w:' + id);
  });

  socket.on('disconnect', () => live.delete(socket.id));
});

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of live) if (now - v.at > 4000) live.delete(k);
  io.emit('games', [...live.values()]);
}, 1000);

server.listen(PORT, () => console.log(`NEON DÉDALE → http://localhost:${PORT}  (vue visiteur : /?spectate)`));
