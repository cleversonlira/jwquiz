// Login do cadastro de perguntas (/admin), por tela própria e cookie.
// O anfitrião (/host) não tem login: qualquer pessoa cria a sua sala (ver os limites em server.js).
//
// - Sem senha configurada (uso local), /admin só abre no próprio computador.
// - Com senha, quem acessa /admin sem o cookie vai para /login. A senha certa libera o cadastro
//   por 30 dias naquele navegador.
// - O cookie é um HMAC da senha: trocar a senha no servidor desconecta todo mundo.
// - Muitas tentativas erradas do mesmo IP bloqueiam o login por alguns minutos.
const crypto = require('crypto');

const COOKIE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const MAX_FAILS = 8;
const BLOCK_MS = 10 * 60 * 1000;

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createAuth({ adminPassword = '', behindProxy = false }) {
  const roles = {
    admin: { password: adminPassword, cookie: 'quiz_admin' },
  };
  for (const r of Object.values(roles)) {
    r.value = r.password ? crypto.createHmac('sha256', r.password).update(`quiz-${r.cookie}-v1`).digest('base64url') : '';
  }

  function clientIp(req) {
    return (behindProxy && req.headers['x-real-ip']) || req.socket.remoteAddress || '';
  }

  // Atrás de um proxy (hospedado na internet), todo acesso pareceria local: não confia no IP.
  function isLoopback(req) {
    if (behindProxy) return false;
    const ip = req.socket.remoteAddress || '';
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  }

  function hasRole(role, cookieHeader) {
    const r = roles[role];
    return !!r.value && safeEqual(parseCookies(cookieHeader)[r.cookie] || '', r.value);
  }

  // Alternativa para scripts (curl -u admin:senha). Não pede senha pelo navegador.
  function basicOk(req, role) {
    const r = roles[role];
    if (!r.password) return false;
    const [, b64 = ''] = (req.headers.authorization || '').split(' ');
    const decoded = Buffer.from(b64, 'base64').toString();
    return safeEqual(decoded.slice(decoded.indexOf(':') + 1), r.password);
  }

  function setCookie(req, res, role) {
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie(roles[role].cookie, roles[role].value, {
      httpOnly: true, sameSite: 'lax', secure, maxAge: COOKIE_MAX_AGE, path: '/',
    });
  }

  function toLogin(req, res, target) {
    if (req.path.startsWith('/api') || req.baseUrl.startsWith('/api')) {
      return res.status(401).json({ error: 'Sessão expirada. Entre de novo.' });
    }
    res.redirect(`/login?next=${encodeURIComponent(target)}`);
  }

  function requireAdmin(req, res, next) {
    if (isLoopback(req)) return next();
    if (!roles.admin.password) {
      return res.status(403).send('O cadastro de perguntas só pode ser aberto no computador que está rodando o servidor (ou defina ADMIN_PASSWORD).');
    }
    if (hasRole('admin', req.headers.cookie) || basicOk(req, 'admin')) return next();
    toLogin(req, res, '/admin');
  }

  // ---------- tentativas ----------
  const fails = new Map(); // ip -> { count, until }
  function blockedFor(ip) {
    const f = fails.get(ip);
    if (!f || !f.until) return 0;
    if (Date.now() >= f.until) { fails.delete(ip); return 0; }
    return f.until - Date.now();
  }
  function registerFail(ip) {
    const f = fails.get(ip) || { count: 0, until: 0 };
    f.count += 1;
    if (f.count >= MAX_FAILS) f.until = Date.now() + BLOCK_MS;
    fails.set(ip, f);
  }
  setInterval(() => { for (const ip of fails.keys()) blockedFor(ip); }, 60 * 1000).unref();

  // POST /login  { password }  →  { ok, next } | { ok:false, error }
  function login(req, res) {
    const ip = clientIp(req);
    const wait = blockedFor(ip);
    if (wait) {
      return res.status(429).json({ ok: false, error: `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60000)} min.` });
    }
    const password = String(req.body?.password || '');
    if (!roles.admin.password || !safeEqual(password, roles.admin.password)) {
      registerFail(ip);
      return res.status(401).json({ ok: false, error: 'Senha incorreta.' });
    }
    fails.delete(ip);
    setCookie(req, res, 'admin');
    res.json({ ok: true, next: '/admin' });
  }

  function logout(_req, res) {
    for (const r of Object.values(roles)) res.clearCookie(r.cookie, { path: '/' });
    res.redirect('/login');
  }

  // Sem senha, a tela de login não tem o que pedir.
  const loginNeeded = () => !!roles.admin.password;

  return { requireAdmin, login, logout, loginNeeded };
}

module.exports = { createAuth };
