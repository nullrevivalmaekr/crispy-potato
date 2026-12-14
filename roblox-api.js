// Thin client for Roblox's public web APIs. Everything is requested WITHOUT cookies
// (credentials: 'omit'), so only publicly accessible assets can ever be returned.
// 429 responses are honoured (Retry-After), never worked around.
import { RobloxError, sleep } from './util.js';

export const ASSET_TYPES = {
  1: 'Image', 2: 'T-Shirt', 3: 'Audio', 4: 'Mesh', 5: 'Lua', 8: 'Hat', 9: 'Place', 10: 'Model',
  11: 'Shirt', 12: 'Pants', 13: 'Decal', 17: 'Head', 18: 'Face', 19: 'Gear', 21: 'Badge',
  24: 'Animation', 27: 'Torso', 28: 'Right Arm', 29: 'Left Arm', 30: 'Left Leg', 31: 'Right Leg',
  32: 'Package', 34: 'Game Pass', 38: 'Plugin', 40: 'MeshPart', 41: 'Hair Accessory',
  42: 'Face Accessory', 43: 'Neck Accessory', 44: 'Shoulder Accessory', 45: 'Front Accessory',
  46: 'Back Accessory', 47: 'Waist Accessory', 48: 'Climb Animation', 49: 'Death Animation',
  50: 'Fall Animation', 51: 'Idle Animation', 52: 'Jump Animation', 53: 'Run Animation',
  54: 'Swim Animation', 55: 'Walk Animation', 56: 'Pose Animation', 61: 'Emote Animation',
  62: 'Video', 63: 'Texture Pack', 64: 'T-Shirt Accessory (Layered)', 65: 'Shirt Accessory (Layered)',
  66: 'Pants Accessory (Layered)', 67: 'Jacket Accessory (Layered)', 68: 'Sweater Accessory (Layered)',
  69: 'Shorts Accessory (Layered)', 70: 'Left Shoe Accessory (Layered)', 71: 'Right Shoe Accessory (Layered)',
  72: 'Dress/Skirt Accessory (Layered)', 76: 'Eyebrow Accessory', 77: 'Eyelash Accessory',
  78: 'Mood Animation', 79: 'Dynamic Head',
};

export const assetTypeName = (id) => ASSET_TYPES[id] || (id == null ? 'Unknown' : `Type ${id}`);

const MAX_BYTES = 80 * 1024 * 1024;

/** Pull an asset or bundle ID out of whatever the user typed or pasted. */
export function parseUserInput(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  if (/^\d{1,19}$/.test(s)) return { id: s, hint: null };
  const rbx = /rbxassetid:\/\/(\d+)/i.exec(s);
  if (rbx) return { id: rbx[1], hint: 'asset' };
  const bundle = /roblox\.com\/(?:[a-z-]+\/)?bundles\/(\d+)/i.exec(s);
  if (bundle) return { id: bundle[1], hint: 'bundle' };
  const path = /roblox\.com\/(?:[a-z-]+\/)?(?:catalog|library|asset|asset-thumbnail)[^\d]*(\d{1,19})/i.exec(s);
  if (path) return { id: path[1], hint: 'asset' };
  const q = /[?&](?:id|assetId)=(\d{1,19})/i.exec(s);
  if (q) return { id: q[1], hint: 'asset' };
  return null;
}

