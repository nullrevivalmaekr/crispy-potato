/* paid username change: R$ 500, validation, uniqueness, items you made get the new name.  node test/username-change.test.js */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aquaration-')), PORT = 3500 + Math.floor(Math.random() * 90);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const mk = (id, name, extra) => Object.assign({ id, username: name, usernameLower: name.toLowerCase(), balance: 0, tickets: 0, inventory: [], wearing: [], colors: {}, following: [], createdAt: Date.now() - 864e5 * 30, role: 'user', bc: 'none' }, extra);
const toks = { rich: 'tokRich', poor: 'tokPoor' };
const db = { users: [mk(1, 'Olive', { balance: 1200 }), mk(2, 'Mia', { balance: 499 }), mk(3, 'Taken')],
  items: [{ id: 50, name: 'Shirt', description: '', type: 'Shirt', price: 5, image: 'x.png', status: 'approved', onSale: true, creatorId: 1, creatorName: 'Olive', createdAt: 1, sales: 0 }],
  copies: [], logs: [], promoCodes: [], places: [], settings: { announcement: 'x' }, nextId: 100, groups: [],
  sessions: { [sha(toks.rich)]: { uid: 1, exp: Date.now() + 1e7 }, [sha(toks.poor)]: { uid: 2, exp: Date.now() + 1e7 } } };
fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db));
const api = (who, m, p, body) => fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: 'tsid=' + toks[who] }, body: body ? JSON.stringify(body) : undefined }).then(async r => Object.assign(await r.json().catch(() => ({})), { _s: r.status }));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PG_DISABLED: '1',  PORT, HOST: '127.0.0.1', DATA_DIR: dir, DISCORD_REQUIRED: 'false', ADMINS: '' }), stdio: 'ignore' });
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    let r = await api('rich', 'GET', '/api/me'); const before = r.user.balance; assert.strictEqual(r.usernameCost, 500);
    r = await api('rich', 'POST', '/api/me/username', { username: 'ab' }); assert.strictEqual(r._s, 400, 'too short');
    r = await api('rich', 'POST', '/api/me/username', { username: 'bad name!' }); assert.strictEqual(r._s, 400, 'bad characters');
    r = await api('rich', 'POST', '/api/me/username', { username: 'taken' }); assert.strictEqual(r._s, 409, 'already used (case-insensitive)');
    r = await api('rich', 'POST', '/api/me/username', { username: 'Admin' }); assert.strictEqual(r._s, 400, 'reserved');
    r = await api('rich', 'POST', '/api/me/username', { username: 'Olive' }); assert.strictEqual(r._s, 400, 'same name');
    r = await api('poor', 'POST', '/api/me/username', { username: 'MiaNew' }); assert.strictEqual(r._s, 402, 'needs R$ 500');
    r = await api('rich', 'GET', '/api/me'); assert.strictEqual(r.user.balance, before, 'failed attempts cost nothing');
    r = await api('rich', 'POST', '/api/me/username', { username: 'OliveNew' }); assert.strictEqual(r._s, 200, JSON.stringify(r)); assert.strictEqual(r.user.username, 'OliveNew'); assert.strictEqual(r.balance, before - 500);
    r = await api('rich', 'GET', '/api/me'); assert.strictEqual(r.user.username, 'OliveNew'); assert.strictEqual(r.user.balance, before - 500);
    r = await api('rich', 'GET', '/api/items/50'); const it = r.item || r; assert.ok(JSON.stringify(it).includes('OliveNew'), 'item shows new creator name');
    r = await api('poor', 'POST', '/api/me/username', { username: 'oliveNEW' }); assert.strictEqual(r._s, 409, 'new name is taken now');
    r = await api('rich', 'GET', '/api/transactions?type=purchases&period=day'); assert.ok((r.entries || []).some(e => e.amount === -500 && /Username Change/.test(e.description)), 'shows in transactions');
    console.log('username change tests passed');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { srv.kill(); }
})();
