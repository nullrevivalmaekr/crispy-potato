'use strict';
/* Sets (or changes) the password for the OWNER panel. Run on the machine that hosts Aquaration:
 *     node set-owner-password.js
 * The password is stored only as a salted scrypt hash in data/owner.json. Nobody can read it back, not even from the website. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data');
const si = process.stdin;
/* typed characters show up as * so you can see it is working */
function ask(q) {
  return new Promise(resolve => {
    process.stdout.write(q);
    let s = '';
    if (si.isTTY) si.setRawMode(true);
    si.resume(); si.setEncoding('utf8');
    const done = () => { si.removeListener('data', on); if (si.isTTY) si.setRawMode(false); si.pause(); process.stdout.write('\n'); resolve(s); };
    const on = chunk => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n' || c === '\u0004') return done();
        if (c === '\u0003') { process.stdout.write('\n'); process.exit(1); }
        if (c === '\u007f' || c === '\b') { if (s.length) { s = s.slice(0, -1); process.stdout.write('\b \b'); } }
        else if (c >= ' ') { s += c; process.stdout.write('*'); }
      }
    };
    si.on('data', on);
  });
}
(async () => {
  console.log('\n  Aquaration OWNER panel password\n  (you will see * as you type)\n');
  const a = await ask('  New password (10+ characters): ');
  if (a.length < 10) { console.log('\n  Too short. Nothing changed.'); process.exit(1); }
  const b = await ask('  Type it again: ');
  if (a !== b) { console.log('\n  They do not match. Nothing changed.'); process.exit(1); }
  const salt = crypto.randomBytes(16), h = crypto.scryptSync(a, salt, 64);
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'owner.json'), JSON.stringify({ hash: salt.toString('hex') + ':' + h.toString('hex'), at: Date.now() }));
  console.log('\n  Done. Owner panel: http://localhost:3000/owner  (no restart needed)\n');
  process.exit(0);
})();
