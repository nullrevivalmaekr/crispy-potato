// Test fixtures: writers for Roblox binary models and every mesh version, plus an LZ4
// compressor. The writers follow the public format specs independently of the parsers.

const enc = new TextEncoder();
const f32 = new DataView(new ArrayBuffer(4));

export function concat(...parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
const u32le = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); return b; };
const u16le = (v) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v, true); return b; };
const f32le = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return b; };
const str = (s) => { const e = enc.encode(s); return concat(u32le(e.length), e); };

// ---------------------------------------------------------------- LZ4

export function lz4Compress(src) {
  const out = [];
  const n = src.length;
  const table = new Map();
  let anchor = 0, i = 0;
  const lenBytes = (len) => {
    const r = [];
    len -= 15;
    while (len >= 255) { r.push(255); len -= 255; }
    r.push(len);
    return r;
  };
  const emit = (litEnd, offset, matchLen) => {
    const lit = litEnd - anchor;
    const ml = matchLen === null ? 0 : matchLen - 4;
    out.push(((lit >= 15 ? 15 : lit) << 4) | (matchLen === null ? 0 : ml >= 15 ? 15 : ml));
    if (lit >= 15) out.push(...lenBytes(lit));
    for (let k = anchor; k < litEnd; k++) out.push(src[k]);
    if (matchLen !== null) {
      out.push(offset & 255, offset >> 8);
      if (ml >= 15) out.push(...lenBytes(ml));
    }
  };
  while (i <= n - 12) {
    const key = src[i] | (src[i + 1] << 8) | (src[i + 2] << 16) | (src[i + 3] << 24);
    const cand = table.get(key);
    table.set(key, i);
    if (cand !== undefined && i - cand <= 65535) {
      let len = 4;
      while (i + len < n - 5 && src[cand + len] === src[i + len]) len++;
      emit(i, i - cand, len);
      i += len;
      anchor = i;
    } else i++;
  }
  emit(n, 0, null);
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------- binary model writer

const zig = (v) => ((v << 1) ^ (v >> 31)) >>> 0;
function interleave(values) {
  const n = values.length;
  const b = new Uint8Array(n * 4);
  values.forEach((v, i) => {
    v >>>= 0;
    b[i] = v >>> 24; b[n + i] = (v >>> 16) & 255; b[2 * n + i] = (v >>> 8) & 255; b[3 * n + i] = v & 255;
  });
  return b;
}
const robloxFloat = (f) => { f32.setFloat32(0, f); const u = f32.getUint32(0); return ((u << 1) | (u >>> 31)) >>> 0; };
const floatsI = (arr) => interleave(arr.map(robloxFloat));
const refsI = (refs) => { let prev = 0; return interleave(refs.map((r) => { const d = r - prev; prev = r; return zig(d); })); };

const TYPE_IDS = { string: 1, bool: 2, int: 3, float: 4, vector3: 14, cframe: 16, enum: 18, content: 0x22 };

function encodeValues(type, vals) {
  switch (type) {
    case 'string': return concat(...vals.map(str));
    case 'bool': return Uint8Array.from(vals.map((v) => (v ? 1 : 0)));
    case 'int': return interleave(vals.map(zig));
    case 'float': return floatsI(vals);
    case 'enum': return interleave(vals);
    case 'vector3': return concat(floatsI(vals.map((v) => v.x)), floatsI(vals.map((v) => v.y)), floatsI(vals.map((v) => v.z)));
    case 'cframe': {
      const head = concat(...vals.map((v) => (v.preset ? Uint8Array.of(v.preset) : concat(Uint8Array.of(0), ...v.r.map(f32le)))));
      return concat(head, floatsI(vals.map((v) => v.p[0])), floatsI(vals.map((v) => v.p[1])), floatsI(vals.map((v) => v.p[2])));
    }
    case 'content': {
      const uris = vals.filter((v) => v);
      return concat(interleave(vals.map((v) => (v ? 1 : 0))), u32le(uris.length), ...uris.map(str), u32le(0), u32le(0));
    }
    default: throw new Error(`test writer: type ${type}`);
  }
}

function chunk(name, data, compress) {
  const nm = new Uint8Array(4);
  nm.set(enc.encode(name));
  if (compress) {
    const c = lz4Compress(data);
    if (c.length < data.length) return concat(nm, u32le(c.length), u32le(data.length), u32le(0), c);
  }
  return concat(nm, u32le(0), u32le(data.length), u32le(0), data);
}

/**
 * items: [{cls, parent: index|-1, props: {Name: ['string','x'], ...}}]  (index = referent)
 */
export function buildRbxm(items, { compress = true } = {}) {
  const classes = new Map();
  items.forEach((it, i) => {
    if (!classes.has(it.cls)) classes.set(it.cls, { id: classes.size, members: [] });
    classes.get(it.cls).members.push(i);
  });
  const chunks = [];
  for (const [cls, { id, members }] of classes) {
    chunks.push(chunk('INST', concat(u32le(id), str(cls), Uint8Array.of(0), u32le(members.length), refsI(members)), compress));
  }
  for (const [, { id, members }] of classes) {
    const names = new Set();
    members.forEach((m) => Object.keys(items[m].props).forEach((k) => names.add(k)));
    for (const name of names) {
      const type = items[members[0]].props[name][0];
      const vals = members.map((m) => items[m].props[name][1]);
      chunks.push(chunk('PROP', concat(u32le(id), str(name), Uint8Array.of(TYPE_IDS[type]), encodeValues(type, vals)), compress));
    }
  }
  const kids = items.map((_, i) => i);
  chunks.push(chunk('PRNT', concat(Uint8Array.of(0), u32le(items.length), refsI(kids), refsI(items.map((it) => it.parent))), compress));
  chunks.push(chunk('END', enc.encode('</roblox>'), false));
  const header = concat(
    enc.encode('<roblox!'), Uint8Array.of(0x89, 0xff, 0x0d, 0x0a, 0x1a, 0x0a), u16le(0),
    u32le(classes.size), u32le(items.length), new Uint8Array(8)
  );
  return concat(header, ...chunks);
}

// ---------------------------------------------------------------- mesh writers

const vertexBytes = (v, stride) => {
  const parts = [...v.p, ...v.n, ...v.uv].map(f32le);
  parts.push(Uint8Array.of(0, 0, 127, 127)); // tangent
  if (stride === 40) parts.push(Uint8Array.of(255, 255, 255, 255));
  return concat(...parts);
};
const verticesBytes = (verts, stride) => concat(...verts.map((v) => vertexBytes(v, stride)));
const facesBytes = (faces) => concat(...faces.flat().map(u32le));
const ver = (s) => enc.encode(`version ${s}\n`);

export function meshText(version, verts3PerFace) {
  // verts3PerFace: array of faces, each [vert,vert,vert]
  const body = verts3PerFace
    .map((face) => face.map((v) => `[${v.p.join(',')}][${v.n.join(',')}][${v.uv[0]},${v.uv[1]},0]`).join(''))
    .join('');
  return enc.encode(`version ${version}\n${verts3PerFace.length}\n${body}\n`);
}
export function meshV2(verts, faces, stride = 40) {
  return concat(ver('2.00'), u16le(12), Uint8Array.of(stride, 12), u32le(verts.length), u32le(faces.length), verticesBytes(verts, stride), facesBytes(faces));
}
export function meshV3(verts, faces, lods, stride = 40) {
  return concat(ver('3.00'), u16le(16), Uint8Array.of(stride, 12), u16le(4), u16le(lods.length), u32le(verts.length), u32le(faces.length), verticesBytes(verts, stride), facesBytes(faces), ...lods.map(u32le));
}
export function meshV4(verts, faces, { lods = [0, faces.length], bones = 0, v = '4.00' } = {}) {
  const skin = bones > 0 ? new Uint8Array(verts.length * 8) : new Uint8Array(0);
  const hdr = [u16le(24), u16le(0), u32le(verts.length), u32le(faces.length), u16le(lods.length), u16le(bones), u32le(0), u16le(0), Uint8Array.of(1, 0)];
  return concat(ver(v), ...hdr, verticesBytes(verts, 40), skin, facesBytes(faces), ...lods.map(u32le));
}
export function meshV5(verts, faces) {
  const hdr = [u16le(32), u16le(0), u32le(verts.length), u32le(faces.length), u16le(2), u16le(0), u32le(0), u16le(0), Uint8Array.of(1, 0), u32le(0), u32le(0)];
  return concat(ver('5.00'), ...hdr, verticesBytes(verts, 40), facesBytes(faces), u32le(0), u32le(faces.length));
}
function meshChunk(type, cver, data) {
  const t = new Uint8Array(8);
  t.set(enc.encode(type));
  return concat(t, u32le(cver), u32le(data.length), data);
}
export function meshV6(verts, faces, lods = [0, faces.length]) {
  const core = concat(u32le(verts.length), verticesBytes(verts, 40), u32le(faces.length), facesBytes(faces));
  const lodData = concat(u16le(0), Uint8Array.of(1), u32le(lods.length), ...lods.map(u32le));
  return concat(ver('6.00'), meshChunk('COREMESH', 1, core), meshChunk('LODS', 1, lodData));
}
export function meshV7(verts, faces) {
  return concat(ver('7.00'), meshChunk('COREMESH', 2, concat(u32le(4), Uint8Array.of(1, 2, 3, 4))));
}

// A simple quad (2 triangles) with distinct UVs, used across tests.
export const QUAD_VERTS = [
  { p: [0, 0, 0], n: [0, 0, 1], uv: [0, 0] },
  { p: [2, 0, 0], n: [0, 0, 1], uv: [1, 0] },
  { p: [2, 4, 0], n: [0, 0, 1], uv: [1, 1] },
  { p: [0, 4, 0], n: [0, 0, 1], uv: [0, 1] },
];
export const QUAD_FACES = [[0, 1, 2], [0, 2, 3]];

// ---------------------------------------------------------------- misc

/** A real, decodable 1x1 PNG (red pixel). */
export const PNG_1X1 = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0)
);
export const PNG_BYTES = concat(PNG_1X1); // alias

export const utf8 = (s) => enc.encode(s);
