// Filtro básico de nomes ofensivos para quem entra numa sala. Não é perfeito (ninguém é), mas barra
// o óbvio: palavrões comuns em português, também com acento trocado, letras repetidas ou
// números no lugar de letras ("p0rr4", "caralhooo").

// Palavras que só bloqueiam quando aparecem sozinhas (são curtas e aparecem dentro de palavras
// inocentes: "cu" em "Cunha", "pau" em "Paulo").
const WORDS = [
  'cu', 'pau', 'rola', 'pinto', 'xota', 'puta', 'foder', 'fode', 'fodase', 'transa', 'nazi', 'sexo', 'anus',
  'fdp', 'pqp', 'vsf', 'tnc', 'krl', 'prr', 'crl', 'vtnc', 'gay', 'bixa', 'bicha',
];

// Palavras longas o bastante para bloquear mesmo coladas a outras ("PauloCaralho").
const STEMS = [
  'porra', 'caralh', 'buceta', 'putinha', 'putaria', 'viado', 'veado', 'cuzao', 'cuzinho', 'xoxota',
  'arrombad', 'piroca', 'punheta', 'babaca', 'otario', 'vagabund', 'escrot', 'corno', 'safad',
  'xereca', 'boquete', 'siririca', 'retardad', 'hitler', 'estupr', 'pedofil', 'fudid',
  'fuder', 'foda', 'merda', 'bosta', 'idiota', 'imbecil', 'desgraca', 'satanas', 'diabo', 'demonio', 'lucifer',
];

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };

function normalize(name) {
  return String(name)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // tira acentos
    .replace(/[0134578@$!]/g, (c) => LEET[c] ?? c)
    .replace(/(.)\1+/g, '$1'); // "caralhooo" → "caralho"
}

function badName(name) {
  const n = normalize(name);
  const words = n.split(/[^a-z]+/).filter(Boolean);
  if (words.some((w) => WORDS.includes(w))) return true;
  const joined = words.join('');
  return STEMS.some((s) => joined.includes(s.replace(/(.)\1+/g, '$1')));
}

module.exports = { badName };
