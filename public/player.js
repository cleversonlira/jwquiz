const socket = io();
const app = document.getElementById('app');
const badge = document.getElementById('badge');
const SESSION_KEY = 'quiz.player';

let session = tabStore(SESSION_KEY); // { code, playerId, token }
let state = null;

// Quem já jogou e agora abre o link/QR de OUTRA sala na mesma aba deve entrar na sala nova,
// e não ser reconectado à sala antiga (que continua existindo no servidor por algumas horas).
const urlRoom = (new URLSearchParams(location.search).get('sala') || '').trim();
if (session && urlRoom && session.code !== urlRoom) {
  session = null;
  tabStore(SESSION_KEY, null);
}

// Sem sala em andamento: quem chegou pelo link/QR de uma sala vai direto para "entrar";
// quem abriu o site pelo endereço vê a escolha "anfitrião ou jogador".
const firstScreen = () => (urlRoom ? renderJoin() : renderHome());

watchConnection(socket, () => {
  if (!session) return firstScreen();
  socket.emit('player:resume', session, (res) => {
    if (!res.ok) {
      session = null;
      tabStore(SESSION_KEY, null);
      firstScreen();
    }
  });
});

// O servidor envia uma atualização a todos sempre que alguém responde. Redesenhar a tela
// nesse momento recriaria os botões e "engoliria" o toque de quem está respondendo.
// Por isso só redesenhamos quando algo visível para este jogador realmente mudou.
let lastKey = null;

function viewKey(s) {
  const q = s.question ? { ...s.question, remainingMs: undefined } : null;
  return JSON.stringify({ ...s, question: q });
}

socket.on('player:state', (s) => {
  state = s;
  syncCountdown(s.phase === 'question' ? s.question : null, () => render());
  const key = viewKey(s);
  if (key === lastKey) return;
  lastKey = key;
  render();
});

socket.on('player:kicked', () => {
  session = null;
  tabStore(SESSION_KEY, null);
  state = null;
  renderJoin('Você foi removido da sala pelo apresentador.');
});

function renderHome() {
  lastKey = null;
  badge.textContent = '';
  app.innerHTML = `
    <div class="stack">
      <h1 class="center">Como você vai participar?</h1>
      <div class="roles">
        <a class="role" href="/host" id="role-host">
          <span class="role-icon" aria-hidden="true">🎤</span>
          <b>Sou anfitrião</b>
          <span class="muted">Crio a sala, escolho as perguntas e conduzo o jogo na TV ou no projetor.</span>
        </a>
        <button class="role" type="button" id="role-player">
          <span class="role-icon" aria-hidden="true">📱</span>
          <b>Sou jogador</b>
          <span class="muted">Entro numa sala com o código ou o QR code e respondo pelo celular.</span>
        </button>
      </div>
      <div class="install" id="install"></div>
    </div>`;
  document.getElementById('role-player').onclick = () => renderJoin();
  renderInstall();
}

function renderJoin(error = '') {
  lastKey = null;
  badge.textContent = '';
  const fromUrl = new URLSearchParams(location.search).get('sala') || '';
  app.innerHTML = `
    <form class="card stack" id="join">
      <h1>Entrar no jogo</h1>
      <div>
        <label for="code">Código da sala</label>
        <input class="code" id="code" type="text" inputmode="numeric" maxlength="4" autocomplete="off" value="${esc(fromUrl)}" required>
      </div>
      <div>
        <label for="name">Seu nome</label>
        <input id="name" type="text" maxlength="20" autocomplete="nickname" required>
      </div>
      <div class="error" id="err">${esc(error)}</div>
      <button class="block" type="submit">Entrar</button>
      <a class="login-back" href="/" id="back">← Voltar</a>
    </form>`;
  document.getElementById('back').onclick = (e) => {
    e.preventDefault();
    history.replaceState(null, '', '/');
    renderHome();
  };
  const form = document.getElementById('join');
  (fromUrl ? form.name : form.code).focus();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    socket.emit('player:join', { code: form.code.value, name: form.name.value }, (res) => {
      btn.disabled = false;
      if (!res.ok) return (document.getElementById('err').textContent = res.error);
      session = { code: res.code, playerId: res.playerId, token: res.token };
      tabStore(SESSION_KEY, session);
      history.replaceState(null, '', '/');
    });
  });
}

function header() {
  const q = state.question;
  return `<div class="row">
    ${q ? `<span class="pill">Pergunta ${q.number} de ${q.total}</span>` : ''}
    ${q && ['question', 'reveal'].includes(state.phase) ? questionTags(q) : ''}
    <span class="spacer"></span>
    <span class="score-badge"><b>${state.score}</b> pts</span>
  </div>`;
}

