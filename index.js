// Aquaration Roblox converter (ES module, loaded from robloxfetch.js with import()).
// Fetches an accessory / gear asset through the supplied fetch function, reads the real Roblox model + mesh
// (mesh v1-v6, binary .rbxm and XML), pairs every mesh with ITS texture, applies SpecialMesh scale/offset and
// returns a ready-to-store OBJ. UVs are written exactly as Roblox stores them (no V flip) - the admin panel's
// "V flip" menu flips them per item when you publish.
import { createResolver } from './resolver.js';
import { createClient } from './roblox-api.js';
import { meshesToObj } from './obj.js';

const hex = (c) => '#' + [c.r, c.g, c.b].map((x) => ('0' + Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16)).slice(-2)).join('');

/**
 * @param {string} id        Roblox asset id
 * @param {(url:string)=>Promise<Response>} fetchImpl   must already enforce roblox.com / rbxcdn.com only
 * @returns {Promise<{ok:boolean, reason?:string, obj?:string, texture?:{bytes:Uint8Array, ext:string}, color?:string|null, notes:string[], meshVersion?:string}>}
 */
export async function convertAsset(id, fetchImpl) {
  const client = createClient({ fetchImpl, maxRetries: 2 });
  const job = await createResolver(client).resolve(String(id), {});
  const part = job.parts[0];
  const notes = [];
  const geo = (part?.meshes || []).filter((m) => m.parsed);
  if (!geo.length) {
    const first = (part?.meshes || [])[0];
    return { ok: false, reason: (first && first.parseError) || 'No mesh found in this asset.', notes };
  }
  const assemble = geo.length > 1 && geo.some((m) => m.cframe);
  const obj = meshesToObj(
    geo.map((m) => ({ name: m.name, mesh: m.parsed, comp: m })),
    { applyScale: true, applyCFrame: assemble, comment: `Roblox asset ${id}` }
  );
  /* the texture of the mesh with the most triangles wins (its UVs are the ones that matter most); one texture can only fit one UV layout */
  const bySize = [...geo].sort((a, b) => (b.parsed.indices?.length || 0) - (a.parsed.indices?.length || 0));
  const texs = bySize.map((m) => m.textures.find((t) => t.role === 'color' && t.bytes)).filter(Boolean);
  let tex = texs[0] || null;
  if (!tex) {   /* no colour map on the mesh itself: use a loose image from inside the model (Decal / Texture / TextureId on another object) */
    const im = (part?.images || []).find((i) => i.bytes && i.format && (i.role === 'texture' || i.role === 'color'));
    if (im) { tex = { bytes: im.bytes, format: im.format, ref: im.ref }; notes.push('The texture was found next to the mesh in the model rather than on it - check it lines up.'); }
  }
  const keyOf = (t) => t.ref && (t.ref.id || t.ref.versionId);
  if (new Set(texs.map(keyOf)).size > 1) notes.push(`This item uses ${new Set(texs.map(keyOf)).size} different textures. A single texture can only fit one mesh, so the one for the biggest mesh is attached - the other parts may look wrong.`);
  if (geo.length > 1) notes.push(`${geo.length} meshes were combined into one OBJ${assemble ? ' using their positions' : ''}.`);
  const withErr = geo.flatMap((m) => m.textures.filter((t) => t.error));
  if (!tex && withErr.length) notes.push('Texture could not be downloaded: ' + withErr[0].error);
  for (const w of part.warnings || []) if (!/no downloadable color texture/i.test(w)) notes.push(w);
  const c = geo.find((m) => m.color)?.color;
  return {
    ok: true,
    obj,
    texture: tex ? { bytes: tex.bytes, ext: tex.format.ext } : null,
    color: !tex && c ? hex(c) : null,
    notes,
    meshVersion: geo[0].parsed.version,
  };
}
