// Shared helpers for host and player pages.
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function store(key, value, area = 'localStorage') {
  try {
    const s = window[area];
    if (value === undefined) return JSON.parse(s.getItem(key) || 'null');
    if (value === null) s.removeItem(key);
    else s.setItem(key, JSON.stringify(value));
  } catch { return null; }
}

// Sessão por aba: cada aba/celular é um jogador diferente, mas recarregar a mesma aba mantém o jogador.
// (localStorage é compartilhado entre abas e faria todas as abas virarem o mesmo jogador.)
function tabStore(key, value) {
  return store(key, value, 'sessionStorage');
}

function explainBlock(reveal) {
  return `
    <div class="explain">
      <div class="ref">📖 ${esc(reveal.reference)}</div>
      <div>${esc(reveal.explanation)}</div>
      <div class="links">
        <a href="${esc(reveal.bibleUrl)}" target="_blank" rel="noopener">Ler ${esc(reveal.reference)} no jw.org ↗</a>
        <a href="${esc(reveal.searchUrl)}" target="_blank" rel="noopener">Pesquisar o assunto ↗</a>
      </div>
    </div>`;
}

function teamDot(team) {
  return team === null || team === undefined ? '' : `<span class="team-dot team-${team}"></span>`;
}

function boardList(board, meId) {
  return `<ol class="board">${board.map((p) => `
    <li class="${p.id === meId ? 'me' : ''}">
      <span class="pos">${p.rank}º</span>
      <span class="nm">${teamDot(p.team)}${esc(p.name)}${p.online === false ? ' <span class="off">(offline)</span>' : ''}</span>
      <span class="pts">${p.score}</span>
    </li>`).join('')}</ol>`;
}

// Placar das equipes: média de pontos por participante.
function teamBoardHtml(teams, myTeam) {
  return `<ol class="board teams">${teams.map((t) => `
    <li class="${t.index === myTeam ? 'me' : ''}">
      <span class="pos">${t.rank}º</span>
      <span class="nm">${teamDot(t.index)}${esc(t.name)} <span class="off">· ${t.members} pessoa(s)</span></span>
      <span class="pts">${t.score}</span>
    </li>`).join('')}</ol>
    <p class="muted center" style="font-size:14px;margin:6px 0 0">Pontos da equipe = média dos seus participantes.</p>`;
}

function teamWinnerHtml(teams) {
  const winners = teams.filter((t) => t.rank === 1 && t.members);
  if (!winners.length) return '';
  const names = winners.map((t) => `${teamDot(t.index)}${esc(t.name)}`).join(' e ');
  return `<div class="team-win">🏆 ${winners.length > 1 ? 'Empate: ' : 'Vitória da '}${names}</div>`;
}

function podium(board) {
  const medals = ['🥇', '🥈', '🥉'];
  const top = board.slice(0, 3);
  // Visual order: 2nd, 1st, 3rd
  const order = [1, 0, 2].filter((i) => top[i]);
  return `<div class="podium">${order.map((i) => `
    <div class="step p${i + 1}">
      <div class="medal">${medals[i]}</div>
      <div class="nm">${esc(top[i].name)}</div>
      <div class="muted">${top[i].score} pts</div>
    </div>`).join('')}</div>`;
}

function questionTags(q) {
  const tags = [];
  if (q.type && q.type !== 'multipla') tags.push(`<span class="pill type">${esc(Bible.typeLabel(q.type))}</span>`);
  if (q.category) tags.push(`<span class="pill cat">${esc(q.category)}</span>`);
  if (q.difficulty) {
    tags.push(`<span class="pill diff diff-${esc(q.difficulty)}">${esc(Bible.difficultyLabel(q.difficulty))} · ${Bible.pointsFor(q.difficulty)} pts</span>`);
  }
  return tags.join('');
}

// Texto da pergunta; em "Complete o versículo", a lacuna ___ aparece destacada.
function questionTextHtml(q) {
  const text = esc(q.text);
  return `<div class="question-text">${q.type === 'completar' ? text.replace(/_{3,}/g, '<span class="blank">______</span>') : text}</div>`;
}

