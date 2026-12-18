const socket = io();
const app = document.getElementById('app');
const badge = document.getElementById('badge');
// Cada aba controla uma sala (sessionStorage), e o navegador lembra todas as salas que criou
// (localStorage, "Minhas salas"), para o anfitrião retomar uma sala depois de fechar a aba
// ou conduzir duas salas em abas diferentes.
const CURRENT_KEY = 'quiz.host.current';
const ROOMS_KEY = 'quiz.host.rooms';

const myRooms = () => store(ROOMS_KEY) || [];
const saveMyRooms = (list) => store(ROOMS_KEY, list.slice(-20));
function rememberRoom({ code, hostToken }) {
  saveMyRooms([...myRooms().filter((r) => r.code !== code), { code, hostToken }]);
}
function forgetRoom(code) {
  saveMyRooms(myRooms().filter((r) => r.code !== code));
}

// Versão anterior guardava uma única sala em 'quiz.host'.
const legacy = store('quiz.host');
if (legacy?.code) rememberRoom(legacy);
if (legacy) store('quiz.host', null);

let session = tabStore(CURRENT_KEY); // { code, hostToken }
let state = null;

function setSession(s) {
  session = s;
  tabStore(CURRENT_KEY, s);
  if (s) rememberRoom(s);
}

function resume(s) {
  setSession(s);
  socket.emit('host:resume', s, (res) => {
    if (res.ok) return;
    forgetRoom(s.code);
    setSession(null);
    renderSetup('Essa sala não existe mais (salas paradas são apagadas depois de um tempo).');
  });
}

watchConnection(socket, () => (session ? resume(session) : renderSetup()));

// Várias atualizações chegam enquanto o apresentador usa a tela (cada resposta, cada
// participante que entra). Redesenhar tudo recriaria os botões e poderia "engolir" um
// clique. Por isso a tela só é redesenhada quando muda de etapa; o resto é atualizado no lugar.
let lastKey = null;

function screenKey(s) {
  const n = s.question?.number ?? 0;
  if (s.phase === 'question') return `question:${n}:${s.question.locked}:${s.question.waitingOpen}`;
  return `${s.phase}:${n}`;
}

socket.on('host:state', (s) => {
  if (!session || s.code !== session.code) return; // atualização de uma sala que esta aba deixou
  state = s;
  syncCountdown(s.phase === 'question' ? s.question : null, () => render());
  const key = screenKey(s);
  if (key === lastKey) return patch();
  lastKey = key;
  render();
});

socket.on('host:replaced', () => {
  lastKey = null;
  state = null;
  badge.textContent = '';
  app.innerHTML = `
    <div class="card center stack" style="max-width:520px;margin:0 auto">
      <h2>Sala aberta em outra aba</h2>
      <p class="muted">Esta sala passou a ser controlada por outra aba ou janela. Use a outra aba, ou recarregue esta para assumir o controle de novo.</p>
      <button id="takeback">Assumir o controle aqui</button>
    </div>`;
  document.getElementById('takeback').onclick = () => location.reload();
});

function patch() {
  const pcount = document.getElementById('pcount');
  if (pcount) pcount.textContent = `${state.players.length} participante(s)`;
  updateLock();
  switch (state.phase) {
    case 'lobby':
      return renderLobbyPlayers();
    case 'question':
      return renderAnswered();
    case 'scoreboard':
    case 'end': {
      const board = app.querySelector('.board');
      if (board) board.outerHTML = boardList(state.players);
      return;
    }
  }
}

function renderLobbyPlayers() {
  const box = document.getElementById('lobby-players');
  if (!box) return;
  const full = state.players.length >= state.maxPlayers;
  box.innerHTML = `
    <h2>Participantes (${state.players.length})${full ? ' <span class="pill closed">sala cheia</span>' : ''}</h2>
    <div class="chips">${state.players.length
      ? state.players.map((p) => `<span class="chip ${p.online ? '' : 'off'}">${esc(p.name)}
          <button title="Remover" data-kick="${esc(p.id)}">✕</button></span>`).join('')
      : '<span class="muted">Aguardando participantes<span class="waiting-dot"></span></span>'}
    </div>`;
  box.querySelectorAll('[data-kick]').forEach((b) => {
    b.onclick = () => confirm('Remover este participante?') && socket.emit('host:kick', b.dataset.kick);
  });
  const next = document.getElementById('next');
  if (next) next.disabled = state.players.length === 0;
}

