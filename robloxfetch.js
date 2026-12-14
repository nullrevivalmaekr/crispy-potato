/* Aquaration: fetch a Roblox catalog item by link or ID and turn it into the fields Admin > Items already understands.
 *   importItem('https://www.roblox.com/catalog/123/Name' | '123')  ->  { name, description, type, image, assetFile?, texture?, creator, notes[] }
 * image / texture / assetFile.data are data URLs, ready to POST to /api/admin/items.
 * Clothing (Shirt / Pants / T-Shirt): the real clothing template image.   Accessories & gear: catalog picture + mesh (+ texture when it can be found).
 * Only roblox.com / rbxcdn.com hosts are ever contacted. Uses Roblox's public, unofficial web endpoints, which can change. */
'use strict';
const { lz4 } = require('./public/rbxl.js');
let rbxconvP = null;   /* the ES-module converter in ./rbxconv, loaded on first use */
const rbxconv = () => rbxconvP || (rbxconvP = import('./rbxconv/index.js'));

const TYPES = { 8: 'Hat', 41: 'Hair', 42: 'Face Accessory', 43: 'Neck', 44: 'Shoulder', 45: 'Front', 46: 'Back', 47: 'Waist', 19: 'Gear', 2: 'T-Shirt', 11: 'Shirt', 12: 'Pants' };
const CLOTHES = ['T-Shirt', 'Shirt', 'Pants'];
const MAX_BYTES = 6 * 1048576;
const UA = 'Mozilla/5.0 (compatible; Aquaration importer)';

class ImportError extends Error { constructor(msg, status) { super(msg); this.status = status || 502; } }

const hostOk = u => { try { const h = new URL(u).hostname; return /(^|\.)(roblox\.com|rbxcdn\.com)$/.test(h); } catch (e) { return false; } };

async function req(F, url, what) {
  if (!hostOk(url)) throw new ImportError('Blocked address for ' + what, 400);
  let r;
  try { r = await F(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(15000) }); }
  catch (e) { throw new ImportError('Could not reach Roblox (' + what + '): ' + (e.cause && e.cause.code || e.message) + '. Check the server has internet access.'); }
  if (r.url && !hostOk(r.url)) throw new ImportError('Roblox redirected somewhere unexpected', 400);
  return r;
}
async function getJson(F, url, what) {
  const r = await req(F, url, what);
  if (!r.ok) throw new ImportError(what + ' failed (HTTP ' + r.status + ')', r.status === 404 ? 404 : 502);
  try { return await r.json(); } catch (e) { throw new ImportError(what + ' returned something unreadable'); }
}
async function getBuf(F, url, what) {
  const r = await req(F, url, what);
  if (!r.ok) throw new ImportError(what + ' failed (HTTP ' + r.status + ')', r.status === 404 ? 404 : 502);
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > MAX_BYTES) throw new ImportError(what + ' is too large (over ' + MAX_BYTES / 1048576 + ' MB)', 413);
  return b;
}

/* the raw bytes of any asset id: v2 (JSON with a download location) first, then the old redirecting endpoint */
async function deliver(F, id) {
  try {
    const j = await getJson(F, 'https://assetdelivery.roblox.com/v2/assetId/' + id, 'asset ' + id);
    const loc = j && j.locations && j.locations[0] && j.locations[0].location;
    if (loc) return await getBuf(F, loc, 'asset ' + id);
  } catch (e) { if (e.status === 413) throw e; }
  return getBuf(F, 'https://assetdelivery.roblox.com/v1/asset/?id=' + id, 'asset ' + id);
}

function sniff(b) {
  if (b.length > 8 && b[0] === 0x89 && b.slice(1, 4).toString() === 'PNG') return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 4 && b.slice(0, 4).toString() === 'GIF8') return 'gif';
  if (b.length > 12 && b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}
const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const dataUrl = (b, mime) => 'data:' + mime + ';base64,' + b.toString('base64');
const kindOf = b => sniff(b) ? 'image' : /^version \d/.test(b.slice(0, 12).toString('latin1')) ? 'mesh' : null;

/* every asset id mentioned inside an asset file (XML or binary .rbxm), in order of appearance */
function scanIds(buf) {
  const ids = [], re = /(?:rbxassetid:\/\/|[?&]id=)(\d{3,})/gi;
  const add = s => { let m; re.lastIndex = 0; while ((m = re.exec(s))) ids.push(m[1]); };
  if (buf.length > 40 && buf.slice(0, 8).toString('latin1') === '<roblox!') {
    try {
      let pos = 32;
      while (pos + 16 <= buf.length) {
        const name = buf.toString('latin1', pos, pos + 4), clen = buf.readUInt32LE(pos + 4), ulen = buf.readUInt32LE(pos + 8); pos += 16;
        if (ulen > 64 * 1048576 || clen > 64 * 1048576) break;
        let data;
        if (clen) { data = Buffer.from(lz4(buf.subarray(pos, pos + clen), ulen)); pos += clen; } else { data = buf.subarray(pos, pos + ulen); pos += ulen; }
        if (name === 'END\0') break;
        if (name === 'PROP') add(data.toString('latin1'));
      }
    } catch (e) { /* use what was found so far */ }
  } else add(buf.toString('latin1'));
  return [...new Set(ids)];
}

