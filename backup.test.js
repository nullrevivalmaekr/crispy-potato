/* Admin > Backup: export everything as a zip, change data, import the zip, everything comes back.  node test/backup.test.js */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const BACKUP = require('../backup');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aquaration-bk-')), PORT = 3600 + Math.floor(Math.random() * 90);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const mk = (id, name, role) => ({ id, username: name, usernameLower: name.toLowerCase(), balance: 100 * id, tickets: 0, inventory: [], wearing: [], colors: {}, following: [], createdAt: Date.now() - 864e5 * 30, role: role || 'user' });
const toks = { owner: 'tokOwner', user: 'tokUser' };
const db = { users: [mk(1, 'Boss', 'owner'), mk(2, 'Mia')], items: [], copies: [], logs: [], promoCodes: [], places: [], settings: { announcement: 'original' }, nextId: 100, groups: [],
  sessions: { [sha(toks.owner)]: { uid: 1, exp: Date.now() + 1e7 }, [sha(toks.user)]: { uid: 2, exp: Date.now() + 1e7 } } };
fs.mkdirSync(path.join(dir, 'uploads')); fs.mkdirSync(path.join(dir, 'assets'));
const up = 'a'.repeat(32) + '.png', upBytes = Buffer.from([137, 80, 78, 71, 1, 2, 3, 4, 5]);
fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db)); fs.writeFileSync(path.join(dir, 'uploads', up), upBytes); fs.writeFileSync(path.join(dir, 'assets', 'place-1.mesh-2.obj'), 'v 0 0 0\n');
const U = 'http://127.0.0.1:' + PORT;
const json = (who, m, p, body) => fetch(U + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: 'tsid=' + toks[who] }, body: body ? JSON.stringify(body) : undefined }).then(async r => Object.assign(await r.json().catch(() => ({})), { _s: r.status }));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PG_DISABLED: '1',  PORT, HOST: '127.0.0.1', DATA_DIR: dir, DISCORD_REQUIRED: 'false', ADMINS: '' }), stdio: 'ignore' });
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(U + '/healthz'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
    /* zip module round trip */
    const z = BACKUP.makeZip([{ name: 'a.txt', data: Buffer.from('hello '.repeat(500)) }, { name: 'b/c.bin', data: Buffer.from([1, 2, 3]) }]);
    const back = BACKUP.readZip(z); assert.strictEqual(back.length, 2); assert.strictEqual(back[0].data.toString(), 'hello '.repeat(500)); assert.deepStrictEqual([...back[1].data], [1, 2, 3]);
    assert.throws(() => BACKUP.readZip(Buffer.from('not a zip at all, really not')), /zip/);
    /* only the Owner may export / import */
    let r = await fetch(U + '/api/admin/export', { headers: { Cookie: 'tsid=' + toks.user } }); assert.strictEqual(r.status, 403, 'normal user blocked');
    r = await fetch(U + '/api/admin/export'); assert.strictEqual(r.status, 401, 'logged out blocked');
    /* export */
    r = await fetch(U + '/api/admin/export', { headers: { Cookie: 'tsid=' + toks.owner } }); assert.strictEqual(r.status, 200); assert.ok(/zip/.test(r.headers.get('content-type'))); assert.ok(/attachment/.test(r.headers.get('content-disposition')));
    const zipBuf = Buffer.from(await r.arrayBuffer()), names = BACKUP.readZip(zipBuf).map(x => x.name);
    assert.ok(names.includes('db.json') && names.includes('manifest.json') && names.includes('uploads/' + up) && names.includes('assets/place-1.mesh-2.obj'), names.join());
    /* change things, then import the backup */
    r = await json('owner', 'POST', '/api/admin/announcement', { text: 'changed', announcement: 'changed' });
    fs.writeFileSync(path.join(dir, 'uploads', up), Buffer.from('overwritten')); fs.writeFileSync(path.join(dir, 'uploads', 'b'.repeat(32) + '.png'), 'extra');
    const imp = (who, buf, ct) => fetch(U + '/api/admin/import', { method: 'POST', headers: { 'Content-Type': ct || 'application/zip', Cookie: 'tsid=' + toks[who] }, body: buf }).then(async x => Object.assign(await x.json().catch(() => ({})), { _s: x.status }));
    r = await imp('user', zipBuf); assert.strictEqual(r._s, 403, 'normal user cannot import');
    r = await imp('owner', Buffer.from('this is not a zip file, nope nope')); assert.strictEqual(r._s, 400, 'garbage rejected');
    r = await imp('owner', BACKUP.makeZip([{ name: 'hello.txt', data: Buffer.from('x') }])); assert.strictEqual(r._s, 400, 'zip without db.json rejected');
    r = await imp('owner', BACKUP.makeZip([{ name: 'db.json', data: Buffer.from(JSON.stringify({ users: [{ id: 1, username: 'x', role: 'user' }] })) }])); assert.strictEqual(r._s, 400, 'backup without an Owner rejected');
    r = await imp('owner', zipBuf, 'text/plain'); assert.strictEqual(r._s, 415);
    r = await imp('owner', BACKUP.makeZip(BACKUP.readZip(zipBuf).concat([{ name: '../evil.txt', data: Buffer.from('x') }, { name: 'uploads/../../evil2.txt', data: Buffer.from('x') }])));
    assert.strictEqual(r._s, 200, JSON.stringify(r)); assert.strictEqual(r.skipped, 2, 'path-traversal entries skipped'); assert.ok(!fs.existsSync(path.join(dir, '..', 'evil.txt')) && !fs.existsSync(path.join(dir, '..', 'evil2.txt')));
    r = await imp('owner', zipBuf); assert.strictEqual(r._s, 200, JSON.stringify(r)); assert.ok(r.users >= 2); assert.strictEqual(r.stayLoggedIn, true);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'uploads', up)).compare(upBytes), 0, 'uploaded file restored');
    r = await json('owner', 'GET', '/api/stats'); assert.strictEqual(r.announcement, 'original', 'database restored');
    r = await json('owner', 'GET', '/api/admin/me'); assert.strictEqual(r._s, 200, 'importing owner is still logged in');
    assert.ok(fs.readdirSync(dir).some(f => /^db\.backup-before-import-/.test(f)), 'safety copy written');
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8')).users.length >= 2, 'written to disk');
    console.log('backup tests passed');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { srv.kill(); }
})();
