// Parser for Roblox model files: the binary format (.rbxm, "<roblox!") and the XML
// format (.rbxmx, "<roblox ..."). Produces a flat instance list with parent/child links.
//
// Only the property types we need are decoded (strings, Content, numbers, Vector3,
// CFrame, enums, references). Every PROP chunk is self-contained, so unknown types
// are skipped safely.
//
// Binary format reference: https://dom.rojo.space/binary.html

import { lz4DecompressBlock } from './lz4.js';
import { latin1, UnsupportedError } from './util.js';

const utf8 = new TextDecoder('utf-8');

// ---------------------------------------------------------------- binary

class Cursor {
  constructor(u8) {
    this.b = u8;
    this.dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    this.p = 0;
  }
  need(n) {
    if (this.p + n > this.b.length) throw new Error('unexpected end of chunk');
  }
  u8() {
    this.need(1);
    return this.b[this.p++];
  }
  u32() {
    this.need(4);
    const v = this.dv.getUint32(this.p, true);
    this.p += 4;
    return v;
  }
  f32() {
    this.need(4);
    const v = this.dv.getFloat32(this.p, true);
    this.p += 4;
    return v;
  }
  f64() {
    this.need(8);
    const v = this.dv.getFloat64(this.p, true);
    this.p += 8;
    return v;
  }
  string() {
    const n = this.u32();
    this.need(n);
    const s = utf8.decode(this.b.subarray(this.p, this.p + n));
    this.p += n;
    return s;
  }
}

function readInterleavedU32(c, n) {
  c.need(n * 4);
  const out = new Uint32Array(n);
  const base = c.p;
  const b = c.b;
  for (let i = 0; i < n; i++) {
    out[i] =
      ((b[base + i] << 24) | (b[base + n + i] << 16) | (b[base + 2 * n + i] << 8) | b[base + 3 * n + i]) >>> 0;
  }
  c.p = base + n * 4;
  return out;
}

const unzig = (u) => (u >>> 1) ^ -(u & 1);

function readInt32s(c, n) {
  const u = readInterleavedU32(c, n);
  const out = new Int32Array(n);
  for (let i = 0; i < n; i++) out[i] = unzig(u[i]);
  return out;
}

function readReferents(c, n) {
  const a = readInt32s(c, n);
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc = (acc + a[i]) | 0;
    a[i] = acc;
  }
  return a;
}

const f32tmp = new DataView(new ArrayBuffer(4));
function readRobloxFloats(c, n) {
  const u = readInterleavedU32(c, n);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = u[i];
    f32tmp.setUint32(0, ((v >>> 1) | (v << 31)) >>> 0);
    out[i] = f32tmp.getFloat32(0);
  }
  return out;
}

// CFrame rotation presets (Euler degrees x,y,z; R = Ry * Rx * Rz). Index = id byte.
const CFRAME_PRESETS = {
  0x02: [0, 0, 0], 0x03: [90, 0, 0], 0x05: [0, 180, 180], 0x06: [-90, 0, 0],
  0x07: [0, 180, 90], 0x09: [0, 90, 90], 0x0a: [0, 0, 90], 0x0c: [0, -90, 90],
  0x0d: [-90, -90, 0], 0x0e: [0, -90, 0], 0x10: [90, -90, 0], 0x11: [0, 90, 180],
  0x14: [0, 180, 0], 0x15: [-90, -180, 0], 0x17: [0, 0, 180], 0x18: [90, 180, 0],
  0x19: [0, 0, -90], 0x1b: [0, -90, -90], 0x1c: [0, -180, -90], 0x1e: [0, 90, -90],
  0x1f: [90, 90, 0], 0x20: [0, 90, 0], 0x22: [-90, 90, 0], 0x23: [0, -90, 180],
};

