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

// Limites contra abuso: qualquer pessoa pode criar sala, sem login. Ajustáveis por variável de ambiente.
const envInt = (name, def) => (Number.isFinite(Number(process.env[name])) && process.env[name] !== '' ? Number(process.env[name]) : def);
const LIMITS = {
  roomsPerIp: envInt('ROOMS_PER_IP', 5), // salas criadas por IP...
  roomsPerIpWindowMs: envInt('ROOMS_PER_IP_WINDOW_MS', 10 * 60 * 1000), // ...nesta janela de tempo
  maxRooms: envInt('MAX_ROOMS', 200), // salas ativas no servidor
  emptyRoomTtlMs: envInt('EMPTY_ROOM_TTL_MS', 30 * 60 * 1000), // sala sem ninguém é apagada depois disso
  maxPlayers: envInt('MAX_PLAYERS', 100), // participantes por sala
};

const { QuestionStore } = require('./lib/questions-store');
const { createAuth } = require('./lib/auth');
const { badName } = require('./lib/names');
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
// O service worker não pode ficar em cache no navegador: é por ele que as atualizações chegam.
app.get('/sw.js', (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});
app.get('/privacidade', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'privacidade.html')));
app.get('/estudar', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'estudar.html')));
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

// ---------- login do cadastro de perguntas (ver lib/auth.js) ----------
// O anfitrião (/host) não tem login: qualquer um cria a sua sala. Quem controla cada sala é
// decidido pelo hostToken que o servidor entrega a quem a criou.
const BEHIND_PROXY = !!process.env.PUBLIC_URL;
const auth = createAuth({ adminPassword: ADMIN_PASSWORD, behindProxy: BEHIND_PROXY });

app.get('/login', (_req, res) => {
  if (!auth.loginNeeded()) return res.redirect('/admin');
  res.sendFile(path.join(__dirname, 'private', 'login.html'));
});
app.post('/login', express.json({ limit: '2kb' }), auth.login);
app.get('/sair', auth.logout);

