/* v70: group funds can be paid out to any member, members add clothes with their own price, creators pick/change prices.
 * Boots a real server on a throwaway data folder with seeded users:  node test/groups-clothes.test.js */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aquaration-')), PORT = 3900 + Math.floor(Math.random() * 90);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const mk = (id, name, extra) => Object.assign({ id, username: name, balance: 0, tickets: 0, inventory: [], wearing: [], colors: {}, createdAt: Date.now() - 864e5 * 30, role: 'user', bc: 'classic' }, extra);
const toks = { owner: 'tokOwner', member: 'tokMember', outsider: 'tokOutsider' };
const db = { users: [mk(1, 'Olive'), mk(2, 'Mia'), mk(3, 'Zed', { bc: 'none' })], items: [], copies: [], logs: [], promoCodes: [], places: [], settings: { announcement: 'x' }, nextId: 100,
  sessions: { [sha(toks.owner)]: { uid: 1, exp: Date.now() + 1e7 }, [sha(toks.member)]: { uid: 2, exp: Date.now() + 1e7 }, [sha(toks.outsider)]: { uid: 3, exp: Date.now() + 1e7 } },
  groups: [{ id: 10, name: 'Test Group', description: '', ownerId: 1, members: [1, 2], createdAt: Date.now(), shopEnabled: true, funds: 1000 }] };
fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const api = (who, m, p, body) => fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: 'tsid=' + toks[who] }, body: body ? JSON.stringify(body) : undefined }).then(async r => Object.assign(await r.json().catch(() => ({})), { _s: r.status }));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PG_DISABLED: '1',  PORT, HOST: '127.0.0.1', DATA_DIR: dir, DISCORD_REQUIRED: 'false', ADMINS: '' }), stdio: 'ignore' });
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    let r;
    /* --- payouts to anyone in the group --- */
    r = await api('member', 'GET', '/api/me'); const before = (r.user || r).balance;   // includes the daily Builders Club stipend
    r = await api('owner', 'POST', '/api/groups/10/payout', { userId: 2, amount: 300 }); assert.strictEqual(r._s, 200, JSON.stringify(r)); assert.strictEqual(r.paidTo, 'Mia');
    r = await api('member', 'GET', '/api/me'); assert.strictEqual((r.user || r).balance, before + 300, 'member got the money');
    r = await api('owner', 'POST', '/api/groups/10/payout', { userId: 3, amount: 10 }); assert.strictEqual(r._s, 404, 'outsiders cannot be paid');
    r = await api('owner', 'POST', '/api/groups/10/payout', { username: 'mia', amount: 200 }); assert.strictEqual(r._s, 200, 'pay by username');
    r = await api('owner', 'POST', '/api/groups/10/payout', { amount: 100 }); assert.strictEqual(r._s, 200, 'default = owner'); assert.strictEqual(r.paidTo, 'Olive');
    r = await api('owner', 'POST', '/api/groups/10/payout', { userId: 2, amount: 9999 }); assert.strictEqual(r._s, 400, 'cannot overdraw');
    r = await api('member', 'POST', '/api/groups/10/payout', { userId: 2, amount: 1 }); assert.strictEqual(r._s, 403, 'only the owner pays out');
    r = await api('owner', 'GET', '/api/groups/10'); assert.strictEqual(r.group.funds, 400); assert.strictEqual(r.payouts.length, 3);
    /* --- members add clothes with their own price --- */
    r = await api('member', 'POST', '/api/groups/10/shop', { name: 'Cool Shirt', type: 'Shirt', price: 25, image: PNG }); assert.strictEqual(r._s, 200, JSON.stringify(r)); const gid = r.item.id; assert.strictEqual(r.item.price, 25);
    r = await api('outsider', 'POST', '/api/groups/10/shop', { name: 'Nope', type: 'Shirt', price: 5, image: PNG }); assert.strictEqual(r._s, 403, 'non-members cannot add');
    r = await api('member', 'GET', '/api/groups/10'); assert.strictEqual(r.myItems.length, 1, 'member sees what they submitted');
    r = await api('member', 'POST', '/api/assets/' + gid + '/price', { price: 60 }); assert.strictEqual(r._s, 200); assert.strictEqual(r.item.price, 60);
    r = await api('outsider', 'POST', '/api/assets/' + gid + '/price', { price: 1 }); assert.strictEqual(r._s, 404);
    r = await api('owner', 'POST', '/api/assets/' + gid + '/price', { price: 70 }); assert.strictEqual(r._s, 200, 'group owner can change it too');
    r = await api('member', 'POST', '/api/assets/' + gid + '/price', { price: -3 }); assert.strictEqual(r._s, 400);
    /* --- creators pick the price of their own clothes --- */
    r = await api('outsider', 'POST', '/api/assets', { name: 'Free Try', type: 'Pants', price: 5, image: PNG }); assert.strictEqual(r._s, 403, 'still needs Builders Club (free)');
    r = await api('member', 'POST', '/api/assets', { name: 'My Pants', type: 'Pants', price: 40, image: PNG }); assert.strictEqual(r._s, 200, JSON.stringify(r)); const mine = r.item.id; assert.strictEqual(r.item.price, 40);
    r = await api('member', 'POST', '/api/assets', { name: 'Bad Price', type: 'Pants', price: 2000000, image: PNG }); assert.strictEqual(r._s, 400);
    r = await api('member', 'POST', '/api/assets', { name: 'Default Free', type: 'Shirt', image: PNG }); assert.strictEqual(r.item.price, 0, 'no price = free');
    r = await api('member', 'POST', '/api/assets/' + mine + '/price', { price: 55 }); assert.strictEqual(r.item.price, 55);
    r = await api('owner', 'POST', '/api/assets/' + mine + '/price', { price: 1 }); assert.strictEqual(r._s, 404, 'only the creator changes it');
    r = await api('member', 'GET', '/api/my-assets'); assert.ok(r.items.every(i => !i.groupId) && r.items.length === 2, 'group items are not listed under My assets');
    console.log('groups + clothes pricing: ok');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true });
})();
