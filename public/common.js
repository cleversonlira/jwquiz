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

function boardList(board, meId) {
  return `<ol class="board">${board.map((p) => `
    <li class="${p.id === meId ? 'me' : ''}">
      <span class="pos">${p.rank}º</span>
      <span class="nm">${esc(p.name)}${p.online === false ? ' <span class="off">(offline)</span>' : ''}</span>
      <span class="pts">${p.score}</span>
    </li>`).join('')}</ol>`;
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
  if (q.category) tags.push(`<span class="pill">${esc(q.category)}</span>`);
  if (q.difficulty) {
    tags.push(`<span class="pill diff diff-${esc(q.difficulty)}">${esc(Bible.difficultyLabel(q.difficulty))} · ${Bible.pointsFor(q.difficulty)} pts</span>`);
  }
  return tags.join('');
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
