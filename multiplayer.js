'use strict';
/* Aquaration multiplayer: a tiny dependency-free WebSocket (RFC 6455) server for the game client.
 *   ws://host/ws?place=<placeId>      (needs the normal login cookie; place 0 = the default Baseplate)
 * client -> server:  {t:'s', x,y,z,ry,a}   position / facing / animation ('idle'|'walk'|'jump')
 *                    {t:'c', m}            chat message
 *                    {t:'rs'}              the player reset / respawned (server puts them back on the spawn)
 *                    {t:'tp', x,y,z}       a game script teleported the player (rate limited)
 * server -> client:  {t:'welcome', id, place, spawn, limits, players:[...]}   {t:'join', p}   {t:'leave', id}   {t:'rb', x,y,z}  (rubber-band: movement was rejected)
 *                    {t:'s', p:[[id,x,y,z,ry,a],...]}                  {t:'c', id, name, m}   {t:'e', id, n}  (emote)
 * client -> server also: {t:'e', n:'wave'|'point'|'cheer'|'laugh'|'dance'|'dance2'|'dance3'|'salute'|'sit'} */
const crypto = require('crypto');
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const TICK_MS = 80, MAX_PER_ROOM = 40, MAX_CHAT = 120;
const EMOTES = ['wave', 'point', 'cheer', 'laugh', 'dance', 'dance2', 'dance3', 'salute', 'sit'];   // /e <name> in the web client
/* ---- anti-cheat (server side: the only place a cheater cannot edit) ----
 * The client moves itself, so the server checks every position update against what the game physics allow:
 *   - horizontal speed (WalkSpeed 16 studs/s; LIMITS.speed leaves room for lag, step-ups and scripted speed boosts)
 *   - upward speed and how far a player can climb in one second (a jump is ~6.4 studs; a fly hack climbs much more)
 *   - sustained hovering (airborne with no fall for too long)
 *   - teleports (only through the rate-limited 'tp' message) and message flooding
 * A bad update is dropped and the player is rubber-banded back to the last good spot. Strikes fade over time;
 * too many in a short time kicks the player (close code 4001). Per-game overrides: place.maxSpeed, place.maxClimb, place.anticheat = false. */
const LIMITS = { speed: 30, upSpeed: 75, climb1s: 14, hover: 5, fall: 400, strikes: 10, tpPerSec: 1.1, tpPer10s: 12, msgPerSec: 90 };

