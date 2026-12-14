// Browser check of the admin "Import from Roblox" review table (needs Playwright + Chromium). Run: node test/ui-admin.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import * as H from './rbxconv-helpers.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { importItem } = require('../robloxfetch.js');
const here = path.dirname(fileURLToPath(import.meta.url)), pub = path.join(here, '../public');

const hat = H.buildRbxm([
  { cls: 'Accessory', parent: -1, props: { Name: ['string', 'Hat'] } },
  { cls: 'Part', parent: 0, props: { Name: ['string', 'Handle'] } },
  { cls: 'SpecialMesh', parent: 1, props: { Name: ['string', 'Mesh'], MeshId: ['string', 'rbxassetid://200'], TextureId: ['string', 'rbxassetid://300'] } },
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
const item = await importItem('100', F);

const srv = http.createServer((req, res) => {
  const f = path.join(pub, req.url.split('?')[0] === '/admin' ? 'admin.html' : req.url.split('?')[0]);
  if (!f.startsWith(pub) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); res.end(fs.readFileSync(f));
}).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;

const posted = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/**', async (route) => {
  const u = new URL(route.request().url()), p = u.pathname, m = route.request().method();
  const json = (o) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
  if (p === '/api/admin/me') return json({ role: 'owner', rank: 4, perms: ['items_view', 'items_make', 'items_edit', 'items_delete', 'users', 'mod', 'give', 'promos'], assignable: [], username: 't' });
  if (p === '/api/admin/stats') return json({ types: ['Hat', 'Hair', 'Face Accessory', 'Neck', 'Shoulder', 'Front', 'Back', 'Waist', 'Gear', 'Shirt', 'Pants', 'T-Shirt'], pending: 0 });
  if (p === '/api/admin/roblox-import') { const b = JSON.parse(route.request().postData()); return b.input === '100' ? json({ item }) : json({ error: 'Roblox has no item with ID ' + b.input }); }
  if (p === '/api/admin/items' && m === 'POST') { posted.push(JSON.parse(route.request().postData())); return json({ ok: true, item: { id: 1 } }); }
  return json({ items: [], users: [], total: 0 });
});
await page.goto(base + '/admin.html#items');
await page.waitForSelector('#rb-go');
const run = async (vf) => {
  await page.fill('#rb-i', '100\n100\n999');
  await page.click('#rb-go');
  await page.waitForSelector('#rb-rev table');
  const rows = await page.locator('#rb-rev tbody tr').count();
  if (vf) await page.selectOption('select[data-rb=vf]', '1');
  await page.waitForFunction(() => { const i = document.querySelector('#rb-pv0'); return i && i.src.startsWith('data:'); }, null, { timeout: 8000 }).catch(() => {});
  const preview = await page.evaluate(() => (document.querySelector('#rb-pv0') || {}).src ? 'rendered' : 'none');
  await page.screenshot({ path: `/tmp/admin-review-${vf ? 'on' : 'off'}.png` });
  const msg = await page.textContent('#rb-m');
  await page.click('#rb-pub');
  await page.waitForFunction(() => /ok Cool Hat/.test(document.body.innerText));
  return { rows, preview, msg };
};
const a = await run(false), b = await run(true);
const txt = (p) => Buffer.from(p.assetFile.data.split(',')[1], 'base64').toString();
console.log('off:', a, '| on:', b);
console.log('posted vt (off):', /^vt 0 0$/m.test(txt(posted[0])), ' (on):', /^vt 0 1$/m.test(txt(posted[1])), ' type/name:', posted[0].type, posted[0].name, ' texture:', /^data:image\/png/.test(posted[0].texture));
console.log('page errors:', errors);
await browser.close(); srv.close();
