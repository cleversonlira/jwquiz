// Testa os limites contra abuso (anfitrião sem login). Sobe o próprio servidor, numa porta separada,
// com limites baixos e "atrás de proxy" (PUBLIC_URL), para simular IPs diferentes pelo X-Real-IP.
// Uso: npm run test:limits
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert');
const { io } = require('socket.io-client');

const PORT = 3197;
const URL = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = (s, ev, data) => new Promise((r) => s.emit(ev, data, r));
const sockets = [];
const conn = (ip) => {
  const s = io(URL, { forceNew: true, transports: ['websocket'], extraHeaders: { 'x-real-ip': ip } });
  sockets.push(s);
  return s;
};

const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
  env: {
    ...process.env,
    PORT: String(PORT),
    PUBLIC_URL: 'https://quiz.teste',
    ADMIN_PASSWORD: 'segredo',
    QUIET: '1',
    ROOMS_PER_IP: '2',
    MAX_ROOMS: '4',
    MAX_PLAYERS: '2',
    EMPTY_ROOM_TTL_MS: '1500',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { await fetch(URL); return; } catch { await sleep(100); }
  }
  throw new Error('servidor não subiu');
}

(async () => {
  await waitForServer();

  // ---- sem login para o anfitrião; /admin continua protegido ----
  assert.equal((await fetch(`${URL}/host`)).status, 200, '/host abre sem login');
  const admin = await fetch(`${URL}/admin`, { redirect: 'manual' });
  assert.equal(admin.status, 302);
  assert(admin.headers.get('location').startsWith('/login'));
  console.log('/host abre sem login; /admin pede senha ✓');

  // ---- salas por IP ----
  const a = conn('10.0.0.1');
  const r1 = await call(a, 'host:create', { count: 2 });
  const r2 = await call(conn('10.0.0.1'), 'host:create', { count: 2 });
  const r3 = await call(conn('10.0.0.1'), 'host:create', { count: 2 });
  assert(r1.ok && r2.ok);
  assert.equal(r3.ok, false);
  console.log(`3ª sala do mesmo IP: "${r3.error}" ✓`);

  // ---- salas no servidor ----
  const b = conn('10.0.0.2');
  const r4 = await call(b, 'host:create', { count: 2 });
  const r5 = await call(conn('10.0.0.2'), 'host:create', { count: 2 });
  const r6 = await call(conn('10.0.0.3'), 'host:create', { count: 2 });
  assert(r4.ok && r5.ok);
  assert.equal(r6.ok, false);
  console.log(`5ª sala no servidor (limite 4): "${r6.error}" ✓`);

  // ---- participantes por sala e filtro de nomes ----
  assert((await call(conn('10.1.0.1'), 'player:join', { code: r1.code, name: 'Ana' })).ok);
  const bad = await call(conn('10.1.0.2'), 'player:join', { code: r1.code, name: 'P0rr4' });
  assert.equal(bad.ok, false);
  console.log(`nome ofensivo: "${bad.error}" ✓`);
  assert((await call(conn('10.1.0.2'), 'player:join', { code: r1.code, name: 'Beto' })).ok);
  const full = await call(conn('10.1.0.3'), 'player:join', { code: r1.code, name: 'Caio' });
  assert.equal(full.ok, false);
  console.log(`3º participante (limite 2): "${full.error}" ✓`);

  // ---- entrada fechada: ninguém novo entra, quem já estava volta pelo nome ----
  const dani = conn('10.1.0.4');
  assert((await call(dani, 'player:join', { code: r4.code, name: 'Dani' })).ok);
  dani.disconnect();
  await sleep(100);
  b.emit('host:lock', true);
  await sleep(100);
  const locked = await call(conn('10.1.0.5'), 'player:join', { code: r4.code, name: 'Edu' });
  assert.equal(locked.ok, false);
  console.log(`entrada fechada: "${locked.error}" ✓`);
  assert((await call(conn('10.1.0.4'), 'player:join', { code: r4.code, name: 'Dani' })).ok, 'quem já estava volta');
  console.log('quem já estava volta com a entrada fechada ✓');

  // ---- "Minhas salas": só responde sobre salas cujo token confere ----
  const checked = await call(conn('10.2.0.1'), 'host:check', [
    { code: r1.code, hostToken: r1.hostToken },
    { code: r2.code, hostToken: 'token-errado' },
    { code: '0000', hostToken: 'x' },
  ]);
  assert.deepEqual(checked.map((r) => r.code), [r1.code]);
  assert.equal(checked[0].players, 2);
  console.log('host:check ignora token errado e sala inexistente ✓');

  // ---- sala vazia é apagada; sala com participantes fica ----
  await sleep(3500);
  const still = await call(conn('10.2.0.1'), 'host:check', [r1, r2, r4, r5].map(({ code, hostToken }) => ({ code, hostToken })));
  assert.deepEqual(still.map((r) => r.code).sort(), [r1.code, r4.code].sort());
  console.log('salas vazias apagadas, salas com participantes mantidas ✓');
  assert((await call(conn('10.0.0.3'), 'host:create', { count: 2 })).ok, 'com vagas liberadas, outro IP cria sala');
  console.log('vaga liberada: novo anfitrião consegue criar sala ✓');

  console.log('OK: limites funcionando');
})()
  .catch((e) => { console.error('FALHOU:', e); process.exitCode = 1; })
  .finally(() => { sockets.forEach((s) => s.close()); server.kill(); });
