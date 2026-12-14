// Run with: node --test test/rbxconv.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as H from './rbxconv-helpers.mjs';
const { importItem } = createRequire(import.meta.url)('../robloxfetch.js');

const hat = H.buildRbxm([
  { cls: 'Accessory', parent: -1, props: { Name: ['string', 'Hat'] } },
  { cls: 'Part', parent: 0, props: { Name: ['string', 'Handle'] } },
  { cls: 'SpecialMesh', parent: 1, props: { Name: ['string', 'Mesh'], MeshId: ['string', 'rbxassetid://200'], TextureId: ['string', 'rbxassetid://300'], Scale: ['vector3', { x: 2, y: 2, z: 2 }] } },
]);
const world = {
  'economy.roblox.com/v2/assets/100/details': { Name: 'Cool Hat', Description: 'A hat', AssetTypeId: 8, Creator: { Name: 'Al' } },
  'thumbnails.roblox.com/v1/assets?assetIds=100&returnPolicy=PlaceHolder&size=420x420&format=Png&isCircular=false': { data: [{ state: 'Completed', imageUrl: 'https://tr.rbxcdn.com/t100' }] },
  'tr.rbxcdn.com/t100': Buffer.from(H.PNG_1X1),
  'assetdelivery.roblox.com/v2/assetId/100': { locations: [{ location: 'https://c0.rbxcdn.com/a100' }] }, 'c0.rbxcdn.com/a100': Buffer.from(hat),
  'assetdelivery.roblox.com/v2/assetId/200': { locations: [{ location: 'https://c0.rbxcdn.com/a200' }] }, 'c0.rbxcdn.com/a200': Buffer.from(H.meshV2(H.QUAD_VERTS, H.QUAD_FACES)),
  'assetdelivery.roblox.com/v2/assetId/300': { locations: [{ location: 'https://c0.rbxcdn.com/a300' }] }, 'c0.rbxcdn.com/a300': Buffer.from(H.PNG_1X1),
};
const F = async (url) => {
  const v = world[url.replace(/^https:\/\//, '')];
  if (v === undefined) return { ok: false, status: 404, url, headers: new Headers(), json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
  const buf = Buffer.isBuffer(v) ? v : Buffer.from(JSON.stringify(v));
  return { ok: true, status: 200, url, headers: new Headers(), json: async () => JSON.parse(buf.toString()), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
};

test('accessory: converter gives an OBJ (scale applied, raw V), its own texture, name and description', async () => {
  const r = await importItem('100', F);
  assert.equal(r.converted, true);
  assert.equal(r.name, 'Cool Hat');
  assert.equal(r.description, 'A hat');
  assert.match(r.image, /^data:image\/png/);
  assert.equal(r.assetFile.name, '100.obj');
  const obj = Buffer.from(r.assetFile.data.split(',')[1], 'base64').toString();
  assert.match(obj, /^v 4 0 0$/m);                 // QUAD_VERTS scaled x2 by SpecialMesh.Scale
  assert.match(obj, /^vt 0 0$/m);                  // V written exactly as stored
  assert.match(r.texture, /^data:image\/png/);
});