export function createClient({ fetchImpl = (...a) => fetch(...a), maxRetries = 3, onRetry = () => {}, sleepFn = sleep } = {}) {
  async function request(url, { signal } = {}) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(url, { credentials: 'omit', signal, headers: { Accept: '*/*' } });
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        if (attempt < maxRetries) {
          await sleepFn(400 * 2 ** attempt);
          continue;
        }
        throw new RobloxError('NETWORK', 'Network request failed. Check your connection, then try again.');
      }
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after'));
        const wait = Math.min(Number.isFinite(ra) && ra > 0 ? ra : 2 ** (attempt + 1), 20);
        if (attempt < maxRetries) {
          onRetry({ status: 429, waitSeconds: wait, url });
          await sleepFn(wait * 1000);
          continue;
        }
        throw new RobloxError('RATE_LIMITED', 'Roblox is rate limiting requests. Wait a minute and try again.', 429);
      }
      if (res.status >= 500 && attempt < maxRetries) {
        await sleepFn(500 * 2 ** attempt);
        continue;
      }
      return res;
    }
  }

  async function json(url, opts) {
    const res = await request(url, opts);
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* non-JSON error page */
    }
    return { res, body };
  }

  function errorFromResponse(res, body, what) {
    const msg = body?.errors?.[0]?.message || body?.message || '';
    if (res.status === 400) return new RobloxError('INVALID', `Roblox rejected this ID (${msg || 'invalid request'}).`, 400);
    if (res.status === 401 || res.status === 403) {
      return new RobloxError('FORBIDDEN', `This ${what} is not publicly accessible (${msg || 'permission denied'}).`, res.status);
    }
    if (res.status === 404) return new RobloxError('NOT_FOUND', `This ${what} was not found.`, 404);
    return new RobloxError('HTTP', `Roblox returned HTTP ${res.status} for this ${what}.`, res.status);
  }

  /** Name, type, creator... Returns null if the details endpoint does not know the asset. */
  async function getAssetDetails(id, opts) {
    const { res, body } = await json(`https://economy.roblox.com/v2/assets/${id}/details`, opts);
    if (!res.ok || !body || body.AssetId == null) return null;
    return {
      id: String(body.AssetId),
      name: body.Name || `Asset ${id}`,
      typeId: body.AssetTypeId,
      typeName: assetTypeName(body.AssetTypeId),
      description: body.Description || '',
      creator: body.Creator?.Name || 'Unknown',
      creatorType: body.Creator?.CreatorType || '',
      isForSale: !!body.IsForSale,
    };
  }

  async function getThumbnail(id, opts) {
    try {
      const { res, body } = await json(
        `https://thumbnails.roblox.com/v1/assets?assetIds=${id}&returnPolicy=PlaceHolder&size=420x420&format=Png&isCircular=false`,
        opts
      );
      const d = res.ok ? body?.data?.[0] : null;
      return d && d.state === 'Completed' ? d.imageUrl : null;
    } catch {
      return null;
    }
  }

  /** Resolve the temporary CDN URL for an asset (public assets only). */
  async function getAssetLocation(id, opts) {
    const { res, body } = await json(`https://assetdelivery.roblox.com/v2/assetId/${id}`, opts);
    if (body?.errors?.length) {
      const e = body.errors[0];
      const code = Number(e.code);
      const message = e.message || '';
      if (code === 403 || code === 401 || /permission|authori[sz]/i.test(message)) {
        throw new RobloxError('FORBIDDEN', `Asset ${id} is not publicly downloadable (${message || 'not authorized'}).`, 403);
      }
      if (code === 404 || /not found|does not exist/i.test(message)) {
        throw new RobloxError('NOT_FOUND', `Asset ${id} was not found.`, 404);
      }
      throw new RobloxError('HTTP', `Asset delivery error for ${id}: ${message || code}`, code);
    }
    if (res.ok && Array.isArray(body?.locations) && body.locations.length) {
      const pick = body.locations.find((l) => l.assetFormat === 'source' && l.location) || body.locations.find((l) => l.location);
      if (pick) return pick.location;
    }
    if (!res.ok) throw errorFromResponse(res, body, 'asset');

    // Unexpected shape: fall back to the v1 JSON endpoint
    const v1 = await json(`https://assetdelivery.roblox.com/v1/assetId/${id}`, opts);
    if (v1.body?.location) return v1.body.location;
    if (v1.body?.errors?.length) {
      throw new RobloxError('FORBIDDEN', `Asset ${id} is not publicly downloadable (${v1.body.errors[0].message}).`, 403);
    }
    throw new RobloxError('HTTP', `Roblox did not return a download location for asset ${id}.`);
  }

  async function downloadBytes(url, opts) {
    const res = await request(url, opts);
    if (!res.ok) throw errorFromResponse(res, null, 'file');
    const len = Number(res.headers.get('content-length'));
    if (Number.isFinite(len) && len > MAX_BYTES) throw new RobloxError('TOO_LARGE', 'The asset is larger than 80 MB.');
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new RobloxError('TOO_LARGE', 'The asset is larger than 80 MB.');
    if (buf.length === 0) throw new RobloxError('EMPTY', 'Roblox returned an empty file for this asset.');
    return buf;
  }

  /** Download the raw bytes of an asset reference ({id} or {versionId}). */
  async function getAssetBytes(ref, opts) {
    if (ref.versionId) {
      return downloadBytes(`https://assetdelivery.roblox.com/v1/asset/?assetversionid=${ref.versionId}`, opts);
    }
    const url = await getAssetLocation(ref.id, opts);
    return downloadBytes(url, opts);
  }

  async function getBundleDetails(id, opts) {
    const { res, body } = await json(`https://catalog.roblox.com/v1/bundles/${id}/details`, opts);
    if (!res.ok || !body || body.id == null) throw errorFromResponse(res, body, 'bundle');
    return {
      id: String(body.id),
      name: body.name || `Bundle ${id}`,
      description: body.description || '',
      bundleType: body.bundleType || '',
      creator: body.creator?.name || 'Unknown',
      items: (body.items || []).map((i) => ({ id: String(i.id), name: i.name, type: i.type })),
    };
  }

  async function getBundleThumbnail(id, opts) {
    try {
      const { res, body } = await json(
        `https://thumbnails.roblox.com/v1/bundles/thumbnails?bundleIds=${id}&size=420x420&format=Png&isCircular=false`,
        opts
      );
      const d = res.ok ? body?.data?.[0] : null;
      return d && d.state === 'Completed' ? d.imageUrl : null;
    } catch {
      return null;
    }
  }

  /** Assets that make up a saved outfit (used by body bundles). */
  async function getOutfitAssetIds(outfitId, opts) {
    const { res, body } = await json(`https://avatar.roblox.com/v1/outfits/${outfitId}/details`, opts);
    if (!res.ok || !Array.isArray(body?.assets)) return [];
    return body.assets.map((a) => ({ id: String(a.id), name: a.name }));
  }

  return {
    getAssetDetails,
    getThumbnail,
    getAssetBytes,
    getAssetLocation,
    getBundleDetails,
    getBundleThumbnail,
    getOutfitAssetIds,
  };
}
