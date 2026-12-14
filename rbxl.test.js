/* builds a tiny binary .rbxl by hand (uncompressed chunks) and checks scripts + textures come out */
const { parseRbxl } = require('../public/rbxl.js'); const assert = require('assert');
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const i32 = n => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const s = t => Buffer.concat([u32(Buffer.byteLength(t)), Buffer.from(t)]);
const zz = v => ((v << 1) ^ (v >> 31)) >>> 0;
const planes = vals => { const n = vals.length, b = Buffer.alloc(4 * n); vals.forEach((v, i) => { b[i] = v >>> 24; b[n + i] = (v >>> 16) & 255; b[2 * n + i] = (v >>> 8) & 255; b[3 * n + i] = v & 255; }); return b; };
const dl = refs => planes(refs.map((r, i) => zz(r - (i ? refs[i - 1] : 0))));
const f32 = x => { const b = Buffer.alloc(4); b.writeFloatLE(x); const v = b.readUInt32LE(); return ((v << 1) | (v >>> 31)) >>> 0; };
const chunk = (name, data) => Buffer.concat([Buffer.from(name.padEnd(4, '\0')), u32(0), u32(data.length), u32(0), data]);
const inst = (cid, cname, refs) => chunk('INST', Buffer.concat([i32(cid), s(cname), Buffer.from([0]), u32(refs.length), dl(refs)]));
const strProp = (cid, pn, vals) => chunk('PROP', Buffer.concat([i32(cid), s(pn), Buffer.from([1]), ...vals.map(s)]));
const parts = [
  inst(0, 'Part', [0]), inst(1, 'Script', [1]), inst(2, 'Decal', [2]),
  chunk('PROP', Buffer.concat([i32(0), s('size'), Buffer.from([0x0E]), planes([f32(10)]), planes([f32(2)]), planes([f32(10)])])),
  chunk('PROP', Buffer.concat([i32(0), s('CFrame'), Buffer.from([0x10]), Buffer.from([2]), planes([f32(5)]), planes([f32(1)]), planes([f32(7)])])),
  strProp(0, 'Name', ['Floor']), strProp(1, 'Name', ['Hello']), strProp(1, 'Source', ['print("hi")']), strProp(2, 'Texture', ['rbxassetid://123']), chunk('PROP', Buffer.concat([i32(2), s('Face'), Buffer.from([0x12]), planes([5])])),
  chunk('PRNT', Buffer.concat([Buffer.from([0]), u32(2), dl([1, 2]), dl([0, 0])])),
  chunk('END', Buffer.from('</roblox>'))
];
const file = Buffer.concat([Buffer.from('<roblox!\x89\xff\r\n\x1a\n', 'latin1'), Buffer.alloc(18), ...parts]);
const r = parseRbxl(new Uint8Array(file));
assert.strictEqual(r.boxes.length, 1, 'one box'); assert.deepStrictEqual(r.names, ['Floor']); assert.deepStrictEqual(r.boxes[0].slice(0, 6), [5, 1, 7, 10, 2, 10]);
assert.strictEqual(r.scripts.length, 1); assert.strictEqual(r.scripts[0].s, 'print("hi")'); assert.strictEqual(r.scripts[0].p, 'Floor');
assert.deepStrictEqual(r.textures, [{ b: 0, u: 'rbxassetid://123', f: 'decal', fc: 5 }]);
console.log('rbxl scripts + textures: ok');
