// Guarda só a "casca" do aplicativo. As conversas nunca ficam salvas no aparelho.
const CASCA = 'conversas-1';
const ARQUIVOS = ['/conversas/', '/conversas/conversas.js', '/assets/logo_dark.png', '/assets/mark.svg'];

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CASCA).then((c) => c.addAll(ARQUIVOS))); });
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const nome of await caches.keys()) if (nome.startsWith('conversas-') && nome !== CASCA) await caches.delete(nome);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !ARQUIVOS.includes(url.pathname) || url.search) return;
  e.respondWith((async () => {
    const guardado = await caches.open(CASCA);
    try {
      const nova = await fetch(e.request);
      if (nova.ok) await guardado.put(url.pathname, nova.clone());
      return nova;
    } catch (falha) {
      const antiga = await guardado.match(url.pathname);
      if (antiga) return antiga;
      throw falha;
    }
  })());
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* aviso sem conteúdo */ }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Conversas', {
    body: d.texto || 'Alguém precisa de você.', tag: d.id || 'conversas', renotify: true, icon: '/conversas/icone-192.png', badge: '/conversas/selo-96.png', data: { id: d.id || '' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data?.id || '';
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window' });
    const janela = abertas.find((j) => new URL(j.url).pathname.startsWith('/conversas/'));
    if (!janela) return self.clients.openWindow(`/conversas/#${id}`);
    await janela.focus();
    janela.postMessage({ abrir: id });
  })());
});
