// Service worker do Quiz Bíblico.
// O jogo é ao vivo (Socket.IO), então não funciona sem internet. Este service worker só:
//  - permite instalar o app (o Chrome exige um service worker que responda a "fetch");
//  - mostra a página "Sem conexão" quando não há internet, em vez da tela de erro do navegador.
// Tudo o mais vem sempre da rede: depois de um deploy, todos recebem a versão nova na hora.
const CACHE = 'quiz-v1';
const OFFLINE = ['/offline.html', '/style.css', '/icons/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
  } else if (OFFLINE.includes(new URL(req.url).pathname)) {
    // Arquivos usados pela própria página "Sem conexão".
    event.respondWith(fetch(req).catch(() => caches.match(req)));
  }
});
