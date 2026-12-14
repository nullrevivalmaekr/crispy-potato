/* Free sign-up (no Discord), unique usernames, Remember me, the user named Null = Owner who hands out Mod / Admin / Owner panels.  node test/auth.test.js */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'null-')), PORT = 3600 + Math.floor(Math.random() * 90);
fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ users: [], items: [], sessions: {}, logs: [], settings: { announcement: 'x' }, promoCodes: [], places: [], nextId: 1 }));
const jar = {};   // who -> cookie
const api = async (who, m, p, body) => { const r = await fetch('http://127.0.0.1:' + PORT + p, { method: m, headers: { 'Content-Type': 'application/json', Cookie: jar[who] || '' }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc && /^tsid=/.test(sc)) { jar[who] = sc.split(';')[0]; jar[who + ':raw'] = sc; }
  return Object.assign(await r.json().catch(() => ({})), { _s: r.status }); };
const wait = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: Object.assign({}, process.env, { PG_DISABLED: '1', PORT, HOST: '127.0.0.1', DATA_DIR: dir, NODE_ENV: 'production', ADMINS: '' }), stdio: 'ignore' });
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + PORT + '/healthz'); break; } catch (e) { await wait(100); } }
    assert.strictEqual((await api('x', 'GET', '/api/auth-config')).discord, false, 'no Discord');
    /* free sign-up, nothing but a name and a password */
    let r = await api('amy', 'POST', '/api/signup', { username: 'Amy_1', password: 'password123', remember: true }); assert.strictEqual(r._s, 200, JSON.stringify(r)); assert.strictEqual(r.user.role, 'user');
    assert.ok(/Max-Age=\d+/.test(jar['amy:raw']), 'Remember me = a persistent cookie');
    r = await api('bob', 'POST', '/api/signup', { username: 'Bob_1', password: 'password123', remember: false }); assert.strictEqual(r._s, 200);
    assert.ok(!/Max-Age/.test(jar['bob:raw']), 'no Remember me = a session cookie');
    /* names already used (any capitalisation) */
    r = await api('z', 'POST', '/api/signup', { username: 'amy_1', password: 'password123' }); assert.strictEqual(r._s, 409, 'taken'); assert.ok(/already used/.test(r.error));
    r = await api('z', 'GET', '/api/username-available?name=AMY_1'); assert.strictEqual(r.ok, false);
    r = await api('z', 'GET', '/api/username-available?name=Fresh_Name'); assert.strictEqual(r.ok, true);
    const [a, b] = await Promise.all([api('z1', 'POST', '/api/signup', { username: 'Race_Name', password: 'password123' }), api('z2', 'POST', '/api/signup', { username: 'race_name', password: 'password123' })]);
    assert.deepStrictEqual([a._s, b._s].sort(), [200, 409], 'two sign-ups at once cannot both get one name');
    /* login with / without Remember me */
    r = await api('amy2', 'POST', '/api/login', { username: 'amy_1', password: 'password123', remember: true }); assert.strictEqual(r._s, 200); assert.ok(/Max-Age/.test(jar['amy2:raw']));
    r = await api('amy3', 'POST', '/api/login', { username: 'amy_1', password: 'password123' }); assert.strictEqual(r._s, 200); assert.ok(!/Max-Age/.test(jar['amy3:raw']));
    assert.strictEqual((await api('z', 'GET', '/api/username-available?name=Null')).ok, true, 'Null is free until someone claims it');
    /* a normal user has no panel; the name Null is the Owner */
    assert.strictEqual((await api('amy', 'GET', '/api/admin/me'))._s, 403);
    r = await api('null', 'POST', '/api/signup', { username: 'Null', password: 'password123' }); assert.strictEqual(r.user.role, 'owner', 'Null is the Owner');
    r = await api('null', 'GET', '/api/admin/me'); assert.strictEqual(r.role, 'owner'); assert.ok(r.assignable.map(x => x.label).join() .includes('Mod') && r.assignable.some(x => x.label === 'Admin') && r.assignable.some(x => x.label === 'Owner'));
    r = await api('x', 'POST', '/api/signup', { username: 'NULL', password: 'password123' }); assert.strictEqual(r._s, 409, 'nobody else can take the name');
    /* hand out panels by username */
    const find = async name => ((await api('null', 'GET', '/api/admin/users?q=' + name)).users || []).find(u => u.username === name);
    const amy = await find('Amy_1'), bob = await find('Bob_1');
    r = await api('null', 'POST', '/api/admin/users/' + amy.id + '/role', { role: 'admin' }); assert.strictEqual(r._s, 200); assert.strictEqual((await api('amy', 'GET', '/api/admin/me')).label, 'Mod');
    const mod = await api('amy', 'GET', '/api/admin/me'); assert.ok(!mod.perms.includes('give') && !mod.perms.includes('promos') && !mod.perms.includes('perm_ban') && !mod.perms.includes('role') && !mod.perms.includes('settings'), 'Mod has no dangerous features');
    assert.ok(mod.perms.includes('ban') && mod.perms.includes('mod'), 'Mod can moderate');
    assert.strictEqual((await api('amy', 'POST', '/api/admin/users/' + bob.id + '/role', { role: 'admin' }))._s, 403, 'a Mod cannot hand out panels');
    r = await api('null', 'POST', '/api/admin/users/' + amy.id + '/role', { role: 'executive' }); assert.strictEqual(r._s, 200);
    const adm = await api('amy', 'GET', '/api/admin/me'); assert.strictEqual(adm.label, 'Admin'); assert.ok(adm.perms.includes('perm_ban') && adm.perms.includes('role') && !adm.perms.includes('give') && !adm.perms.includes('promos'), 'Admin has most, not Robux giving');
    assert.strictEqual((await api('amy', 'POST', '/api/admin/users/' + bob.id + '/role', { role: 'owner' }))._s, 403, 'an Admin cannot make Owners');
    assert.strictEqual((await api('amy', 'POST', '/api/admin/users/' + bob.id + '/role', { role: 'admin' }))._s, 200, 'an Admin can give the Mod panel');
    r = await api('null', 'POST', '/api/admin/users/' + bob.id + '/role', { role: 'owner' }); assert.strictEqual(r._s, 200); assert.strictEqual((await api('bob', 'GET', '/api/admin/me')).label, 'Owner');
    r = await api('null', 'POST', '/api/admin/users/' + amy.id + '/role', { role: 'user' }); assert.strictEqual((await api('amy', 'GET', '/api/admin/me'))._s, 403, 'panel taken away');
    /* Memorial: one "Rip to Alex" per account / browser, count shown after */
    r = await api('amy', 'GET', '/api/memorial'); assert.strictEqual(r.count, 0); assert.strictEqual(r.clicked, false);
    r = await api('amy', 'POST', '/api/memorial'); assert.strictEqual(r.count, 1); assert.strictEqual(r.clicked, true);
    r = await api('amy', 'POST', '/api/memorial'); assert.strictEqual(r.count, 1, 'the same person counts once');
    r = await api('null', 'POST', '/api/memorial'); assert.strictEqual(r.count, 2);
    r = await api('nobody', 'POST', '/api/memorial'); assert.strictEqual(r.count, 3, 'visitors without an account count too');
    console.log('auth: ok');
  } catch (e) { console.error(e); process.exitCode = 1; }
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true });
})();
