// Parser for Roblox ".mesh" files (FileMesh). Supports versions 1.00 - 6.00 and
// recognises 7.00 (Draco compressed) so we can explain why it cannot be converted.
//
// Format reference: https://devforum.roblox.com/t/roblox-filemesh-format-specification/326114
//
// Output (all versions):
//   positions Float32Array(3n)   normals Float32Array(3n)   uvs Float32Array(2n)  (V exactly as stored)
//   indices   Uint32Array(3f)    colors Uint8Array(4n) | null

import { latin1, UnsupportedError } from './util.js';

function finish(version, positions, normals, uvs, colors, indices, extra = {}) {
  const nv = positions.length / 3;
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] >= nv) throw new Error(`mesh face references vertex ${indices[i]} but only ${nv} exist`);
  }
  return {
    version,
    numVertices: nv,
    numFaces: indices.length / 3,
    positions,
    normals,
    uvs,
    colors,
    indices,
    hasSkinning: false,
    numBones: 0,
    notes: [],
    ...extra,
  };
}

// ------------------------------------------------------------------ text (1.xx)

function parseText(bytes, version) {
  const text = latin1(bytes);
  const nl1 = text.indexOf('\n');
  const nl2 = text.indexOf('\n', nl1 + 1);
  if (nl1 < 0 || nl2 < 0) throw new Error('malformed text mesh header');
  const numFaces = parseInt(text.slice(nl1 + 1, nl2).trim(), 10);
  if (!Number.isFinite(numFaces) || numFaces < 0) throw new Error('malformed face count');

  const tokens = text.slice(nl2 + 1).split(/[\[\],\s]+/).filter(Boolean);
  const perFace = 27; // 3 vertices * (pos3 + normal3 + uv3)
  let faces = numFaces;
  const notes = [];
  if (tokens.length < faces * perFace) {
    faces = Math.floor(tokens.length / perFace);
    notes.push(`Mesh declares ${numFaces} faces but only ${faces} are present.`);
  }
  const nv = faces * 3;
  const positions = new Float32Array(nv * 3);
  const normals = new Float32Array(nv * 3);
  const uvs = new Float32Array(nv * 2);
  const scale = version === '1.00' ? 0.5 : 1; // 1.00 stores positions at 2x size
  for (let v = 0; v < nv; v++) {
    const o = v * 9;
    for (let k = 0; k < 3; k++) {
      positions[v * 3 + k] = parseFloat(tokens[o + k]) * scale;
      normals[v * 3 + k] = parseFloat(tokens[o + 3 + k]);
    }
    uvs[v * 2] = parseFloat(tokens[o + 6]);
    uvs[v * 2 + 1] = parseFloat(tokens[o + 7]);
  }
  for (let i = 0; i < positions.length; i++) if (!Number.isFinite(positions[i])) throw new Error('mesh contains invalid numbers');
  const indices = new Uint32Array(nv);
  for (let i = 0; i < nv; i++) indices[i] = i;
  return finish(version, positions, normals, uvs, null, indices, { notes });
}

// ------------------------------------------------------------------ binary helpers

function readVertices(dv, base, count, stride) {
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const hasColor = stride >= 40;
  const colors = hasColor ? new Uint8Array(count * 4) : null;
  for (let i = 0; i < count; i++) {
    const o = base + i * stride;
    positions[i * 3] = dv.getFloat32(o, true);
    positions[i * 3 + 1] = dv.getFloat32(o + 4, true);
    positions[i * 3 + 2] = dv.getFloat32(o + 8, true);
    normals[i * 3] = dv.getFloat32(o + 12, true);
    normals[i * 3 + 1] = dv.getFloat32(o + 16, true);
    normals[i * 3 + 2] = dv.getFloat32(o + 20, true);
    uvs[i * 2] = dv.getFloat32(o + 24, true);
    uvs[i * 2 + 1] = dv.getFloat32(o + 28, true);
    if (hasColor) {
      for (let k = 0; k < 4; k++) colors[i * 4 + k] = dv.getUint8(o + 36 + k);
    }
  }
  return { positions, normals, uvs, colors };
}

function readFaces(dv, base, count, stride = 12) {
  const idx = new Uint32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const o = base + i * stride;
    idx[i * 3] = dv.getUint32(o, true);
    idx[i * 3 + 1] = dv.getUint32(o + 4, true);
    idx[i * 3 + 2] = dv.getUint32(o + 8, true);
  }
  return idx;
}

/** Keep only the highest-detail LOD (first range of the offsets table). */
function lod0(indices, lodOffsets) {
  if (lodOffsets && lodOffsets.length >= 2) {
    const a = lodOffsets[0];
    const b = Math.min(lodOffsets[1], indices.length / 3);
    if (a <= b) return indices.subarray(a * 3, b * 3);
  }
  return indices;
}

function check(len, need, what) {
  if (len < need) throw new Error(`mesh file truncated (${what})`);
}

// ------------------------------------------------------------------ binary 2.00 - 5.00

