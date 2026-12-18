// Leitura, validação e gravação do banco de perguntas (questions.json).
const fs = require('fs');
const crypto = require('crypto');
const { BOOKS, refText, DIFFICULTIES, DEFAULT_CATEGORY, TYPES } = require('../public/books.js');

class QuestionStore {
  constructor(file) {
    this.file = file;
    this.items = [];
    this.load();
  }

  load() {
    const raw = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [];
    let changed = false;
    this.items = raw.map((q) => {
      if (q.id) return q;
      changed = true;
      return { id: newId(), ...q };
    });
    if (changed) this.save();
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.items, null, 2)}\n`);
    fs.renameSync(tmp, this.file);
  }

  all() {
    return this.items;
  }

  create(input) {
    const result = validate(input);
    if (result.error) return result;
    const q = { id: newId(), ...result.question };
    this.items = [...this.items, q];
    this.save();
    return { question: q };
  }

  update(id, input) {
    const idx = this.items.findIndex((q) => q.id === id);
    if (idx < 0) return { error: 'Pergunta não encontrada.', status: 404 };
    const result = validate(input);
    if (result.error) return result;
    const q = { id, ...result.question };
    // Substitui o objeto (não altera o antigo), para não afetar partidas em andamento.
    this.items = this.items.map((old, i) => (i === idx ? q : old));
    this.save();
    return { question: q };
  }

  remove(id) {
    const before = this.items.length;
    this.items = this.items.filter((q) => q.id !== id);
    if (this.items.length === before) return { error: 'Pergunta não encontrada.', status: 404 };
    this.save();
    return { ok: true };
  }
}

function newId() {
  return crypto.randomBytes(6).toString('hex');
}

function str(v) {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
}

function optInt(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : NaN;
}

function validate(input = {}) {
  const fail = (error) => ({ error, status: 400 });

  const tipo = str(input.tipo) || 'multipla';
  if (!TYPES.some((t) => t.id === tipo)) return fail('Tipo de pergunta inválido.');

  const pergunta = str(input.pergunta);
  if (pergunta.length < 5) return fail('Escreva a pergunta (mínimo de 5 caracteres).');
  if (pergunta.length > 300) return fail('A pergunta pode ter no máximo 300 caracteres.');

  const categoria = str(input.categoria) || DEFAULT_CATEGORY;
  if (categoria.length > 40) return fail('A categoria pode ter no máximo 40 caracteres.');
  const dificuldade = str(input.dificuldade);
  if (!DIFFICULTIES.some((d) => d.id === dificuldade)) return fail('Escolha a dificuldade.');

  const opcoes = Array.isArray(input.opcoes) ? input.opcoes.map(str) : [];
  if (opcoes.length < 2 || opcoes.length > 4 || opcoes.some((o) => !o)) return fail('Informe de 2 a 4 opções, sem deixar opções vazias.');
  if (opcoes.some((o) => o.length > 120)) return fail('Cada opção pode ter no máximo 120 caracteres.');
  if (new Set(opcoes.map((o) => o.toLowerCase())).size !== opcoes.length) return fail('Há opções repetidas.');

  if (tipo === 'ordem' && opcoes.length < 3) return fail('Informe de 3 a 4 acontecimentos, na ordem certa.');
  // Na ordem, as opções já estão na sequência certa: não há uma "correta".
  const correta = tipo === 'ordem' ? 0 : Number(input.correta);
  if (!Number.isInteger(correta) || correta < 0 || correta >= opcoes.length) return fail('Marque qual opção é a correta.');

  let pistas = null;
  if (tipo === 'quem') {
    pistas = (Array.isArray(input.pistas) ? input.pistas.map(str) : []).filter(Boolean);
    if (pistas.length < 2 || pistas.length > 5) return fail('Escreva de 2 a 5 pistas, da mais difícil para a mais fácil.');
    if (pistas.some((p) => p.length > 160)) return fail('Cada pista pode ter no máximo 160 caracteres.');
  }
  if (tipo === 'completar' && !pergunta.includes('___')) return fail('Marque a parte que falta no texto com ___ (três sublinhados).');

  const explicacao = str(input.explicacao);
  if (explicacao.length > 600) return fail('A explicação pode ter no máximo 600 caracteres.');

  const ref = input.referencia || {};
  const livro = Number(ref.livro);
  const book = BOOKS[livro - 1];
  if (!Number.isInteger(livro) || !book) return fail('Escolha o livro da Bíblia.');
  const capitulo = book.chapters === 1 ? 1 : Number(ref.capitulo);
  if (!Number.isInteger(capitulo) || capitulo < 1 || capitulo > book.chapters) return fail(`${book.name} tem ${book.chapters} capítulo(s). Confira o capítulo.`);
  const versiculo = optInt(ref.versiculo);
  const versiculoFim = optInt(ref.versiculoFim);
  if (Number.isNaN(versiculo) || (versiculo !== null && (versiculo < 1 || versiculo > 176))) return fail('Versículo inválido.');
  if (Number.isNaN(versiculoFim) || (versiculoFim !== null && (versiculo === null || versiculoFim <= versiculo || versiculoFim > 176))) {
    return fail('O versículo final deve ser maior que o inicial.');
  }

  const referencia = { livro, capitulo };
  if (versiculo !== null) referencia.versiculo = versiculo;
  if (versiculoFim !== null) referencia.versiculoFim = versiculoFim;
  referencia.texto = refText(referencia);

  const tema = str(input.tema).slice(0, 80);

  // Personagem é opcional: permite montar partidas só sobre uma pessoa (ex.: Ezequiel).
  const personagem = str(input.personagem);
  if (personagem.length > 40) return fail('O personagem pode ter no máximo 40 caracteres.');

  const question = { pergunta, categoria, dificuldade, opcoes, correta, explicacao, referencia, tema };
  if (personagem) question.personagem = personagem;
  if (tipo !== 'multipla') question.tipo = tipo;
  if (pistas) question.pistas = pistas;
  return { question };
}

module.exports = { QuestionStore, validate };
