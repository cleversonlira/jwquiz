// Teste de ponta a ponta no navegador: vários dispositivos e várias abas, simulando toques humanos.
// Uso (com o servidor rodando): npm run test:browser
// Usa o Chrome instalado (CHROME_PATH) ou o Chromium do Playwright (npx playwright install chromium).
const { chromium } = require('playwright');
const assert = require('assert');
const URL = process.env.URL || 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];

function watch(page, label) {
  page.on('pageerror', (e) => problems.push(`[${label}] erro JS: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`[${label}] console: ${m.text()}`); });
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`[${label}] HTTP ${r.status()} ${r.url()}`); });
}

// Toque "humano": encosta, segura 250 ms, solta. Se a tela for redesenhada nesse meio-tempo, o toque se perde.
async function humanTap(page, selector) {
  const el = await page.$(selector);
  if (!el) return false;
  const box = await el.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(250);
  await page.mouse.up();
  return true;
}


// O anfitrião entra pela página inicial ("Sou anfitrião"), sem login.
async function newHost(browser, ctx) {
  ctx = ctx || await browser.newContext();
  const host = await ctx.newPage();
  watch(host, 'apresentador');
  await host.goto(URL);
  await host.click('#role-host');
  await host.waitForSelector('#cats .toggle');
  // Estes cenários tocam numa alternativa por jogador: só perguntas de múltipla escolha.
  await host.$$eval('#types input', (els) => els.forEach((i) => { if (i.value !== 'multipla' && i.checked) i.click(); }));
  await host.selectOption('#count', '5');
  await host.selectOption('#time', '30');
  await host.click('#create');
  await host.waitForSelector('.room-code');
  return { ctx, host, code: (await host.textContent('.room-code')).trim() };
}

async function join(page, code, name) {
  await page.goto(`${URL}/?sala=${code}`);
  await page.waitForSelector('#join', { timeout: 3000 });
  await page.fill('#name', name);
  await page.click('#join button');
  await page.waitForFunction((n) => document.getElementById('badge').textContent.startsWith(n), name, { timeout: 3000 });
}

async function playRound(host, players, round) {
  await humanTap(host, '#next');
  await Promise.all(players.map(({ p }) => p.waitForSelector('.opt:not([disabled])', { timeout: 3000 })));
  // Toques escalonados: cada jogador encosta 120 ms depois do anterior, e cada um segura 250 ms,
  // então sempre há alguém com o dedo na tela quando a resposta de outro chega.
  await Promise.all(players.map(async ({ p }, i) => {
    await sleep(i * 120);
    await humanTap(p, `.opt[data-i="${i % 4}"]`);
  }));
  await sleep(400);
  const answered = await host.textContent('#answered');
  const lost = [];
  for (const { name, p } of players) {
    if (!(await p.textContent('#app')).includes('Resposta enviada')) lost.push(name);
  }
  console.log(`  rodada ${round}: apresentador mostra "${answered}"${lost.length ? ` — PERDERAM O TOQUE: ${lost.join(', ')}` : ' — todos registrados ✓'}`);
  assert.equal(answered, `${players.length} de ${players.length} responderam`);
  assert.equal(lost.length, 0);
  await humanTap(host, '#reveal');
  // Espera também a tela do apresentador: o próximo toque é no botão que aparece nela.
  await Promise.all([
    host.waitForSelector('#next, #end', { timeout: 3000 }),
    ...players.map(({ p }) => p.waitForSelector('.result', { timeout: 3000 })),
  ]);
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});

  // ---------- 1. Cinco dispositivos separados ----------
  console.log('1) Cinco dispositivos separados, toques simultâneos');
  {
    const { host, code } = await newHost(browser);
    const players = [];
    for (const name of ['Ana', 'Beto', 'Caio', 'Duda', 'Eva']) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
      const p = await ctx.newPage();
      watch(p, name);
      await join(p, code, name);
      players.push({ name, p });
    }
    await sleep(300);
    const chips = await host.$$eval('.chip', (els) => els.length);
    console.log(`  apresentador vê ${chips} participantes`);
    assert.equal(chips, 5);
    for (let r = 1; r <= 3; r++) await playRound(host, players, r);
    await humanTap(host, '#scoreboard');
    await host.waitForSelector('.board li');
    console.log('  placar: ' + (await host.$$eval('.board li', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '))));
  }

  // ---------- 2. Três abas do mesmo navegador ----------
  console.log('2) Três abas no MESMO navegador');
  {
    const { host, code } = await newHost(browser);
    const shared = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const players = [];
    for (const name of ['Aba1', 'Aba2', 'Aba3']) {
      const p = await shared.newPage();
      watch(p, name);
      await join(p, code, name);
      players.push({ name, p });
    }
    await sleep(300);
    const names = await host.$$eval('.chip', (els) => els.map((e) => e.textContent.replace('✕', '').trim()));
    console.log(`  apresentador vê: ${names.join(', ')}`);
    assert.deepEqual(names.sort(), ['Aba1', 'Aba2', 'Aba3']);
    // Joga até alguém pontuar (no máx. 4 rodadas), para o cenário 4 ter uma pontuação a comparar
    for (let r = 1; r <= 4; r++) {
      await playRound(host, players, r);
      const pts = await Promise.all(players.map(({ p }) => p.$eval('.score-badge b', (e) => Number(e.textContent))));
      if (Math.max(...pts) > 0) break;
    }

    // ---------- 3. Recarregar a aba no meio do jogo ----------
    console.log('3) Recarregar a aba de um jogador no meio do jogo');
    await players[1].p.reload();
    await players[1].p.waitForSelector('.result, .board, .question-text', { timeout: 3000 });
    const badge = await players[1].p.textContent('#badge');
    console.log(`  depois de recarregar: "${badge}"`);
    assert(badge.startsWith('Aba2'));
    assert.equal(await host.$$eval('#pcount', (e) => e[0].textContent), '3 participante(s)');

    // ---------- 4. Fechar a aba e entrar de novo com o mesmo nome ----------
    console.log('4) Fechar a aba e entrar de novo com o mesmo nome (outro navegador)');
    // Usa o jogador com mais pontos, para a comparação valer alguma coisa
    const scores = await Promise.all(players.map(({ p }) => p.$eval('.score-badge b', (e) => Number(e.textContent))));
    const best = scores.indexOf(Math.max(...scores));
    const bestName = players[best].name;
    const scoreBefore = String(scores[best]);
    await players[best].p.close();
    await sleep(400);
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const again = await ctx2.newPage();
    watch(again, 'Aba1-de-novo');
    await join(again, code, bestName);
    const scoreAfter = await again.$eval('.score-badge b', (e) => e.textContent);
    console.log(`  ${bestName}: pontuação antes ${scoreBefore}, depois de voltar ${scoreAfter}`);
    assert(Number(scoreBefore) > 0, 'precisa de um jogador com pontos para o teste valer');
    assert.equal(scoreAfter, scoreBefore);
    assert.equal(await host.$$eval('#pcount', (e) => e[0].textContent), '3 participante(s)');

    // Nome em uso por alguém ONLINE continua bloqueado
    const ctx3 = await browser.newContext();
    const intruso = await ctx3.newPage();
    await intruso.goto(`${URL}/?sala=${code}`);
    await intruso.waitForSelector('#join');
    await intruso.fill('#name', players.find((x, i) => i !== best).name);
    await intruso.click('#join button');
    await intruso.waitForFunction(() => document.getElementById('err').textContent.length > 0);
    console.log(`  nome de alguém online: "${await intruso.textContent('#err')}"`);

    // ---------- 5. Apresentador abre a sala em outra aba ----------
    console.log('5) Apresentador abre a sala em uma segunda aba');
    const host2 = await host.context().newPage();
    watch(host2, 'apresentador-aba2');
    await host2.goto(`${URL}/host`);
    await host2.click(`[data-resume="${code}"]`, { timeout: 3000 }); // "Minhas salas"
    await host2.waitForSelector('#next, #scoreboard', { timeout: 3000 });
    await host.waitForSelector('#takeback', { timeout: 3000 });
    console.log(`  aba antiga mostra: "${(await host.textContent('h2')).trim()}"; aba nova controla a sala ✓`);
  }

  // ---------- 6. Quem já jogou abre o QR de uma sala NOVA na mesma aba ----------
  console.log('6) Jogador que já jogou abre o link de uma sala nova na mesma aba');
  {
    const { code: c1 } = await newHost(browser);
    const { code: c2 } = await newHost(browser);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } });
    const p = await ctx.newPage();
    watch(p, 'veterano');
    await join(p, c1, 'Veterano');
    await p.goto(`${URL}/?sala=${c1}`); // mesmo QR de novo: continua na mesma sala
    await p.waitForFunction((c) => document.getElementById('badge').textContent.includes(c), c1, { timeout: 3000 });
    await join(p, c2, 'Veterano'); // QR da sala nova: precisa cair na tela de entrar da sala nova
    console.log(`  agora está em: "${await p.textContent('#badge')}" ✓`);
    assert((await p.textContent('#badge')).includes(c2));
  }

  // ---------- 7. Um anfitrião, duas salas em duas abas do mesmo navegador ----------
  console.log('7) Um anfitrião com duas salas em duas abas do mesmo navegador');
  {
    const ctx = await browser.newContext();
    const a = await newHost(browser, ctx);
    const b = await newHost(browser, ctx);
    assert.notEqual(a.code, b.code);
    for (const [h, code] of [[a.host, a.code], [b.host, b.code]]) {
      await h.reload();
      await h.waitForSelector('.room-code', { timeout: 3000 });
      assert.equal((await h.textContent('.room-code')).trim(), code, 'cada aba volta para a sua própria sala');
    }
    const t = await ctx.newPage();
    watch(t, 'apresentador-aba3');
    await t.goto(`${URL}/host`);
    await t.waitForSelector(`[data-resume="${a.code}"]`, { timeout: 3000 });
    const listed = await t.$$eval('[data-resume]', (els) => els.map((e) => e.dataset.resume));
    console.log(`  abas controlam ${a.code} e ${b.code}; "Minhas salas" na terceira aba: ${listed.join(', ')} ✓`);
    assert(listed.includes(a.code) && listed.includes(b.code));
  }

  // ---------- 8. Fechar a entrada da sala ----------
  console.log('8) Anfitrião fecha a entrada da sala');
  {
    const { host, code } = await newHost(browser);
    const p1 = await (await browser.newContext()).newPage();
    watch(p1, 'antes');
    await join(p1, code, 'Antes');
    await humanTap(host, '#lock');
    await host.waitForFunction(() => document.getElementById('lock').textContent.includes('fechada'), null, { timeout: 3000 });
    const p2 = await (await browser.newContext()).newPage();
    await p2.goto(`${URL}/?sala=${code}`);
    await p2.waitForSelector('#join');
    await p2.fill('#name', 'Depois');
    await p2.click('#join button');
    await p2.waitForFunction(() => document.getElementById('err').textContent.length > 0, null, { timeout: 3000 });
    console.log(`  novo participante com a entrada fechada: "${await p2.textContent('#err')}"`);
    await p1.reload(); // quem já estava continua na sala
    await p1.waitForFunction(() => document.getElementById('badge').textContent.startsWith('Antes'), null, { timeout: 3000 });
    await humanTap(host, '#lock');
    await host.waitForFunction(() => !document.getElementById('lock').textContent.includes('fechada'), null, { timeout: 3000 });
    await join(p2, code, 'Depois');
    console.log('  entrada reaberta: o novo participante entrou ✓');
  }

  // ---------- 9. Página inicial para quem vai jogar ----------
  console.log('9) Página inicial: "Sou jogador"');
  {
    const p = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage();
    watch(p, 'inicio');
    await p.goto(URL);
    await p.click('#role-player');
    await p.waitForSelector('#join #code');
    await p.click('#back');
    await p.waitForSelector('#role-host');
    console.log('  escolha → entrar com código → voltar ✓');
  }

  // ---------- 10. App instalável (PWA) ----------
  console.log('10) App instalável (PWA) e página "Sem conexão"');
  {
    // Contexto comum do Playwright é anônimo, e o Chrome não instala apps em aba anônima:
    // aqui usa um perfil de verdade, numa pasta temporária.
    const profile = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'quiz-pwa-'));
    const ctx = await chromium.launchPersistentContext(profile, {
      viewport: { width: 390, height: 800 },
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    });
    const p = ctx.pages()[0] || await ctx.newPage();
    watch(p, 'pwa');
    await p.goto(URL);
    await p.evaluate(() => navigator.serviceWorker.ready);
    const manifest = await (await p.request.get(`${URL}/manifest.webmanifest`)).json();
    for (const icon of manifest.icons) {
      assert.equal((await p.request.get(new globalThis.URL(icon.src, URL).href)).status(), 200, icon.src);
    }
    const cdp = await ctx.newCDPSession(p);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    assert.deepEqual(installabilityErrors, [], JSON.stringify(installabilityErrors));
    console.log(`  "${manifest.name}": ${manifest.icons.length} ícones ok, Chrome considera o app instalável ✓`);

    await p.reload();
    assert(await p.evaluate(() => !!navigator.serviceWorker.controller), 'service worker deve controlar a página');
    await ctx.setOffline(true);
    await p.goto(`${URL}/?sala=1234`).catch(() => {});
    await p.waitForSelector('text=Sem conexão', { timeout: 3000 });
    console.log('  sem internet: mostra a página "Sem conexão" ✓');
    await ctx.setOffline(false);
    await p.reload();
    await p.waitForSelector('#join', { timeout: 3000 });
    console.log('  internet de volta: o link da sala abre normalmente ✓');
    assert.equal((await p.request.get(`${URL}/privacidade`)).status(), 200);
    console.log('  página de privacidade no ar ✓');
    await ctx.close();
    require('fs').rmSync(profile, { recursive: true, force: true });
  }

  await browser.close();
  console.log(problems.length ? `\nPROBLEMAS NO NAVEGADOR:\n${problems.join('\n')}` : '\nNenhum erro de JavaScript nem resposta HTTP de erro nos navegadores.');
  console.log('OK: todos os cenários passaram');
})().catch(async (e) => {
  console.error('\nFALHOU:', e.message);
  if (problems.length) console.error(problems.join('\n'));
  process.exit(1);
});