function parseBinary2to5(bytes, version) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = parseInt(version, 10);
  const hdrSize = dv.getUint16(13, true);
  const dataStart = 13 + hdrSize;
  let numVerts, numFaces, vertStride, faceStride = 12, numLods = 0, numBones = 0;

  if (major === 2) {
    vertStride = dv.getUint8(15);
    faceStride = dv.getUint8(16);
    numVerts = dv.getUint32(17, true);
    numFaces = dv.getUint32(21, true);
  } else if (major === 3) {
    vertStride = dv.getUint8(15);
    faceStride = dv.getUint8(16);
    numLods = dv.getUint16(19, true);
    numVerts = dv.getUint32(21, true);
    numFaces = dv.getUint32(25, true);
  } else {
    vertStride = 40;
    numVerts = dv.getUint32(17, true);
    numFaces = dv.getUint32(21, true);
    numLods = dv.getUint16(25, true);
    numBones = dv.getUint16(27, true);
  }
  if (vertStride !== 36 && vertStride !== 40) throw new Error(`unexpected vertex size ${vertStride}`);
  if (faceStride < 12) throw new Error(`unexpected face size ${faceStride}`);

  let p = dataStart;
  check(bytes.length, p + numVerts * vertStride, 'vertices');
  const { positions, normals, uvs, colors } = readVertices(dv, p, numVerts, vertStride);
  p += numVerts * vertStride;
  if (major >= 4 && numBones > 0) p += numVerts * 8; // skinning data, not exported
  check(bytes.length, p + numFaces * faceStride, 'faces');
  const allIdx = readFaces(dv, p, numFaces, faceStride);
  p += numFaces * faceStride;

  let lods = null;
  if (major >= 3 && numLods > 0 && bytes.length >= p + numLods * 4) {
    // (a missing/short LOD table is tolerated: we then export every face)
    lods = Array.from({ length: numLods }, (_, i) => dv.getUint32(p + i * 4, true));
  }
  const notes = [];
  if (major >= 4 && numBones > 0) notes.push(`Skinned mesh (${numBones} bones): bone weights are not included in OBJ.`);
  if (major === 5) notes.push('Facial animation (FACS) data is not included in OBJ.');
  if (lods && lods.length > 1) notes.push('Only the highest-detail LOD was exported.');

  return finish(version, positions, normals, uvs, colors, lod0(allIdx, lods), {
    hasSkinning: numBones > 0,
    numBones,
    notes,
  });
}

// ------------------------------------------------------------------ chunked 6.00 / 7.00

function parseChunked(bytes, version) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 13;
  let core = null, lods = null;
  let numBones = 0;
  while (p + 16 <= bytes.length) {
    const type = latin1(bytes, p, p + 8).replace(/\0+$/, '');
    const cver = dv.getUint32(p + 8, true);
    const size = dv.getUint32(p + 12, true);
    p += 16;
    check(bytes.length, p + size, `chunk ${type}`);
    const start = p;
    p += size;
    if (type === 'COREMESH') {
      if (cver >= 2) {
        throw new UnsupportedError(
          'DRACO',
          `Mesh version ${version} stores geometry with Draco compression, which this extension cannot decode yet.`
        );
      }
      const nv = dv.getUint32(start, true);
      const vs = start + 4;
      const { positions, normals, uvs, colors } = readVertices(dv, vs, nv, 40);
      const fo = vs + nv * 40;
      const nf = dv.getUint32(fo, true);
      const indices = readFaces(dv, fo + 4, nf);
      core = { positions, normals, uvs, colors, indices };
    } else if (type === 'LODS') {
      const n = dv.getUint32(start + 3, true);
      lods = Array.from({ length: n }, (_, i) => dv.getUint32(start + 7 + i * 4, true));
    } else if (type === 'SKINNING') {
      const ns = dv.getUint32(start, true);
      numBones = dv.getUint32(start + 4 + ns * 8, true);
    }
  }
  if (!core) throw new Error('mesh has no COREMESH chunk');
  const notes = [];
  if (numBones > 0) notes.push(`Skinned mesh (${numBones} bones): bone weights are not included in OBJ.`);
  if (lods && lods.length > 1) notes.push('Only the highest-detail LOD was exported.');
  return finish(version, core.positions, core.normals, core.uvs, core.colors, lod0(core.indices, lods), {
    hasSkinning: numBones > 0,
    numBones,
    notes,
  });
}

// ------------------------------------------------------------------ public API

/** Parse any supported Roblox mesh. Throws UnsupportedError / Error with a readable message. */
export function parseMesh(bytes) {
  const m = /^version (\d+\.\d\d)/.exec(latin1(bytes, 0, Math.min(bytes.length, 16)));
  if (!m) throw new Error('not a Roblox mesh (missing "version" header)');
  const version = m[1];
  const major = parseInt(version, 10);
  if (major === 1) return parseText(bytes, version);
  if (major >= 2 && major <= 5) return parseBinary2to5(bytes, version);
  if (major === 6 || major === 7) return parseChunked(bytes, version);
  throw new UnsupportedError('VERSION', `Mesh version ${version} is not supported.`);
}

/** Axis-aligned bounding box of positions. */
export function meshBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
}