function cosSin(deg) {
  const k = (((Math.round(deg / 90) % 4) + 4) % 4);
  return [[1, 0, -1, 0][k], [0, 1, 0, -1][k]];
}
function mul3(a, b) {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
}
export function rotationFromPreset(id) {
  const e = CFRAME_PRESETS[id];
  if (!e) return null;
  const [cx, sx] = cosSin(e[0]);
  const [cy, sy] = cosSin(e[1]);
  const [cz, sz] = cosSin(e[2]);
  const Rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
  const Ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const Rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return mul3(mul3(Ry, Rx), Rz);
}

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function readPropValues(c, typeId, n) {
  switch (typeId) {
    case 0x01: {
      const a = [];
      for (let i = 0; i < n; i++) a.push(c.string());
      return a;
    }
    case 0x02: {
      const a = [];
      for (let i = 0; i < n; i++) a.push(c.u8() !== 0);
      return a;
    }
    case 0x03:
      return Array.from(readInt32s(c, n));
    case 0x04:
      return Array.from(readRobloxFloats(c, n));
    case 0x05: {
      const a = [];
      for (let i = 0; i < n; i++) a.push(c.f64());
      return a;
    }
    case 0x0b:
      return Array.from(readInterleavedU32(c, n)); // BrickColor ids
    case 0x1a: {
      // Color3uint8: n red bytes, then n green bytes, then n blue bytes
      const r = [], g = [], b = [];
      for (let i = 0; i < n; i++) r.push(c.u8());
      for (let i = 0; i < n; i++) g.push(c.u8());
      for (let i = 0; i < n; i++) b.push(c.u8());
      return r.map((_, i) => ({ r: r[i] / 255, g: g[i] / 255, b: b[i] / 255 }));
    }
    case 0x0c: {
      const r = readRobloxFloats(c, n), g = readRobloxFloats(c, n), b = readRobloxFloats(c, n);
      return Array.from({ length: n }, (_, i) => ({ r: r[i], g: g[i], b: b[i] }));
    }
    case 0x0e: {
      const x = readRobloxFloats(c, n), y = readRobloxFloats(c, n), z = readRobloxFloats(c, n);
      return Array.from({ length: n }, (_, i) => ({ x: x[i], y: y[i], z: z[i] }));
    }
    case 0x10: {
      const rots = [];
      for (let i = 0; i < n; i++) {
        const id = c.u8();
        if (id === 0) {
          const r = [];
          for (let k = 0; k < 9; k++) r.push(c.f32());
          rots.push(r);
        } else {
          rots.push(rotationFromPreset(id) || IDENTITY);
        }
      }
      const x = readRobloxFloats(c, n), y = readRobloxFloats(c, n), z = readRobloxFloats(c, n);
      return rots.map((r, i) => ({ r, p: [x[i], y[i], z[i]] }));
    }
    case 0x12:
      return Array.from(readInterleavedU32(c, n));
    case 0x13:
      return Array.from(readReferents(c, n));
    case 0x22: {
      // Content: source types, then URIs, then object / external-object referents.
      const sources = readInterleavedU32(c, n);
      const uriCount = c.u32();
      const uris = [];
      for (let i = 0; i < uriCount; i++) uris.push(c.string());
      let ui = 0;
      return Array.from(sources, (s) => (s === 1 ? uris[ui++] ?? '' : ''));
    }
    default:
      return null; // unsupported type: caller skips it
  }
}

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

function parseBinary(bytes) {
  const warnings = [];
  const rawText = []; // decompressed chunk text, scanned for asset URLs as a fallback
  const classes = new Map(); // classId -> {name, referents:[]}
  const byRef = new Map(); // referent -> instance
  const instances = [];
  let skippedTypes = 0;

  const hdr = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 32) throw new Error('file too small to be a Roblox model');
  let p = 32;

  while (p + 16 <= bytes.length) {
    const name = latin1(bytes, p, p + 4).replace(/\0+$/, '');
    const compLen = hdr.getUint32(p + 4, true);
    const rawLen = hdr.getUint32(p + 8, true);
    p += 16;

    let data;
    if (compLen === 0) {
      if (p + rawLen > bytes.length) throw new Error(`chunk ${name} is truncated`);
      data = bytes.subarray(p, p + rawLen);
      p += rawLen;
    } else {
      if (p + compLen > bytes.length) throw new Error(`chunk ${name} is truncated`);
      const block = bytes.subarray(p, p + compLen);
      p += compLen;
      if (ZSTD_MAGIC.every((v, i) => block[i] === v)) {
        throw new UnsupportedError(
          'ZSTD',
          'This model file uses Zstandard-compressed chunks, which this extension cannot decode yet.'
        );
      }
      data = lz4DecompressBlock(block, rawLen);
    }

    if (name === 'END') break;
    if (name === 'INST' || name === 'PROP') rawText.push(latin1(data));

    try {
      const c = new Cursor(data);
      if (name === 'INST') {
        const classId = c.u32();
        const className = c.string();
        const format = c.u8();
        const count = c.u32();
        const refs = readReferents(c, count);
        classes.set(classId, { name: className, referents: Array.from(refs) });
        for (const r of refs) {
          const inst = { referent: r, className, props: new Map(), children: [], parent: null };
          byRef.set(r, inst);
          instances.push(inst);
        }
        void format;
      } else if (name === 'PROP') {
        const classId = c.u32();
        const propName = c.string();
        const typeId = c.u8();
        const cls = classes.get(classId);
        if (!cls) continue;
        const vals = readPropValues(c, typeId, cls.referents.length);
        if (vals === null) {
          skippedTypes++;
          continue;
        }
        cls.referents.forEach((r, i) => byRef.get(r)?.props.set(propName, vals[i]));
      } else if (name === 'PRNT') {
        c.u8(); // version
        const count = c.u32();
        const kids = readReferents(c, count);
        const parents = readReferents(c, count);
        for (let i = 0; i < count; i++) {
          const child = byRef.get(kids[i]);
          if (!child) continue;
          const parent = parents[i] === -1 ? null : byRef.get(parents[i]) || null;
          child.parent = parent;
          if (parent) parent.children.push(child);
        }
      }
    } catch (e) {
      warnings.push(`Could not read ${name} chunk: ${e.message}`);
    }
  }

  return {
    format: 'binary',
    instances,
    roots: instances.filter((i) => !i.parent),
    rawText: rawText.join('\n'),
    warnings,
    skippedTypes,
  };
}

