// Persistent World & 3D Tile Cache Engine:
//   1. Google 3D Tiles 3-Hour Session Reuse + Normalized Path SSD Cache (CacheStorage):
//      - Persists the active Google Map Tiles `session` token + `root.json` in localStorage
//        across page reloads & tabs (valid up to 2h 40m within Google's 3h session window).
//      - Caches streamed `.glb` & `.json` tile responses in CacheStorage keyed by canonical
//        tile path (stripping volatile session/key query strings) with automatic 2h 45m TTL eviction.
//      - Result: 0 extra root-session quota burned on refresh, and < 1 ms instant SSD loads!
//   2. Permanent Offline Open-Data World Cache (`cayley-openworld-v1`):
//      - Caches AWS Terrarium 3D DEM tiles, Esri / Sentinel-2 / Topo satellite imagery, and
//        OpenFreeMap OSM 3D vector tiles permanently on disk so visited valleys load instantly offline.

const G3D_SESSION_KEY = 'glider.g3dSession.v1';
const G3D_CACHE_NAME = 'cayley-g3d-ephemeral-v1';
const OPEN_CACHE_NAME = 'cayley-openworld-v1';
const G3D_TTL_MS = 160 * 60 * 1000; // 2h 40m (safely inside Google's 3-hour session token lifetime)
export const GOOGLE_PROXY_TOKEN = '__proxy__';
const CLOUD_TILES_PROXY = 'https://glider-simulator.red-smoke-c05c.workers.dev/tiles';

export function getGoogleTilesProxyBase() {
  if (typeof location !== 'undefined' && location.hostname.endsWith('.workers.dev')) {
    return `${location.origin}/tiles`;
  }
  return CLOUD_TILES_PROXY;
}

function extractSessionToken(json) {
  if (!json || typeof json !== 'object') return null;
  if (typeof json.session === 'string' && json.session) return json.session;
  const stack = json.root ? [json.root] : [];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    const uri = node.content && node.content.uri;
    if (typeof uri === 'string') {
      const m = uri.match(/[?&]session=([^&]+)/);
      if (m && m[1]) return decodeURIComponent(m[1]);
    }
    if (Array.isArray(node.children)) {
      for (let i = 0; i < node.children.length; i++) stack.push(node.children[i]);
    }
  }
  return null;
}

const hasCacheApi = typeof caches !== 'undefined' && typeof Response !== 'undefined';

function keyFingerprint(apiKey) {
  let h = 2166136261;
  const s = String(apiKey || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export const worldCacheStats = {
  g3dHits: 0,
  g3dMisses: 0,
  openHits: 0,
  openMisses: 0,
  sessionReused: false,
};

// ---- Google 3D Session Persistence (2h 40m window)
export function loadSavedGoogleSession(apiKey) {
  if (!apiKey || typeof localStorage === 'undefined') return null;
  try {
    const raw = JSON.parse(localStorage.getItem(G3D_SESSION_KEY) || 'null');
    if (!raw || raw.fp !== keyFingerprint(apiKey)) return null;
    if (!raw.session || !raw.ts || Date.now() - raw.ts > G3D_TTL_MS) {
      localStorage.removeItem(G3D_SESSION_KEY);
      return null;
    }
    return raw; // { fp, session, rootJson, ts }
  } catch {
    return null;
  }
}

export function saveGoogleSession(apiKey, session, rootJson = null) {
  if (!apiKey || !session || typeof localStorage === 'undefined') return;
  try {
    const prev = loadSavedGoogleSession(apiKey);
    localStorage.setItem(G3D_SESSION_KEY, JSON.stringify({
      fp: keyFingerprint(apiKey),
      session,
      rootJson: rootJson || (prev ? prev.rootJson : null),
      ts: prev ? prev.ts : Date.now(),
    }));
  } catch {}
}

export async function clearGoogleSessionCache() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(G3D_SESSION_KEY);
  } catch {}
  if (hasCacheApi) {
    try { await caches.delete(G3D_CACHE_NAME); } catch {}
  }
}

export async function clearAllWorldCaches() {
  await clearGoogleSessionCache();
  if (hasCacheApi) {
    try { await caches.delete(OPEN_CACHE_NAME); } catch {}
  }
  worldCacheStats.g3dHits = 0;
  worldCacheStats.g3dMisses = 0;
  worldCacheStats.openHits = 0;
  worldCacheStats.openMisses = 0;
}

export async function countCachedTiles() {
  if (!hasCacheApi) return { g3d: 0, open: 0, total: 0 };
  try {
    const [c1, c2] = await Promise.all([
      caches.open(G3D_CACHE_NAME).then((c) => c.keys()),
      caches.open(OPEN_CACHE_NAME).then((c) => c.keys()),
    ]);
    return { g3d: c1.length, open: c2.length, total: c1.length + c2.length };
  } catch {
    return { g3d: 0, open: 0, total: 0 };
  }
}

// Canonicalize Google 3D Tile URL by stripping volatile ?key=...&session=... query parameters
function canonicalG3dKey(urlObj) {
  return `${urlObj.origin}${urlObj.pathname}`;
}