module.exports = function attach({ server, db, getUser, pubItem, isVerified, onFlag, onPlay, onMinute, playMs, minuteMs }) {
  const rooms = new Map();                 // place key -> Map(playerId -> player)
  let nextId = 1;

  const frame = str => {
    const body = Buffer.from(str, 'utf8'), n = body.length;
    const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : null;
    return head ? Buffer.concat([head, body]) : null;
  };
  const send = (p, obj) => { if (p.sock.destroyed) return; const f = frame(JSON.stringify(obj)); if (f) { try { p.sock.write(f); } catch (e) { /* closing */ } } };
  const broadcast = (room, obj, except) => room.forEach(p => { if (p !== except) send(p, obj); });
  const num = (v, lo, hi) => { v = +v; return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null; };
  const pub = p => ({ id: p.id, name: p.name, verified: !!p.verified, outfit: p.outfit, x: p.x, y: p.y, z: p.z, ry: p.ry, a: p.a });
  const outfitOf = u => ({
    colors: u.colors || {},
    worn: (u.wearing || []).map(id => db.items.find(i => i.id === id)).filter(Boolean).filter(i => i.type !== 'Gear').map(i => pubItem(i, true, true))
  });

  function drop(p, code) {
    if (p.closed) return; p.closed = true;
    if (p.playT) { clearTimeout(p.playT); p.playT = null; }
    if (p.minT) { clearInterval(p.minT); p.minT = null; }
    try { if (!p.sock.destroyed) p.sock.end(Buffer.from([0x88, 2, (code || 1000) >> 8, (code || 1000) & 255])); } catch (e) { /* ignore */ }
    setTimeout(() => { try { p.sock.destroy(); } catch (e) { /* ignore */ } }, 200);
    const room = rooms.get(p.key);
    if (room && room.get(p.id) === p) { room.delete(p.id); broadcast(room, { t: 'leave', id: p.id }); if (!room.size) rooms.delete(p.key); }
  }

  /* ---- anti-cheat helpers ---- */
  function strike(p, why, rubber) {
    const now = Date.now();
    p.strikes = Math.max(0, p.strikes - (now - p.strikeAt) / 8000) + 1; p.strikeAt = now; p.total++;   // one strike fades every 8 seconds
    if (onFlag && (p.total === 1 || p.total % 10 === 0)) { try { onFlag(p, why + ' (x' + p.total + ')'); } catch (e) { /* logging must never break the game */ } }
    if (rubber) { p.hist = []; send(p, { t: 'rb', x: p.x, y: p.y, z: p.z }); }
    if (p.strikes >= LIMITS.strikes) {
      send(p, { t: 'sys', m: 'You were removed from the game: unusual movement was detected.' });
      if (onFlag) { try { onFlag(p, 'kicked: ' + why); } catch (e) { /* ignore */ } }
      drop(p, 4001);
    }
  }
  function validMove(p, x, y, z, a, now) {            // true = accept this position update
    if (!p.ac) return true;
    const dt = Math.max(0.03, Math.min(1.5, (now - p.gt) / 1000));
    const dh = Math.hypot(x - p.x, z - p.z), dy = y - p.y, cap = p.maxSpeed;
    if (dh > cap * dt + 3) { strike(p, 'speed ' + Math.round(dh / dt) + ' studs/s', true); return false; }
    if (dy > LIMITS.upSpeed * dt + 3) { strike(p, 'rising ' + Math.round(dy / dt) + ' studs/s', true); return false; }
    if (dy < -(LIMITS.fall * dt + 5)) { strike(p, 'falling too fast', true); return false; }
    p.hist.push([now, y]); while (p.hist.length && now - p.hist[0][0] > 1000) p.hist.shift();      // climb over the last second
    let lo = y; for (const h of p.hist) if (h[1] < lo) lo = h[1];
    if (y - lo > p.maxClimb) { strike(p, 'climbing ' + Math.round(y - lo) + ' studs in 1s', true); return false; }
    if (a === 'jump') {                                // hovering: in the air for ages and not coming down
      if (!p.airSince) { p.airSince = now; p.airY = y; }
      else if (now - p.airSince > LIMITS.hover * 1000) { if (y > p.airY - 2) { strike(p, 'hovering in the air', true); p.airSince = 0; return false; } p.airSince = now; p.airY = y; }
      else if (y < p.airY - 12) { p.airSince = now; p.airY = y; }      // clearly falling: restart the timer
    } else p.airSince = 0;
    return true;
  }

  function onMessage(p, text) {
    let m; try { m = JSON.parse(text); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    const now = Date.now();
    if (now - p.floodAt > 1000) { p.floodAt = now; p.floodN = 0; }
    if (++p.floodN > LIMITS.msgPerSec) { if (p.floodN === LIMITS.msgPerSec + 1) strike(p, 'message flood', false); return; }
    if (m.t === 's') {
      if (now - p.lastState < 30) return; p.lastState = now;
      const x = num(m.x, -2000, 2000), y = num(m.y, -100, 2000), z = num(m.z, -2000, 2000), ry = num(m.ry, -1000, 1000);
      if (x === null || y === null || z === null || ry === null) return;
      const a = m.a === 'walk' || m.a === 'jump' ? m.a : 'idle';
      if (!validMove(p, x, y, z, a, now)) return;
      p.x = x; p.y = y; p.z = z; p.ry = ry; p.a = a; p.gt = now; p.dirty = true; p.act = now;
    } else if (m.t === 'act') {                         // the page says the player is really there (input in the last ~minute, tab visible): needed for the per-minute Robux
      p.act = now;
    } else if (m.t === 'rs') {                          // reset character: back to the spawn the server gave this player
      if (now - p.rsAt < 400) return; p.rsAt = now;
      const rx = num(m.x, -2000, 2000), ry2 = num(m.y, -100, 2000), rz = num(m.z, -2000, 2000);   // the client may lift itself out of a block it spawned inside: accept that if it stays near the spawn
      const near = rx !== null && ry2 !== null && rz !== null && Math.hypot(rx - p.sp.x, rz - p.sp.z) <= 80 && ry2 >= p.sp.y - 5 && ry2 <= p.sp.y + 400;
      p.x = near ? rx : p.sp.x; p.y = near ? ry2 : p.sp.y; p.z = near ? rz : p.sp.z; p.gt = now; p.hist = []; p.airSince = 0; p.dirty = true;
    } else if (m.t === 'tp') {                          // a game script moved the player (only games that have scripts may do this)
      if (!p.ac) { const x0 = num(m.x, -2000, 2000), y0 = num(m.y, -100, 2000), z0 = num(m.z, -2000, 2000); if (x0 !== null && y0 !== null && z0 !== null) { p.x = x0; p.y = y0; p.z = z0; p.gt = now; p.dirty = true; } return; }
      p.tpTimes = p.tpTimes.filter(t => now - t < 10000);
      if (!p.scripted) { strike(p, 'teleport in a game without scripts', true); return; }
      if (p.tpTimes.length >= LIMITS.tpPer10s || now - (p.tpTimes[p.tpTimes.length - 1] || 0) < 1000 / LIMITS.tpPerSec) return;   // too many: ignored (a script that moves players constantly can be exempted with place.anticheat = false)
      const x = num(m.x, -2000, 2000), y = num(m.y, -100, 2000), z = num(m.z, -2000, 2000); if (x === null || y === null || z === null) return;
      p.tpTimes.push(now); p.x = x; p.y = y; p.z = z; p.gt = now; p.hist = []; p.airSince = 0; p.dirty = true;
    } else if (m.t === 'ls') {                          // leaderboard numbers (leaderstats) from the game's scripts; shown to everyone in the room
      if (now - (p.lsAt || 0) < 400) return; p.lsAt = now;
      const v = {}; let n = 0;
      if (m.v && typeof m.v === 'object') for (const k of Object.keys(m.v)) { if (n >= 8) break; const x = m.v[k], key = String(k).replace(/[\u0000-\u001f]/g, '').slice(0, 20); if (!key) continue; if (typeof x === 'number' && isFinite(x)) v[key] = x; else if (typeof x === 'string') v[key] = x.replace(/[\u0000-\u001f]/g, ' ').slice(0, 24); else if (typeof x === 'boolean') v[key] = x; else continue; n++; }
      p.stats = v; broadcast(rooms.get(p.key), { t: 'ls', id: p.id, v });
    } else if (m.t === 'e') {                           // emote (/e wave): relayed to the room, only known names, max ~3 per second
      const n = String(m.n || '').toLowerCase();
      if (!EMOTES.includes(n) || now - (p.emoteAt || 0) < 300) return; p.emoteAt = now;
      broadcast(rooms.get(p.key), { t: 'e', id: p.id, n }, p);
    } else if (m.t === 'c') {
      p.chatTimes = p.chatTimes.filter(t => now - t < 10000);
      if (now - (p.chatTimes[p.chatTimes.length - 1] || 0) < 700 || p.chatTimes.length >= 8) return send(p, { t: 'sys', m: 'You are chatting too fast.' });
      const msg = String(m.m == null ? '' : m.m).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_CHAT);
      if (!msg) return; p.chatTimes.push(now);
      p.act = now; broadcast(rooms.get(p.key), { t: 'c', id: p.id, name: p.name, m: msg });
    }
  }

  function onData(p, chunk) {
    p.buf = Buffer.concat([p.buf, chunk]); p.alive = Date.now();
    if (p.buf.length > 20000) return drop(p, 1009);
    for (;;) {
      if (p.buf.length < 2) return;
      const op = p.buf[0] & 15, masked = !!(p.buf[1] & 128); let len = p.buf[1] & 127, off = 2;
      if (len === 126) { if (p.buf.length < 4) return; len = p.buf.readUInt16BE(2); off = 4; } else if (len === 127) return drop(p, 1009);
      if (!masked) return drop(p, 1002);
      if (len > 4096) return drop(p, 1009);
      if (p.buf.length < off + 4 + len) return;
      const mask = p.buf.slice(off, off + 4), data = Buffer.alloc(len);
      for (let i = 0; i < len; i++) data[i] = p.buf[off + 4 + i] ^ mask[i & 3];
      p.buf = p.buf.slice(off + 4 + len);
      if (op === 8) return drop(p, 1000);
      if (op === 9) { try { p.sock.write(Buffer.concat([Buffer.from([0x8a, len]), data])); } catch (e) { /* ignore */ } }
      else if (op === 1) onMessage(p, data.toString('utf8'));
      else if (op !== 10) return drop(p, 1003);          // fragmented / binary frames are not used
    }
  }

  server.on('upgrade', (req, socket) => {
    const deny = (code, text) => { try { socket.write('HTTP/1.1 ' + code + ' ' + text + '\r\nConnection: close\r\n\r\n'); } catch (e) { /* ignore */ } socket.destroy(); };
    let url; try { url = new URL(req.url, 'http://x'); } catch (e) { return socket.destroy(); }
    if (url.pathname !== '/ws') return socket.destroy();
    const origin = req.headers.origin;
    if (origin) { let oh = ''; try { oh = new URL(origin).host; } catch (e) { /* bad origin */ } if (oh !== req.headers.host) return deny(403, 'Forbidden'); }
    const u = getUser(req); if (!u) return deny(401, 'Unauthorized');
    if (db.settings && db.settings.siteClosed && u.role !== 'owner') return deny(503, 'Closed');
    const key = req.headers['sec-websocket-key']; if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') return deny(400, 'Bad Request');
    const pid = String(url.searchParams.get('place') || '0'), place = pid === '0' ? null : (db.places || []).find(x => String(x.id) === pid);
    if (pid !== '0' && !place) return deny(404, 'Not Found');
    if (place && place.status && place.status !== 'live' && place.ownerId !== u.id && !['owner', 'executive', 'admin', 'mod'].includes(u.role)) return deny(404, 'Not Found');   /* anything not approved (pending, rejected, ...): only the uploader and staff, even if you know the id */
    if (rooms.get(pid) && rooms.get(pid).size >= MAX_PER_ROOM && ![...rooms.get(pid).values()].some(o => o.uid === u.id)) return deny(503, 'Server Full');

    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
      crypto.createHash('sha1').update(key + GUID).digest('base64') + '\r\n\r\n');
    socket.setNoDelay(true); socket.setTimeout(0);

    rooms.forEach(r => r.forEach(o => { if (o.uid === u.id) drop(o, 4000); }));   // one game at a time per account: joining any game kicks the old session, in this game or any other
    const room = rooms.get(pid) || new Map();
    rooms.set(pid, room);                                              // (drop() deletes an emptied room from the map - always re-register it, or the new player lands in an orphaned room nobody else can see)
    const sx = (Math.random() - 0.5) * 16, sz = (Math.random() - 0.5) * 16;
    const sp = place && place.spawn ? { x: place.spawn.x + sx / 8, y: place.spawn.y, z: place.spawn.z + sz / 8 } : { x: sx, y: 3, z: sz };
    const p = { id: nextId++, uid: u.id, name: u.username, verified: !!(isVerified && isVerified(u)), key: pid, sock: socket, buf: Buffer.alloc(0), outfit: outfitOf(u),
      x: sp.x, y: sp.y, z: sp.z, ry: 0, a: 'idle', dirty: true, lastState: 0, chatTimes: [], alive: Date.now(), closed: false,
      sp, ac: !(place && place.anticheat === false) && !(db.settings && db.settings.anticheat === false), scripted: !!(place && place.scriptCount),
      maxSpeed: (place && +place.maxSpeed > 0 ? +place.maxSpeed : LIMITS.speed), maxClimb: (place && +place.maxClimb > 0 ? +place.maxClimb : LIMITS.climb1s),
      gt: Date.now(), hist: [], airSince: 0, airY: 0, strikes: 0, strikeAt: Date.now(), total: 0, floodAt: 0, floodN: 0, rsAt: 0, tpTimes: [] };
    room.set(p.id, p);
    /* somebody else's uploaded game: once the player has stayed a while, the creator is paid Tix (the server decides how much / how often) */
    if (onPlay && place && place.ownerId && place.ownerId !== u.id) p.playT = setTimeout(() => { p.playT = null; if (!p.closed) { try { onPlay(place, u); } catch (e) { /* never break the game over a reward */ } } }, playMs || 60000);
    /* every minute spent in a game pays the player Robux (the server decides how much; only while the page reports real activity) */
    p.act = Date.now();
    if (onMinute) p.minT = setInterval(() => {
      if (p.closed || Date.now() - p.act > (minuteMs || 60000) * 1.7) return;
      try { const r = onMinute(place, u); if (r) send(p, { t: 'robux', n: r.n, balance: r.balance }); } catch (e) { /* never break the game over a reward */ }
    }, minuteMs || 60000);
    send(p, { t: 'welcome', id: p.id, me: pub(p), place: place ? { id: place.id, name: place.name } : { id: 0, name: 'Baseplate' },
      spawn: sp, limits: { speed: p.maxSpeed, anticheat: p.ac }, players: [...room.values()].filter(o => o !== p).map(pub) });
    broadcast(room, { t: 'join', p: pub(p) }, p);
    socket.on('data', c => onData(p, c));
    socket.on('close', () => drop(p)); socket.on('error', () => drop(p)); socket.on('end', () => drop(p));   // a peer that just closes its end (no close frame) must not linger as a ghost player
  });

  setInterval(() => {                                       // movement snapshots + dead-connection sweep
    const now = Date.now();
    rooms.forEach(room => {
      const moved = [];
      room.forEach(p => { if (now - p.alive > 70000) return drop(p, 1001); if (p.dirty) { p.dirty = false; moved.push(p); } });
      if (!moved.length) return;
      const list = moved.map(p => [p.id, +p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +p.ry.toFixed(3), p.a]);
      room.forEach(p => { const mine = list.filter(r => r[0] !== p.id); if (mine.length) send(p, { t: 's', p: mine }); });
    });
  }, TICK_MS);
  setInterval(() => rooms.forEach(room => room.forEach(p => { try { p.sock.write(Buffer.from([0x89, 0])); } catch (e) { /* ignore */ } })), 25000);

  return { count: placeId => (rooms.get(String(placeId)) || { size: 0 }).size };
};