function renderAnswered() {
  const total = state.players.length;
  const pct = total ? Math.round((state.answered / total) * 100) : 0;
  const txt = document.getElementById('answered');
  if (!txt) return;
  txt.textContent = `${state.answered} de ${total} responderam`;
  document.getElementById('answered-pct').textContent = `${pct}%`;
  document.getElementById('answered-bar').style.width = `${pct}%`;
}

// Entrada na sala: o anfitrião pode fechar a qualquer momento (só quem já estava volta).
function lockButton() {
  return `<button id="lock" class="ghost small" type="button"></button>`;
}
function updateLock() {
  const b = document.getElementById('lock');
  if (!b) return;
  b.textContent = state.closed ? '🔒 Entrada fechada · abrir' : '🔓 Fechar entrada';
  b.title = state.closed
    ? 'Ninguém novo consegue entrar. Quem já estava na sala pode voltar.'
    : 'Impede que pessoas novas entrem na sala.';
  b.onclick = () => socket.emit('host:lock', !state.closed);
}

function roomStatus(r) {
  const people = `${r.players} participante(s)`;
  if (r.phase === 'lobby') return `aguardando início · ${people}`;
  if (r.phase === 'end') return `terminada · ${people}`;
  return `pergunta ${r.number} de ${r.total} · ${people}`;
}

// "Minhas salas": pergunta ao servidor quais salas guardadas ainda existem e esquece as outras.
function renderMyRooms() {
  const box = document.getElementById('my-rooms');
  const saved = myRooms();
  if (!box || !saved.length) return;
  socket.emit('host:check', saved, (alive) => {
    const live = new Set(alive.map((r) => r.code));
    saveMyRooms(myRooms().filter((r) => live.has(r.code)));
    if (!alive.length || !document.body.contains(box)) return;
    box.innerHTML = `
      <div class="card stack">
        <h2 style="margin:0">Minhas salas</h2>
        <ul class="my-rooms">${alive.reverse().map((r) => `
          <li>
            <span class="room-num">${esc(r.code)}</span>
            <span class="muted status">${roomStatus(r)}</span>
            <button type="button" data-resume="${esc(r.code)}">Retomar</button>
            <button type="button" class="forget" title="Esquecer esta sala" data-forget="${esc(r.code)}">✕</button>
          </li>`).join('')}
        </ul>
      </div>`;
    box.querySelectorAll('[data-resume]').forEach((b) => {
      b.onclick = () => {
        const s = myRooms().find((r) => r.code === b.dataset.resume);
        if (s) resume(s);
      };
    });
    box.querySelectorAll('[data-forget]').forEach((b) => {
      b.onclick = () => {
        if (!confirm(`Esquecer a sala ${b.dataset.forget}? Você não conseguirá mais controlá-la.`)) return;
        forgetRoom(b.dataset.forget);
        b.closest('li').remove();
        if (!box.querySelector('li')) box.innerHTML = '';
      };
    });
  });
}

