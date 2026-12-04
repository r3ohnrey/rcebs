// ============================================================
// RCEBS Standalone PWA Service Worker — Offline-First + Cache Busting
// ============================================================

importScripts('./version.js');

const CACHE_PREFIX = 'rcebs-pwa-';
const CACHE_NAME = CACHE_PREFIX + (self.APP_VERSION || '2.3.0');

const CORE_ASSETS = [
  './',
  './index.html',
  './app.html',
  './version.js',
  './manifest.json',
  './rcebs_v1.jpg',
  './icon-192_v2.png',
  './icon-512_v2.png',
  './badge-96_v2.png',
  './johnrey_v3.png'
];

async function precacheGracefully(cache, urls) {
  await Promise.allSettled(
    urls.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (res && res.ok) {
          await cache.put(url, res);
        }
      } catch (e) {
        // Optional asset missing or offline — do not fail SW install
      }
    })
  );
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => precacheGracefully(cache, CORE_ASSETS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'CLEAR_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

// Network-first with fast timeout fallback to cache so offline/flaky mobile never hangs
function networkFirstWithTimeout(req, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };

    const timer = setTimeout(async () => {
      const cached = await caches.match(req, { ignoreSearch: true });
      if (cached) finish(cached);
    }, timeoutMs);

    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        clearTimeout(timer);
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          finish(res);
        } else {
          caches.match(req, { ignoreSearch: true }).then((c) => finish(c || res));
        }
      })
      .catch(async () => {
        clearTimeout(timer);
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return finish(cached);
        if (req.mode === 'navigate') {
          const fallback = (await caches.match('./app.html')) || (await caches.match('./index.html'));
          if (fallback) return finish(fallback);
        }
        finish(Response.error());
      });
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Live version check (?t=...) always bypasses cache
  if (url.pathname.endsWith('/version.js') && url.search) {
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;
  const isCoreFile = isSameOrigin && (req.mode === 'navigate' || /\.(html|js|json)$/i.test(url.pathname));

  if (isCoreFile) {
    event.respondWith(networkFirstWithTimeout(req, 2500));
    return;
  }

  // Cache-first with background refresh for local images/icons (rcebs_v1.jpg, icons, avatar)
  if (isSameOrigin) {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cached) => {
        const net = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return res;
          })
          .catch(() => cached);
        return cached || net;
      })
    );
  }
});