app.get('/host', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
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

// Atrás do nginx, o IP real vem no cabeçalho X-Real-IP. Sem proxy (uso local), o próprio
// computador que roda o servidor não entra no limite por IP.
function socketIp(socket) {
  if (BEHIND_PROXY) return String(socket.handshake.headers['x-real-ip'] || socket.handshake.address || '');
  return socket.handshake.address || '';
}
const isLoopbackIp = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

const createdByIp = new Map(); // ip -> [instantes em que criou sala]
function roomQuotaWaitMs(ip) {
  if (!BEHIND_PROXY && isLoopbackIp(ip)) return 0;
  const now = Date.now();
  const recent = (createdByIp.get(ip) || []).filter((t) => now - t < LIMITS.roomsPerIpWindowMs);
  createdByIp.set(ip, recent);
  if (recent.length < LIMITS.roomsPerIp) return 0;
  return LIMITS.roomsPerIpWindowMs - (now - recent[0]);
}
function countRoomCreated(ip) {
  createdByIp.set(ip, [...(createdByIp.get(ip) || []), Date.now()]);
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


// Mesma pontuação => mesma posição.
function rankBy(list, key) {
  let last = null;
  let rank = 0;
  list.forEach((x, i) => {
    if (x[key] !== last) {
      rank = i + 1;
      last = x[key];
    }
    x.rank = rank;
  });
  return list;
}

function leaderboard(room) {
  const list = [...room.players.values()]
    .map((p) => ({ id: p.id, name: p.name, score: p.score, hits: p.hits, online: p.online, team: p.team }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'pt'));
  return rankBy(list, 'score');
}

// ---------- equipes ----------
const TEAM_NAMES = ['Equipe Turquesa', 'Equipe Laranja', 'Equipe Rosa', 'Equipe Roxa'];

function teamsFrom(opts) {
  const n = Number(opts.teams);
  if (!Number.isInteger(n) || n < 2 || n > TEAM_NAMES.length) return null;
  const names = Array.isArray(opts.teamNames) ? opts.teamNames : [];
  return TEAM_NAMES.slice(0, n).map((def, i) => {
    const name = String(names[i] || '').trim().replace(/\s+/g, ' ').slice(0, 20);
    return { name: name && !badName(name) ? name : def };
  });
}

// Equipe com menos gente (em caso de empate, a primeira): para quem não escolheu ou chegou depois.
function smallestTeam(room) {
  const sizes = room.teams.map(() => 0);
  for (const p of room.players.values()) if (p.team !== null) sizes[p.team]++;
  return sizes.indexOf(Math.min(...sizes));
}

// A pontuação da equipe é a média dos seus participantes, para equipes de tamanhos diferentes
// disputarem de igual para igual.
function teamBoard(room) {
  if (!room.teams) return null;
  const list = room.teams.map((t, i) => {
    const members = [...room.players.values()].filter((p) => p.team === i);
    const total = members.reduce((sum, p) => sum + p.score, 0);
    return { index: i, name: t.name, members: members.length, score: members.length ? Math.round(total / members.length) : 0 };
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  return rankBy(list, 'score');
}

// ---------- tipos de pergunta ----------
// Resposta certa? Na ordem, "choice" é a sequência de posições tocadas na lista embaralhada.
function isHit(room, q, choice) {
  if (Bible.typeOf(q) !== 'ordem') return choice === q.correta;
  return Array.isArray(choice) && choice.length === q.opcoes.length && choice.every((pos, k) => room.order[pos] === k);
}

// Bônus da pergunta: "Quem sou eu?" premia quem acerta com menos pistas (com a 1ª pista, o dobro;
// com a última, só o acerto). Nos outros tipos, o bônus é por rapidez, quando há cronômetro e a opção está ligada.
function bonusFor(room, q, answer, base) {
  if (Bible.typeOf(q) === 'quem') {
    const n = q.pistas.length;
    return n > 1 ? Math.round((base * (n - answer.clues)) / (n - 1)) : 0;
  }
  return speedBonus(room, answer.ms, base);
}

// Ordem em que os itens de uma pergunta de ordem aparecem: embaralhada, nunca já na ordem certa.
function shuffledOrder(n) {
  const ids = [...Array(n).keys()];
  let order;
  do order = shuffle(ids);
  while (order.every((v, i) => v === i));
  return order;
}

function answerText(q) {
  return Bible.typeOf(q) === 'ordem' ? q.opcoes.join(' → ') : q.opcoes[q.correta];
}

// Fim de jogo: as perguntas que o grupo mais errou (para conversar juntos) e, para cada
// participante, as que ele errou (para revisar depois no modo estudo).
function summaryItem(room, s) {
  const q = room.questions[s.index];
  return {
    id: q.id,
    number: s.index + 1,
    text: q.pergunta,
    type: Bible.typeOf(q),
    answer: answerText(q),
    explanation: q.explicacao,
    reference: q.referencia.texto,
    bibleUrl: Bible.bibleUrl(q.referencia),
    pct: s.players ? Math.round((s.hits.size / s.players) * 100) : 0,
  };
}

function groupSummary(room) {
  return room.stats
    .filter((s) => s.hits.size < s.players)
    .sort((a, b) => a.hits.size / a.players - b.hits.size / b.players || a.index - b.index)
    .slice(0, 5)
    .map((s) => summaryItem(room, s));
}

function playerMisses(room, playerId) {
  return room.stats.filter((s) => s.present.has(playerId) && !s.hits.has(playerId)).map((s) => summaryItem(room, s));
}

function currentQuestion(room) {
  return room.index >= 0 ? room.questions[room.index] : null;
}

// Libera as alternativas da pergunta atual e inicia o cronômetro.
function openAnswers(room) {
  room.opened = true;
  room.startedAt = Date.now();
  room.deadline = room.timeLimitMs ? room.startedAt + room.timeLimitMs : null;
  const q = currentQuestion(room);
  // "Quem sou eu?" com cronômetro: as pistas aparecem sozinhas, divididas ao longo do tempo.
  // Sem cronômetro, o apresentador mostra cada pista.
  if (room.deadline && Bible.typeOf(q) === 'quem') {
    const step = room.timeLimitMs / q.pistas.length;
    room.clueTimer = setInterval(() => {
      if (room.phase !== 'question' || room.locked || room.clues >= q.pistas.length) return clearInterval(room.clueTimer);
      room.clues++;
      broadcast(room);
    }, step);
  }
  if (room.deadline) {
    room.timer = setTimeout(() => {
      if (room.phase !== 'question') return;
      room.locked = true; // tempo esgotado: o apresentador revela quando quiser
      broadcast(room);
    }, room.timeLimitMs + LATENCY_GRACE_MS);
  }
  broadcast(room);
}

// Filtros da partida (e do modo estudo): categorias, dificuldades, tipos, personagem, livro e capítulos.
function filterFrom(opts = {}) {
  const set = (v) => (Array.isArray(v) ? new Set(v) : null); // null = todos
  const cats = set(opts.categorias);
  const difs = set(opts.dificuldades);
  const tipos = set(opts.tipos);
  const personagem = typeof opts.personagem === 'string' && opts.personagem ? opts.personagem : null;
  const livro = Number.isInteger(opts.livro) && opts.livro > 0 ? opts.livro : null;
  // Trecho de capítulos (ex.: a leitura da semana), só junto com um livro.
  const capDe = livro && Number.isInteger(opts.capDe) ? opts.capDe : null;
  const capAte = livro && Number.isInteger(opts.capAte) ? opts.capAte : null;
  return (q) => (!cats || cats.has(q.categoria)) && (!difs || difs.has(q.dificuldade))
    && (!tipos || tipos.has(Bible.typeOf(q))) && (!personagem || q.personagem === personagem)
    && (!livro || q.referencia?.livro === livro)
    && (!capDe || q.referencia.capitulo >= capDe) && (!capAte || q.referencia.capitulo <= capAte);
}

// "Complete o versículo" costuma usar textos que também têm uma pergunta de múltipla escolha.
// Na mesma partida, uma entregaria a resposta da outra: fica só a que aparecer primeiro.
function withoutRepeatedVerse(list) {
  const verse = (q) => `${q.referencia.livro}:${q.referencia.capitulo}:${q.referencia.versiculo}`;
  const fill = new Set();
  const other = new Set();
  return list.filter((q) => {
    const k = verse(q);
    const completar = Bible.typeOf(q) === 'completar';
    if (completar ? other.has(k) || fill.has(k) : fill.has(k)) return false;
    (completar ? fill : other).add(k);
    return true;
  });
}

// Resposta recebida, conferida: um índice de opção, ou, na ordem, uma sequência com cada posição uma vez.
function validChoice(q, choice) {
  const n = q.opcoes.length;
  if (Bible.typeOf(q) === 'ordem') {
    if (!Array.isArray(choice) || choice.length !== n) return null;
    const c = choice.map(Number);
    if (new Set(c).size !== n || c.some((x) => !Number.isInteger(x) || x < 0 || x >= n)) return null;
    return c;
  }
  const c = Number(choice);
  return Number.isInteger(c) && c >= 0 && c < n ? c : null;
}

// ---------- views ----------

function publicQuestion(room) {
  const q = currentQuestion(room);
  if (!q) return null;
  const type = Bible.typeOf(q);
  const view = {
    number: room.index + 1,
    total: room.questions.length,
    text: q.pergunta,
    type,
    category: q.categoria,
    difficulty: q.dificuldade,
    // Na ordem, os itens vão embaralhados (a ordem gravada é a resposta).
    options: type === 'ordem' ? room.order.map((i) => q.opcoes[i]) : q.opcoes,
    timeLimitMs: room.timeLimitMs,
    // Apresentador ainda não liberou as alternativas: aparecem, mas não podem ser escolhidas.
    waitingOpen: room.phase === 'question' && !room.opened,
    allowChange: room.allowChange,
    // Tempo restante relativo ao envio: o cliente soma ao próprio relógio, evitando diferença de relógios.
    remainingMs: room.deadline && room.phase === 'question' ? Math.max(0, room.deadline - Date.now()) : null,
    locked: room.locked,
  };
  if (type === 'quem') {
    const shown = room.phase === 'question' ? room.clues : q.pistas.length;
    view.clues = q.pistas.slice(0, shown);
    view.clueTotal = q.pistas.length;
  }
  return view;
}

function speedBonus(room, ms, maxBonus) {
  if (!room.timeLimitMs || !room.speedBonus) return 0;
  const left = Math.max(0, 1 - ms / room.timeLimitMs);
  return Math.round(maxBonus * left);
}

function revealInfo(room) {
  const q = currentQuestion(room);
  const type = Bible.typeOf(q);
  // Na ordem, "counts" é [acertaram, erraram]; nos outros tipos, quantos escolheram cada opção.
  const counts = type === 'ordem' ? [0, 0] : q.opcoes.map(() => 0);
  let fastest = null;
  for (const [pid, a] of room.answers) {
    const hit = isHit(room, q, a.choice);
    if (type === 'ordem') counts[hit ? 0 : 1]++;
    else counts[a.choice]++;
    // Em "Quem sou eu?" o destaque é para quem acertou com menos pistas.
    const better = (x) => (type === 'quem' ? x.clues < fastest.clues || (x.clues === fastest.clues && x.ms < fastest.ms) : x.ms < fastest.ms);
    if (hit && (!fastest || better(a))) {
      const p = room.players.get(pid);
      if (p) fastest = { name: p.name, ms: a.ms, clues: a.clues };
    }
  }
  return {
    fastest,
    type,
    correct: type === 'ordem' ? null : q.correta,
    order: type === 'ordem' ? q.opcoes : null, // a sequência certa
    reading: room.reading,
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
    closed: room.closed,
    maxPlayers: LIMITS.maxPlayers,
    teams: teamBoard(room),
  };
  if (room.phase === 'reveal' || room.phase === 'scoreboard') view.reveal = revealInfo(room);
  if (room.phase === 'end') {
    view.summary = groupSummary(room);
    view.played = room.stats.length;
  }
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
    team: player.team,
    teams: room.teams ? teamBoard(room) : null,
  };
  if (room.phase === 'reveal') {
    const r = revealInfo(room);
    const g = room.gains.get(player.id) || { base: 0, bonus: 0 };
    const mine = room.answers.get(player.id);
    view.reveal = {
      ...r,
      hit: !!mine && isHit(room, currentQuestion(room), mine.choice),
      gained: g.base + g.bonus,
      base: g.base,
      bonus: g.bonus,
      myMs: mine ? mine.ms : null,
    };
  }
  if (room.phase === 'scoreboard' || room.phase === 'end') view.leaderboard = board;
  if (room.phase === 'end') {
    view.summary = groupSummary(room);
    view.misses = playerMisses(room, player.id);
    view.played = room.stats.filter((st) => st.present.has(player.id)).length;
  }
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
  // A aba deixa de controlar a sala atual (foi criar ou retomar outra). A sala continua existindo,
  // e o anfitrião pode retomá-la depois pelo hostToken.
  function releaseHost() {
    if (socket.data?.role !== 'host') return;
    const room = rooms.get(socket.data.code);
    if (room && room.hostSocket === socket.id) room.hostSocket = null;
    socket.data = {};
  }
  socket.on('host:leave', releaseHost);

  socket.on('host:create', async (opts = {}, ack) => {
    const ip = socketIp(socket);
    const wait = roomQuotaWaitMs(ip);
    if (wait) {
      return ack?.({ ok: false, error: `Você criou muitas salas em pouco tempo. Tente de novo em ${Math.ceil(wait / 60000)} min.` });
    }
    if (rooms.size >= LIMITS.maxRooms) {
      return ack?.({ ok: false, error: 'O servidor está cheio no momento. Tente de novo em alguns minutos.' });
    }
    const all = store.all();
    if (!all.length) return ack?.({ ok: false, error: 'Nenhuma pergunta cadastrada. Cadastre perguntas em /admin.' });
    const cats = Array.isArray(opts.categorias) ? new Set(opts.categorias) : null; // null = todas
    const difs = Array.isArray(opts.dificuldades) ? new Set(opts.dificuldades) : null;
    const personagem = typeof opts.personagem === 'string' && opts.personagem ? opts.personagem : null; // null = todos
    const pool = all.filter(filterFrom(opts));
    if (!pool.length) return ack?.({ ok: false, error: 'Nenhuma pergunta com esses filtros.' });
    let qs = withoutRepeatedVerse(opts.shuffle === false ? pool.slice() : shuffle(pool));
    const limit = Number(opts.count);
    if (limit > 0) qs = qs.slice(0, limit);
    if (opts.progressive) {
      const rank = { facil: 0, medio: 1, dificil: 2 };
      qs = qs.slice().sort((a, b) => rank[a.dificuldade] - rank[b.dificuldade]); // sort estável mantém a ordem dentro de cada nível
    }
    releaseHost();
    const code = newRoomCode();
    const joinUrl = `${publicBaseUrl()}/?sala=${code}`;
    const room = {
      code,
      hostToken: token(),
      hostSocket: socket.id,
      joinUrl,
      qr: null,
      phase: 'lobby',
      questions: qs,
      index: -1,
      answers: new Map(), // playerId -> { choice, ms }
      gains: new Map(), // playerId -> { base, bonus } da última revelação
      timeLimitMs: Math.max(0, Math.min(120, Number(opts.time) || 0)) * 1000,
      manualOpen: !!opts.manualOpen, // o apresentador libera as alternativas de cada pergunta
      allowChange: !!opts.allowChange, // dá para trocar a resposta até o tempo acabar (ou até revelar, sem cronômetro)
      speedBonus: opts.speedBonus !== false, // bônus por rapidez (ligado por padrão; só vale com cronômetro)
      opened: false, // alternativas da pergunta atual liberadas (o cronômetro começa aqui)
      startedAt: 0,
      deadline: null,
      locked: false,
      timer: null,
      order: null, // pergunta de ordem: posição de cada item na lista embaralhada
      clues: 0, // "Quem sou eu?": pistas visíveis
      clueTimer: null,
      reading: false, // "Vamos ler": a referência em destaque para todos lerem juntos
      stats: [], // por pergunta revelada: quem estava, quem acertou (para o resumo do fim)
      teams: teamsFrom(opts), // null = cada um por si
      players: new Map(),
      closed: false, // entrada fechada pelo anfitrião: só quem já estava na sala volta
      touched: Date.now(),
    };
    rooms.set(code, room); // reserva o código antes do await, para duas criações simultâneas não pegarem o mesmo
    countRoomCreated(ip);
    room.qr = await QRCode.toDataURL(joinUrl, { margin: 1, width: 360 });
    log(code, `sala criada (${qs.length} perguntas, ${room.timeLimitMs / 1000 || 'sem'} s${room.manualOpen ? ', alternativas liberadas pelo apresentador' : ''}${room.allowChange ? ', troca de resposta permitida' : ''}${room.timeLimitMs && !room.speedBonus ? ', sem bônus por rapidez' : ''}${room.teams ? `, ${room.teams.length} equipes` : ''})`);
    socket.data = { role: 'host', code };
    ack?.({ ok: true, code, hostToken: room.hostToken });
    broadcast(room);
  });

  // Categoria/dificuldade/personagem/livro de cada pergunta, para a tela de criar sala montar os filtros e contar.
  // Também usado pelo modo estudo.
  socket.on('host:catalog', (_data, ack) => {
    ack?.(store.all().map((q) => ({
      categoria: q.categoria,
      dificuldade: q.dificuldade,
      personagem: q.personagem || '',
      livro: q.referencia?.livro || 0,
      capitulo: q.referencia?.capitulo || 0,
      tipo: Bible.typeOf(q),
    })));
  });

  socket.on('host:resume', ({ code, hostToken } = {}, ack) => {
    const room = rooms.get(code);
    if (!room || room.hostToken !== hostToken) return ack?.({ ok: false });
    if (socket.data?.code !== room.code) releaseHost();
    if (room.hostSocket && room.hostSocket !== socket.id) {
      io.to(room.hostSocket).emit('host:replaced'); // a aba antiga deixa de controlar a sala
    }
    room.hostSocket = socket.id;
    socket.data = { role: 'host', code };
    log(code, 'apresentador reconectou');
    ack?.({ ok: true });
    broadcast(room);
  });

  // "Minhas salas": o navegador do anfitrião guarda { code, hostToken } das salas que criou.
  // Responde só sobre as que ainda existem e cujo token confere.
  socket.on('host:check', (list, ack) => {
    if (!Array.isArray(list)) return ack?.([]);
    ack?.(list.slice(0, 50).flatMap(({ code, hostToken } = {}) => {
      const room = rooms.get(String(code));
      if (!room || room.hostToken !== hostToken) return [];
      return [{
        code: room.code,
        phase: room.phase,
        players: room.players.size,
        number: room.index + 1,
        total: room.questions.length,
      }];
    }));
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
    room.reading = false;
    const q = currentQuestion(room);
    room.order = Bible.typeOf(q) === 'ordem' ? shuffledOrder(q.opcoes.length) : null;
    room.clues = Bible.typeOf(q) === 'quem' ? 1 : 0;
    // Quem não escolheu equipe na sala de espera entra na que tiver menos gente.
    if (room.teams) for (const p of room.players.values()) if (p.team === null) p.team = smallestTeam(room);
    log(room.code, `pergunta ${room.index + 1}/${room.questions.length} liberada`);
    clearTimeout(room.timer);
    clearInterval(room.clueTimer);
    room.opened = false;
    room.deadline = null;
    if (room.manualOpen) return broadcast(room); // espera o apresentador liberar as alternativas
    openAnswers(room);
  });

  socket.on('host:open', () => {
    const room = hostRoom();
    if (!room || room.phase !== 'question' || room.opened) return;
    log(room.code, `alternativas da pergunta ${room.index + 1} liberadas`);
    openAnswers(room);
  });

  // "Quem sou eu?": mostra a próxima pista.
  socket.on('host:clue', () => {
    const room = hostRoom();
    const q = room && currentQuestion(room);
    if (!q || room.phase !== 'question' || room.locked || Bible.typeOf(q) !== 'quem') return;
    if (room.clues >= q.pistas.length) return;
    room.clues++;
    broadcast(room);
  });

  // "Vamos ler": destaca a referência na tela de todos, para alguém ler o texto em voz alta.
  socket.on('host:read', (on) => {
    const room = hostRoom();
    if (!room || room.phase !== 'reveal') return;
    room.reading = !!on;
    broadcast(room);
  });

  socket.on('host:reveal', () => {
    const room = hostRoom();
    if (!room || room.phase !== 'question') return;
    clearTimeout(room.timer);
    clearInterval(room.clueTimer);
    room.locked = true;
    const q = currentQuestion(room);
    const base = Bible.pointsFor(q.dificuldade);
    const stat = { index: room.index, present: new Set(), hits: new Set(), players: 0 };
    for (const p of room.players.values()) if (p.online || room.answers.has(p.id)) stat.present.add(p.id);
    stat.players = stat.present.size;
    for (const [pid, a] of room.answers) {
      const p = room.players.get(pid);
      if (p && isHit(room, q, a.choice)) {
        const g = { base, bonus: bonusFor(room, q, a, base) };
        room.gains.set(pid, g);
        p.score += g.base + g.bonus;
        p.hits++;
        stat.hits.add(pid);
      }
    }
    room.stats.push(stat);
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

  socket.on('host:lock', (closed) => {
    const room = hostRoom();
    if (!room) return;
    room.closed = !!closed;
    log(room.code, room.closed ? 'entrada fechada' : 'entrada aberta');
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
  // Escolha da equipe: livre na sala de espera; depois que o jogo começa, a equipe fica fixa.
  socket.on('player:team', (index) => {
    if (socket.data?.role !== 'player') return;
    const room = rooms.get(socket.data.code);
    const player = room?.players.get(socket.data.playerId);
    const i = Number(index);
    if (!player || !room.teams || !Number.isInteger(i) || i < 0 || i >= room.teams.length) return;
    if (room.phase !== 'lobby' && player.team !== null) return;
    player.team = i;
    broadcast(room);
  });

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
    if (room.closed) return ack?.({ ok: false, error: 'O apresentador fechou a entrada nesta sala.' });
    if (room.players.size >= LIMITS.maxPlayers) {
      return ack?.({ ok: false, error: `A sala está cheia (${LIMITS.maxPlayers} participantes).` });
    }
    if (badName(clean)) return ack?.({ ok: false, error: 'Escolha outro nome.' });
    const player = { id: token().slice(0, 12), token: token(), name: clean, score: 0, hits: 0, sockets: new Set(), online: true, team: null };
    // Quem chega com o jogo em andamento entra na equipe com menos gente.
    if (room.teams && room.phase !== 'lobby') player.team = smallestTeam(room);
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
    if (!player || room.phase !== 'question' || room.locked || !room.opened) return;
    const ms = Date.now() - room.startedAt;
    if (room.timeLimitMs && ms > room.timeLimitMs + LATENCY_GRACE_MS) return;
    const q = currentQuestion(room);
    const c = validChoice(q, choice);
    if (c === null) return;
    const prev = room.answers.get(player.id);
    if (prev && (!room.allowChange || JSON.stringify(prev.choice) === JSON.stringify(c))) return; // sem troca, a primeira resposta é a final
    // Na troca vale a última escolha, e o bônus de rapidez (ou de pistas) passa a contar a partir dela.
    room.answers.set(player.id, { choice: c, ms: Math.min(ms, room.timeLimitMs || ms), clues: room.clues });
    broadcast(room);
  });

  // ---- modo estudo (sozinho, sem sala) ----
  // O navegador guarda quais perguntas a pessoa errou ("review") e as últimas que viu ("recent").
  // As erradas voltam com mais frequência até serem acertadas.
  socket.on('study:next', (req = {}, ack) => {
    const ids = (v) => new Set(Array.isArray(v) ? v.slice(0, 500).map(String) : []);
    const review = ids(req.review);
    const recent = ids(req.recent);
    let pool = store.all().filter(filterFrom(req.filtros || {}));
    if (req.onlyReview) pool = pool.filter((q) => review.has(q.id));
    if (!pool.length) {
      return ack?.({ ok: false, error: req.onlyReview ? 'Nenhuma pergunta para revisar com esses filtros.' : 'Nenhuma pergunta com esses filtros.' });
    }
    const fresh = pool.filter((q) => !recent.has(q.id));
    const candidates = fresh.length ? fresh : pool;
    const due = candidates.filter((q) => review.has(q.id));
    const from = due.length && (req.onlyReview || Math.random() < 0.4) ? due : candidates;
    const q = from[Math.floor(Math.random() * from.length)];
    const type = Bible.typeOf(q);
    ack?.({
      ok: true,
      poolSize: pool.length,
      question: {
        id: q.id,
        text: q.pergunta,
        type,
        category: q.categoria,
        difficulty: q.dificuldade,
        options: type === 'ordem' ? shuffledOrder(q.opcoes.length).map((i) => q.opcoes[i]) : q.opcoes,
        clues: type === 'quem' ? q.pistas : undefined,
        review: review.has(q.id),
      },
    });
  });

  // Na ordem, a resposta é a lista dos textos dos itens na ordem escolhida.
  socket.on('study:check', ({ id, answer } = {}, ack) => {
    const q = store.all().find((x) => x.id === id);
    if (!q) return ack?.({ ok: false });
    const ordem = Bible.typeOf(q) === 'ordem';
    const hit = ordem
      ? Array.isArray(answer) && answer.length === q.opcoes.length && answer.every((t, k) => t === q.opcoes[k])
      : Number(answer) === q.correta;
    ack?.({
      ok: true,
      hit,
      type: Bible.typeOf(q),
      correct: ordem ? null : q.correta,
      order: ordem ? q.opcoes : null,
      clues: q.pistas,
      explanation: q.explicacao,
      reference: q.referencia.texto,
      bibleUrl: Bible.bibleUrl(q.referencia),
      searchUrl: Bible.searchUrl(q.tema || q.referencia.texto),
    });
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

// Apaga salas abandonadas: qualquer sala parada há 6 h, e salas sem nenhum participante depois de 30 min.
function cleanupRooms() {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const idle = now - room.touched;
    if (idle > ROOM_TTL_MS || (room.players.size === 0 && idle > LIMITS.emptyRoomTtlMs)) {
      clearTimeout(room.timer);
      clearInterval(room.clueTimer);
      rooms.delete(code);
      log(code, 'sala apagada por inatividade');
    }
  }
  for (const ip of createdByIp.keys()) roomQuotaWaitMs(ip); // limpa IPs sem criações recentes
}
setInterval(cleanupRooms, Math.min(60 * 1000, LIMITS.emptyRoomTtlMs)).unref();

server.listen(PORT, () => {
  console.log(`\nQuiz Bíblico rodando!`);
  console.log(`  Anfitrião: http://localhost:${PORT}/host`);
  console.log(`  Participantes: ${publicBaseUrl()}`);
  console.log(`  Cadastro de perguntas: http://localhost:${PORT}/admin${ADMIN_PASSWORD ? ' (protegido por senha em outros aparelhos)' : ''}\n`);
});
