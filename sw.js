/* My Attendance - offline support (service worker)
   Keeps a copy of the app and its libraries on the phone so the app opens without internet.
   Firebase data calls are never cached here; they always go to the network. */

const CACHE_NAME = 'my-attendance-cache-v1';

// Files of the app itself (same folder as this file)
const APP_FILES = ['./', './index.html', './manifest.json'];

// Libraries the app loads from the internet. We keep a copy of each.
const LIBRARY_URLS = [
  'https://cdn.tailwindcss.com',
  'https://unpkg.com/lucide@latest',
  'https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js',
  'https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js'
];

// Only these websites are ever cached. Everything else (Firebase login and database calls) is untouched.
const CACHEABLE_HOSTS = [
  'cdn.tailwindcss.com',
  'unpkg.com',
  'www.gstatic.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

async function fetchForCache(url) {
  try {
    return await fetch(url, { mode: 'cors' });
  } catch (e) {
    return await fetch(url, { mode: 'no-cors' });
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(APP_FILES.map(async (u) => {
      try {
        const res = await fetch(new Request(u, { cache: 'reload' }));
        if (res && res.ok) await cache.put(u, res);
      } catch (e) { /* ignore: will be cached on first normal visit */ }
    }));
    await Promise.all(LIBRARY_URLS.map(async (u) => {
      try {
        const res = await fetchForCache(u);
        if (res && (res.ok || res.type === 'opaque')) await cache.put(u, res);
      } catch (e) { /* ignore: will be cached on first normal visit */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n !== CACHE_NAME && n.startsWith('my-attendance-cache-')).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

async function cleanCopy(res) {
  // A copy without the "redirected" flag, so it can safely be used for page loads
  if (!res.redirected) return res.clone();
  const body = await res.clone().blob();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

async function putInCache(req, res) {
  if (!res || !(res.ok || res.type === 'opaque')) return;
  const cache = await caches.open(CACHE_NAME);
  await cache.put(req, await cleanCopy(res));
}

// Pages: use the internet when available (so updates arrive immediately), otherwise the saved copy.
async function pageStrategy(req) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(req, { signal: controller.signal });
    clearTimeout(timer);
    putInCache(req, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    const cache = await caches.open(CACHE_NAME);
    return (
      (await cache.match(req, { ignoreSearch: true })) ||
      (await cache.match('./index.html')) ||
      (await cache.match('./')) ||
      new Response('Offline. Please open the app once with internet.', { status: 503, headers: { 'Content-Type': 'text/plain' } })
    );
  }
}

// Libraries, fonts, icons: show the saved copy instantly and refresh it in the background.
async function assetStrategy(req) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(req);
  const refresh = fetch(req)
    .then((res) => { putInCache(req, res.clone()).catch(() => {}); return res; })
    .catch(() => null);
  if (cached) return cached;
  const fresh = await refresh;
  return fresh || new Response('', { status: 504 });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !CACHEABLE_HOSTS.includes(url.hostname)) return;
  if (url.pathname.endsWith('/sw.js')) return;
  if (url.pathname.endsWith('/version.json')) return; // always ask the network for the update check
  if (url.pathname.endsWith('.apk')) return; // app downloads go straight to the network, never saved by this helper

  if (req.mode === 'navigate') {
    event.respondWith(pageStrategy(req));
  } else {
    event.respondWith(assetStrategy(req));
  }
});
