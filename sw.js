// Service Worker for Instant Asset, Aircraft GLB, Scenery GLB & Draco Decoder Caching.
// Uses Stale-While-Revalidate for app scripts/HTML (so updates deploy seamlessly) and
// Cache-First for immutable .glb 3D models, Draco WASM decoders, and aviation databases.

const STATIC_CACHE = 'cayley-static-v3';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith('cayley-static-') && k !== STATIC_CACHE)
          .map((k) => caches.delete(k)),
      ),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never intercept live multiplayer WebSockets, telemetry streams, or live METAR weather
  if (
    url.pathname.endsWith('/mp') ||
    url.pathname.endsWith('/status') ||
    url.pathname.endsWith('/telemetry.stream') ||
    url.pathname.endsWith('/local-secrets.json') ||
    url.pathname.startsWith('/tiles/') ||
    url.hostname.includes('open-meteo.com') ||
    url.hostname.includes('opensky-network.org') ||
    url.hostname === 'tile.googleapis.com'
  ) {
    return;
  }

  // Immutable heavy 3D assets (.glb aircraft & baked valleys, .wasm Draco, .gz/.bin airport & navaid DBs): Cache-First!
  if (url.origin === self.location.origin && /\.(glb|wasm|bin|csv|png|jpg|woff2)$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const fresh = await fetch(req);
        if (fresh.ok) cache.put(req, fresh.clone());
        return fresh;
      }),
    );
  }
});
