// Cloudflare Workers + SQLite Durable Objects (WebSocket Hibernation)
// Real-time Global & Room-based Multiplayer Airspace Server for Cayley Glider & GA Flight Simulator.
import { DurableObject } from 'cloudflare:workers';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function isAllowedTileOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  const referer = request.headers.get('Referer') || '';
  const check = origin || referer;
  if (!check) {
    // Allow direct same-host checks only when Sec-Fetch-Site is same-origin
    return request.headers.get('Sec-Fetch-Site') === 'same-origin';
  }
  try {
    const u = new URL(check);
    const h = u.hostname.toLowerCase();
    return (
      h === 'seeeeeyo.github.io' ||
      h.endsWith('.workers.dev') ||
      h === 'localhost' ||
      h === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

async function handleGoogleTilesProxy(request, env, url) {
  const origin = request.headers.get('Origin') || '*';
  const cors = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };

  if (url.pathname === '/tiles/status') {
    return Response.json({ ok: true, enabled: Boolean(env.GOOGLE_MAPS_API_KEY) }, { headers: cors });
  }

  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405, headers: cors });
  }

  if (!isAllowedTileOrigin(request)) {
    return Response.json({ ok: false, error: 'Origin not permitted' }, { status: 403, headers: cors });
  }

  const apiKey = (env.GOOGLE_MAPS_API_KEY || '').trim();
  if (!apiKey) {
    return Response.json({ ok: false, error: 'Google 3D Tiles proxy not configured' }, { status: 503, headers: cors });
  }

  const upstreamPath = url.pathname.slice('/tiles'.length);
  if (!upstreamPath.startsWith('/v1/3dtiles/')) {
    return Response.json({ ok: false, error: 'Only Photorealistic 3D Tiles paths are permitted' }, { status: 403, headers: cors });
  }

  const upstream = new URL(`https://tile.googleapis.com${upstreamPath}`);
  for (const [k, v] of url.searchParams.entries()) {
    if (k.toLowerCase() === 'key') continue;
    upstream.searchParams.set(k, v);
  }
  upstream.searchParams.set('key', apiKey);

  const isRoot = upstreamPath.endsWith('/root.json');
  const upstreamRes = await fetch(upstream.toString(), {
    method: 'GET',
    cf: isRoot ? { cacheEverything: false } : { cacheEverything: true, cacheTtl: 3600 },
  });

  const headers = new Headers(cors);
  const ct = upstreamRes.headers.get('Content-Type');
  if (ct) headers.set('Content-Type', ct);
  headers.set('Cache-Control', isRoot ? 'no-store' : 'public, max-age=3600');
  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    headers,
  });
}

function cleanRoom(raw) {
  const s = String(raw || 'GLOBAL').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  return s || 'GLOBAL';
}

