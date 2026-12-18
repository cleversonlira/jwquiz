// Livros da Bíblia (nomes da Tradução do Novo Mundo em português) e formatação de referências.
// Usado pelo navegador (window.Bible) e pelo servidor (require).
(function (root) {
  const BOOKS = [
    ['Gênesis', 50], ['Êxodo', 40], ['Levítico', 27], ['Números', 36], ['Deuteronômio', 34],
    ['Josué', 24], ['Juízes', 21], ['Rute', 4], ['1 Samuel', 31], ['2 Samuel', 24],
    ['1 Reis', 22], ['2 Reis', 25], ['1 Crônicas', 29], ['2 Crônicas', 36], ['Esdras', 10],
    ['Neemias', 13], ['Ester', 10], ['Jó', 42], ['Salmos', 150], ['Provérbios', 31],
    ['Eclesiastes', 12], ['Cântico de Salomão', 8], ['Isaías', 66], ['Jeremias', 52], ['Lamentações', 5],
    ['Ezequiel', 48], ['Daniel', 12], ['Oseias', 14], ['Joel', 3], ['Amós', 9],
    ['Obadias', 1], ['Jonas', 4], ['Miqueias', 7], ['Naum', 3], ['Habacuque', 3],
    ['Sofonias', 3], ['Ageu', 2], ['Zacarias', 14], ['Malaquias', 4],
    ['Mateus', 28], ['Marcos', 16], ['Lucas', 24], ['João', 21], ['Atos', 28],
    ['Romanos', 16], ['1 Coríntios', 16], ['2 Coríntios', 13], ['Gálatas', 6], ['Efésios', 6],
    ['Filipenses', 4], ['Colossenses', 4], ['1 Tessalonicenses', 5], ['2 Tessalonicenses', 3], ['1 Timóteo', 6],
    ['2 Timóteo', 4], ['Tito', 3], ['Filêmon', 1], ['Hebreus', 13], ['Tiago', 5],
    ['1 Pedro', 5], ['2 Pedro', 3], ['1 João', 5], ['2 João', 1], ['3 João', 1],
    ['Judas', 1], ['Apocalipse', 22],
  ].map(([name, chapters], i) => ({ number: i + 1, name, chapters }));

  /** Ex.: "Gênesis 7:12", "Mateus 26:14-16", "Atos 7:59, 60", "Salmo 83:18", "Judas 3". */
  function refText({ livro, capitulo, versiculo, versiculoFim }) {
    const book = BOOKS[livro - 1];
    if (!book) return '';
    const name = livro === 19 ? 'Salmo' : book.name;
    let verses = '';
    if (versiculo) {
      verses = String(versiculo);
      if (versiculoFim === versiculo + 1) verses += `, ${versiculoFim}`;
      else if (versiculoFim > versiculo) verses += `-${versiculoFim}`;
    }
    if (book.chapters === 1) return verses ? `${name} ${verses}` : name;
    return verses ? `${name} ${capitulo}:${verses}` : `${name} ${capitulo}`;
  }

  function bibleUrl({ livro, capitulo, versiculo }) {
    const anchor = versiculo ? `#study=discover&v=${livro}:${capitulo}:${versiculo}` : '';
    return `https://wol.jw.org/pt/wol/b/r5/lp-t/nwtsty/${livro}/${capitulo}${anchor}`;
  }

  function searchUrl(term) {
    return `https://wol.jw.org/pt/wol/s/r5/lp-t?q=${encodeURIComponent(term)}`;
  }

  // Classificação das perguntas
  const DIFFICULTIES = [
    { id: 'facil', label: 'Fácil', points: 100 },
    { id: 'medio', label: 'Médio', points: 150 },
    { id: 'dificil', label: 'Difícil', points: 200 },
  ];

  /** Pontos por acerto conforme a dificuldade (o bônus de rapidez vai até esse mesmo valor). */
  function pointsFor(difficultyId) {
    return (DIFFICULTIES.find((d) => d.id === difficultyId) || DIFFICULTIES[0]).points;
  }
  const DEFAULT_CATEGORIES = [
    'Personagens', 'Acontecimentos', 'Lugares', 'Vida de Jesus', 'Ensinos', 'Profecias', 'Livros da Bíblia',
  ];
  const DEFAULT_CATEGORY = 'Geral';

  // Tipos de pergunta. "multipla" é o padrão e não fica gravado na pergunta.
  //  - quem: "Quem sou eu?", com pistas que aparecem uma a uma; quanto menos pistas, mais pontos.
  //  - ordem: os acontecimentos ficam gravados em "opcoes" na ordem certa; o jogo os embaralha.
  //  - completar: múltipla escolha para completar um texto conhecido (a lacuna é "___").
  const TYPES = [
    { id: 'multipla', label: 'Múltipla escolha' },
    { id: 'quem', label: 'Quem sou eu?' },
    { id: 'ordem', label: 'Ordem dos acontecimentos' },
    { id: 'completar', label: 'Complete o versículo' },
  ];
  const typeOf = (q) => q.tipo || 'multipla';
  function typeLabel(id) {
    return (TYPES.find((t) => t.id === id) || TYPES[0]).label;
  }

  function difficultyLabel(id) {
    return (DIFFICULTIES.find((d) => d.id === id) || {}).label || '';
  }

  const api = {
    BOOKS, refText, bibleUrl, searchUrl,
    DIFFICULTIES, DEFAULT_CATEGORIES, DEFAULT_CATEGORY, difficultyLabel, pointsFor,
    TYPES, typeOf, typeLabel,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Bible = api;
})(typeof window !== 'undefined' ? window : globalThis);
