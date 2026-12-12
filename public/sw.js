/* Medida Diaria - service worker
   Guarda el shell de la app para que abra sin conexion y se actualice sola
   cuando hay una version nueva. La API vive en otro dominio: no se toca. */

const VERSION = '2026-12-12.3';
const CACHE = 'medida-diaria-' + VERSION;
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  // skipWaiting() sin await: esperarlo dentro de waitUntil bloquea la activacion.
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(SHELL.map((url) => cache.add(url).catch(() => {})));

      // Ademas del shell, guardamos los assets con hash que referencia el HTML
      // de esta version, asi la app abre sin conexion desde la primera visita.
      try {
        const res = await fetch('/index.html', { cache: 'reload' });
        if (res && res.ok) {
          const html = await res.clone().text();
          await cache.put('/index.html', res);
          const urls = new Set();
          for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
            const url = new URL(match[1], self.location.origin);
            if (url.origin === self.location.origin && /\.(js|css|png|svg|webp|woff2?)$/.test(url.pathname)) {
              urls.add(url.pathname);
            }
          }
          await Promise.all([...urls].map((url) => cache.add(url).catch(() => {})));
        }
      } catch (err) {
        // sin red en la instalacion: queda el shell basico
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('medida-diaria-') && key !== CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

/* Notificaciones push: el aviso llega aunque la app este cerrada.
   El payload es JSON: { title, body, url, tag }. */
self.addEventListener('push', (event) => {
  let datos = {};
  try {
    datos = event.data ? event.data.json() : {};
  } catch (err) {
    datos = { body: event.data ? event.data.text() : '' };
  }

  const titulo = datos.title || 'Medida Diaria';
  const opciones = {
    body: datos.body || 'Tenes una novedad en Medida Diaria.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: datos.tag || 'medida-diaria',
    data: { url: datos.url || '/' },
  };

  event.waitUntil(self.registration.showNotification(titulo, opciones));
});

/* Al tocar la notificacion, abre la app (o enfoca la ventana que ya esta abierta). */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destino = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    (async () => {
      const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const ventana of ventanas) {
        if (new URL(ventana.url).origin === self.location.origin) {
          await ventana.focus();
          return;
        }
      }
      await self.clients.openWindow(destino);
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Navegacion: red primero, para tomar siempre la ultima version publicada;
  // si no hay conexion, el HTML guardado.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(request);
          if (fresh && fresh.ok) {
            const cache = await caches.open(CACHE);
            cache.put('/index.html', fresh.clone());
          }
          return fresh;
        } catch (err) {
          const cache = await caches.open(CACHE);
          return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
        }
      })()
    );
    return;
  }

  // Resto de los archivos: cache primero, y se refresca en segundo plano.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => null);
      return cached || (await network) || Response.error();
    })()
  );
});
