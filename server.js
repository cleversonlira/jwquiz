const path = require('path');
const os = require('os');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const PORT = Number(process.env.PORT) || 3000;
// Pontos por acerto: Fácil 100, Médio 150, Difícil 200 (ver Bible.DIFFICULTIES).
// Com cronômetro, o bônus de rapidez vai até o mesmo valor (resposta instantânea)
// e cai linearmente até 0 no fim do tempo.
const LATENCY_GRACE_MS = 400; // tolerância para respostas enviadas no último instante
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;

const { QuestionStore } = require('./lib/questions-store');
const { createAuth } = require('./lib/auth');
const Bible = require('./public/books.js');

// Em produção (Docker), QUESTIONS_FILE aponta para um volume persistente, para que as perguntas
// cadastradas pelo /admin no servidor não sejam sobrescritas a cada deploy. Na primeira vez,
// o volume começa com as perguntas que vêm no projeto.
const BUNDLED_QUESTIONS = path.join(__dirname, 'questions.json');
const QUESTIONS_FILE = process.env.QUESTIONS_FILE || BUNDLED_QUESTIONS;
if (!require('fs').existsSync(QUESTIONS_FILE)) {
  require('fs').mkdirSync(path.dirname(QUESTIONS_FILE), { recursive: true });
  require('fs').copyFileSync(BUNDLED_QUESTIONS, QUESTIONS_FILE);
}
const store = new QuestionStore(QUESTIONS_FILE);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

const app = express();
app.get('/host.html', (_req, res) => res.redirect('/host'));
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

// ---------- login do apresentador e do cadastro (ver lib/auth.js) ----------
const auth = createAuth({
  adminPassword: ADMIN_PASSWORD,
  hostPassword: process.env.HOST_PASSWORD || '',
  behindProxy: !!process.env.PUBLIC_URL,
});

app.get('/login', (req, res) => {
  if (!auth.loginNeeded(req.query.next)) return res.redirect(auth.safeNext(req.query.next));
  res.sendFile(path.join(__dirname, 'private', 'login.html'));
});
app.post('/login', express.json({ limit: '2kb' }), auth.login);
app.get('/sair', auth.logout);

app.get('/host', auth.requireHost, (_req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/admin', auth.requireAdmin, (_req, res) => res.sendFile(path.join(__dirname, 'private', 'admin.html')));
app.get('/admin.js', auth.requireAdmin, (_req, res) => res.sendFile(path.join(__dirname, 'private', 'admin.js')));

const api = express.Router();
api.use(auth.requireAdmin, express.json({ limit: '100kb' }));
api.get('/questions', (req, res) => {
  if (req.query.download) res.attachment('perguntas-quiz-biblico.json');
  res.json(store.all());
});
function reply(res, result, okStatus = 200) {
  if (result.error) return res.status(result.status || 400).json({ error: result.error });
  res.status(okStatus).json(result);
}
api.post('/questions', (req, res) => reply(res, store.create(req.body), 201));
api.put('/questions/:id', (req, res) => reply(res, store.update(req.params.id, req.body)));
api.delete('/questions/:id', (req, res) => reply(res, store.remove(req.params.id)));
app.use('/api', api);

const server = http.createServer(app);
const io = new Server(server);

/** @type {Map<string, any>} */
const rooms = new Map();

// ---------- helpers ----------

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) return ni.address;
    }
  }
  return 'localhost';
}

function publicBaseUrl() {
  return (process.env.PUBLIC_URL || `http://${lanAddress()}:${PORT}`).replace(/\/$/, '');
}

function log(code, msg) {
  if (process.env.QUIET) return;
  const t = new Date().toLocaleTimeString('pt-BR');
  console.log(`[${t}] sala ${code}: ${msg}`);
}

function token() {
  return crypto.randomBytes(16).toString('hex');
}

function newRoomCode() {
  let code;
  do code = String(Math.floor(1000 + Math.random() * 9000));
  while (rooms.has(code));
  return code;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}


function leaderboard(room) {
  const list = [...room.players.values()]
    .map((p) => ({ id: p.id, name: p.name, score: p.score, hits: p.hits, online: p.online }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'pt'));
  // Same score => same position
  let lastScore = null;
  let lastRank = 0;
  list.forEach((p, i) => {
    if (p.score !== lastScore) {
      lastRank = i + 1;
      lastScore = p.score;
    }
    p.rank = lastRank;
  });
  return list;
}

