// Modo estudo: a pessoa treina sozinha, sem sala e sem apresentador.
// As perguntas erradas ficam guardadas neste navegador (common.js: reviewIds) e voltam
// com mais frequência até serem acertadas.
const socket = io();
const app = document.getElementById('app');
const badge = document.getElementById('badge');
const FILTERS_KEY = 'quiz.study.filters';

let catalog = null;
let session = null; // { filtros, onlyReview, recent: [ids], hits, total }
let current = null; // pergunta atual
let picked = []; // ordem: posições tocadas
let shownClues = 1; // "Quem sou eu?": pistas visíveis
let result = null; // resposta conferida pelo servidor
let chosen = null;

watchConnection(socket, () => {
  if (!session) renderSetup();
});

function toggle(name, value, label, count, on = true) {
  return `<label class="toggle"><input type="checkbox" name="${name}" value="${esc(value)}"${on ? ' checked' : ''}>
    <span>${esc(label)} <small>${count}</small></span></label>`;
}

function renderSetup(notice = '') {
  fitScreen(null);
  session = null;
  current = null;
  badge.textContent = '';
  const saved = store(FILTERS_KEY) || {};
  const wantReview = new URLSearchParams(location.search).has('revisar');
  app.innerHTML = `
    <form class="card stack" id="setup">
      <h1>Estudar sozinho</h1>
      <p class="muted" style="margin:0">Responda no seu ritmo, sem cronômetro. Depois de cada resposta aparecem a explicação e o link para o texto. As que você errar voltam até você acertar.</p>
      ${notice ? `<p class="opening">${esc(notice)}</p>` : ''}
      <div>
        <label for="book">Livro da Bíblia</label>
        <select id="book"><option value="">Todos os livros</option></select>
      </div>
      <div id="chap-box" class="hidden two">
        <div><label for="capDe">Do capítulo</label><select id="capDe"></select></div>
        <div><label for="capAte">Até o capítulo</label><select id="capAte"></select></div>
      </div>
      <div id="who-box" class="hidden">
        <label for="who">Perguntas sobre</label>
        <select id="who"><option value="">Todos os assuntos</option></select>
      </div>
      <div><label>Dificuldade</label><div class="toggles" id="difs"></div></div>
      <div id="types-box" class="hidden"><label>Tipos de pergunta</label><div class="toggles" id="types"></div></div>
      <label class="check">
        <input type="checkbox" id="only">
        <span>Só as que eu errei <span class="pill" id="rev-count"></span></span>
      </label>
      <p class="muted" id="available" style="margin-bottom:0"></p>
      <div class="error" id="err"></div>
      <button class="block" type="submit" id="start">Começar</button>
      <button class="ghost block hidden" type="button" id="clear">Esquecer a lista das que errei</button>
    </form>`;
  const form = document.getElementById('setup');
  form.only.checked = wantReview && reviewIds().length > 0;

  const book = () => Bible.BOOKS[Number(form.book.value) - 1] || null;
  const checked = (box) => [...form.querySelectorAll(`#${box} input:checked`)].map((i) => i.value);
  const review = () => new Set(reviewIds());
  const scoped = () => (catalog || []).filter((q) => (!form.who.value || q.personagem === form.who.value)
    && (!book() || (q.livro === book().number && q.capitulo >= Number(form.capDe.value) && q.capitulo <= Number(form.capAte.value))));

  function fillChapters(de, ate) {
    const b = book();
    form.querySelector('#chap-box').classList.toggle('hidden', !b || b.chapters === 1);
    const opts = b ? Array.from({ length: b.chapters }, (_, i) => `<option>${i + 1}</option>`).join('') : '<option>1</option>';
    form.capDe.innerHTML = opts;
    form.capAte.innerHTML = opts;
    form.capDe.value = String(de || 1);
    form.capAte.value = String(ate || (b ? b.chapters : 1));
  }

  function update() {
    const difs = new Set(checked('difs'));
    const tipos = new Set(checked('types'));
    const rev = review();
    let list = scoped().filter((q) => difs.has(q.dificuldade) && tipos.has(q.tipo));
    if (form.only.checked) list = list.filter((q) => rev.has(q.id));
    document.getElementById('rev-count').textContent = rev.size;
    document.getElementById('clear').classList.toggle('hidden', !rev.size);
    form.only.disabled = !rev.size;
    document.getElementById('available').textContent = `${list.length} pergunta(s) com esses filtros.`;
    document.getElementById('start').disabled = !list.length;
  }

  socket.emit('host:catalog', null, (list) => {
    catalog = list;
    const count = (f) => list.filter(f).length;
    const books = Bible.BOOKS.filter((b) => list.some((q) => q.livro === b.number));
    form.book.innerHTML += books.map((b) => `<option value="${b.number}">${esc(b.name)} (${count((q) => q.livro === b.number)})</option>`).join('');
    const people = [...new Set(list.map((q) => q.personagem).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt'));
    form.who.innerHTML += people.map((p) => `<option value="${esc(p)}">Somente ${esc(p)} (${count((q) => q.personagem === p)})</option>`).join('');
    document.getElementById('who-box').classList.toggle('hidden', !people.length);
    document.getElementById('difs').innerHTML = Bible.DIFFICULTIES
      .map((d) => toggle('dif', d.id, d.label, count((q) => q.dificuldade === d.id), !saved.dificuldades || saved.dificuldades.includes(d.id))).join('');
    const types = Bible.TYPES.filter((t) => list.some((q) => q.tipo === t.id));
    document.getElementById('types').innerHTML = types
      .map((t) => toggle('tipo', t.id, t.label, count((q) => q.tipo === t.id), !saved.tipos || saved.tipos.includes(t.id))).join('');
    document.getElementById('types-box').classList.toggle('hidden', types.length < 2);
    // Volta com os filtros da última vez.
    if (saved.livro && books.some((b) => b.number === saved.livro)) form.book.value = String(saved.livro);
    if (saved.personagem && people.includes(saved.personagem)) form.who.value = saved.personagem;
    fillChapters(saved.livro ? saved.capDe : null, saved.livro ? saved.capAte : null);
    form.querySelectorAll('.toggle input').forEach((i) => (i.onchange = update));
    update();
  });

  form.book.onchange = () => { fillChapters(); update(); };
  form.who.onchange = update;
  form.only.onchange = update;
  form.capDe.onchange = () => {
    if (Number(form.capDe.value) > Number(form.capAte.value)) form.capAte.value = form.capDe.value;
    update();
  };
  form.capAte.onchange = () => {
    if (Number(form.capAte.value) < Number(form.capDe.value)) form.capDe.value = form.capAte.value;
    update();
  };
  document.getElementById('clear').onclick = () => {
    if (!confirm('Esquecer a lista das perguntas que você errou?')) return;
    store(REVIEW_KEY, null);
    form.only.checked = false;
    update();
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const b = book();
    const filtros = {
      livro: b ? b.number : null,
      capDe: b ? Number(form.capDe.value) : null,
      capAte: b ? Number(form.capAte.value) : null,
      personagem: form.who.value || null,
      dificuldades: checked('difs'),
      tipos: checked('types'),
    };
    store(FILTERS_KEY, filtros);
    session = { filtros, onlyReview: form.only.checked, recent: [], hits: 0, total: 0 };
    history.replaceState(null, '', '/estudar');
    nextQuestion();
  });
}

function nextQuestion() {
  const req = { filtros: session.filtros, review: reviewIds(), recent: session.recent, onlyReview: session.onlyReview };
  socket.emit('study:next', req, (res) => {
    if (!res.ok) {
      if (session.onlyReview && session.total) return renderDone();
      return renderSetup(res.error);
    }
    current = res.question;
    // Não repete as últimas perguntas (até metade das disponíveis, no máximo 30).
    session.recent = [...session.recent, current.id].slice(-Math.min(30, Math.floor(res.poolSize / 2)));
    picked = [];
    shownClues = 1;
    result = null;
    chosen = null;
    render();
    window.scrollTo({ top: 0 });
  });
}

function check(answer) {
  socket.emit('study:check', { id: current.id, answer }, (r) => {
    if (!r.ok) return nextQuestion(); // a pergunta foi apagada no cadastro
    result = r;
    session.total++;
    if (r.hit) {
      session.hits++;
      removeReview(current.id); // acertou: sai da lista de revisão
    } else {
      addReview([current.id]);
    }
    render();
  });
}

function renderDone() {
  fitScreen(null);
  app.innerHTML = `
    <div class="card center stack">
      <h1>🎉 Revisão concluída!</h1>
      <p>Você acertou ${session.hits} de ${session.total}. Não sobrou nenhuma pergunta para revisar com esses filtros.</p>
      <button class="block" id="back">Voltar</button>
    </div>`;
  document.getElementById('back').onclick = () => renderSetup();
}

function optionsHtml() {
  return `<div class="options${current.type === 'quem' ? ' names' : ''}">${current.options.map((opt, i) => {
    const cls = ['opt'];
    if (result) cls.push(i === result.correct ? 'correct' : 'dim');
    if (chosen === i) cls.push('chosen');
    return `<button class="${cls.join(' ')}" data-i="${i}" ${result ? 'disabled' : ''}>
      <span class="letter">${LETTERS[i]}</span><span>${esc(opt)}</span>
    </button>`;
  }).join('')}</div>`;
}

function render() {
  const q = current;
  const rev = reviewIds().length;
  badge.innerHTML = `✅ ${session.hits} de ${session.total}`;
  let body;
  if (q.type === 'ordem') {
    if (result) {
      body = `<p class="muted" style="margin:0">A ordem certa:</p>${orderResultHtml(result.order, picked.map((i) => q.options[i]))}`;
    } else {
      const full = picked.length === q.options.length;
      body = `${orderHtml(q.options, picked, true)}
        <div class="play-foot tall">${full ? '<button class="block" id="send">Conferir a ordem</button>'
          : `<p class="center muted">Toque do primeiro ao último (${picked.length} de ${q.options.length}). Tocar num número desfaz a partir dele.</p>`}</div>`;
    }
  } else {
    body = optionsHtml();
  }
  const clues = q.type === 'quem' ? (result ? q.clues : q.clues.slice(0, shownClues)) : null;
  app.innerHTML = `
    <div class="stack">
      <div class="row">
        ${questionTags(q)}
        ${q.review ? '<span class="pill">🔁 revisão</span>' : ''}
        <span class="spacer"></span>
        <button class="ghost small" id="stop">Encerrar</button>
      </div>
      ${questionTextHtml(q)}
      ${clues ? cluesHtml(clues, q.clues.length) : ''}
      ${clues && !result && shownClues < q.clues.length ? '<button class="ghost block" id="more">Mostrar mais uma pista</button>' : ''}
      ${body}
      ${result ? `
        <div class="result ${result.hit ? 'ok' : 'bad'}">
          <div class="big">${result.hit ? '✅ Você acertou!' : '❌ Não foi dessa vez'}</div>
          <div class="muted">${result.hit ? (q.review ? 'Saiu da lista de revisão.' : '') : 'Ela vai voltar mais tarde para você revisar.'}</div>
        </div>
        ${explainBlock(result)}
        <button class="block" id="next">Próxima pergunta →</button>` : ''}
      <p class="muted center extra" style="font-size:14px">Para revisar: ${rev} pergunta(s)</p>
    </div>`;
  // Pergunta aberta: cabe na tela. Depois de responder, volta ao normal, com a explicação embaixo.
  fitScreen(result ? null : q.id);

  document.getElementById('stop').onclick = () => renderSetup(session.total ? `Você acertou ${session.hits} de ${session.total}.` : '');
  document.getElementById('more')?.addEventListener('click', () => { shownClues++; render(); });
  document.getElementById('next')?.addEventListener('click', nextQuestion);
  if (result) return;
  if (q.type === 'ordem') {
    bindOrder(app, picked, (next) => { picked = next; render(); });
    document.getElementById('send')?.addEventListener('click', () => check(picked.map((i) => q.options[i])));
  } else {
    app.querySelectorAll('.opt').forEach((b) => (b.onclick = () => {
      chosen = Number(b.dataset.i);
      check(chosen);
    }));
  }
}
