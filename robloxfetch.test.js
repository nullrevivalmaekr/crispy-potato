'use strict';
const test = require('node:test'), assert = require('node:assert');
const { importItem, parseId, scanIds } = require('../robloxfetch.js');

const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(40, 1)]);
const MESH = Buffer.from('version 1.00\n1\n[0,0,0][0,1,0][0,0,0]\n');
function chunk(name, data) { const h = Buffer.alloc(16); h.write(name, 0, 'latin1'); h.writeUInt32LE(0, 4); h.writeUInt32LE(data.length, 8); return Buffer.concat([h, data]); }
const RBXM = Buffer.concat([Buffer.concat([Buffer.from('<roblox!\x89\xff\r\n\x1a\n'), Buffer.alloc(32 - 14)]).subarray(0, 32),
  chunk('PROP', Buffer.from('\x00\x00MeshId\x00rbxassetid://400\x00TextureID\x00http://www.roblox.com/asset/?id=500\x00', 'latin1')), chunk('END\0', Buffer.from('</roblox>'))]);

const world = {
  'economy.roblox.com/v2/assets/100/details': { Name: 'Cool Shirt', Description: 'd', AssetTypeId: 11, Creator: { Name: 'Bob' } },
  'economy.roblox.com/v2/assets/300/details': { Name: 'Top Hat', Description: '', AssetTypeId: 8, Creator: { Name: 'Al' } },
  'economy.roblox.com/v2/assets/999/details': { Name: 'A Face', AssetTypeId: 18, Creator: { Name: 'x' } },
  'assetdelivery.roblox.com/v2/assetId/100': { locations: [{ location: 'https://c0.rbxcdn.com/a100' }] },
  'c0.rbxcdn.com/a100': Buffer.from('<roblox><Content name="ShirtTemplate"><url>http://www.roblox.com/asset/?id=200</url></Content></roblox>'),
  'assetdelivery.roblox.com/v2/assetId/200': { locations: [{ location: 'https://c0.rbxcdn.com/a200' }] }, 'c0.rbxcdn.com/a200': PNG,
  'thumbnails.roblox.com/v1/assets?assetIds=300&returnPolicy=PlaceHolder&size=420x420&format=Png&isCircular=false': { data: [{ state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/t300' }] },
  'tr.rbxcdn.com/t300': PNG,
  'assetdelivery.roblox.com/v2/assetId/300': { locations: [{ location: 'https://c0.rbxcdn.com/a300' }] }, 'c0.rbxcdn.com/a300': RBXM,
  'assetdelivery.roblox.com/v2/assetId/400': { locations: [{ location: 'https://c0.rbxcdn.com/a400' }] }, 'c0.rbxcdn.com/a400': MESH,
  'assetdelivery.roblox.com/v2/assetId/500': { locations: [{ location: 'https://c0.rbxcdn.com/a500' }] }, 'c0.rbxcdn.com/a500': PNG
};
const calls = [];
const F = async url => {
  calls.push(url);
  const v = world[url.replace(/^https:\/\//, '')];
  if (v === undefined) return { ok: false, status: 404, url, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
  const buf = Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v));
  return { ok: true, status: 200, url, json: async () => JSON.parse(buf.toString()), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
};

test('parses links and ids', () => {
  assert.strictEqual(parseId('https://www.roblox.com/catalog/1234567/Some-Item'), '1234567');
  assert.strictEqual(parseId('https://www.roblox.com/library/55/x'), '55'.padStart(2, '5') && '55');
  assert.strictEqual(parseId(' 7654321 '), '7654321');
  assert.throws(() => parseId('hello'));
});
test('finds asset ids inside a binary rbxm', () => { assert.deepStrictEqual(scanIds(RBXM), ['400', '500']); });
test('shirt: follows the template to the real image', async () => {
  const r = await importItem('https://www.roblox.com/catalog/100/x', F);
  assert.strictEqual(r.type, 'Shirt'); assert.strictEqual(r.name, 'Cool Shirt'); assert.match(r.image, /^data:image\/png;base64,/); assert.ok(!r.assetFile);
});
test('hat: picture + mesh + texture', async () => {
  const r = await importItem('300', F);
  assert.strictEqual(r.type, 'Hat'); assert.match(r.image, /^data:image\/png/); assert.match(r.assetFile.data, /^data:application\/octet-stream/); assert.match(r.texture, /^data:image\/png/);
});
test('unsupported type and missing item give clear errors', async () => {
  await assert.rejects(importItem('999', F), /cannot import yet/);
  await assert.rejects(importItem('123456', F), /no item with ID/);
});
test('never contacts non-Roblox hosts', async () => {
  const bad = async url => ({ ok: true, status: 200, url: 'https://evil.example/x', json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) });
  await assert.rejects(importItem('100', bad), /unexpected|Blocked/);
  assert.ok(calls.every(u => /roblox\.com|rbxcdn\.com/.test(new URL(u).hostname)));
});