function currentQuestion(room) {
  return room.index >= 0 ? room.questions[room.index] : null;
}

// ---------- views ----------

function publicQuestion(room) {
  const q = currentQuestion(room);
  if (!q) return null;
  return {
    number: room.index + 1,
    total: room.questions.length,
    text: q.pergunta,
    category: q.categoria,
    difficulty: q.dificuldade,
    options: q.opcoes,
    timeLimitMs: room.timeLimitMs,
    // Tempo restante relativo ao envio: o cliente soma ao próprio relógio, evitando diferença de relógios.
    remainingMs: room.deadline && room.phase === 'question' ? Math.max(0, room.deadline - Date.now()) : null,
    locked: room.locked,
  };
}

function speedBonus(room, ms, maxBonus) {
  if (!room.timeLimitMs) return 0;
  const left = Math.max(0, 1 - ms / room.timeLimitMs);
  return Math.round(maxBonus * left);
}

function revealInfo(room) {
  const q = currentQuestion(room);
  const counts = q.opcoes.map(() => 0);
  for (const a of room.answers.values()) counts[a.choice]++;
  let fastest = null;
  for (const [pid, a] of room.answers) {
    if (a.choice === q.correta && (!fastest || a.ms < fastest.ms)) {
      const p = room.players.get(pid);
      if (p) fastest = { name: p.name, ms: a.ms };
    }
  }
  return {
    fastest,
    correct: q.correta,
    explanation: q.explicacao,
    reference: q.referencia.texto,
    bibleUrl: Bible.bibleUrl(q.referencia),
    searchUrl: Bible.searchUrl(q.tema || q.referencia.texto),
    counts,
  };
}

function hostView(room) {
  const view = {
    code: room.code,
    joinUrl: room.joinUrl,
    qr: room.qr,
    phase: room.phase,
    question: publicQuestion(room),
    answered: room.answers.size,
    players: leaderboard(room),
    isLast: room.index === room.questions.length - 1,
  };
  if (room.phase === 'reveal' || room.phase === 'scoreboard') view.reveal = revealInfo(room);
  return view;
}

function playerView(room, player) {
  const board = leaderboard(room);
  const me = board.find((p) => p.id === player.id);
  const view = {
    code: room.code,
    phase: room.phase,
    name: player.name,
    score: player.score,
    rank: me.rank,
    playerCount: board.length,
    question: publicQuestion(room),
    myAnswer: room.answers.has(player.id) ? room.answers.get(player.id).choice : null,
  };
  if (room.phase === 'reveal') {
    const r = revealInfo(room);
    const g = room.gains.get(player.id) || { base: 0, bonus: 0 };
    const mine = room.answers.get(player.id);
    view.reveal = {
      ...r,
      hit: view.myAnswer === r.correct,
      gained: g.base + g.bonus,
      base: g.base,
      bonus: g.bonus,
      myMs: mine ? mine.ms : null,
    };
  }
  if (room.phase === 'scoreboard' || room.phase === 'end') view.leaderboard = board;
  return view;
}

function broadcast(room) {
  room.touched = Date.now();
  if (room.hostSocket) io.to(room.hostSocket).emit('host:state', hostView(room));
  for (const p of room.players.values()) {
    for (const sid of p.sockets) io.to(sid).emit('player:state', playerView(room, p));
  }
}

// ---------- socket handlers ----------

