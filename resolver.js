// Orchestrates a lookup: asset ID -> details, original file, meshes, textures.
import { detectFormat } from './formats.js';
import { parseMesh } from './mesh.js';
import { parseModel } from './rbx-parser.js';
import { analyzeModel, refKey } from './model.js';
import { assetTypeName } from './roblox-api.js';
import { pool, RobloxError, UnsupportedError } from './util.js';

const CONCURRENCY = 3; // be gentle with Roblox: never more than 3 requests in flight
const MAX_DEPTH = 3; // decal -> image indirection

function describeError(e) {
  if (e instanceof RobloxError || e instanceof UnsupportedError) return e.message;
  return e?.message || String(e);
}

/**
 * Create a resolver bound to an API client.
 * @param {ReturnType<import('./roblox-api.js').createClient>} client
 */
export function createResolver(client) {
  /** Fetch + classify one asset reference, following Decal -> Image indirection. */
  async function fetchReference(ref, cache, ctx, depth = 0) {
    const key = refKey(ref);
    if (cache.has(key)) return cache.get(key);
    const p = (async () => {
      const bytes = await client.getAssetBytes(ref, { signal: ctx.signal });
      const format = detectFormat(bytes);
      if (format.kind === 'model' && depth < MAX_DEPTH) {
        // e.g. a Decal asset: the real image is referenced inside it
        const parsed = parseModel(bytes);
        const inner = analyzeModel(parsed);
        const next = inner.images[0]?.ref || inner.looseRefs[0] || null;
        if (next) {
          const r = await fetchReference(next, cache, ctx, depth + 1);
          return { ...r, via: { ref, bytes, format } };
        }
      }
      return { bytes, format, ref };
    })();
    cache.set(key, p);
    return p;
  }

  function tryParseMesh(bytes) {
    try {
      return { parsed: parseMesh(bytes), error: null, unsupported: false };
    } catch (e) {
      return { parsed: null, error: describeError(e), unsupported: e instanceof UnsupportedError };
    }
  }

  async function loadMeshBytes(ref, cache, ctx) {
    const r = await fetchReference(ref, cache, ctx);
    if (r.format.kind !== 'mesh') {
      throw new Error(`Expected a mesh but received ${r.format.kind === 'unknown' ? 'an unrecognised file' : r.format.kind}.`);
    }
    return r.bytes;
  }

  /** Resolve one asset (not a bundle) into a Part. */
  async function resolveAsset(id, ctx = {}) {
    const progress = ctx.onProgress || (() => {});
    const cache = ctx.cache || new Map();
    const c = { ...ctx, cache };
    const warnings = [];

    progress(0.05, `Looking up asset ${id}…`);
    const [info, thumb] = await Promise.all([
      client.getAssetDetails(id, { signal: c.signal }).catch(() => null),
      client.getThumbnail(id, { signal: c.signal }),
    ]);

    progress(0.2, 'Downloading asset file…');
    const bytes = await client.getAssetBytes({ id }, { signal: c.signal });
    const format = detectFormat(bytes);

    const part = {
      id: String(id),
      info: info || { id: String(id), name: `Asset ${id}`, typeId: null, typeName: 'Unknown', creator: 'Unknown', description: '' },
      thumbnailUrl: thumb,
      original: { bytes, format },
      kind: format.kind,
      meshes: [],
      images: [],
      warnings,
    };
    if (!info) warnings.push('Roblox did not return details for this asset (name/creator unavailable).');

    if (format.kind === 'image') {
      part.images.push({ name: part.info.name, role: 'texture', bytes, format, error: null });
    } else if (format.kind === 'mesh') {
      const { parsed, error, unsupported } = tryParseMesh(bytes);
      part.meshes.push({
        name: part.info.name,
        className: 'Mesh',
        isMeshPart: false,
        meshRef: { id: String(id) },
        rawBytes: bytes,
        parsed,
        parseError: error,
        parseUnsupported: unsupported,
        textures: [],
        cages: [],
      });
      if (error) warnings.push(`${error} The original .mesh file is still available.`);
      else parsed.notes.forEach((n) => warnings.push(n));
    } else if (format.kind === 'package') {
      part.packageIds = format.ids;
    } else if (format.kind === 'model') {
      progress(0.3, 'Reading model…');
      let analysis;
      try {
        const parsedModel = parseModel(bytes);
        warnings.push(...parsedModel.warnings);
        analysis = analyzeModel(parsedModel);
        warnings.push(...analysis.warnings);
      } catch (e) {
        part.kind = 'unknown';
        part.modelError = describeError(e);
        warnings.push(`Could not read the model contents: ${part.modelError} The original file is still available.`);
        return part;
      }
      await resolveModelContents(part, analysis, cache, c, progress);
    } else {
      warnings.push('This asset is in a format the extension does not recognise. The original file is still available.');
    }
    progress(1, 'Done');
    return part;
  }

  async function resolveModelContents(part, analysis, cache, ctx, progress) {
    // Collect every unique reference once, then download with limited concurrency.
    const wanted = new Map();
    const want = (ref) => wanted.set(refKey(ref), ref);
    analysis.meshes.forEach((m) => {
      want(m.meshRef);
      m.textures.forEach((t) => want(t.ref));
      m.cageRefs.forEach((cg) => want(cg.ref));
    });
    analysis.images.forEach((i) => want(i.ref));
    analysis.looseRefs.forEach(want);
    const refs = [...wanted.values()];

    let done = 0;
    const results = new Map();
    await pool(refs, CONCURRENCY, async (ref) => {
      try {
        results.set(refKey(ref), { ok: await fetchReference(ref, cache, ctx) });
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        results.set(refKey(ref), { err: describeError(e) });
      }
      done++;
      progress(0.3 + 0.65 * (done / refs.length), `Downloaded ${done}/${refs.length} referenced files…`);
    });
    const get = (ref) => results.get(refKey(ref));

    for (const m of analysis.meshes) {
      const r = get(m.meshRef);
      const mesh = {
        name: m.name,
        className: m.className,
        path: m.path,
        isMeshPart: m.isMeshPart,
        meshRef: m.meshRef,
        scale: m.scale,
        offset: m.offset,
        size: m.size,
        cframe: m.cframe,
        color: m.color,
        vertexColor: m.vertexColor,
        rawBytes: null,
        parsed: null,
        parseError: null,
        parseUnsupported: false,
        textures: [],
        cages: [],
      };
      if (r?.ok && r.ok.format.kind === 'mesh') {
        mesh.rawBytes = r.ok.bytes;
        Object.assign(mesh, (({ parsed, error, unsupported }) => ({ parsed, parseError: error, parseUnsupported: unsupported }))(tryParseMesh(r.ok.bytes)));
      } else {
        mesh.parseError = r?.err || `Mesh ${m.meshRef.id ?? m.meshRef.versionId} is not a mesh file.`;
      }
      for (const t of m.textures) {
        const tr = get(t.ref);
        if (tr?.ok && tr.ok.format.kind === 'image') {
          mesh.textures.push({ role: t.role, sourceProp: t.sourceProp, ref: t.ref, bytes: tr.ok.bytes, format: tr.ok.format, error: null });
        } else {
          mesh.textures.push({
            role: t.role,
            sourceProp: t.sourceProp,
            ref: t.ref,
            bytes: null,
            format: null,
            error: tr?.err || 'Referenced texture is not an image.',
          });
        }
      }
      for (const cg of m.cageRefs) {
        const cr = get(cg.ref);
        if (cr?.ok && cr.ok.format.kind === 'mesh') {
          const { parsed, error } = tryParseMesh(cr.ok.bytes);
          mesh.cages.push({ role: cg.role, ref: cg.ref, rawBytes: cr.ok.bytes, parsed, parseError: error });
        } else {
          mesh.cages.push({ role: cg.role, ref: cg.ref, rawBytes: null, parsed: null, parseError: cr?.err || 'Cage is not a mesh.' });
        }
      }
      if (!mesh.textures.some((t) => t.role === 'color' && t.bytes)) {
        part.warnings.push(`"${mesh.name}" has no downloadable color texture.`);
      }
      part.meshes.push(mesh);
    }

    for (const im of analysis.images) {
      const r = get(im.ref);
      part.images.push({
        name: im.name,
        role: im.role,
        className: im.className,
        ref: im.ref,
        bytes: r?.ok?.format.kind === 'image' ? r.ok.bytes : null,
        format: r?.ok?.format.kind === 'image' ? r.ok.format : null,
        error: r?.ok?.format.kind === 'image' ? null : r?.err || 'Referenced file is not an image.',
      });
    }

    for (const ref of analysis.looseRefs) {
      const r = get(ref)?.ok;
      if (!r) continue;
      const nm = `ref_${ref.id ?? ref.versionId}`;
      if (r.format.kind === 'image') {
        part.images.push({ name: nm, role: 'texture', ref, bytes: r.bytes, format: r.format, error: null });
      } else if (r.format.kind === 'mesh') {
        const { parsed, error, unsupported } = tryParseMesh(r.bytes);
        part.meshes.push({ name: nm, className: 'Mesh', isMeshPart: false, meshRef: ref, rawBytes: r.bytes, parsed, parseError: error, parseUnsupported: unsupported, textures: [], cages: [] });
      }
    }

    if (!part.meshes.length && !part.images.length) {
      part.warnings.push('No meshes or textures were found inside this asset. The original model file is still available.');
    }
    for (const m of part.meshes) {
      if (m.parseError) part.warnings.push(`"${m.name}": ${m.parseError}${m.rawBytes ? ' The original .mesh file is still available.' : ''}`);
      if (m.parsed) m.parsed.notes.forEach((n) => part.warnings.push(`"${m.name}": ${n}`));
    }
    for (const im of part.images) if (im.error) part.warnings.push(`Texture "${im.name}": ${im.error}`);
    for (const m of part.meshes) for (const t of m.textures) if (t.error) part.warnings.push(`"${m.name}" ${t.role} texture: ${t.error}`);
  }

  /** Resolve a catalog bundle: every asset item becomes its own Part. */
  async function resolveBundle(id, ctx = {}) {
    const progress = ctx.onProgress || (() => {});
    progress(0.03, `Looking up bundle ${id}…`);
    const [details, thumb] = await Promise.all([
      client.getBundleDetails(id, { signal: ctx.signal }),
      client.getBundleThumbnail(id, { signal: ctx.signal }),
    ]);
    const ids = [];
    const warnings = [];
    for (const item of details.items) {
      if (item.type === 'Asset') ids.push(item.id);
      else if (item.type === 'UserOutfit') {
        const assets = await client.getOutfitAssetIds(item.id, { signal: ctx.signal }).catch(() => []);
        if (!assets.length) warnings.push(`Could not list the assets of outfit ${item.id} (${item.name}); skipped.`);
        assets.forEach((a) => ids.push(a.id));
      }
    }
    const unique = [...new Set(ids)];
    if (!unique.length) warnings.push('This bundle has no downloadable asset items.');

    const cache = new Map();
    const parts = [];
    for (let i = 0; i < unique.length; i++) {
      const base = i / unique.length;
      const span = 1 / unique.length;
      try {
        const part = await resolveAsset(unique[i], {
          ...ctx,
          cache,
          onProgress: (f, msg) => progress(0.1 + 0.9 * (base + f * span), `[${i + 1}/${unique.length}] ${msg}`),
        });
        parts.push(part);
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        warnings.push(`Asset ${unique[i]} could not be downloaded: ${describeError(e)}`);
      }
    }
    return {
      id: String(id),
      isBundle: true,
      info: {
        id: String(id),
        name: details.name,
        typeId: null,
        typeName: `Bundle${details.bundleType ? ` (${details.bundleType})` : ''}`,
        creator: details.creator,
        description: details.description,
      },
      thumbnailUrl: thumb,
      parts,
      warnings,
    };
  }

  /** A legacy Package asset lists other asset IDs (head, torso, limbs...): each becomes its own part. */
  async function resolvePackage(pkg, ctx) {
    const progress = ctx.onProgress || (() => {});
    const cache = ctx.cache || new Map();
    const ids = [...new Set(pkg.packageIds)];
    const parts = [];
    const warnings = [...pkg.warnings];
    for (let i = 0; i < ids.length; i++) {
      try {
        parts.push(
          await resolveAsset(ids[i], {
            ...ctx,
            cache,
            onProgress: (f, msg) => progress(0.1 + 0.9 * ((i + f) / ids.length), `[${i + 1}/${ids.length}] ${msg}`),
          })
        );
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        warnings.push(`Asset ${ids[i]} (part of this package) could not be downloaded: ${describeError(e)}`);
      }
    }
    return {
      id: pkg.id,
      isBundle: true,
      info: { ...pkg.info, typeName: `${pkg.info.typeName} (${ids.length} assets)` },
      thumbnailUrl: pkg.thumbnailUrl,
      parts,
      warnings,
    };
  }

  /** Public entry point: always returns a Job {id, isBundle, info, thumbnailUrl, parts, warnings}. */
  async function resolve(id, { asBundle = false, ...ctx } = {}) {
    if (asBundle) return resolveBundle(id, ctx);
    const part = await resolveAsset(id, ctx);
    if (part.packageIds) return resolvePackage(part, ctx);
    return {
      id: part.id,
      isBundle: false,
      info: part.info,
      thumbnailUrl: part.thumbnailUrl,
      parts: [part],
      warnings: part.warnings,
    };
  }

  return { resolve, resolveAsset, resolveBundle };
}

export { assetTypeName };