const parseId = input => {
  const s = String(input == null ? '' : input).trim();
  const m = s.match(/(?:catalog|library|bundles?|asset)\/(\d+)/i) || s.match(/[?&]id=(\d+)/i) || s.match(/^#?(\d{3,})$/);
  if (!m) throw new ImportError('Paste a Roblox catalog link or an item ID (like 1234567)', 400);
  return m[1];
};

async function importItem(input, F) {
  F = F || globalThis.fetch;
  const id = parseId(input), notes = [];
  let d;
  try { d = await getJson(F, 'https://economy.roblox.com/v2/assets/' + id + '/details', 'item details'); }
  catch (e) { if (e.status === 404) throw new ImportError('Roblox has no item with ID ' + id, 404); throw e; }
  const type = TYPES[d.AssetTypeId];
  if (!type) throw new ImportError('"' + (d.Name || id) + '" is a type Aquaration cannot import yet (Roblox asset type ' + d.AssetTypeId + '). Supported: shirts, pants, t-shirts, hats, hair, face / neck / shoulder / front / back / waist accessories, gear.', 400);
  const out = { name: String(d.Name || 'Item ' + id).slice(0, 50), description: String(d.Description || '').slice(0, 300), type, creator: d.Creator && d.Creator.Name || '', robloxId: id, notes };

  if (CLOTHES.includes(type)) {                    /* the asset file is a tiny XML that points at the template image (maybe via a Decal) */
    let cur = await deliver(F, id), img = null;
    for (let hop = 0; hop < 3 && !img; hop++) {
      if (kindOf(cur) === 'image') { img = cur; break; }
      const next = scanIds(cur).filter(x => x !== id)[0]; if (!next) break;
      cur = await deliver(F, next);
    }
    if (!img) throw new ImportError('Could not find the clothing image for "' + out.name + '" (it may be off-sale or private).', 502);
    out.image = dataUrl(img, MIME[sniff(img)]);
    return out;
  }

  /* accessory / gear: picture for the catalog + mesh + texture */
  let thumb = null;
  for (let i = 0; i < 5 && !thumb; i++) {
    const t = await getJson(F, 'https://thumbnails.roblox.com/v1/assets?assetIds=' + id + '&returnPolicy=PlaceHolder&size=420x420&format=Png&isCircular=false', 'thumbnail');
    const e = t && t.data && t.data[0];
    if (e && e.state === 'Completed' && e.imageUrl) thumb = await getBuf(F, e.imageUrl, 'thumbnail');
    else await new Promise(r => setTimeout(r, 700));
  }
  if (!thumb || !sniff(thumb)) throw new ImportError('Roblox has not made a picture for this item yet - try again in a minute.', 502);
  out.image = dataUrl(thumb, MIME[sniff(thumb)]);

  /* 1) full converter: real mesh (v1-v6) + the texture that belongs to it + scale/offset, as an OBJ */
  let conv = null;
  try {
    const { convertAsset } = await rbxconv();
    conv = await convertAsset(id, url => req(F, url, 'asset'));
    if (conv.ok && conv.obj.length > 4.8 * 1048576) { notes.push('The converted mesh is too big for Aquaration (over 5 MB), so the simple importer was used instead.'); conv = null; }
    else if (!conv.ok) { notes.push('Converter: ' + conv.reason); conv = null; }
  } catch (e) { notes.push('Converter failed (' + e.message + '); the simple importer was used instead.'); conv = null; }
  if (conv) {
    out.assetFile = { name: id + '.obj', data: 'data:text/plain;base64,' + Buffer.from(conv.obj, 'utf8').toString('base64') };
    if (conv.texture) out.texture = dataUrl(Buffer.from(conv.texture.bytes), MIME[conv.texture.ext] || 'image/png');
    else if (conv.color) out.color = conv.color;
    out.converted = true;
    notes.push(...conv.notes);
    if (!out.texture) notes.push('No texture image found - the item will use a flat colour. Add a texture in Edit info if you have one.');
    return out;
  }

  /* 2) fallback: the original simple importer (raw .mesh, texture = biggest image found) */
  let mesh = null, tex = null;
  try {
    const root = await deliver(F, id);
    const ids = scanIds(root).filter(x => x !== id).slice(0, 12);
    if (kindOf(root) === 'mesh') mesh = root;
    for (const x of ids) {
      if (mesh && tex) break;
      let b; try { b = await deliver(F, x); } catch (e) { continue; }
      const k = kindOf(b);
      if (k === 'mesh' && !mesh) mesh = b;
      else if (k === 'image' && (!tex || b.length > tex.length)) tex = b;
    }
  } catch (e) { notes.push('The 3D files could not be downloaded (' + e.message + '), so only the picture was imported.'); }
  if (mesh) out.assetFile = { name: id + '.mesh', data: 'data:application/octet-stream;base64,' + mesh.toString('base64') };
  else if (!notes.length) notes.push('No downloadable mesh was found (newer Roblox meshes and layered clothing are not supported). Only the picture was imported.');
  if (tex) out.texture = dataUrl(tex, MIME[sniff(tex)]);
  else if (mesh) notes.push('No texture image found - the item will use a flat colour. Add a texture in Edit info if you have one.');
  return out;
}

/* any Roblox image asset id -> { buf, mime } (follows Decal / Texture wrapper assets to the real picture), or null */
async function fetchImage(id, F) {
  F = F || globalThis.fetch; id = String(id);
  let cur = await deliver(F, id);
  for (let hop = 0; hop < 3; hop++) {
    const k = sniff(cur); if (k) return { buf: cur, mime: MIME[k] };
    const next = scanIds(cur).filter(x => x !== id)[0]; if (!next) return null;
    cur = await deliver(F, next); id = next;
  }
  const k = sniff(cur); return k ? { buf: cur, mime: MIME[k] } : null;
}

/* host-checked fetch for the converter (roblox.com / rbxcdn.com only) */
const rawFetch = (url, F) => req(F || globalThis.fetch, url, 'asset');
module.exports = { rawFetch, fetchImage, importItem, parseId, scanIds, kindOf, TYPES, ImportError };
