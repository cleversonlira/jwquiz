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
// Pergunta de ordem: os itens que este jogador já tocou (ainda não enviados).
let order = { number: null, picked: [], redo: false };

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

// Durante a pergunta, o cronômetro, o enunciado e as alternativas devem caber na tela sem rolar.
// O CSS usa --k (1 = tamanho normal) nas medidas; aqui ele diminui só o necessário para caber.
// Na mesma pergunta o tamanho nunca volta a crescer, para as alternativas não ficarem mudando.
const MIN_FIT = 0.6;
let fit = { number: null, k: 1 };

function fitQuestion() {
  const playing = !!(state && session && state.phase === 'question');
  document.body.classList.toggle('playing', playing);
  if (!playing) {
    fit = { number: null, k: 1 };
    return;
  }
  const isNew = fit.number !== state.question.number;
  if (isNew) {
    fit = { number: state.question.number, k: 1 };
    document.body.classList.remove('tight');
  }
  const wrap = document.querySelector('.wrap');
  const apply = () => document.body.style.setProperty('--k', fit.k);
  apply();
  while (fit.k > MIN_FIT && wrap.getBoundingClientRect().height > window.innerHeight) {
    fit.k = Math.max(MIN_FIT, Math.round((fit.k - 0.04) * 100) / 100);
    apply();
  }
  // Nem no menor tamanho coube: tira também o que é secundário (nome do app, espaços).
  if (wrap.getBoundingClientRect().height > window.innerHeight) document.body.classList.add('tight');
  if (isNew) window.scrollTo(0, 0);
}

// Girou o celular ou a barra do navegador apareceu: mede de novo.
window.addEventListener('resize', () => {
  fit.k = 1;
  document.body.classList.remove('tight');
  fitQuestion();
});

function renderHome() {
  document.body.classList.remove('playing');
  lastKey = null;
  badge.textContent = '';
  app.innerHTML = `
    <div class="stack">
      <h1 class="center">Como você vai participar?</h1>
      <div class="roles three">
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
        <a class="role" href="/estudar" id="role-study">
          <span class="role-icon" aria-hidden="true">📚</span>
          <b>Quero estudar</b>
          <span class="muted">Treino sozinho, no meu ritmo. As perguntas que eu errar voltam até eu acertar.</span>
        </a>
      </div>
      <div class="install" id="install"></div>
    </div>`;
  document.getElementById('role-player').onclick = () => renderJoin();
  renderInstall();
}