function renderSetup(notice = '') {
  lastKey = null;
  state = null;
  badge.innerHTML = '<a href="/" style="font-weight:600">Início</a>';
  app.innerHTML = `
    <div id="my-rooms" style="max-width:560px;margin:0 auto 16px"></div>
    <form class="card stack" id="setup" style="max-width:560px;margin:0 auto">
      ${notice ? `<p class="muted" style="margin:0">${esc(notice)}</p>` : ''}
      <h1>Nova partida</h1>
      <div id="book-box" class="hidden">
        <label for="book">Livro da Bíblia</label>
        <select id="book"><option value="">Todos os livros</option></select>
      </div>
      <div id="who-box" class="hidden">
        <label for="who">Perguntas sobre</label>
        <select id="who"><option value="">Todos os assuntos</option></select>
      </div>
      <div>
        <label>Categorias</label>
        <div class="toggles" id="cats"><span class="muted">Carregando…</span></div>
      </div>
      <div>
        <label>Dificuldade</label>
        <div class="toggles" id="difs"></div>
      </div>
      <p class="muted" id="available" style="margin:0"></p>
      <div>
        <label for="count">Quantidade de perguntas</label>
        <select id="count">
          <option value="5">5 perguntas</option>
          <option value="10" selected>10 perguntas</option>
          <option value="15">15 perguntas</option>
          <option value="20">20 perguntas</option>
          <option value="0">Todas</option>
        </select>
      </div>
      <div>
        <label for="time">Tempo para responder</label>
        <select id="time">
          <option value="0">Sem cronômetro (sem bônus)</option>
          <option value="10">10 segundos</option>
          <option value="20" selected>20 segundos</option>
          <option value="30">30 segundos</option>
          <option value="60">60 segundos</option>
        </select>
        <p class="muted" style="font-size:14px;margin:6px 0 0">Acerto vale ${Bible.DIFFICULTIES.map((d) => `${d.points} (${d.label.toLowerCase()})`).join(', ')}. Com cronômetro, quem responde mais rápido ganha um bônus de até o mesmo valor.</p>
      </div>
      <label class="row" style="color:var(--text);font-size:17px">
        <input type="checkbox" id="shuffle" checked style="width:22px;height:22px"> Sortear as perguntas
      </label>
      <label class="row" style="color:var(--text);font-size:17px">
        <input type="checkbox" id="progressive" style="width:22px;height:22px"> Começar pelas mais fáceis
      </label>
      <label class="row" style="color:var(--text);font-size:17px">
        <input type="checkbox" id="manualOpen" style="width:22px;height:22px"> Eu libero as alternativas de cada pergunta
      </label>
      <p class="muted" style="font-size:14px;margin:-6px 0 0 32px">A pergunta aparece, mas só dá para responder depois que você tocar em "Liberar alternativas". O cronômetro começa nesse momento.</p>
      <label class="row" style="color:var(--text);font-size:17px">
        <input type="checkbox" id="allowChange" style="width:22px;height:22px"> Permitir trocar a resposta
      </label>
      <p class="muted" style="font-size:14px;margin:-6px 0 0 32px">Até o tempo acabar (sem cronômetro, até você revelar). Vale a última escolha, e o bônus de rapidez conta a partir dela.</p>
      <div class="error" id="err"></div>
      <button class="block" type="submit" id="create">Criar sala</button>
    </form>`;
  renderMyRooms();

  const form = document.getElementById('setup');
  let catalog = [];

  const checked = (box) => [...form.querySelectorAll(`#${box} input:checked`)].map((i) => i.value);
  const toggle = (name, value, label, count) => `
    <label class="toggle"><input type="checkbox" name="${name}" value="${esc(value)}" checked>
      <span>${esc(label)} <small>${count}</small></span></label>`;

  // Com um livro ou personagem escolhido, os números ao lado de cada categoria/dificuldade contam só as perguntas dele.
  const byWho = () => catalog.filter((q) => (!form.who.value || q.personagem === form.who.value)
    && (!form.book.value || q.livro === Number(form.book.value)));

  function updateCounts() {
    const list = byWho();
    form.querySelectorAll('.toggle input').forEach((i) => {
      const key = i.name === 'cat' ? 'categoria' : 'dificuldade';
      i.parentElement.querySelector('small').textContent = list.filter((q) => q[key] === i.value).length;
    });
  }

  function updateAvailable() {
    const cats = new Set(checked('cats'));
    const difs = new Set(checked('difs'));
    const n = byWho().filter((q) => cats.has(q.categoria) && difs.has(q.dificuldade)).length;
    const count = Number(form.count.value);
    let msg = `${n} pergunta(s) disponível(is) com esses filtros.`;
    if (n && count > n) msg += ` A partida terá ${n}.`;
    document.getElementById('available').textContent = msg;
    form.count.querySelector('option[value="0"]').textContent = `Todas (${n})`;
    document.getElementById('create').disabled = n === 0;
  }

  socket.emit('host:catalog', null, (list) => {
    catalog = list;
    const catCounts = new Map();
    for (const q of list) catCounts.set(q.categoria, (catCounts.get(q.categoria) || 0) + 1);
    const cats = [...catCounts.keys()].sort((a, b) => a.localeCompare(b, 'pt'));
    document.getElementById('cats').innerHTML = cats.length
      ? cats.map((c) => toggle('cat', c, c, catCounts.get(c))).join('')
      : '<span class="muted">Nenhuma pergunta cadastrada.</span>';
    document.getElementById('difs').innerHTML = Bible.DIFFICULTIES
      .map((d) => toggle('dif', d.id, d.label, list.filter((q) => q.dificuldade === d.id).length)).join('');
    const whoCounts = new Map();
    for (const q of list) if (q.personagem) whoCounts.set(q.personagem, (whoCounts.get(q.personagem) || 0) + 1);
    if (whoCounts.size) {
      form.who.innerHTML += [...whoCounts.keys()].sort((a, b) => a.localeCompare(b, 'pt'))
        .map((p) => `<option value="${esc(p)}">Somente ${esc(p)} (${whoCounts.get(p)})</option>`).join('');
      document.getElementById('who-box').classList.remove('hidden');
    }
    const bookCounts = new Map();
    for (const q of list) if (q.livro) bookCounts.set(q.livro, (bookCounts.get(q.livro) || 0) + 1);
    if (bookCounts.size) {
      form.book.innerHTML += Bible.BOOKS.filter((b) => bookCounts.has(b.number))
        .map((b) => `<option value="${b.number}">Somente ${esc(b.name)} (${bookCounts.get(b.number)})</option>`).join('');
      document.getElementById('book-box').classList.remove('hidden');
    }
    form.querySelectorAll('.toggle input').forEach((i) => (i.onchange = updateAvailable));
    updateAvailable();
  });
  form.who.onchange = form.book.onchange = () => {
    updateCounts();
    updateAvailable();
  };
  form.count.onchange = updateAvailable;

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const allCats = form.querySelectorAll('#cats input').length;
    const cats = checked('cats');
    const difs = checked('difs');
    const opts = {
      count: Number(form.count.value),
      time: Number(form.time.value),
      shuffle: form.shuffle.checked,
      progressive: form.progressive.checked,
      manualOpen: form.manualOpen.checked,
      allowChange: form.allowChange.checked,
      // null = todas (inclui categorias criadas depois que a tela foi aberta)
      categorias: cats.length === allCats ? null : cats,
      dificuldades: difs.length === Bible.DIFFICULTIES.length ? null : difs,
      personagem: form.who.value || null,
      livro: Number(form.book.value) || null,
    };
    const btn = document.getElementById('create');
    btn.disabled = true;
    socket.emit('host:create', opts, (res) => {
      btn.disabled = false;
      if (!res.ok) return (document.getElementById('err').textContent = res.error);
      setSession({ code: res.code, hostToken: res.hostToken });
    });
  });
}