// "Quem sou eu?": as pistas já mostradas.
function cluesHtml(clues, total) {
  return `<ol class="clues">${clues.map((c, i) => `<li class="${i === clues.length - 1 ? 'new' : ''}"><b>Pista ${i + 1}</b> ${esc(c)}</li>`).join('')}</ol>
    ${total > clues.length ? `<p class="muted center" style="margin:6px 0 0">Pista ${clues.length} de ${total}</p>` : ''}`;
}

// Pontos que um acerto vale agora em "Quem sou eu?" (o dobro com a 1ª pista, só o acerto com a última).
function cluePoints(difficulty, shown, total) {
  const base = Bible.pointsFor(difficulty);
  return base + (total > 1 ? Math.round((base * (total - shown)) / (total - 1)) : 0);
}

// "Ordem dos acontecimentos": cada toque numera um item; tocar num item já numerado desfaz
// a partir dele. picked = posições tocadas, na ordem.
function orderHtml(items, picked, clickable) {
  return `<div class="options order">${items.map((txt, i) => {
    const n = picked.indexOf(i);
    return `<button type="button" class="opt order-item${n >= 0 ? ' picked' : ''}" data-i="${i}" ${clickable ? '' : 'disabled'}>
      <span class="letter">${n >= 0 ? n + 1 : '?'}</span><span>${esc(txt)}</span>
    </button>`;
  }).join('')}</div>`;
}

function bindOrder(root, picked, onChange) {
  root.querySelectorAll('.order-item:not([disabled])').forEach((b) => {
    b.onclick = () => {
      const i = Number(b.dataset.i);
      const at = picked.indexOf(i);
      onChange(at >= 0 ? picked.slice(0, at) : [...picked, i]);
    };
  });
}

// Resultado da ordem: a sequência certa, marcando as posições que a pessoa acertou.
// mine = textos na ordem escolhida (ou null).
function orderResultHtml(order, mine) {
  return `<ol class="order-result">${order.map((txt, k) => {
    const ok = mine ? mine[k] === txt : null;
    return `<li class="${ok === true ? 'ok' : ok === false ? 'bad' : ''}"><span class="num">${k + 1}</span><span>${esc(txt)}</span>
      ${ok === false ? `<span class="yours">você pôs: ${esc(mine[k])}</span>` : ''}</li>`;
  }).join('')}</ol>`;
}

// Resumo do fim da partida: perguntas para conversar ou revisar.
function summaryHtml(items, { showPct } = {}) {
  return `<ol class="summary">${items.map((it) => `
    <li>
      <div class="s-head"><b>${it.number}.</b> ${esc(it.text)}</div>
      <div class="s-answer">✓ ${esc(it.answer)}${showPct ? ` <span class="pill">${it.pct}% acertaram</span>` : ''}</div>
      <div class="muted">${esc(it.explanation)}</div>
      <a href="${esc(it.bibleUrl)}" target="_blank" rel="noopener">📖 Ler ${esc(it.reference)} ↗</a>
    </li>`).join('')}</ol>`;
}

// Modo estudo: as perguntas que a pessoa errou ficam guardadas neste navegador para revisar.
const REVIEW_KEY = 'quiz.study.review';
function reviewIds() {
  return store(REVIEW_KEY) || [];
}
function addReview(ids) {
  const list = reviewIds().filter((id) => !ids.includes(id));
  store(REVIEW_KEY, [...list, ...ids].slice(-300));
}
function removeReview(id) {
  store(REVIEW_KEY, reviewIds().filter((x) => x !== id));
}

function fmtSeconds(ms) {
  return `${(ms / 1000).toFixed(1).replace('.', ',')}s`;
}

// ---------- countdown ----------
// The server sends "remainingMs" (relative), so the clocks of the phones don't matter.
let countdown = null; // { end, total, fired, onTimeUp }

function syncCountdown(question, onTimeUp) {
  const active = question && question.remainingMs != null && !question.locked;
  countdown = active
    ? { end: performance.now() + question.remainingMs, total: question.timeLimitMs, fired: question.remainingMs <= 0, onTimeUp }
    : null;
  tickCountdown();
}

function timeLeftMs() {
  return countdown ? Math.max(0, countdown.end - performance.now()) : null;
}

function timeIsUp() {
  return countdown !== null && timeLeftMs() === 0;
}

