/* Robux -> Tix conversion (uploaded games were removed, so there is no creator pay any more).  node test/tix.test.js */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), http = require('http'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aquaration-')), PORT = 3900 + Math.floor(Math.random() * 90);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const mk = (id, name) => ({ id, username: name, balance: 100, tickets: 0, inventory: [], wearing: [], colors: {}, createdAt: Date.now() - 864e5 * 30, role: 'user', bc: 'none' });
const toks = { owner: 'tokO', fan: 'tokF', fan2: 'tokG' }, uid = { owner: 1, fan: 2, fan2: 3 };
const db = { users: [mk(1, 'Olive'), mk(2, 'Fan'), mk(3, 'Fan2')], items: [], copies: [], logs: [], promoCodes: [], settings: { announcement: 'x' }, nextId: 100, groups: [],
  places: [{ id: 50, name: 'Obby', creator: 'Olive', ownerId: 1, status: 'live', createdAt: Date.now() },
    { id: 51, name: 'Waiting', creator: 'Olive', ownerId: 1, status: 'pending', createdAt: Date.now() }, { id: 52, name: 'Nope', creator: 'Olive', ownerId: 1, status: 'rejected', createdAt: Date.now() }],
  sessions: Object.fromEntries(Object.keys(toks).map(k => [sha(toks[k]), { uid: uid[k], exp: Date.now() + 1e7 }])) };
fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db));
const api = (who, m, p, body) => fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: 'tsid=' + toks[who] }, body: body ? JSON.stringify(body) : undefined }).then(async r => Object.assign(await r.json().catch(() => ({})), { _s: r.status }));
const play = (who, ms, pid) => new Promise((ok, no) => {                    // open a real websocket into place 50, stay `ms`, leave
  const req = http.request({ host: '127.0.0.1', port: PORT, path: '/ws?place=' + (pid || 50), headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'), Cookie: 'tsid=' + toks[who] } });
  req.on('upgrade', (res, sock) => { sock.on('error', () => {}); sock.on('data', () => {}); setTimeout(() => { sock.destroy(); ok(); }, ms); });
  req.on('response', r => no(new Error('ws refused ' + r.statusCode))); req.on('error', no); req.end();
});
const wait = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PG_DISABLED: '1',  PORT, HOST: '127.0.0.1', DATA_DIR: dir, DISCORD_REQUIRED: 'false', ADMINS: '', PLAY_MS: '300' }), stdio: 'ignore' });
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { await wait(100); } }
    let r = await api('fan', 'GET', '/api/tix'); assert.strictEqual(r.perRobux, 10); assert.strictEqual(r.perMinuteRobux, 10);
    /* --- convert --- */
    r = await api('fan', 'POST', '/api/convert-tix', { amount: 30 }); assert.strictEqual(r._s, 200, JSON.stringify(r)); assert.strictEqual(r.tickets, 300); assert.strictEqual(r.balance, 70);
    r = await api('fan', 'POST', '/api/convert-tix', { amount: 9999 }); assert.strictEqual(r._s, 402, 'not enough Robux');
    r = await api('fan', 'POST', '/api/convert-tix', { amount: 0 }); assert.strictEqual(r._s, 400);
    r = await api('fan', 'POST', '/api/convert-tix', { amount: -5 }); assert.strictEqual(r._s, 400);
    console.log('tix conversion: ok');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true });
})();