function cleanStr(raw, maxLen = 24, fallback = '') {
  const s = String(raw ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, maxLen);
  return s || fallback;
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export class AirspaceRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.race = null;
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS chat_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sender_id TEXT NOT NULL,
          callsign TEXT NOT NULL,
          plane TEXT NOT NULL,
          text TEXT NOT NULL,
          ts INTEGER NOT NULL
        )
      `);
      const savedRace = await this.ctx.storage.get('active_race');
      if (savedRace) this.race = savedRace;
    });
  }

  async getSummary() {
    const sockets = this.ctx.getWebSockets();
    const pilots = [];
    for (const ws of sockets) {
      const att = ws.deserializeAttachment();
      if (att && att.cs) {
        pilots.push({
          id: att.id,
          cs: att.cs,
          plane: att.plane,
          apt: att.apt,
          aptName: att.aptName,
          lat: att.s ? att.s.lat : null,
          lon: att.s ? att.s.lon : null,
          alt: att.s ? att.s.alt : null,
        });
      }
    }
    return { count: sockets.length, pilots, race: this.race };
  }

  async fetch(request) {
    const upgrade = request.headers.get('Upgrade');
    if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
      return Response.json(await this.getSummary(), { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const room = cleanRoom(url.searchParams.get('room'));
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const id = crypto.randomUUID().slice(0, 8);
    const initial = {
      id,
      room,
      cs: cleanStr(url.searchParams.get('cs'), 14, `PILOT-${id.slice(0, 3).toUpperCase()}`),
      plane: cleanStr(url.searchParams.get('plane'), 16, 'ask21'),
      apt: cleanStr(url.searchParams.get('apt'), 12, 'LSGS'),
      aptName: cleanStr(url.searchParams.get('aptName'), 28, 'Sion'),
      joinedAt: Date.now(),
      s: null,
      raceProg: null,
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(initial);

    // Gather existing peers and recent Unicom chat log
    const peers = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === server) continue;
      const att = ws.deserializeAttachment();
      if (att) peers.push(att);
    }

    const chatRows = this.ctx.storage.sql
      .exec('SELECT sender_id AS id, callsign AS cs, plane, text, ts FROM chat_log ORDER BY id DESC LIMIT 16')
      .toArray()
      .reverse();

    server.send(JSON.stringify({
      t: 'welcome',
      id,
      room,
      peers,
      chat: chatRows,
      race: this.race,
      serverTs: Date.now(),
    }));

    this._broadcastExcept(server, JSON.stringify({ t: 'join', peer: initial }));

    console.log(JSON.stringify({ event: 'pilot_join', room, id, cs: initial.cs, plane: initial.plane, online: peers.length + 1 }));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 4096) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const att = ws.deserializeAttachment();
    if (!att || !msg || typeof msg.t !== 'string') return;

    switch (msg.t) {
      case 'ping': {
        ws.send(JSON.stringify({ t: 'pong', c: msg.c, s: Date.now() }));
        return;
      }

      case 'hello': {
        att.cs = cleanStr(msg.cs, 14, att.cs);
        att.plane = cleanStr(msg.plane, 16, att.plane);
        att.apt = cleanStr(msg.apt, 12, att.apt);
        att.aptName = cleanStr(msg.aptName, 28, att.aptName);
        ws.serializeAttachment(att);
        this._broadcastExcept(ws, JSON.stringify({
          t: 'meta',
          id: att.id,
          cs: att.cs,
          plane: att.plane,
          apt: att.apt,
          aptName: att.aptName,
        }));
        return;
      }

      case 's': {
        const st = {
          lat: num(msg.lat),
          lon: num(msg.lon),
          alt: num(msg.alt),
          vn: num(msg.vn),
          ve: num(msg.ve),
          vd: num(msg.vd),
          r: num(msg.r),
          p: num(msg.p),
          h: num(msg.h),
          ias: num(msg.ias),
          vs: num(msg.vs),
          rpm: Math.round(num(msg.rpm)),
          thr: +num(msg.thr).toFixed(2),
          flp: +num(msg.flp).toFixed(2),
          brk: +num(msg.brk).toFixed(2),
          gr: +num(msg.gr, 1).toFixed(2),
          ail: +num(msg.ail).toFixed(2),
          elv: +num(msg.elv).toFixed(2),
          rud: +num(msg.rud).toFixed(2),
          gLoad: +num(msg.gLoad, 1).toFixed(2),
          gnd: msg.gnd ? 1 : 0,
          smk: msg.smk ? 1 : 0,
          firing: msg.firing ? 1 : 0,
          tugId: msg.tugId ? cleanStr(msg.tugId, 12, '') : '',
        };
        if (msg.plane) att.plane = cleanStr(msg.plane, 16, att.plane);
        if (msg.cs) att.cs = cleanStr(msg.cs, 14, att.cs);
        if (msg.apt) att.apt = cleanStr(msg.apt, 12, att.apt);
        if (msg.aptName) att.aptName = cleanStr(msg.aptName, 28, att.aptName);
        att.s = st;
        att.updatedAt = Date.now();
        ws.serializeAttachment(att);

        this._broadcastExcept(ws, JSON.stringify({
          t: 's',
          id: att.id,
          cs: att.cs,
          plane: att.plane,
          apt: att.apt,
          aptName: att.aptName,
          ...st,
        }));
        return;
      }

      case 'chat': {
        const text = cleanStr(msg.text, 180, '');
        if (!text) return;
        const ts = Date.now();
        this.ctx.storage.sql.exec(
          'INSERT INTO chat_log (sender_id, callsign, plane, text, ts) VALUES (?, ?, ?, ?, ?)',
          att.id, att.cs, att.plane, text, ts,
        );
        this.ctx.storage.sql.exec(
          'DELETE FROM chat_log WHERE id NOT IN (SELECT id FROM chat_log ORDER BY id DESC LIMIT 30)',
        );
        const pkt = JSON.stringify({ t: 'chat', id: att.id, cs: att.cs, plane: att.plane, text, ts });
        this._broadcastAll(pkt);
        return;
      }

      case 'tow': {
        const pkt = JSON.stringify({
          t: 'tow',
          action: cleanStr(msg.action, 12, 'sync'),
          gliderId: cleanStr(msg.gliderId || att.id, 12, att.id),
          gliderCs: att.cs,
          tugId: cleanStr(msg.tugId, 12, ''),
          tension: Math.round(num(msg.tension)),
          reason: cleanStr(msg.reason, 60, ''),
        });
        this._broadcastAll(pkt);
        return;
      }

      case 'race': {
        const act = cleanStr(msg.action, 12, '');
        if (act === 'start' && Array.isArray(msg.waypoints) && msg.waypoints.length >= 2) {
          const race = {
            id: crypto.randomUUID().slice(0, 6),
            hostId: att.id,
            hostCs: att.cs,
            apt: cleanStr(msg.apt, 12, att.apt),
            siteName: cleanStr(msg.siteName, 28, att.aptName),
            lat0: num(msg.lat0),
            lon0: num(msg.lon0),
            heading: num(msg.heading),
            waypoints: msg.waypoints.slice(0, 6).map((w) => ({
              name: cleanStr(w.name, 24, 'TP'),
              lat: num(w.lat),
              lon: num(w.lon),
              r: Math.max(200, Math.min(2000, num(w.r, 500))),
            })),
            goAt: Date.now() + 5000,
            standings: {},
          };
          await this.ctx.storage.put('active_race', race);
          this.race = race;
          this._broadcastAll(JSON.stringify({ t: 'race', action: 'start', race, serverTs: Date.now() }));
        } else if (act === 'progress' && this.race) {
          this.race.standings[att.id] = {
            id: att.id,
            cs: att.cs,
            plane: att.plane,
            activeIdx: Math.max(0, Math.min(10, Math.round(num(msg.activeIdx)))),
            distRemKm: +num(msg.distRemKm).toFixed(1),
            speedKmh: Math.round(num(msg.speedKmh)),
            finishedMs: msg.finishedMs ? Math.round(num(msg.finishedMs)) : 0,
            updatedAt: Date.now(),
          };
          await this.ctx.storage.put('active_race', this.race);
          this._broadcastAll(JSON.stringify({
            t: 'race',
            action: 'standings',
            raceId: this.race.id,
            standings: Object.values(this.race.standings),
          }));
        } else if (act === 'stop') {
          await this.ctx.storage.delete('active_race');
          this.race = null;
          this._broadcastAll(JSON.stringify({ t: 'race', action: 'stop', byCs: att.cs }));
        }
        return;
      }
    }
  }

  async webSocketClose(ws, code, reason) {
    const att = ws.deserializeAttachment();
    if (att) {
      this._broadcastExcept(ws, JSON.stringify({ t: 'leave', id: att.id, cs: att.cs }));
      console.log(JSON.stringify({ event: 'pilot_leave', room: att.room, id: att.id, cs: att.cs }));
    }
    try {
      if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) {
        ws.close(code, reason);
      } else {
        ws.close();
      }
    } catch {}
  }

  async webSocketError(ws) {
    const att = ws.deserializeAttachment();
    if (att) {
      this._broadcastExcept(ws, JSON.stringify({ t: 'leave', id: att.id, cs: att.cs }));
    }
    try { ws.close(); } catch {}
  }

  _broadcastExcept(sender, payload) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === sender) continue;
      try { ws.send(payload); } catch {}
    }
  }

  _broadcastAll(payload) {
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(payload); } catch {}
    }
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === '/mp' || url.pathname === '/api/room') {
      const room = cleanRoom(url.searchParams.get('room'));
      const stub = env.AIRSPACE_ROOMS.getByName(room);
      if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
        return stub.fetch(request);
      }
      const summary = await stub.getSummary();
      return Response.json({ ok: true, room, ...summary }, { headers: CORS_HEADERS });
    }

    if (url.pathname.startsWith('/tiles/')) {
      return handleGoogleTilesProxy(request, env, url);
    }

    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'cayley-glider-multiplayer', tilesProxy: Boolean(env.GOOGLE_MAPS_API_KEY), ts: Date.now() }, { headers: CORS_HEADERS });
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return Response.redirect('https://seeeeeyo.github.io/glider-simulator/' + url.search, 302);
  },
};
