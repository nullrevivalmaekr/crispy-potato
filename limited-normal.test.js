/* admin can turn a limited item that already has owners into a normal item.  node test/limited-normal.test.js */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aquaration-')), PORT = 3700 + Math.floor(Math.random() * 90);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const mk = (id, name, extra) => Object.assign({ id, username: name, balance: 0, tickets: 0, inventory: [], wearing: [], colors: {}, createdAt: Date.now() - 864e5 * 30, role: 'user', bc: 'none' }, extra);
const db = { users: [mk(1, 'Boss', { role: 'owner', balance: 50 }), mk(2, 'Mia', { inventory: [50] }), mk(3, 'Zed', { inventory: [50] })],
  items: [{ id: 50, name: 'Golden Crown', description: '', type: 'Hat', price: 100, image: 'x.png', status: 'approved', onSale: false, limited: 'U', stock: 10, minted: 3, rap: 400, history: [{ t: 1, price: 400, rap: 400 }], createdAt: 1, creatorName: 'Aquaration', sales: 0 }],
  copies: [{ id: 60, itemId: 50, ownerId: 2, serial: 1, price: 450, at: 1 }, { id: 61, itemId: 50, ownerId: 3, serial: 2, price: null, at: 1 }, { id: 62, itemId: 50, ownerId: 3, serial: 3, price: null, at: 1 }],
  trades: [{ id: 70, fromId: 2, toId: 3, offer: [60], request: [61], offerRobux: 0, requestRobux: 0, status: 'pending', createdAt: Date.now() }],
  logs: [], promoCodes: [], places: [], settings: { announcement: 'x' }, nextId: 200, groups: [],
  sessions: { [sha('tokBoss')]: { uid: 1, exp: Date.now() + 1e7 } } };
fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db));
const api = (m, p, body) => fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: 'tsid=tokBoss' }, body: body ? JSON.stringify(body) : undefined }).then(async r => Object.assign(await r.json().catch(() => ({})), { _s: r.status }));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PG_DISABLED: '1',  PORT, HOST: '127.0.0.1', DATA_DIR: dir, DISCORD_REQUIRED: 'false', ADMINS: '' }), stdio: 'ignore' });
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    let r = await api('POST', '/api/admin/items/50/update', { limited: '' }); assert.strictEqual(r._s, 200, JSON.stringify(r));
    r = await api('GET', '/api/items/50'); const it = r.item || r;
    assert.ok(!it.limited, 'no longer limited'); assert.ok(!(it.market), 'no market any more');
    for (const f of ['db.json']) { await new Promise(r => setTimeout(r, 1500)); }
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
    assert.strictEqual(saved.copies.length, 0, 'copies removed');
    assert.ok(saved.users.find(u => u.id === 2).inventory.includes(50) && saved.users.find(u => u.id === 3).inventory.includes(50), 'owners keep the item');
    assert.strictEqual(saved.users.find(u => u.id === 3).inventory.filter(x => x === 50).length, 1, 'no duplicates');
    assert.strictEqual(saved.trades[0].status, 'failed', 'open trade failed');
    assert.strictEqual(saved.items[0].minted, 0);
    r = await api('POST', '/api/admin/items/50/update', { limited: 'U', stock: 5 }); assert.strictEqual(r._s, 200, 'can be made limited again');
    console.log('limited -> normal tests passed');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { srv.kill(); }
})();
