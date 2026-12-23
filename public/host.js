const socket = io();
const app = document.getElementById('app');
const badge = document.getElementById('badge');
// Cada aba controla uma sala (sessionStorage), e o navegador lembra todas as salas que criou
// (localStorage, "Minhas salas"), para o anfitrião retomar uma sala depois de fechar a aba
// ou conduzir duas salas em abas diferentes.
const CURRENT_KEY = 'quiz.host.current';
const TEAM_DEFAULTS = ['Equipe Turquesa', 'Equipe Laranja', 'Equipe Rosa', 'Equipe Roxa'];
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
  if (s.phase === 'question') return `question:${n}:${s.question.locked}:${s.question.waitingOpen}:${s.question.clues?.length}`;
  if (s.phase === 'reveal') return `reveal:${n}:${s.reveal.reading}`;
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
  fitScreen(null);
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
      renderAnswered();
      return fitQuestion();
    case 'scoreboard':
    case 'end': {
      const board = app.querySelector('.board:not(.teams)');
      if (board) board.outerHTML = boardList(state.players);
      const teams = document.getElementById('team-board');
      if (teams && state.teams) teams.innerHTML = teamBoardHtml(state.teams);
      return;
    }
  }
}

function renderLobbyPlayers() {
  const box = document.getElementById('lobby-players');
  if (!box) return;
  const full = state.players.length >= state.maxPlayers;
  const chip = (p) => `<span class="chip ${p.online ? '' : 'off'}">${esc(p.name)}
      <button title="Remover" data-kick="${esc(p.id)}">✕</button></span>`;
  const chips = (list, empty) => `<div class="chips">${list.length ? list.map(chip).join('') : empty}</div>`;
  const waiting = '<span class="muted">Aguardando participantes<span class="waiting-dot"></span></span>';
  let body;
  if (state.teams) {
    // Equipes na ordem em que foram criadas; quem ainda não escolheu aparece à parte.
    const teams = state.teams.slice().sort((a, b) => a.index - b.index);
    const none = state.players.filter((p) => p.team === null);
    body = `<div class="team-cols">${teams.map((t) => `
      <div class="team-col">
        <h3>${teamDot(t.index)}${esc(t.name)} <span class="muted">(${t.members})</span></h3>
        ${chips(state.players.filter((p) => p.team === t.index), '<span class="muted">ninguém ainda</span>')}
      </div>`).join('')}</div>
      ${none.length ? `<div><h3 class="muted">Escolhendo a equipe</h3>${chips(none)}</div>` : ''}
      ${state.players.length ? '<p class="muted" style="font-size:14px">Quem não escolher entra na equipe com menos gente quando o jogo começar.</p>' : waiting}`;
  } else {
    body = chips(state.players, waiting);
  }
  box.innerHTML = `
    <h2>Participantes (${state.players.length})${full ? ' <span class="pill closed">sala cheia</span>' : ''}</h2>
    ${body}`;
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
  fitScreen(null);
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
      <div id="chap-box" class="hidden">
        <div class="two">
          <div><label for="capDe">Do capítulo</label><select id="capDe"></select></div>
          <div><label for="capAte">Até o capítulo</label><select id="capAte"></select></div>
        </div>
        <p class="muted" style="font-size:14px;margin:6px 0 0">Para uma partida sobre a leitura da semana, escolha os capítulos.</p>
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
      <div id="types-box" class="hidden">
        <label>Tipos de pergunta</label>
        <div class="toggles" id="types"></div>
      </div>
      <p class="muted" id="available" style="margin-bottom:0"></p>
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
          <option value="0">Sem cronômetro</option>
          <option value="10">10 segundos</option>
          <option value="20" selected>20 segundos</option>
          <option value="30">30 segundos</option>
          <option value="60">60 segundos</option>
        </select>
        <p class="muted" style="font-size:14px;margin:6px 0 0">Acerto vale ${Bible.DIFFICULTIES.map((d) => `${d.points} (${d.label.toLowerCase()})`).join(', ')}.</p>
      </div>
      <label class="check" id="speed-box">
        <input type="checkbox" id="speedBonus" checked>
        <span>Bônus por rapidez
          <small>Quem acerta mais rápido ganha até o dobro dos pontos. Em "Quem sou eu?", o bônus é por acertar com menos pistas e vale sempre.</small></span>
      </label>
      <div>
        <label for="teams">Equipes</label>
        <select id="teams">
          <option value="0">Cada um por si</option>
          <option value="2">2 equipes</option>
          <option value="3">3 equipes</option>
          <option value="4">4 equipes</option>
        </select>
        <div id="team-names" class="team-names hidden"></div>
        <p class="muted hidden" id="teams-hint" style="font-size:14px;margin:6px 0 0">Cada participante escolhe a sua equipe ao entrar. A pontuação da equipe é a média dos seus participantes, então equipes de tamanhos diferentes disputam de igual para igual.</p>
      </div>
      <label class="check">
        <input type="checkbox" id="shuffle" checked>
        <span>Sortear as perguntas</span>
      </label>
      <label class="check">
        <input type="checkbox" id="progressive">
        <span>Começar pelas mais fáceis</span>
      </label>
      <label class="check">
        <input type="checkbox" id="manualOpen">
        <span>Eu libero as alternativas de cada pergunta
          <small>A pergunta aparece, mas só dá para responder depois que você tocar em "Liberar alternativas". O cronômetro começa nesse momento.</small></span>
      </label>
      <label class="check">
        <input type="checkbox" id="allowChange">
        <span>Permitir trocar a resposta
          <small>Até o tempo acabar (sem cronômetro, até você revelar). Vale a última escolha, e o bônus por rapidez, se ligado, conta a partir dela.</small></span>
      </label>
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

  const KEYS = { cat: 'categoria', dif: 'dificuldade', tipo: 'tipo' };
  const book = () => Bible.BOOKS[Number(form.book.value) - 1] || null;

  // Com livro, capítulos ou personagem escolhidos, os números ao lado de cada categoria,
  // dificuldade e tipo contam só as perguntas deles.
  const scoped = () => catalog.filter((q) => (!form.who.value || q.personagem === form.who.value)
    && (!book() || (q.livro === book().number && q.capitulo >= Number(form.capDe.value) && q.capitulo <= Number(form.capAte.value))));

  function updateCounts() {
    const list = scoped();
    form.querySelectorAll('.toggle input').forEach((i) => {
      i.parentElement.querySelector('small').textContent = list.filter((q) => q[KEYS[i.name]] === i.value).length;
    });
  }

  function fillChapters() {
    const b = book();
    const box = document.getElementById('chap-box');
    box.classList.toggle('hidden', !b || b.chapters === 1);
    const opts = b ? Array.from({ length: b.chapters }, (_, i) => `<option>${i + 1}</option>`).join('') : '<option>1</option>';
    form.capDe.innerHTML = opts;
    form.capAte.innerHTML = opts;
    form.capDe.value = '1';
    form.capAte.value = String(b ? b.chapters : 1);
  }

  function updateAvailable() {
    const cats = new Set(checked('cats'));
    const difs = new Set(checked('difs'));
    const tipos = new Set(checked('types'));
    const n = scoped().filter((q) => cats.has(q.categoria) && difs.has(q.dificuldade) && tipos.has(q.tipo)).length;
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
    const types = Bible.TYPES.filter((t) => list.some((q) => q.tipo === t.id));
    document.getElementById('types').innerHTML = types
      .map((t) => toggle('tipo', t.id, t.label, list.filter((q) => q.tipo === t.id).length)).join('');
    document.getElementById('types-box').classList.toggle('hidden', types.length < 2);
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
  const refresh = () => {
    updateCounts();
    updateAvailable();
  };
  form.who.onchange = refresh;
  form.book.onchange = () => {
    fillChapters();
    refresh();
  };
  // Mantém "do capítulo" ≤ "até o capítulo".
  form.capDe.onchange = () => {
    if (Number(form.capDe.value) > Number(form.capAte.value)) form.capAte.value = form.capDe.value;
    refresh();
  };
  form.capAte.onchange = () => {
    if (Number(form.capAte.value) < Number(form.capDe.value)) form.capDe.value = form.capAte.value;
    refresh();
  };
  fillChapters();
  form.count.onchange = updateAvailable;

  // Sem cronômetro não há bônus por rapidez: a opção some.
  form.time.onchange = () => document.getElementById('speed-box').classList.toggle('hidden', form.time.value === '0');

  form.teams.onchange = () => {
    const n = Number(form.teams.value);
    const box = document.getElementById('team-names');
    const old = [...box.querySelectorAll('input')].map((i) => i.value);
    box.innerHTML = Array.from({ length: n }, (_, i) => `
      <div class="team-name">${teamDot(i)}<input type="text" maxlength="20" placeholder="${esc(TEAM_DEFAULTS[i])}" value="${esc(old[i] || '')}" aria-label="Nome da equipe ${i + 1}"></div>`).join('');
    box.classList.toggle('hidden', !n);
    document.getElementById('teams-hint').classList.toggle('hidden', !n);
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const allCats = form.querySelectorAll('#cats input').length;
    const cats = checked('cats');
    const difs = checked('difs');
    const tipos = checked('types');
    const b = book();
    const opts = {
      count: Number(form.count.value),
      time: Number(form.time.value),
      shuffle: form.shuffle.checked,
      progressive: form.progressive.checked,
      manualOpen: form.manualOpen.checked,
      allowChange: form.allowChange.checked,
      speedBonus: form.speedBonus.checked,
      // null = todas (inclui categorias criadas depois que a tela foi aberta)
      categorias: cats.length === allCats ? null : cats,
      dificuldades: difs.length === Bible.DIFFICULTIES.length ? null : difs,
      tipos: tipos.length === form.querySelectorAll('#types input').length ? null : tipos,
      personagem: form.who.value || null,
      livro: b ? b.number : null,
      capDe: b ? Number(form.capDe.value) : null,
      capAte: b ? Number(form.capAte.value) : null,
      teams: Number(form.teams.value),
      teamNames: [...document.querySelectorAll('#team-names input')].map((i) => i.value),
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
  if (state.question.type === 'ordem') {
    if (!reveal) return orderHtml(state.question.options, [], false);
    const [ok, bad] = reveal.counts;
    return `${orderResultHtml(reveal.order, null)}
      <p class="center order-score">${ok} de ${ok + bad} acertaram a ordem</p>`;
  }
  const total = reveal ? reveal.counts.reduce((a, b) => a + b, 0) : 0;
  return `<div class="options${state.question.type === 'quem' ? ' names' : ''}">${state.question.options.map((opt, i) => {
    const cls = ['opt'];
    if (reveal) cls.push(i === reveal.correct ? 'correct' : 'dim');
    const pct = reveal && total ? Math.round((reveal.counts[i] / total) * 100) : 0;
    return `<div class="${cls.join(' ')}" data-i="${i}">
      <span class="letter">${LETTERS[i]}</span><span>${esc(opt)}</span>
      ${reveal ? `<span class="count">${reveal.counts[i]}</span><span class="bar" style="width:${pct}%"></span>` : ''}
    </div>`;
  }).join('')}</div>`;
}

// "Vamos ler": a referência em destaque, para alguém ler o texto em voz alta.
function readingHtml(r) {
  return `<div class="reading">
    <div class="muted">📖 Vamos ler juntos</div>
    <div class="reading-ref">${esc(r.reference)}</div>
    <div class="row" style="justify-content:center">
      <a class="button" href="${esc(r.bibleUrl)}" target="_blank" rel="noopener">Abrir o texto no jw.org ↗</a>
      <button id="read-close" class="ghost">Fechar</button>
    </div>
    <p class="muted" style="margin:0">Os participantes também veem a referência e o link no celular.</p>
  </div>`;
}

// Fim de jogo: as perguntas que o grupo mais errou, para conversarem juntos.
function endSummary() {
  if (!state.summary || !state.played) return '';
  if (!state.summary.length) return '<div class="card center"><b>🎉 O grupo acertou todas as perguntas!</b></div>';
  return `<div class="card stack">
    <h2 style="margin:0">Para conversar: as que o grupo mais errou</h2>
    ${summaryHtml(state.summary, { showPct: true })}
  </div>`;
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

// Durante a pergunta, tudo cabe na tela, até o botão de revelar (ver fitScreen em common.js).
const fitQuestion = () => fitScreen(state?.phase === 'question' ? state.question.number : null);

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
      const q = state.question;
      const moreClues = q.type === 'quem' && !locked && q.clues.length < q.clueTotal;
      app.innerHTML = `
        <div class="stack">
          ${topBar()}
          ${q.timeLimitMs && !locked && !waiting ? timerHtml() : ''}
          ${locked && q.timeLimitMs ? '<p class="timeup">⏱️ Tempo esgotado</p>' : ''}
          ${questionTextHtml(q)}
          ${q.type === 'quem' ? cluesHtml(q.clues, q.clueTotal) : ''}
          ${moreClues ? `<div class="row"><span class="muted">Acertar agora vale até ${cluePoints(q.difficulty, q.clues.length, q.clueTotal)} pts${q.timeLimitMs ? ' · as pistas aparecem sozinhas' : ''}</span><span class="spacer"></span><button id="clue" class="ghost">Mostrar próxima pista</button></div>` : ''}
          ${q.type === 'ordem' ? '<p class="opening how">Coloque na ordem em que aconteceram: cada um toca no celular do primeiro ao último.</p>' : ''}
          ${waiting ? waitingOpenHtml('Leia a pergunta com todos. Quando estiverem prontos, libere as alternativas.') : ''}
          ${questionOptions(null)}
          ${waiting ? '<button id="open" class="block">Liberar alternativas</button>' : ''}
          <div class="card stack answers${waiting ? ' hidden' : ''}">
            <div class="row"><b id="answered"></b><span class="spacer"></span><span class="muted" id="answered-pct"></span></div>
            <div class="progress"><div id="answered-bar"></div></div>
            <button id="reveal" class="block">Revelar resposta</button>
          </div>
        </div>`;
      renderAnswered();
      tickCountdown();
      bind('reveal', 'host:reveal');
      bind('open', 'host:open');
      bind('clue', 'host:clue');
      break;
    }

    case 'reveal': {
      const r = state.reveal;
      const f = r.fastest;
      let best = '';
      if (f && r.type === 'quem') best = `🔎 Acertou com menos pistas: ${esc(f.name)} (${f.clues} pista${f.clues > 1 ? 's' : ''})`;
      else if (f) best = `⚡ Mais rápido: ${esc(f.name)} (${fmtSeconds(f.ms)})`;
      app.innerHTML = `
        <div class="stack">
          ${topBar()}
          ${r.reading ? readingHtml(r) : ''}
          ${questionTextHtml(state.question)}
          ${r.type === 'quem' ? cluesHtml(state.question.clues, state.question.clueTotal) : ''}
          ${questionOptions(r)}
          ${best ? `<p class="fastest">${best}</p>` : ''}
          ${explainBlock(r)}
          <div class="row">
            <button id="read" class="ghost">${r.reading ? 'Fechar a leitura' : '📖 Vamos ler o texto'}</button>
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
      document.getElementById('read').onclick = () => socket.emit('host:read', !r.reading);
      document.getElementById('read-close')?.addEventListener('click', () => socket.emit('host:read', false));
      if (r.reading) window.scrollTo({ top: 0, behavior: 'smooth' });
      break;
    }

    case 'scoreboard':
      app.innerHTML = `
        <div class="stack" style="max-width:720px;margin:0 auto">
          ${topBar()}
          ${state.teams ? `<h1>Equipes</h1><div id="team-board">${teamBoardHtml(state.teams)}</div><h2>Participantes</h2>` : '<h1>Placar</h1>'}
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
          ${state.teams ? `${teamWinnerHtml(state.teams)}<div id="team-board">${teamBoardHtml(state.teams)}</div><h2>Participantes</h2>` : ''}
          ${podium(state.players)}
          ${boardList(state.players)}
          ${endSummary()}
          <button class="block" id="again">Nova partida</button>
        </div>`;
      document.getElementById('again').onclick = newGame;
      break;
  }
  updateLock();
  fitQuestion();
}
