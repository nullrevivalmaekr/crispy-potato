/* Robux for playing (R$ 10 per minute), buying items with Tix, and the leaderboard.  node test/tix-minute.test.js */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), http = require('http'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'null-')), PORT = 3800 + Math.floor(Math.random() * 90);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const mk = (id, name, tix, bal) => ({ id, username: name, balance: bal, tickets: tix, inventory: [], wearing: [], colors: {}, createdAt: Date.now() - 864e5 * 30, role: 'user', bc: 'none' });
const toks = { a: 'tokA', b: 'tokB', c: 'tokC' }, uid = { a: 1, b: 2, c: 3 };
const item = (id, price, extra) => Object.assign({ id, name: 'Item' + id, type: 'Hat', image: 'x.png', price, sales: 0, stock: 0, onSale: true, status: 'approved', limited: null, createdAt: Date.now(), creatorId: 3, creatorName: 'Cee', description: '', rejectReason: '' }, extra);
const db = { users: [mk(1, 'Aaa', 0, 5), mk(2, 'Bbb', 1000, 50), mk(3, 'Cee', 7, 9000)], items: [item(1, 50), item(2, 0), item(3, 100, { limited: 'U', stock: 5 }), item(4, 20, { onSale: false })],
  copies: [], logs: [], promoCodes: [], settings: {}, nextId: 100, groups: [], places: [],
  sessions: Object.fromEntries(Object.keys(toks).map(k => [sha(toks[k]), { uid: uid[k], exp: Date.now() + 1e7 }])) };
fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db));
const api = (who, m, p, body) => fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: 'tsid=' + toks[who] }, body: body ? JSON.stringify(body) : undefined }).then(async r => Object.assign(await r.json().catch(() => ({})), { _s: r.status }));
/* a websocket into the Baseplate (place 0) that sends the page's "I am here" heartbeat; resolves with the messages it got */
const play = (who, ms, active) => new Promise((ok, no) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: '/ws?place=0', headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'), Origin: 'http://127.0.0.1:' + PORT, Cookie: 'tsid=' + toks[who] } });
  const got = [];
  req.on('upgrade', (res, sock) => {
    sock.on('error', () => {}); sock.on('data', d => { const t = d.toString('utf8'); const m = t.match(/\{"t":"robux"[^}]*\}/); if (m) got.push(JSON.parse(m[0])); });
    const frame = o => { const b = Buffer.from(JSON.stringify(o)), mask = crypto.randomBytes(4), f = Buffer.alloc(6 + b.length); f[0] = 0x81; f[1] = 0x80 | b.length; mask.copy(f, 2); for (let i = 0; i < b.length; i++) f[6 + i] = b[i] ^ mask[i % 4]; return f; };
    const hb = active ? setInterval(() => { try { sock.write(frame({ t: 'act' })); } catch (e) { /* closed */ } }, 100) : null;
    setTimeout(() => { if (hb) clearInterval(hb); sock.destroy(); ok(got); }, ms);
  });
  req.on('response', r => no(new Error('ws refused ' + r.statusCode))); req.on('error', no); req.end();
});
const wait = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PG_DISABLED: '1', PORT, HOST: '127.0.0.1', DATA_DIR: dir, DISCORD_REQUIRED: 'false', ADMINS: '', MINUTE_MS: '400' }), stdio: 'ignore' });
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { await wait(100); } }
    const tix = async w => (await api(w, 'GET', '/api/me')).user.tickets, bal = async w => (await api(w, 'GET', '/api/me')).user.balance;
    let r = await api('a', 'GET', '/api/tix'); assert.strictEqual(r.perMinute, 10);
    /* --- R$ 10 per minute played (a "minute" is 400 ms in this test) --- */
    let got = await play('a', 1000, true);
    assert.strictEqual(got.length, 2, 'two full minutes -> two payouts, got ' + JSON.stringify(got)); assert.strictEqual(got[0].n, 10); assert.strictEqual(got[0].balance, 15); assert.strictEqual(got[1].balance, 25);
    assert.strictEqual(await bal('a'), 25, 'the player was paid R$ 10 per minute (5 + 10 + 10)'); assert.strictEqual(await tix('a'), 0, 'no Tix any more');
    got = await play('b', 1500, false); assert.ok(got.length <= 1, 'an idle page (no heartbeat) stops earning after the first minute, got ' + got.length); assert.ok((await bal('b')) <= 60);
    /* two tabs at once must not double the pay: the second connection kicks the first, and payouts are at most one per minute per account */
    await Promise.all([play('c', 1000, true).catch(() => []), play('c', 1000, true).catch(() => [])]); await wait(200);
    assert.ok((await bal('c')) <= 9000 + 20, 'two tabs cannot earn double, got ' + (await bal('c')));
    /* --- the catalog shows a Tix price (Robux price + 10 Tix) for normal items only --- */
    r = await api('a', 'GET', '/api/items'); const byId = Object.fromEntries(r.items.map(i => [i.id, i]));
    assert.strictEqual(byId[1].tixPrice, 60); assert.strictEqual(byId[2].tixPrice, null, 'free items have no Tix price'); assert.strictEqual(byId[3].tixPrice, null, 'limiteds are Robux only');
    /* --- buying with Tix --- */
    r = await api('a', 'POST', '/api/items/1/buy-tix'); assert.strictEqual(r._s, 402, 'not enough Tix (' + JSON.stringify(r) + ')');
    const before = await tix('b'), b0 = await bal('b'), c0 = await bal('c'); r = await api('b', 'POST', '/api/items/1/buy-tix'); assert.strictEqual(r._s, 200, JSON.stringify(r)); assert.strictEqual(r.tickets, before - 60); assert.strictEqual(r.balance, b0, 'Robux are untouched');
    assert.ok(r.item.owned); r = await api('b', 'GET', '/api/inventory'); assert.ok(r.items.some(i => i.id === 1));
    r = await api('b', 'POST', '/api/items/1/buy-tix'); assert.strictEqual(r._s, 409, 'already owned');
    r = await api('b', 'POST', '/api/items/3/buy-tix'); assert.strictEqual(r._s, 409, 'limited items cannot be bought with Tix');
    r = await api('b', 'POST', '/api/items/2/buy-tix'); assert.strictEqual(r._s, 409, 'free items have no Tix price');
    r = await api('b', 'POST', '/api/items/4/buy-tix'); assert.strictEqual(r._s, 404, 'not on sale');
    assert.strictEqual(await bal('c'), c0, 'the creator gets no Robux from a Tix sale');
    r = await api('b', 'GET', '/api/transactions?type=purchases&period=year'); assert.ok(r.entries.some(e => /60 Tix/.test(e.description)), 'shows in My Transactions');
    /* --- leaderboards --- */
    r = await api('b', 'GET', '/api/leaderboard'); assert.strictEqual(r._s, 200);
    assert.deepStrictEqual(r.robux.filter(x => x.username !== 'test1').map(x => x.username), ['Cee', 'Bbb', 'Aaa']); assert.ok(r.robux[0].value >= 9000);
    assert.strictEqual(r.tix[0].username, 'Bbb'); assert.strictEqual(r.tix[0].rank, 1); assert.ok(r.tix.every((x, i, a) => !i || a[i - 1].value >= x.value), 'sorted high -> low');
    assert.ok(!('passHash' in r.tix[0]) && !('email' in r.tix[0]), 'only public fields');
    console.log('tix per minute + buy with tix + leaderboard: ok');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true });
})();