function waitingOpenHtml(text) {
  return `<p class="opening">📖 ${text}</p>`;
}

function timerHtml() {
  return `<div class="timer" data-timer>
    <span class="timer-num"></span>
    <div class="timer-track"><div class="timer-bar"></div></div>
  </div>`;
}

function tickCountdown() {
  const left = timeLeftMs();
  document.querySelectorAll('[data-timer]').forEach((el) => {
    if (left === null) return el.classList.add('hidden');
    el.classList.remove('hidden');
    el.classList.toggle('low', left <= 5000);
    el.querySelector('.timer-num').textContent = Math.ceil(left / 1000);
    el.querySelector('.timer-bar').style.width = `${(left / countdown.total) * 100}%`;
  });
  if (countdown && left === 0 && !countdown.fired) {
    countdown.fired = true;
    countdown.onTimeUp?.();
  }
}
setInterval(tickCountdown, 100);

function watchConnection(socket, onReconnect) {
  const el = document.getElementById('conn');
  socket.on('disconnect', () => el.classList.remove('hidden'));
  socket.on('connect', () => { el.classList.add('hidden'); onReconnect(); });
}

// ---------- app instalável (PWA) ----------
if ('serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

const Install = {
  prompt: null, // evento do Chrome/Android/desktop que permite abrir a janela de instalar
  get standalone() {
    return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  },
  get ios() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  },
};
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  Install.prompt = e;
  renderInstall();
});
addEventListener('appinstalled', () => {
  Install.prompt = null;
  renderInstall();
});

// Mostra "Instalar o app" num elemento #install, se a página tiver um. No iPhone não existe
// botão de instalar: mostra o caminho pelo menu Compartilhar do Safari.
function renderInstall() {
  const box = document.getElementById('install');
  if (!box) return;
  if (Install.standalone) return (box.innerHTML = '');
  if (Install.prompt) {
    box.innerHTML = '<button class="ghost" id="install-btn">📲 Instalar o app</button>';
    document.getElementById('install-btn').onclick = async () => {
      const p = Install.prompt;
      Install.prompt = null;
      p.prompt();
      await p.userChoice.catch(() => {});
      renderInstall();
    };
  } else if (Install.ios) {
    box.innerHTML = '<p class="muted">📲 Para instalar: toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.</p>';
  } else {
    box.innerHTML = '';
  }
}

// Durante a pergunta, o cronômetro, o enunciado e as alternativas devem caber na tela sem rolar.
// O CSS (.playing) usa --k (1 = tamanho normal) nas medidas; aqui ele diminui só o necessário para caber.
// Na mesma pergunta o tamanho nunca volta a crescer, para as alternativas não ficarem mudando.
// key identifica a pergunta na tela; null = não é uma pergunta aberta, volta ao tamanho normal.
const MIN_FIT = 0.6;
let screenFit = { key: null, k: 1 };

function fitScreen(key) {
  const { classList, style } = document.body;
  classList.toggle('playing', key !== null);
  const isNew = screenFit.key !== key;
  if (isNew) {
    screenFit = { key, k: 1 };
    classList.remove('tight');
  }
  if (key === null) return;
  const wrap = document.querySelector('.wrap');
  const overflows = () => wrap.getBoundingClientRect().height > window.innerHeight;
  const shrink = () => {
    style.setProperty('--k', screenFit.k);
    while (screenFit.k > MIN_FIT && overflows()) {
      screenFit.k = Math.max(MIN_FIT, Math.round((screenFit.k - 0.04) * 100) / 100);
      style.setProperty('--k', screenFit.k);
    }
  };
  shrink();
  // Nem no menor tamanho coube: tira também o que é secundário (nome do app, espaços)
  // e procura de novo o maior tamanho que cabe sem isso.
  if (overflows() && !classList.contains('tight')) {
    classList.add('tight');
    screenFit.k = 1;
    shrink();
  }
  if (isNew) window.scrollTo(0, 0);
}

// Girou o celular ou a barra do navegador apareceu: mede de novo.
window.addEventListener('resize', () => {
  if (screenFit.key === null) return;
  screenFit.k = 1;
  document.body.classList.remove('tight');
  fitScreen(screenFit.key);
});