// ---------------------------------------------------------------- XML

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return String.fromCodePoint(cp);
      } catch {
        return '';
      }
    }
    return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e];
  });
}

function parseAttrs(s) {
  const attrs = {};
  const re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(s || ''))) attrs[m[1]] = decodeEntities(m[2] ?? m[3] ?? '');
  return attrs;
}

export function parseXmlTree(text) {
  const re =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=\/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let m;
  while ((m = re.exec(text))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2] !== undefined) {
      if (stack.length > 1) stack.pop();
    } else if (m[3] !== undefined) {
      const node = { tag: m[3], attrs: parseAttrs(m[4]), children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6] !== undefined) top.text += decodeEntities(m[6]);
  }
  return root;
}

function childText(node, tag) {
  const c = node.children.find((x) => x.tag === tag);
  return c ? c.text : undefined;
}

function xmlValue(p) {
  switch (p.tag) {
    case 'Vector3':
      return { x: +childText(p, 'X') || 0, y: +childText(p, 'Y') || 0, z: +childText(p, 'Z') || 0 };
    case 'Vector2':
      return { x: +childText(p, 'X') || 0, y: +childText(p, 'Y') || 0 };
    case 'CoordinateFrame': {
      const g = (t, d = 0) => (childText(p, t) === undefined ? d : +childText(p, t));
      return {
        r: [g('R00', 1), g('R01'), g('R02'), g('R10'), g('R11', 1), g('R12'), g('R20'), g('R21'), g('R22', 1)],
        p: [g('X'), g('Y'), g('Z')],
      };
    }
    case 'Content': {
      const inner = p.children.find((c) => c.tag === 'url' || c.tag === 'uri' || c.tag === 'binary');
      return (inner ? inner.text : p.text).trim();
    }
    case 'Color3uint8': {
      const v = Number(p.text.trim()) >>> 0; // packed 0xAARRGGBB
      return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255 };
    }
    case 'Color3': {
      if (p.children.length) return { r: +childText(p, 'R') || 0, g: +childText(p, 'G') || 0, b: +childText(p, 'B') || 0 };
      const v = Number(p.text.trim()) >>> 0;
      return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255 };
    }
    case 'bool':
      return p.text.trim() === 'true';
    case 'int':
    case 'float':
    case 'double':
    case 'token':
    case 'int64':
      return Number(p.text.trim());
    case 'string':
    case 'ProtectedString':
    case 'Ref':
      return p.text;
    default:
      return p.text;
  }
}

function parseXml(text) {
  const tree = parseXmlTree(text);
  const rootNode = tree.children.find((c) => c.tag === 'roblox');
  if (!rootNode) throw new Error('not a Roblox XML model (missing <roblox> element)');
  const instances = [];
  function build(node, parent) {
    const inst = {
      referent: node.attrs.referent,
      className: node.attrs.class || 'Instance',
      props: new Map(),
      children: [],
      parent,
    };
    instances.push(inst);
    for (const ch of node.children) {
      if (ch.tag === 'Properties') {
        for (const p of ch.children) {
          if (p.attrs.name) inst.props.set(p.attrs.name, xmlValue(p));
        }
      } else if (ch.tag === 'Item') {
        inst.children.push(build(ch, inst));
      }
    }
    return inst;
  }
  const roots = rootNode.children.filter((c) => c.tag === 'Item').map((c) => build(c, null));
  return { format: 'xml', instances, roots, rawText: text, warnings: [], skippedTypes: 0 };
}

// ---------------------------------------------------------------- public API

/**
 * Parse a binary or XML Roblox model.
 * @param {Uint8Array} bytes
 * @returns {{format:string, instances:object[], roots:object[], rawText:string, warnings:string[]}}
 */
export function parseModel(bytes) {
  const head = latin1(bytes, 0, Math.min(bytes.length, 8));
  if (head === '<roblox!') return parseBinary(bytes);
  return parseXml(utf8.decode(bytes));
}

export function instName(inst) {
  const n = inst.props.get('Name');
  return typeof n === 'string' && n ? n : inst.className;
}

export function instPath(inst) {
  const parts = [];
  for (let i = inst; i; i = i.parent) parts.unshift(instName(i));
  return parts.join('/');
}