function optionsHtml({ clickable, chosen, correct }) {
  return `<div class="options">${state.question.options.map((opt, i) => {
    const cls = ['opt'];
    if (chosen === i) cls.push('chosen');
    if (correct !== undefined) cls.push(i === correct ? 'correct' : 'dim');
    else if (chosen !== null && chosen !== i) cls.push('dim');
    return `<button class="${cls.join(' ')}" data-i="${i}" ${clickable ? '' : 'disabled'}>
      <span class="letter">${LETTERS[i]}</span><span>${esc(opt)}</span>
    </button>`;
  }).join('')}</div>`;
}

function render() {
  if (!state || !session) return firstScreen();
  badge.textContent = `${state.name} · sala ${state.code}`;

  switch (state.phase) {
    case 'lobby':
      app.innerHTML = `
        <div class="card center stack">
          <h1>Você está dentro! 🎉</h1>
          <p class="muted">Aguarde o apresentador liberar a primeira pergunta<span class="waiting-dot"></span></p>
          <p><span class="pill">${state.playerCount} participante(s) na sala</span></p>
        </div>`;
      break;

    case 'question': {
      const answered = state.myAnswer !== null;
      const locked = state.question.locked || timeIsUp();
      const waiting = state.question.waitingOpen;
      const canChange = answered && !locked && state.question.allowChange;
      const clickable = !locked && !waiting && (!answered || canChange);
      let footer = '';
      if (canChange) {
        footer = `<p class="center muted">Resposta enviada! Você pode trocar ${state.question.timeLimitMs ? 'até o tempo acabar' : 'até o apresentador revelar'}.</p>`;
      } else if (answered) footer = `<p class="center muted">Resposta enviada! Aguarde o apresentador revelar<span class="waiting-dot"></span></p>`;
      else if (locked) footer = `<p class="timeup">⏱️ Tempo esgotado!</p>`;
      app.innerHTML = `
        <div class="stack">
          ${header()}
          ${state.question.timeLimitMs && !locked && !waiting ? timerHtml() : ''}
          <div class="question-text">${esc(state.question.text)}</div>
          ${waiting ? waitingOpenHtml('Leia com atenção. O apresentador vai liberar as alternativas.') : ''}
          ${optionsHtml({ clickable, chosen: state.myAnswer })}
          ${footer}
        </div>`;
      tickCountdown();
      if (clickable) {
        app.querySelectorAll('.opt').forEach((b) => b.addEventListener('click', () => {
          if (timeIsUp()) return render();
          const i = Number(b.dataset.i);
          state.myAnswer = i; // optimistic
          render();
          socket.emit('player:answer', i);
        }));
      }
      break;
    }

    case 'reveal': {
      const r = state.reveal;
      const kind = state.myAnswer === null ? 'none' : r.hit ? 'ok' : 'bad';
      const msg = { ok: '✅ Você acertou!', bad: '❌ Não foi dessa vez', none: '⏱️ Você não respondeu' }[kind];
      app.innerHTML = `
        <div class="stack">
          ${header()}
          <div class="result ${kind}">
            <div class="big">${msg}</div>
            ${r.gained ? `<div class="big" style="font-size:24px">+${r.gained} pontos</div>` : ''}
            ${r.bonus ? `<div class="muted">${r.base} pelo acerto + ${r.bonus} de bônus por rapidez</div>` : ''}
            ${r.myMs != null ? `<div class="muted">Você respondeu em ${fmtSeconds(r.myMs)}</div>` : ''}
            <div class="muted">Você está em ${state.rank}º lugar</div>
          </div>
          <div class="question-text">${esc(state.question.text)}</div>
          ${optionsHtml({ clickable: false, chosen: state.myAnswer, correct: r.correct })}
          ${explainBlock(r)}
        </div>`;
      break;
    }

    case 'scoreboard':
      app.innerHTML = `
        <div class="stack">
          ${header()}
          <h2>Placar</h2>
          ${boardList(state.leaderboard, session.playerId)}
          <p class="center muted">Aguarde a próxima pergunta<span class="waiting-dot"></span></p>
        </div>`;
      break;

    case 'end':
      app.innerHTML = `
        <div class="stack">
          <h1 class="center">Fim de jogo!</h1>
          <p class="center">Você terminou em <b>${state.rank}º lugar</b> com <b>${state.score}</b> pontos.</p>
          ${podium(state.leaderboard)}
          ${boardList(state.leaderboard, session.playerId)}
          <button class="ghost block" id="leave">Sair</button>
        </div>`;
      document.getElementById('leave').onclick = () => {
        tabStore(SESSION_KEY, null);
        session = null;
        state = null;
        renderHome();
      };
      break;
  }
}
