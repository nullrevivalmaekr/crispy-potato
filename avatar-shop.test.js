/* Avatar editor shop: buy a catalog item with Robux, wear it, see it on /api/avatars (what the game uses); no uploaded games.  node test/avatar-shop.test.js */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'null-')), PORT = 3700 + Math.floor(Math.random() * 90);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const mk = (id, name, bal) => ({ id, username: name, balance: bal, tickets: 0, inventory: [], wearing: [], colors: {}, createdAt: Date.now() - 864e5 * 30, role: 'user', bc: 'none' });
const item = (id, type, price) => ({ id, name: type + id, type, image: 'x.png', price, sales: 0, stock: 0, onSale: true, status: 'approved', limited: null, createdAt: Date.now(), creatorId: 2, creatorName: 'Cee', description: '', rejectReason: '' });
const db = { users: [mk(1, 'Buyer', 100), mk(2, 'Cee', 0)], items: [item(1, 'Shirt', 40), item(2, 'Shirt', 30), item(3, 'Hat', 500)], copies: [], logs: [], promoCodes: [], settings: {}, nextId: 100, groups: [],
  places: [{ id: 9, name: 'Old uploaded game', creator: 'x', ownerId: 2, status: 'live' }], sessions: { [sha('tok')]: { uid: 1, exp: Date.now() + 1e7 } } };
fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db));
const api = (m, p, body) => fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: 'tsid=tok' }, body: body ? JSON.stringify(body) : undefined }).then(async r => Object.assign(await r.json().catch(() => ({})), { _s: r.status }));
const wait = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PG_DISABLED: '1', PORT, HOST: '127.0.0.1', DATA_DIR: dir, DISCORD_REQUIRED: 'false', ADMINS: '' }), stdio: 'ignore' });
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { await wait(100); } }
    let r = await api('GET', '/api/places'); assert.deepStrictEqual(r.places.map(x => x.id), [0, 9], 'Baseplate plus the live uploaded game');
    assert.strictEqual((await api('POST', '/api/places/upload', { name: 'x' }))._s, 400, 'game upload needs a real .rbxl file');
    assert.ok(!/Publish to Null/.test(await (await fetch('http://127.0.0.1:' + PORT + '/studio')).text()), 'Studio is gone');
    r = await api('GET', '/api/items?type=Shirt'); assert.strictEqual(r.items.length, 11); assert.ok(r.items.every(i => !i.owned));
    r = await api('POST', '/api/items/3/buy'); assert.strictEqual(r._s, 402, 'cannot afford the hat');
    r = await api('POST', '/api/wear', { itemId: 1 }); assert.strictEqual(r._s, 404, 'cannot wear what you do not own');
    r = await api('POST', '/api/items/1/buy'); assert.strictEqual(r._s, 200, JSON.stringify(r)); assert.strictEqual(r.balance, 60);
    r = await api('POST', '/api/wear', { itemId: 1, wear: true }); assert.deepStrictEqual(r.wearing, [1]);
    r = await api('POST', '/api/items/2/buy'); assert.strictEqual(r.balance, 30);
    r = await api('POST', '/api/wear', { itemId: 2, wear: true }); assert.deepStrictEqual(r.wearing, [2], 'one shirt at a time');
    r = await api('GET', '/api/avatars?ids=1'); assert.deepStrictEqual(r.users[1].wearing.map(i => i.id), [2], 'the game loads this: the worn shirt shows in game');
    /* publish clothes from the PNG template (needs a free Builders Club membership + moderator approval), then it is shop stock */
    r = await api('POST', '/api/assets', { name: 'Cool shirt', type: 'Shirt', price: 25, image: 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, '..', 'public', 'img', 'shirt-template.png')).toString('base64') });
    assert.ok(r._s === 200 || r._s === 403, 'publishing answers (' + r._s + ' ' + (r.error || '') + ')');
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'img', 'shirt-template.png')), 'the template is downloadable');
    console.log('avatar shop + wear + no games: ok');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true });
})();