io.on('connection', (socket) => {
  // ---- host ----
  const isHost = () => auth.socketIsHost(socket);
  const NOT_HOST = 'Acesso de apresentador expirou. Recarregue a página e digite a senha.';

  socket.on('host:create', async (opts = {}, ack) => {
    if (!isHost()) return ack?.({ ok: false, error: NOT_HOST });
    const code = newRoomCode();
    const all = store.all();
    if (!all.length) return ack?.({ ok: false, error: 'Nenhuma pergunta cadastrada. Cadastre perguntas em /admin.' });
    const cats = Array.isArray(opts.categorias) ? new Set(opts.categorias) : null; // null = todas
    const difs = Array.isArray(opts.dificuldades) ? new Set(opts.dificuldades) : null;
    const pool = all.filter((q) => (!cats || cats.has(q.categoria)) && (!difs || difs.has(q.dificuldade)));
    if (!pool.length) return ack?.({ ok: false, error: 'Nenhuma pergunta com essas categorias e dificuldades.' });
    let qs = opts.shuffle === false ? pool.slice() : shuffle(pool);
    const limit = Number(opts.count);
    if (limit > 0) qs = qs.slice(0, limit);
    if (opts.progressive) {
      const rank = { facil: 0, medio: 1, dificil: 2 };
      qs = qs.slice().sort((a, b) => rank[a.dificuldade] - rank[b.dificuldade]); // sort estável mantém a ordem dentro de cada nível
    }
    const joinUrl = `${publicBaseUrl()}/?sala=${code}`;
    const room = {
      code,
      hostToken: token(),
      hostSocket: socket.id,
      joinUrl,
      qr: await QRCode.toDataURL(joinUrl, { margin: 1, width: 360 }),
      phase: 'lobby',
      questions: qs,
      index: -1,
      answers: new Map(), // playerId -> { choice, ms }
      gains: new Map(), // playerId -> { base, bonus } da última revelação
      timeLimitMs: Math.max(0, Math.min(120, Number(opts.time) || 0)) * 1000,
      startedAt: 0,
      deadline: null,
      locked: false,
      timer: null,
      players: new Map(),
      touched: Date.now(),
    };
    rooms.set(code, room);
    log(code, `sala criada (${qs.length} perguntas, ${room.timeLimitMs / 1000 || 'sem'} s)`);
    socket.data = { role: 'host', code };
    ack?.({ ok: true, code, hostToken: room.hostToken });
    broadcast(room);
  });

  // Categoria/dificuldade de cada pergunta, para a tela de criar sala montar os filtros e contar.
  socket.on('host:catalog', (_data, ack) => {
    if (!isHost()) return ack?.([]);
    ack?.(store.all().map((q) => ({ categoria: q.categoria, dificuldade: q.dificuldade })));
  });

  socket.on('host:resume', ({ code, hostToken } = {}, ack) => {
    const room = rooms.get(code);
    if (!room || room.hostToken !== hostToken) return ack?.({ ok: false });
    if (room.hostSocket && room.hostSocket !== socket.id) {
      io.to(room.hostSocket).emit('host:replaced'); // a aba antiga deixa de controlar a sala
    }
    room.hostSocket = socket.id;
    socket.data = { role: 'host', code };
    log(code, 'apresentador reconectou');
    ack?.({ ok: true });
    broadcast(room);
  });

  function hostRoom() {
    if (socket.data?.role !== 'host') return null;
    const room = rooms.get(socket.data.code);
    return room && room.hostSocket === socket.id ? room : null;
  }

  socket.on('host:next', () => {
    const room = hostRoom();
    if (!room || room.phase === 'question' || room.phase === 'end') return;
    if (room.index >= room.questions.length - 1) return;
    room.index++;
    room.answers = new Map();
    room.gains = new Map();
    room.phase = 'question';
    room.locked = false;
    log(room.code, `pergunta ${room.index + 1}/${room.questions.length} liberada`);
    room.startedAt = Date.now();
    room.deadline = room.timeLimitMs ? room.startedAt + room.timeLimitMs : null;
    clearTimeout(room.timer);
    if (room.deadline) {
      room.timer = setTimeout(() => {
        if (room.phase !== 'question') return;
        room.locked = true; // tempo esgotado: o apresentador revela quando quiser
        broadcast(room);
      }, room.timeLimitMs + LATENCY_GRACE_MS);
    }
    broadcast(room);
  });

  socket.on('host:reveal', () => {
    const room = hostRoom();
    if (!room || room.phase !== 'question') return;
    clearTimeout(room.timer);
    room.locked = true;
    const q = currentQuestion(room);
    const base = Bible.pointsFor(q.dificuldade);
    for (const [pid, a] of room.answers) {
      const p = room.players.get(pid);
      if (p && a.choice === q.correta) {
        const g = { base, bonus: speedBonus(room, a.ms, base) };
        room.gains.set(pid, g);
        p.score += g.base + g.bonus;
        p.hits++;
      }
    }
    log(room.code, `resposta revelada (${room.answers.size}/${room.players.size} responderam)`);
    room.phase = 'reveal';
    broadcast(room);
  });

  socket.on('host:scoreboard', () => {
    const room = hostRoom();
    if (!room || room.phase !== 'reveal') return;
    room.phase = 'scoreboard';
    broadcast(room);
  });

  socket.on('host:end', () => {
    const room = hostRoom();
    if (!room || room.phase === 'question') return;
    room.phase = 'end';
    broadcast(room);
  });

  socket.on('host:kick', (playerId) => {
    const room = hostRoom();
    const p = room?.players.get(playerId);
    if (!p) return;
    for (const sid of p.sockets) io.to(sid).emit('player:kicked');
    room.players.delete(playerId);
    room.answers.delete(playerId);
    broadcast(room);
  });

  // ---- player ----
  function attachPlayer(room, player) {
    player.sockets.add(socket.id);
    player.online = true;
    socket.data = { role: 'player', code: room.code, playerId: player.id };
    socket.join(`room:${room.code}`);
  }

  socket.on('player:join', ({ code, name } = {}, ack) => {
    const room = rooms.get(String(code || '').trim());
    if (!room) return ack?.({ ok: false, error: 'Sala não encontrada. Confira o código.' });
    if (room.phase === 'end') return ack?.({ ok: false, error: 'Este jogo já terminou.' });
    const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 20);
    if (!clean) return ack?.({ ok: false, error: 'Digite seu nome.' });
    const existing = [...room.players.values()].find((p) => p.name.toLowerCase() === clean.toLowerCase());
    if (existing) {
      if (existing.online) return ack?.({ ok: false, error: 'Esse nome já está em uso nesta sala.' });
      // Mesmo nome de alguém desconectado (fechou a aba, trocou de navegador): volta a ser esse jogador, com a pontuação.
      attachPlayer(room, existing);
      log(room.code, `"${existing.name}" voltou pelo nome (pontuação ${existing.score})`);
      ack?.({ ok: true, code: room.code, playerId: existing.id, token: existing.token });
      return broadcast(room);
    }
    const player = { id: token().slice(0, 12), token: token(), name: clean, score: 0, hits: 0, sockets: new Set(), online: true };
    room.players.set(player.id, player);
    attachPlayer(room, player);
    log(room.code, `"${clean}" entrou (${room.players.size} participante(s))`);
    ack?.({ ok: true, code: room.code, playerId: player.id, token: player.token });
    broadcast(room);
  });

  socket.on('player:resume', ({ code, playerId, token: tk } = {}, ack) => {
    const room = rooms.get(code);
    const player = room?.players.get(playerId);
    if (!player || player.token !== tk) return ack?.({ ok: false });
    attachPlayer(room, player);
    log(room.code, `"${player.name}" reconectou`);
    ack?.({ ok: true });
    broadcast(room);
  });

  socket.on('player:answer', (choice) => {
    if (socket.data?.role !== 'player') return;
    const room = rooms.get(socket.data.code);
    const player = room?.players.get(socket.data.playerId);
    if (!player || room.phase !== 'question' || room.locked) return;
    const ms = Date.now() - room.startedAt;
    if (room.timeLimitMs && ms > room.timeLimitMs + LATENCY_GRACE_MS) return;
    const q = currentQuestion(room);
    const c = Number(choice);
    if (!Number.isInteger(c) || c < 0 || c >= q.opcoes.length) return;
    if (room.answers.has(player.id)) return; // answer is final
    room.answers.set(player.id, { choice: c, ms: Math.min(ms, room.timeLimitMs || ms) });
    broadcast(room);
  });

  socket.on('disconnect', () => {
    const d = socket.data;
    if (d?.role !== 'player') return;
    const room = rooms.get(d.code);
    const player = room?.players.get(d.playerId);
    if (!player) return;
    player.sockets.delete(socket.id);
    player.online = player.sockets.size > 0;
    if (!player.online) log(room.code, `"${player.name}" desconectou`);
    broadcast(room);
  });
});

// Clean up abandoned rooms
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) if (now - room.touched > ROOM_TTL_MS) rooms.delete(code);
}, 10 * 60 * 1000).unref();

server.listen(PORT, () => {
  console.log(`\nQuiz Bíblico rodando!`);
  console.log(`  Apresentador: http://localhost:${PORT}/host`);
  console.log(`  Participantes: ${publicBaseUrl()}`);
  console.log(`  Cadastro de perguntas: http://localhost:${PORT}/admin${ADMIN_PASSWORD ? ' (protegido por senha em outros aparelhos)' : ''}\n`);
});