function bind(id, event) {
  const el = document.getElementById(id);
  if (el) el.onclick = () => socket.emit(event);
}

// Volta para a tela de criar sala. A sala atual continua existindo e aparece em "Minhas salas".
function newGame() {
  socket.emit('host:leave');
  setSession(null);
  renderSetup();
}

function questionOptions(reveal) {
  const total = reveal ? reveal.counts.reduce((a, b) => a + b, 0) : 0;
  return `<div class="options">${state.question.options.map((opt, i) => {
    const cls = ['opt'];
    if (reveal) cls.push(i === reveal.correct ? 'correct' : 'dim');
    const pct = reveal && total ? Math.round((reveal.counts[i] / total) * 100) : 0;
    return `<div class="${cls.join(' ')}" data-i="${i}">
      <span class="letter">${LETTERS[i]}</span><span>${esc(opt)}</span>
      ${reveal ? `<span class="count">${reveal.counts[i]}</span><span class="bar" style="width:${pct}%"></span>` : ''}
    </div>`;
  }).join('')}</div>`;
}

function topBar() {
  const q = state.question;
  return `<div class="row">
    ${q ? `<span class="pill">Pergunta ${q.number} de ${q.total}</span>` : ''}
    ${q && ['question', 'reveal'].includes(state.phase) ? questionTags(q) : ''}
    <span class="pill">Sala ${state.code}</span>
    <span class="pill" id="pcount">${state.players.length} participante(s)</span>
    <span class="spacer"></span>
    ${state.phase === 'end' ? '' : lockButton()}
  </div>`;
}