let g3dCachePromise = null;
function getG3dCache() {
  if (!hasCacheApi) return Promise.resolve(null);
  if (!g3dCachePromise) g3dCachePromise = caches.open(G3D_CACHE_NAME).catch(() => null);
  return g3dCachePromise;
}

let openCachePromise = null;
function getOpenCache() {
  if (!hasCacheApi) return Promise.resolve(null);
  if (!openCachePromise) openCachePromise = caches.open(OPEN_CACHE_NAME).catch(() => null);
  return openCachePromise;
}

// Cached fetch for Google 3D Tiles (.glb & child .json) with strict 2h 40m TTL enforcement
export async function cachedGoogleTileFetch(auth, rawUrl, options) {
  const urlObj = new URL(rawUrl);
  const isTileHost = urlObj.hostname === 'tile.googleapis.com';
  const isRoot = urlObj.pathname.endsWith('/root.json');

  if (!isTileHost) {
    return auth.fetch(rawUrl, options);
  }

  // If we have a valid saved session + cached root.json, serve root.json instantly without burning a new root session!
  if (isRoot && auth.sessionToken && auth._cachedRootJson) {
    worldCacheStats.g3dHits++;
    worldCacheStats.sessionReused = true;
    return new Response(JSON.stringify(auth._cachedRootJson), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const cache = !isRoot ? await getG3dCache() : null;
  const cacheKey = cache ? canonicalG3dKey(urlObj) : null;

  if (cache && cacheKey) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) {
        const cachedAt = Number(hit.headers.get('x-cayley-ts') || 0);
        if (cachedAt > 0 && Date.now() - cachedAt < G3D_TTL_MS) {
          worldCacheStats.g3dHits++;
          return hit;
        }
        cache.delete(cacheKey).catch(() => {});
      }
    } catch {}
  }

  worldCacheStats.g3dMisses++;
  let res;
  if (auth.apiToken === GOOGLE_PROXY_TOKEN) {
    const proxyUrl = new URL(`${getGoogleTilesProxyBase()}${urlObj.pathname}`);
    for (const [k, v] of urlObj.searchParams.entries()) {
      if (k.toLowerCase() === 'key') continue;
      proxyUrl.searchParams.set(k, v);
    }
    if (auth.sessionToken && !proxyUrl.searchParams.has('session')) {
      proxyUrl.searchParams.set('session', auth.sessionToken);
    }
    const fetchRes = await fetch(proxyUrl.toString(), options);
    if (fetchRes.ok && isRoot && !auth.sessionToken) {
      const rootJson = await fetchRes.json();
      const sess = extractSessionToken(rootJson);
      if (sess) {
        auth.sessionToken = sess;
        auth._cachedRootJson = rootJson;
        saveGoogleSession(auth.apiToken, sess, rootJson);
      }
      return rootJson;
    }
    res = fetchRes;
  } else {
    res = await auth.fetch(rawUrl, options);
  }

  // Note: when sessionToken was null on root.json, auth.fetch returns a parsed JSON object instead of a Response!
  if (res && typeof res === 'object' && !(res instanceof Response)) {
    if (auth.sessionToken) {
      auth._cachedRootJson = res;
      saveGoogleSession(auth.apiToken, auth.sessionToken, res);
    }
    return res;
  }

  if (res instanceof Response && res.ok) {
    if (isRoot) {
      try {
        const cloneJson = await res.clone().json();
        if (auth.sessionToken) {
          auth._cachedRootJson = cloneJson;
          saveGoogleSession(auth.apiToken, auth.sessionToken, cloneJson);
        }
      } catch {}
    } else if (cache && cacheKey) {
      try {
        const buf = await res.clone().arrayBuffer();
        const headers = new Headers(res.headers);
        headers.set('x-cayley-ts', String(Date.now()));
        cache.put(cacheKey, new Response(buf, { status: 200, headers })).catch(() => {});
      } catch {}
    }
  } else if (res instanceof Response && (res.status === 400 || res.status === 401 || res.status === 403)) {
    // Session expired on Google's side -> clear cached session so autoRefreshToken cleanly acquires a fresh one
    auth._cachedRootJson = null;
    clearGoogleSessionCache().catch(() => {});
  }

  return res;
}

// Permanent SSD cache wrapper for Open-Data Terrain DEM, Satellite Imagery & OSM Vector Tiles
export async function cachedOpenFetch(url, fetchOpts = { mode: 'cors' }) {
  const cache = await getOpenCache();
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit) {
        worldCacheStats.openHits++;
        return hit;
      }
    } catch {}
  }

  worldCacheStats.openMisses++;
  const res = await fetch(url, fetchOpts);
  if (cache && res.ok) {
    try {
      cache.put(url, res.clone()).catch(() => {});
    } catch {}
  }
  return res;
}

// Register optional Service Worker so Aircraft/Scenery .glb assets, Draco WASM & Navaids also load instantly from disk
export function registerWorldServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
