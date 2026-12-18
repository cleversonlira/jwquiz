// Simula um apresentador e dois participantes jogando uma partida completa.
const { io } = require('socket.io-client');
const URL = process.env.URL || 'http://localhost:3000';
const assert = require('assert');
const conn = () => io(URL, { forceNew: true });
const call = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
const next = (s, ev, pred = () => true) => new Promise((r) => { const h = (v) => { if (pred(v)) { s.off(ev, h); r(v); } }; s.on(ev, h); });

(async () => {
  const host = conn();
  const created = await call(host, 'host:create', { count: 2, shuffle: false });
  const code = created.code;
  const ana = conn(), beto = conn();
  const a = await call(ana, 'player:join', { code, name: 'Ana' });
  const b = await call(beto, 'player:join', { code, name: 'Beto' });
  assert(a.ok && b.ok);
  assert.equal((await call(conn(), 'player:join', { code, name: 'ana' })).ok, false, 'nome duplicado deve falhar');

  for (let i = 0; i < 2; i++) {
    const qp = next(ana, 'player:state', (s) => s.phase === 'question');
    host.emit('host:next');
    const q = await qp;
    assert(!('correct' in q.question), 'resposta não pode vazar antes da revelação');
    const answered = next(host, 'host:state', (s) => s.answered === 2);
    ana.emit('player:answer', 0);       // questão 1 e 2 têm a correta em 0 e 1
    beto.emit('player:answer', 3);
    ana.emit('player:answer', 1);       // segunda resposta deve ser ignorada
    await answered;
    const rv = next(ana, 'player:state', (s) => s.phase === 'reveal');
    host.emit('host:reveal');
    const r = await rv;
    console.log(`Q${i + 1}: ${q.question.text} -> correta ${r.reveal.correct}, Ana acertou: ${r.reveal.hit}, link: ${r.reveal.bibleUrl}`);
  }
  const endP = next(beto, 'player:state', (s) => s.phase === 'end');
  host.emit('host:end');
  const end = await endP;
  console.log('Placar final:', end.leaderboard.map((p) => `${p.rank}º ${p.name} ${p.score}`).join(' | '));
  assert.equal(end.leaderboard[0].name, 'Ana');
  assert.equal(end.leaderboard[0].score, 100);
  assert.equal(end.leaderboard[1].score, 0);

  // reconexão
  const ana2 = conn();
  assert((await call(ana2, 'player:resume', { code, playerId: a.playerId, token: a.token })).ok);

  // ---- cronômetro + bônus por velocidade ----
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const host2 = conn();
  const code2 = (await call(host2, 'host:create', { count: 1, shuffle: false, time: 2 })).code;
  const [p1, p2, p3] = [conn(), conn(), conn()];
  await call(p1, 'player:join', { code: code2, name: 'Rápido' });
  await call(p2, 'player:join', { code: code2, name: 'Lento' });
  await call(p3, 'player:join', { code: code2, name: 'Atrasado' });
  const q2 = next(p1, 'player:state', (s) => s.phase === 'question');
  host2.emit('host:next');
  const qs = await q2;
  assert.equal(qs.question.timeLimitMs, 2000);
  assert(qs.question.remainingMs > 1500, 'deve informar o tempo restante');
  p1.emit('player:answer', 0);
  await sleep(1000);
  p2.emit('player:answer', 0);
  const lockedP = next(host2, 'host:state', (s) => s.phase === 'question' && s.question.locked);
  await lockedP; // tempo esgotou sozinho
  p3.emit('player:answer', 0); // deve ser rejeitada
  await sleep(150);
  const rv1 = next(p1, 'player:state', (s) => s.phase === 'reveal');
  const rv2 = next(p2, 'player:state', (s) => s.phase === 'reveal');
  const rv3 = next(p3, 'player:state', (s) => s.phase === 'reveal');
  host2.emit('host:reveal');
  const [r1, r2, r3] = await Promise.all([rv1, rv2, rv3]);
  console.log(`Rápido: +${r1.reveal.gained} (bônus ${r1.reveal.bonus}, ${r1.reveal.myMs}ms) | Lento: +${r2.reveal.gained} (bônus ${r2.reveal.bonus}, ${r2.reveal.myMs}ms) | Atrasado: +${r3.reveal.gained}`);
  assert(r1.reveal.bonus > 90 && r1.reveal.bonus <= 100);
  assert(r2.reveal.bonus > 30 && r2.reveal.bonus < 60);
  assert.equal(r3.reveal.gained, 0);
  assert.equal(r3.myAnswer, null);

  // ---- apresentador libera as alternativas: antes disso, resposta não vale; o cronômetro começa ao liberar ----
  const host3 = conn();
  const code3 = (await call(host3, 'host:create', { count: 1, shuffle: false, time: 2, manualOpen: true })).code;
  const [l1, l2] = [conn(), conn()];
  await call(l1, 'player:join', { code: code3, name: 'Apressado' });
  await call(l2, 'player:join', { code: code3, name: 'Paciente' });
  const q3 = next(l1, 'player:state', (s) => s.phase === 'question');
  host3.emit('host:next');
  const rs = await q3;
  assert.equal(rs.question.waitingOpen, true, 'alternativas devem esperar o apresentador');
  assert.equal(rs.question.remainingMs, null, 'cronômetro parado até liberar');
  l1.emit('player:answer', 0); // antes de liberar: deve ser rejeitada
  await sleep(2600); // mais que o cronômetro: ele não pode ter corrido
  const opened = next(l2, 'player:state', (s) => s.phase === 'question' && !s.question.waitingOpen);
  host3.emit('host:open');
  const os = await opened;
  assert(os.question.remainingMs > 1500, 'cronômetro começa ao liberar');
  const got = next(host3, 'host:state', (s) => s.answered === 1);
  l2.emit('player:answer', 0);
  await got;
  const rl1 = next(l1, 'player:state', (s) => s.phase === 'reveal');
  const rl2 = next(l2, 'player:state', (s) => s.phase === 'reveal');
  host3.emit('host:reveal');
  const [x1, x2] = await Promise.all([rl1, rl2]);
  assert.equal(x1.myAnswer, null, 'resposta antes de liberar não vale');
  assert(x2.reveal.bonus > 90, `bônus quase cheio logo após liberar (veio ${x2.reveal.bonus})`);
  console.log(`Liberação pelo apresentador: resposta antes rejeitada | logo depois: +${x2.reveal.gained} (${x2.reveal.myMs}ms)`);

  // ---- troca de resposta: só com a opção ligada, dentro do tempo; vale a última ----
  for (const allowChange of [false, true]) {
    const h = conn();
    const c = (await call(h, 'host:create', { count: 1, shuffle: false, time: 2, allowChange })).code;
    const pl = conn();
    await call(pl, 'player:join', { code: c, name: 'Indeciso' });
    const qq = next(pl, 'player:state', (s) => s.phase === 'question');
    h.emit('host:next');
    const { question } = await qq;
    const wrong = question.options.length - 1; // na 1ª pergunta sem sorteio, a correta é a 0
    const first = next(pl, 'player:state', (s) => s.myAnswer === wrong);
    pl.emit('player:answer', wrong);
    await first;
    await sleep(500);
    pl.emit('player:answer', 0); // troca para a correta
    await sleep(150);
    const lockedH = next(h, 'host:state', (s) => s.question?.locked);
    await lockedH;
    pl.emit('player:answer', wrong); // depois do tempo: nunca vale
    await sleep(150);
    const rv = next(pl, 'player:state', (s) => s.phase === 'reveal');
    h.emit('host:reveal');
    const r = await rv;
    if (allowChange) {
      assert.equal(r.myAnswer, 0, 'a troca dentro do tempo deve valer');
      assert(r.reveal.hit && r.reveal.myMs >= 450, `bônus conta da última escolha (veio ${r.reveal.myMs}ms)`);
    } else {
      assert.equal(r.myAnswer, wrong, 'sem a opção, a primeira resposta é a final');
    }
    console.log(`Troca ${allowChange ? 'permitida' : 'bloqueada'}: resposta final ${r.myAnswer}, +${r.reveal.gained}`);
  }
  assert.equal(r1.reveal.fastest.name, 'Rápido');


  // ---- categorias e dificuldade ----
  const catalog = await call(conn(), 'host:catalog', null);
  assert(catalog.length > 0 && catalog.every((q) => q.categoria && q.dificuldade));
  const playQuestions = async (opts) => {
    const h = conn();
    const res = await call(h, 'host:create', opts);
    if (!res.ok) return res;
    const pl = conn();
    await call(pl, 'player:join', { code: res.code, name: 'Teste' });
    const seen = [];
    for (;;) {
      const st = next(pl, 'player:state', (s) => s.phase === 'question');
      h.emit('host:next');
      const s = await Promise.race([st, sleep(300).then(() => null)]);
      if (!s) break;
      seen.push(s.question);
      const rv = next(pl, 'player:state', (x) => x.phase === 'reveal');
      h.emit('host:reveal');
      await rv;
    }
    return { ok: true, seen };
  };
  const jesus = await playQuestions({ count: 0, categorias: ['Vida de Jesus'], dificuldades: ['facil'] });
  const expected = catalog.filter((q) => q.categoria === 'Vida de Jesus' && q.dificuldade === 'facil').length;
  assert.equal(jesus.seen.length, expected);
  assert(jesus.seen.every((q) => q.category === 'Vida de Jesus' && q.difficulty === 'facil'));
  console.log(`Filtro "Vida de Jesus" + Fácil: ${jesus.seen.length} perguntas, todas corretas`);

  const livro = catalog.find((q) => q.livro).livro;
  const book = await playQuestions({ count: 0, livro });
  assert.equal(book.seen.length, catalog.filter((q) => q.livro === livro).length);
  console.log(`Filtro por livro (${livro}): ${book.seen.length} perguntas`);

  const prog = await playQuestions({ count: 0, progressive: true });
  const order = prog.seen.map((q) => ({ facil: 0, medio: 1, dificil: 2 }[q.difficulty]));
  assert.deepEqual(order, order.slice().sort());
  console.log(`Progressivo: ${prog.seen.map((q) => q.difficulty[0].toUpperCase()).join('')}`);

  const none = await call(conn(), 'host:create', { categorias: [], dificuldades: null });
  assert.equal(none.ok, false);
  console.log('Sem categorias selecionadas → erro:', none.error);


  // ---- pontos por dificuldade ----
  for (const [dif, pts] of [['facil', 100], ['medio', 150], ['dificil', 200]]) {
    const h = conn();
    const { code: c } = await call(h, 'host:create', { count: 1, dificuldades: [dif], time: 0 });
    const h2 = conn();
    const { code: c2 } = await call(h2, 'host:create', { count: 1, dificuldades: [dif], time: 30, shuffle: false });
    // Sem cronômetro: um jogador por opção, o que acertar ganha exatamente os pontos da dificuldade.
    const players = await Promise.all([0, 1, 2, 3].map(async (i) => {
      const s = conn();
      await call(s, 'player:join', { code: c, name: `P${i}` });
      return s;
    }));
    const qs = next(players[0], 'player:state', (s) => s.phase === 'question');
    h.emit('host:next');
    const q = (await qs).question;
    const answeredAll = next(h, 'host:state', (s) => s.answered === q.options.length);
    q.options.forEach((_, i) => players[i].emit('player:answer', i));
    await answeredAll;
    const rv = Promise.all(players.slice(0, q.options.length).map((p) => next(p, 'player:state', (s) => s.phase === 'reveal')));
    h.emit('host:reveal');
    const gains = (await rv).map((r) => r.reveal.gained);
    assert.deepEqual(gains.filter(Boolean), [pts], `${dif}: esperado ${pts}`);
    // Com cronômetro de 30 s e resposta imediata: base + bônus ≈ 2x.
    const fast = await Promise.all([0, 1, 2, 3].map(async (i) => {
      const s = conn();
      await call(s, 'player:join', { code: c2, name: `F${i}` });
      return s;
    }));
    const qs2 = next(fast[0], 'player:state', (s) => s.phase === 'question');
    h2.emit('host:next');
    const q2 = (await qs2).question;
    const all2 = next(h2, 'host:state', (s) => s.answered === q2.options.length);
    q2.options.forEach((_, i) => fast[i].emit('player:answer', i));
    await all2;
    const rv2 = Promise.all(fast.slice(0, q2.options.length).map((p) => next(p, 'player:state', (s) => s.phase === 'reveal')));
    h2.emit('host:reveal');
    const win = (await rv2).find((r) => r.reveal.hit).reveal;
    assert.equal(win.base, pts);
    assert(win.bonus >= pts * 0.98 && win.bonus <= pts, `${dif}: bônus ${win.bonus}`);
    console.log(`${dif.padEnd(7)}: acerto ${gains.find(Boolean)} pts · com cronômetro e resposta imediata ${win.gained} pts`);
  }

  console.log('OK: todos os testes passaram');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
