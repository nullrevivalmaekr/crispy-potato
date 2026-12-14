/* spins up the multiplayer server with a fake db and talks raw WebSocket to it: legit movement passes, hacks get rubber-banded and kicked */
const http = require('http'), net = require('net'), crypto = require('crypto'), assert = require('assert');
const flags = [];
const db = { places: [], items: [], settings: {} };
const server = http.createServer((q, r) => r.end('x'));
require('../multiplayer.js')({ server, db, getUser: () => ({ id: 1, username: 'tester', role: 'user' }), pubItem: x => x, isVerified: () => false, onFlag: (p, w) => flags.push(w) });
const frame = obj => { const b = Buffer.from(JSON.stringify(obj)), mask = crypto.randomBytes(4), head = b.length < 126 ? Buffer.from([0x81, 0x80 | b.length]) : Buffer.from([0x81, 0x80 | 126, b.length >> 8, b.length & 255]); const d = Buffer.from(b); for (let i = 0; i < d.length; i++) d[i] ^= mask[i & 3]; return Buffer.concat([head, mask, d]); };
function client(port) {
  return new Promise(res => {
    const s = net.connect(port, '127.0.0.1'), inbox = []; let buf = Buffer.alloc(0), up = false, closeCode = null;
    s.write('GET /ws?place=0 HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + crypto.randomBytes(16).toString('base64') + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
    s.on('data', c => {
      buf = Buffer.concat([buf, c]);
      if (!up) { const i = buf.indexOf('\r\n\r\n'); if (i < 0) return; buf = buf.slice(i + 4); up = true; res(api); }
      for (;;) {
        if (buf.length < 2) return; const op = buf[0] & 15; let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        if (buf.length < off + len) return; const body = buf.slice(off, off + len); buf = buf.slice(off + len);
        if (op === 8) closeCode = body.readUInt16BE(0); else if (op === 1) inbox.push(JSON.parse(body.toString()));
      }
    });
    const api = { send: o => s.write(frame(o)), inbox, get closeCode() { return closeCode; }, close: () => s.destroy() };
  });
}
const wait = ms => new Promise(r => setTimeout(r, ms));
server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port, c = await client(port); await wait(150);
  const w = c.inbox.find(m => m.t === 'welcome'); assert(w && w.limits && w.limits.speed > 16, 'welcome has limits');
  let { x, y, z } = w.spawn;
  // legit walking at 16 studs/s for a second
  for (let i = 0; i < 10; i++) { x += 1.6; c.send({ t: 's', x, y, z, ry: 0, a: 'walk' }); await wait(100); }
  assert(!c.inbox.some(m => m.t === 'rb'), 'normal walking is never rejected');
  // speed hack: 200 studs in one step
  c.send({ t: 's', x: x + 200, y, z, ry: 0, a: 'walk' }); await wait(100);
  const rb = c.inbox.find(m => m.t === 'rb'); assert(rb && Math.abs(rb.x - x) < 0.01, 'speed hack rubber-banded to last good spot');
  // fly hack: climb 40 studs over 2 seconds in small steps
  let yy = y; for (let i = 0; i < 20; i++) { yy += 2; c.send({ t: 's', x, y: yy, z, ry: 0, a: 'walk' }); await wait(100); }
  assert(c.inbox.filter(m => m.t === 'rb').length >= 2, 'fly hack rejected');
  // teleport in a game without scripts is a strike, not a move
  c.send({ t: 'tp', x: 500, y: 5, z: 500 }); await wait(100);
  // keep cheating until kicked
  for (let i = 0; i < 15 && c.closeCode === null; i++) { c.send({ t: 's', x: x + 900, y, z, ry: 0, a: 'walk' }); await wait(60); }
  await wait(200); assert.strictEqual(c.closeCode, 4001, 'persistent cheater is kicked with 4001');
  assert(flags.length >= 1, 'staff log got a flag: ' + flags.join(' | '));
  console.log('anti-cheat: ok (' + flags.length + ' log lines)'); c.close(); server.close(); process.exit(0);
});