function renderJoin(error = '') {
  document.body.classList.remove('playing');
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

function myTeam() {
  return state.teams && state.team !== null ? state.teams.find((t) => t.index === state.team) : null;
}

function header() {
  const q = state.question;
  const t = myTeam();
  return `<div class="row">
    ${t ? `<span class="pill">${teamDot(t.index)}${esc(t.name)}</span>` : ''}
    ${q ? `<span class="pill">Pergunta ${q.number} de ${q.total}</span>` : ''}
    ${q && ['question', 'reveal'].includes(state.phase) ? questionTags(q) : ''}
    <span class="spacer"></span>
    <span class="score-badge"><b>${state.score}</b> pts</span>
  </div>`;
}

function optionsHtml({ clickable, chosen, correct }) {
  return `<div class="options${state.question.type === 'quem' ? ' names' : ''}">${state.question.options.map((opt, i) => {
    const cls = ['opt'];
    if (chosen === i) cls.push('chosen');
    if (correct !== undefined) cls.push(i === correct ? 'correct' : 'dim');
    else if (chosen !== null && chosen !== i) cls.push('dim');
    return `<button class="${cls.join(' ')}" data-i="${i}" ${clickable ? '' : 'disabled'}>
      <span class="letter">${LETTERS[i]}</span><span>${esc(opt)}</span>
    </button>`;
  }).join('')}</div>`;
}

// Pergunta de ordem: toca nos itens do primeiro ao último e envia.
function renderOrderQuestion({ answered, locked, waiting, canChange }) {
  const q = state.question;
  if (order.number !== q.number) order = { number: q.number, picked: [], redo: false };
  const editing = !locked && !waiting && (!answered || (canChange && order.redo));
  const picked = editing ? order.picked : answered ? state.myAnswer : [];
  const full = picked.length === q.options.length;
  let footer = '';
  if (editing) {
    footer = full
      ? '<button class="block" id="send">Enviar esta ordem</button>'
      : `<p class="center muted">Toque do primeiro ao último acontecimento (${picked.length} de ${q.options.length}). Tocar num número desfaz a partir dele.</p>`;
  } else if (answered && canChange) {
    footer = `<p class="center muted">Ordem enviada! Você pode refazer ${q.timeLimitMs ? 'até o tempo acabar' : 'até o apresentador revelar'}.</p>
      <button class="ghost block" id="redo">Refazer a ordem</button>`;
  } else if (answered) footer = '<p class="center muted">Ordem enviada! Aguarde o apresentador revelar<span class="waiting-dot"></span></p>';
  else if (locked) footer = '<p class="timeup">⏱️ Tempo esgotado!</p>';
  app.innerHTML = `
    <div class="stack">
      ${header()}
      ${q.timeLimitMs && !locked && !waiting ? timerHtml() : ''}
      ${questionTextHtml(q)}
      ${waiting ? waitingOpenHtml('Leia com atenção. O apresentador vai liberar os itens.') : ''}
      ${orderHtml(q.options, picked, editing)}
      <div class="play-foot tall">${footer}</div>
    </div>`;
  tickCountdown();
  bindOrder(app, order.picked, (next) => {
    if (timeIsUp()) return render();
    order.picked = next;
    render();
  });
  const send = document.getElementById('send');
  if (send) {
    send.onclick = () => {
      if (timeIsUp()) return render();
      state.myAnswer = order.picked.slice(); // otimista
      order.redo = false;
      socket.emit('player:answer', order.picked);
      render();
    };
  }
  const redo = document.getElementById('redo');
  if (redo) {
    redo.onclick = () => {
      order.redo = true;
      order.picked = [];
      render();
    };
  }
}

function render() {
  if (!state || !session) return firstScreen();
  draw();
  fitQuestion();
}

function draw() {
  badge.textContent = `${state.name} · sala ${state.code}`;

  switch (state.phase) {
    case 'lobby': {
      const teams = state.teams ? state.teams.slice().sort((a, b) => a.index - b.index) : null;
      app.innerHTML = `
        <div class="card center stack">
          <h1>Você está dentro! 🎉</h1>
          ${teams ? `
            <h2 style="margin:0">${state.team === null ? 'Escolha a sua equipe' : 'Sua equipe'}</h2>
            <div class="team-pick">${teams.map((t) => `
              <button type="button" class="team-btn team-${t.index}${t.index === state.team ? ' on' : ''}" data-team="${t.index}">
                ${esc(t.name)} <small>${t.members} pessoa(s)</small>
              </button>`).join('')}</div>
            <p class="muted" style="font-size:14px;margin:0">Dá para trocar até o jogo começar.</p>` : ''}
          <p class="muted">Aguarde o apresentador liberar a primeira pergunta<span class="waiting-dot"></span></p>
          <p><span class="pill">${state.playerCount} participante(s) na sala</span></p>
        </div>`;
      app.querySelectorAll('[data-team]').forEach((b) => {
        b.onclick = () => socket.emit('player:team', Number(b.dataset.team));
      });
      break;
    }

    case 'question': {
      const answered = state.myAnswer !== null;
      const locked = state.question.locked || timeIsUp();
      const waiting = state.question.waitingOpen;
      const q = state.question;
      const canChange = answered && !locked && q.allowChange;
      const clickable = !locked && !waiting && (!answered || canChange);
      if (q.type === 'ordem') return renderOrderQuestion({ answered, locked, waiting, canChange });
      let footer = '';
      if (canChange) {
        footer = `<p class="center muted">Resposta enviada! Você pode trocar ${state.question.timeLimitMs ? 'até o tempo acabar' : 'até o apresentador revelar'}.</p>`;
      } else if (answered) footer = `<p class="center muted">Resposta enviada! Aguarde o apresentador revelar<span class="waiting-dot"></span></p>`;
      else if (locked) footer = `<p class="timeup">⏱️ Tempo esgotado!</p>`;
      app.innerHTML = `
        <div class="stack">
          ${header()}
          ${q.timeLimitMs && !locked && !waiting ? timerHtml() : ''}
          ${questionTextHtml(q)}
          ${q.type === 'quem' ? cluesHtml(q.clues, q.clueTotal) : ''}
          ${q.type === 'quem' && !answered && !locked ? `<p class="center muted" style="margin:0">Acertar agora vale até <b>${cluePoints(q.difficulty, q.clues.length, q.clueTotal)}</b> pts. Cada pista nova vale menos.</p>` : ''}
          ${waiting ? waitingOpenHtml('Leia com atenção. O apresentador vai liberar as alternativas.') : ''}
          ${optionsHtml({ clickable, chosen: state.myAnswer })}
          <div class="play-foot">${footer}</div>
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
      const q = state.question;
      const kind = state.myAnswer === null ? 'none' : r.hit ? 'ok' : 'bad';
      const msg = { ok: '✅ Você acertou!', bad: '❌ Não foi dessa vez', none: '⏱️ Você não respondeu' }[kind];
      const bonusText = r.type === 'quem' ? 'de bônus por acertar com menos pistas' : 'de bônus por rapidez';
      const mine = r.type === 'ordem' && Array.isArray(state.myAnswer) ? state.myAnswer.map((i) => q.options[i]) : null;
      app.innerHTML = `
        <div class="stack">
          ${header()}
          ${r.reading ? `<div class="reading small">
            <div class="muted">📖 Vamos ler juntos</div>
            <div class="reading-ref">${esc(r.reference)}</div>
            <a href="${esc(r.bibleUrl)}" target="_blank" rel="noopener">Abrir no meu celular ↗</a>
          </div>` : ''}
          <div class="result ${kind}">
            <div class="big">${msg}</div>
            ${r.gained ? `<div class="big" style="font-size:24px">+${r.gained} pontos</div>` : ''}
            ${r.bonus ? `<div class="muted">${r.base} pelo acerto + ${r.bonus} ${bonusText}</div>` : ''}
            ${r.myMs != null && r.type !== 'quem' ? `<div class="muted">Você respondeu em ${fmtSeconds(r.myMs)}</div>` : ''}
            <div class="muted">Você está em ${state.rank}º lugar</div>
          </div>
          ${questionTextHtml(q)}
          ${r.type === 'quem' ? cluesHtml(q.clues, q.clueTotal) : ''}
          ${r.type === 'ordem'
            ? `<p class="muted" style="margin:0">A ordem certa:</p>${orderResultHtml(r.order, mine)}`
            : optionsHtml({ clickable: false, chosen: state.myAnswer, correct: r.correct })}
          ${explainBlock(r)}
        </div>`;
      break;
    }

    case 'scoreboard':
      app.innerHTML = `
        <div class="stack">
          ${header()}
          ${state.teams ? `<h2>Equipes</h2>${teamBoardHtml(state.teams, state.team)}` : ''}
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
          ${state.teams ? `${teamWinnerHtml(state.teams)}${teamBoardHtml(state.teams, state.team)}` : ''}
          ${podium(state.leaderboard)}
          ${boardList(state.leaderboard, session.playerId)}
          ${state.misses.length ? `
            <div class="card stack">
              <h2 style="margin:0">Para revisar: as que você errou (${state.misses.length})</h2>
              ${summaryHtml(state.misses)}
              <button class="block" id="study">📚 Revisar no modo estudo</button>
            </div>` : (state.played ? '<div class="card center"><b>🎉 Você acertou todas as perguntas que respondeu!</b></div>' : '')}
          <button class="ghost block" id="leave">Sair</button>
        </div>`;
      const study = document.getElementById('study');
      if (study) {
        study.onclick = () => {
          addReview(state.misses.map((m) => m.id));
          location.href = '/estudar?revisar=1';
        };
      }
      document.getElementById('leave').onclick = () => {
        tabStore(SESSION_KEY, null);
        session = null;
        state = null;
        renderHome();
      };
      break;
  }
}
