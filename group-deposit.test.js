/* group deposits: the owner moves Robux from their own balance into the group's funds.  node test/group-deposit.test.js */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aquaration-')), PORT = 3800 + Math.floor(Math.random() * 90);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const mk = (id, name, extra) => Object.assign({ id, username: name, balance: 0, tickets: 0, inventory: [], wearing: [], colors: {}, createdAt: Date.now() - 864e5 * 30, role: 'user', bc: 'none' }, extra);
const toks = { owner: 'tokOwner', member: 'tokMember' };
const db = { users: [mk(1, 'Olive', { balance: 500 }), mk(2, 'Mia', { balance: 500 })], items: [], copies: [], logs: [], promoCodes: [], places: [], settings: { announcement: 'x' }, nextId: 100,
  sessions: { [sha(toks.owner)]: { uid: 1, exp: Date.now() + 1e7 }, [sha(toks.member)]: { uid: 2, exp: Date.now() + 1e7 } },
  groups: [{ id: 10, name: 'Test Group', description: '', ownerId: 1, members: [1, 2], createdAt: Date.now(), funds: 0 }] };
fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db));
const api = (who, m, p, body) => fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: 'tsid=' + toks[who] }, body: body ? JSON.stringify(body) : undefined }).then(async r => Object.assign(await r.json().catch(() => ({})), { _s: r.status }));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PG_DISABLED: '1',  PORT, HOST: '127.0.0.1', DATA_DIR: dir, DISCORD_REQUIRED: 'false', ADMINS: '' }), stdio: 'ignore' });
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    let r = await api('owner', 'GET', '/api/me'); const before = (r.user || r).balance;
    r = await api('owner', 'POST', '/api/groups/10/deposit', { amount: 200 }); assert.strictEqual(r._s, 200, JSON.stringify(r)); assert.strictEqual(r.balance, before - 200); assert.strictEqual(r.group.funds, 200);
    r = await api('owner', 'POST', '/api/groups/10/deposit', { amount: 0 }); assert.strictEqual(r._s, 400, 'zero rejected');
    r = await api('owner', 'POST', '/api/groups/10/deposit', { amount: -5 }); assert.strictEqual(r._s, 400, 'negative rejected');
    r = await api('owner', 'POST', '/api/groups/10/deposit', { amount: 'abc' }); assert.strictEqual(r._s, 400, 'NaN rejected');
    r = await api('owner', 'POST', '/api/groups/10/deposit', { amount: before + 1 }); assert.strictEqual(r._s, 402, 'cannot deposit more than you have');
    r = await api('member', 'POST', '/api/groups/10/deposit', { amount: 10 }); assert.strictEqual(r._s, 403, 'only the owner deposits');
    r = await api('owner', 'GET', '/api/groups/10'); assert.strictEqual(r.group.funds, 200); assert.strictEqual(r.deposits.length, 1); assert.strictEqual(r.deposits[0].amount, 200);
    r = await api('owner', 'POST', '/api/groups/10/payout', { userId: 2, amount: 50 }); assert.strictEqual(r._s, 200, 'deposited funds can be paid out');
    r = await api('owner', 'GET', '/api/transactions?type=purchases&period=day'); assert.ok((r.entries || []).some(e => e.amount === -200 && /Group Deposit/.test(e.description)), 'deposit shows in transactions');
    console.log('group deposit tests passed');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { srv.kill(); }
})();