function render() {
  if (!state) return renderSetup();
  badge.innerHTML = `<button class="ghost" id="newgame" style="padding:6px 12px;font-size:14px">Nova partida</button>`;
  document.getElementById('newgame').onclick = newGame;

  switch (state.phase) {
    case 'lobby':
      app.innerHTML = `
        <div class="lobby">
          <div class="card center stack">
            <div class="muted">Entre pelo celular</div>
            <img class="qr" src="${state.qr}" alt="QR code para entrar na sala">
            <div class="muted" style="word-break:break-all">${esc(state.joinUrl.replace(/\?.*/, ''))}</div>
            <div class="muted">Código da sala</div>
            <div class="room-code">${state.code}</div>
          </div>
          <div class="card stack">
            <div id="lobby-players" class="stack"></div>
            <div class="row"><span class="spacer"></span>${lockButton()}</div>
            <button id="next" class="block">Liberar primeira pergunta</button>
          </div>
        </div>`;
      renderLobbyPlayers();
      bind('next', 'host:next');
      break;

    case 'question': {
      const locked = state.question.locked || timeIsUp();
      const waiting = state.question.waitingOpen;
      app.innerHTML = `
        <div class="stack">
          ${topBar()}
          ${state.question.timeLimitMs && !locked && !waiting ? timerHtml() : ''}
          ${locked && state.question.timeLimitMs ? '<p class="timeup">⏱️ Tempo esgotado</p>' : ''}
          <div class="question-text">${esc(state.question.text)}</div>
          ${waiting ? waitingOpenHtml('Leia a pergunta com todos. Quando estiverem prontos, libere as alternativas.') : ''}
          ${questionOptions(null)}
          ${waiting ? '<button id="open" class="block">Liberar alternativas</button>' : ''}
          <div class="card stack${waiting ? ' hidden' : ''}">
            <div class="row"><b id="answered"></b><span class="spacer"></span><span class="muted" id="answered-pct"></span></div>
            <div class="progress"><div id="answered-bar"></div></div>
            <button id="reveal" class="block">Revelar resposta</button>
          </div>
        </div>`;
      renderAnswered();
      tickCountdown();
      bind('reveal', 'host:reveal');
      bind('open', 'host:open');
      break;
    }

    case 'reveal':
      app.innerHTML = `
        <div class="stack">
          ${topBar()}
          <div class="question-text">${esc(state.question.text)}</div>
          ${questionOptions(state.reveal)}
          ${state.reveal.fastest ? `<p class="fastest">⚡ Mais rápido: ${esc(state.reveal.fastest.name)} (${fmtSeconds(state.reveal.fastest.ms)})</p>` : ''}
          ${explainBlock(state.reveal)}
          <div class="row">
            <button id="scoreboard" class="ghost">Mostrar placar</button>
            <span class="spacer"></span>
            ${state.isLast
              ? '<button id="end">Ver resultado final</button>'
              : '<button id="next">Próxima pergunta →</button>'}
          </div>
        </div>`;
      bind('scoreboard', 'host:scoreboard');
      bind('next', 'host:next');
      bind('end', 'host:end');
      break;

    case 'scoreboard':
      app.innerHTML = `
        <div class="stack" style="max-width:720px;margin:0 auto">
          ${topBar()}
          <h1>Placar</h1>
          ${boardList(state.players)}
          <div class="row">
            <span class="spacer"></span>
            ${state.isLast
              ? '<button id="end">Ver resultado final</button>'
              : '<button id="next">Próxima pergunta →</button>'}
          </div>
        </div>`;
      bind('next', 'host:next');
      bind('end', 'host:end');
      break;

    case 'end':
      app.innerHTML = `
        <div class="stack" style="max-width:720px;margin:0 auto">
          <h1 class="center">Resultado final 🏆</h1>
          ${podium(state.players)}
          ${boardList(state.players)}
          <button class="block" id="again">Nova partida</button>
        </div>`;
      document.getElementById('again').onclick = newGame;
      break;
  }
  updateLock();
}
