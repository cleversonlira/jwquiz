const $ = (id) => document.getElementById(id);
const form = $('form');
const OPTION_COUNT = 4;

let questions = [];
let editingId = null;
let lastClass = { categoria: '', dificuldade: 'medio' };

// ---------- API ----------
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { location.href = '/login?next=/admin'; throw new Error('Sessão expirada.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erro ${res.status}`);
  return data;
}

async function loadQuestions() {
  questions = await api('GET', '/api/questions');
  refreshCategoryControls();
  renderList();
}

// ---------- list ----------
function normalize(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function categories() {
  const set = new Set([...Bible.DEFAULT_CATEGORIES, ...questions.map((q) => q.categoria)]);
  return [...set].sort((a, b) => a.localeCompare(b, 'pt'));
}

function refreshCategoryControls() {
  const used = new Map();
  for (const q of questions) used.set(q.categoria, (used.get(q.categoria) || 0) + 1);
  $('cat-list').innerHTML = categories().map((c) => `<option value="${esc(c)}">`).join('');

  const fc = $('f-cat');
  const current = fc.value;
  fc.innerHTML = `<option value="">Todas as categorias</option>` +
    [...used.keys()].sort((a, b) => a.localeCompare(b, 'pt'))
      .map((c) => `<option value="${esc(c)}">${esc(c)} (${used.get(c)})</option>`).join('');
  fc.value = used.has(current) ? current : '';

  const fd = $('f-dif');
  const curD = fd.value;
  fd.innerHTML = `<option value="">Todas as dificuldades</option>` + Bible.DIFFICULTIES
    .map((d) => `<option value="${d.id}">${d.label} (${questions.filter((q) => q.dificuldade === d.id).length})</option>`).join('');
  fd.value = curD;

  const pers = new Map();
  for (const q of questions) if (q.personagem) pers.set(q.personagem, (pers.get(q.personagem) || 0) + 1);
  const names = [...pers.keys()].sort((a, b) => a.localeCompare(b, 'pt'));
  $('pers-list').innerHTML = names.map((p) => `<option value="${esc(p)}">`).join('');
  const fp = $('f-pers');
  const curP = fp.value;
  fp.innerHTML = `<option value="">Todos os personagens</option>` +
    names.map((p) => `<option value="${esc(p)}">${esc(p)} (${pers.get(p)})</option>`).join('');
  fp.value = pers.has(curP) ? curP : '';

  const ft = $('f-tipo');
  const curT = ft.value;
  ft.innerHTML = `<option value="">Todos os tipos</option>` + Bible.TYPES
    .map((t) => `<option value="${t.id}">${t.label} (${questions.filter((q) => Bible.typeOf(q) === t.id).length})</option>`).join('');
  ft.value = curT;
}

function renderList() {
  const term = normalize($('search').value.trim());
  const cat = $('f-cat').value;
  const dif = $('f-dif').value;
  const pers = $('f-pers').value;
  const tipo = $('f-tipo').value;
  $('count').textContent = questions.length;
  const items = questions
    .map((q, i) => ({ q, n: i + 1 }))
    .filter(({ q }) => (!cat || q.categoria === cat) && (!dif || q.dificuldade === dif) && (!pers || q.personagem === pers)
      && (!tipo || Bible.typeOf(q) === tipo))
    .filter(({ q }) => !term || normalize([q.pergunta, q.referencia.texto, q.categoria, q.personagem || '', ...q.opcoes, ...(q.pistas || [])].join(' ')).includes(term));

  $('list').innerHTML = items.length
    ? items.map(({ q, n }) => `
      <li class="${q.id === editingId ? 'active' : ''}" data-id="${esc(q.id)}" tabindex="0">
        <span class="qn">${n}</span>
        <div class="qbody">
          <div class="qtags">${questionTags({ type: Bible.typeOf(q), category: q.categoria, difficulty: q.dificuldade })}${q.personagem ? ` <span class="pill">👤 ${esc(q.personagem)}</span>` : ''}</div>
          <div class="qtext">${esc(q.pergunta)}${q.pistas ? ` <span class="hint">· ${q.pistas.length} pistas</span>` : ''}</div>
          <div class="qmeta">✓ ${esc(Bible.typeOf(q) === 'ordem' ? q.opcoes.join(' → ') : q.opcoes[q.correta])} · <span class="qref">📖 ${esc(q.referencia.texto)}</span></div>
        </div>
      </li>`).join('')
    : `<li class="empty">${questions.length ? 'Nenhuma pergunta encontrada.' : 'Nenhuma pergunta ainda. Clique em "+ Nova pergunta".'}</li>`;

  $('list').querySelectorAll('li[data-id]').forEach((li) => {
    const open = () => edit(li.dataset.id);
    li.onclick = open;
    li.onkeydown = (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), open());
  });
}

// ---------- form ----------
function buildForm() {
  $('options').innerHTML = Array.from({ length: OPTION_COUNT }, (_, i) => `
    <div class="opt-row">
      <label class="opt-correct" title="Marcar como correta">
        <input type="radio" name="correta" value="${i}">
        <span class="letter" data-i="${i}">${LETTERS[i]}</span>
      </label>
      <input type="text" class="opt-input" data-i="${i}" maxlength="120" placeholder="Opção ${LETTERS[i]}${i >= 2 ? ' (opcional)' : ''}">
    </div>`).join('');

  $('tipo').innerHTML = Bible.TYPES.map((t) => `<option value="${t.id}">${t.label}</option>`).join('');
  $('tipo').onchange = updateTipo;

  $('dif-seg').innerHTML = Bible.DIFFICULTIES.map((d) => `
    <label class="seg diff-${d.id}"><input type="radio" name="dificuldade" value="${d.id}"><span>${d.label} <small>${d.points} pts</small></span></label>`).join('');

  const hebrew = Bible.BOOKS.slice(0, 39);
  const greek = Bible.BOOKS.slice(39);
  const opts = (list) => list.map((b) => `<option value="${b.number}">${esc(b.name)}</option>`).join('');
  $('livro').innerHTML = `<option value="">Escolha…</option>
    <optgroup label="Escrituras Hebraicas">${opts(hebrew)}</optgroup>
    <optgroup label="Escrituras Gregas Cristãs">${opts(greek)}</optgroup>`;

  $('livro').onchange = () => { fillChapters(); updatePreview(); };
  ['capitulo', 'versiculo', 'versiculoFim', 'tema'].forEach((id) => ($(id).oninput = updatePreview));
  $('capitulo').onchange = updatePreview;
  $('explicacao').oninput = () => ($('exp-count').textContent = `· ${$('explicacao').value.length}/600`);
}

// Cada tipo de pergunta muda um pouco o formulário.
const TIPO_HINTS = {
  multipla: 'Uma pergunta com 2 a 4 opções, uma delas correta.',
  quem: 'Escreva as pistas abaixo. Elas aparecem uma a uma, e quem acerta com menos pistas ganha mais pontos. Nas opções, os nomes; marque o certo.',
  ordem: 'Escreva 3 ou 4 acontecimentos já na ordem certa, do primeiro ao último. O jogo embaralha, e os participantes tocam na ordem.',
  completar: 'Escreva o texto com ___ (três sublinhados) no lugar da parte que falta. Nas opções, as possíveis partes; marque a certa.',
};
const PERGUNTA_PLACEHOLDERS = {
  multipla: 'Ex.: Quem construiu a arca?',
  quem: 'Ex.: Quem sou eu?',
  ordem: 'Ex.: Coloque na ordem os acontecimentos da vida de Moisés.',
  completar: 'Ex.: Complete: "Feliz o povo cujo Deus é ___!" (Salmo 144:15)',
};

function updateTipo() {
  const tipo = $('tipo').value;
  $('tipo-hint').textContent = TIPO_HINTS[tipo];
  $('pergunta').placeholder = PERGUNTA_PLACEHOLDERS[tipo];
  $('pistas-box').classList.toggle('hidden', tipo !== 'quem');
  const ordem = tipo === 'ordem';
  form.classList.toggle('tipo-ordem', ordem);
  $('opt-label').innerHTML = ordem
    ? 'Acontecimentos <span class="hint">· na ordem certa, do primeiro ao último (mínimo 3)</span>'
    : 'Opções <span class="hint">· marque a correta · deixe em branco as que não usar (mínimo 2)</span>';
  document.querySelectorAll('.opt-correct .letter').forEach((el, i) => (el.textContent = ordem ? i + 1 : LETTERS[i]));
  document.querySelectorAll('.opt-input').forEach((el, i) => {
    el.placeholder = ordem ? `${i + 1}º acontecimento${i >= 3 ? ' (opcional)' : ''}` : `Opção ${LETTERS[i]}${i >= 2 ? ' (opcional)' : ''}`;
  });
}

function fillChapters(selected = 1) {
  const book = Bible.BOOKS[Number($('livro').value) - 1];
  const sel = $('capitulo');
  if (!book) {
    sel.innerHTML = '';
    sel.disabled = true;
    return;
  }
  sel.innerHTML = Array.from({ length: book.chapters }, (_, i) => `<option>${i + 1}</option>`).join('');
  sel.value = String(Math.min(selected, book.chapters));
  sel.disabled = book.chapters === 1;
}

function readRef() {
  const num = (id) => ($(id).value === '' ? null : Number($(id).value));
  return {
    livro: Number($('livro').value) || null,
    capitulo: Number($('capitulo').value) || 1,
    versiculo: num('versiculo'),
    versiculoFim: num('versiculoFim'),
  };
}

function updatePreview() {
  const ref = readRef();
  if (!ref.livro) {
    $('ref-preview').innerHTML = '<span class="hint">Escolha o livro, o capítulo e o versículo.</span>';
  } else {
    const text = Bible.refText(ref);
    $('ref-preview').innerHTML = `📖 <b>${esc(text)}</b> · <a href="${esc(Bible.bibleUrl(ref))}" target="_blank" rel="noopener">conferir no jw.org ↗</a>`;
  }
  const tema = $('tema').value.trim();
  $('tema-preview').innerHTML = tema
    ? `<a href="${esc(Bible.searchUrl(tema))}" target="_blank" rel="noopener">Testar a pesquisa "${esc(tema)}" ↗</a>`
    : 'Se ficar vazio, a pesquisa usa a referência bíblica.';
}

function fillForm(q) {
  form.reset();
  $('err').textContent = '';
  $('tipo').value = q ? Bible.typeOf(q) : lastClass.tipo || 'multipla';
  $('pistas').value = q?.pistas ? q.pistas.join('\n') : '';
  $('pergunta').value = q?.pergunta || '';
  // Nova pergunta herda a categoria/dificuldade da última salva, agilizando cadastros em sequência.
  $('categoria').value = q ? q.categoria : lastClass.categoria;
  form.dificuldade.value = q ? q.dificuldade : lastClass.dificuldade;
  $('personagem').value = q ? q.personagem || '' : lastClass.personagem || '';
  document.querySelectorAll('.opt-input').forEach((el, i) => (el.value = q?.opcoes[i] || ''));
  if (q) form.correta.value = String(q.correta);
  $('livro').value = q ? String(q.referencia.livro) : '';
  fillChapters(q?.referencia.capitulo || 1);
  $('versiculo').value = q?.referencia.versiculo ?? '';
  $('versiculoFim').value = q?.referencia.versiculoFim ?? '';
  $('explicacao').value = q?.explicacao || '';
  $('tema').value = q?.tema || '';
  $('explicacao').oninput();
  updatePreview();
  updateTipo();
}

function edit(id) {
  const q = questions.find((x) => x.id === id);
  if (!q) return;
  editingId = id;
  $('form-title').textContent = 'Editar pergunta';
  $('delete').classList.remove('hidden');
  fillForm(q);
  renderList();
  focusForm();
}

function startNew() {
  editingId = null;
  $('form-title').textContent = 'Nova pergunta';
  $('delete').classList.add('hidden');
  fillForm(null);
  renderList();
  focusForm();
}

function focusForm() {
  if (window.innerWidth < 980) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('pergunta').focus({ preventScroll: true });
}

function collect() {
  const inputs = [...document.querySelectorAll('.opt-input')];
  const tipo = $('tipo').value;
  const chosen = tipo === 'ordem' ? 0 : form.correta.value === '' ? -1 : Number(form.correta.value);
  if (chosen >= 0 && !inputs[chosen].value.trim()) throw new Error('A opção marcada como correta está vazia.');
  const filled = inputs.map((el, i) => ({ i, v: el.value.trim() })).filter((o) => o.v);
  return {
    tipo,
    pistas: tipo === 'quem' ? $('pistas').value.split('\n') : undefined,
    pergunta: $('pergunta').value,
    categoria: $('categoria').value,
    dificuldade: form.dificuldade.value,
    personagem: $('personagem').value,
    opcoes: filled.map((o) => o.v),
    correta: tipo === 'ordem' ? 0 : filled.findIndex((o) => o.i === chosen),
    explicacao: $('explicacao').value,
    tema: $('tema').value,
    referencia: readRef(),
  };
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  $('err').textContent = '';
  $('save').disabled = true;
  try {
    const body = collect();
    const { question } = editingId
      ? await api('PUT', `/api/questions/${editingId}`, body)
      : await api('POST', '/api/questions', body);
    const wasNew = !editingId;
    lastClass = { categoria: question.categoria, dificuldade: question.dificuldade, personagem: question.personagem || '', tipo: Bible.typeOf(question) };
    await loadQuestions();
    if (wasNew) {
      toast('Pergunta adicionada ✓');
      startNew(); // pronto para cadastrar a próxima
    } else {
      toast('Alterações salvas ✓');
      edit(question.id);
    }
  } catch (err) {
    $('err').textContent = err.message;
  } finally {
    $('save').disabled = false;
  }
});

$('delete').onclick = async () => {
  const q = questions.find((x) => x.id === editingId);
  if (!q || !confirm(`Excluir a pergunta?\n\n"${q.pergunta}"`)) return;
  try {
    await api('DELETE', `/api/questions/${editingId}`);
    toast('Pergunta excluída');
    await loadQuestions();
    startNew();
  } catch (err) {
    $('err').textContent = err.message;
  }
};

$('cancel').onclick = startNew;
$('new').onclick = startNew;
$('search').oninput = renderList;
$('f-cat').onchange = renderList;
$('f-dif').onchange = renderList;
$('f-pers').onchange = renderList;
$('f-tipo').onchange = renderList;

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2200);
}

buildForm();
startNew();
loadQuestions().catch((err) => ($('list').innerHTML = `<li class="empty error">${esc(err.message)}</li>`));
