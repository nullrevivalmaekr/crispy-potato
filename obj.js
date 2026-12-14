// Mesh -> Wavefront OBJ / MTL conversion, plus the transforms Roblox applies in-game.
import { meshBounds } from './mesh.js';

const num = (n) => {
  const s = n.toFixed(6);
  // trim trailing zeros but keep a valid number
  return s.indexOf('.') < 0 ? s : s.replace(/0+$/, '').replace(/\.$/, '') || '0';
};

/**
 * Work out the vertex positions/normals as they appear in Roblox.
 *  - SpecialMesh : position * Scale + Offset
 *  - MeshPart    : position scaled so the mesh bounding box fills the part's Size
 *  - applyCFrame : additionally rotate + translate into the model's space
 * Returns Float32Arrays plus whether triangle winding must be flipped (mirrored scale).
 */
export function transformMesh(mesh, comp = {}, opts = {}) {
  const { applyScale = true, applyCFrame = false } = opts;
  let sx = 1, sy = 1, sz = 1, ox = 0, oy = 0, oz = 0;

  if (applyScale) {
    if (comp.scale) {
      sx = comp.scale.x; sy = comp.scale.y; sz = comp.scale.z;
    } else if (comp.isMeshPart && comp.size) {
      const b = meshBounds(mesh.positions).size;
      sx = b[0] > 1e-6 ? comp.size.x / b[0] : 1;
      sy = b[1] > 1e-6 ? comp.size.y / b[1] : 1;
      sz = b[2] > 1e-6 ? comp.size.z / b[2] : 1;
    }
    if (comp.offset) { ox = comp.offset.x; oy = comp.offset.y; oz = comp.offset.z; }
  }
  const R = applyCFrame && comp.cframe ? comp.cframe.r : null;
  const P = applyCFrame && comp.cframe ? comp.cframe.p : null;

  const n = mesh.positions.length / 3;
  const positions = new Float32Array(n * 3);
  const normals = new Float32Array(n * 3);
  const src = mesh.positions, nsrc = mesh.normals;
  const isx = sx ? 1 / sx : 1, isy = sy ? 1 / sy : 1, isz = sz ? 1 / sz : 1;

  for (let i = 0; i < n; i++) {
    let x = src[i * 3] * sx + ox, y = src[i * 3 + 1] * sy + oy, z = src[i * 3 + 2] * sz + oz;
    let nx = nsrc[i * 3] * isx, ny = nsrc[i * 3 + 1] * isy, nz = nsrc[i * 3 + 2] * isz;
    if (R) {
      const rx = R[0] * x + R[1] * y + R[2] * z + P[0];
      const ry = R[3] * x + R[4] * y + R[5] * z + P[1];
      const rz = R[6] * x + R[7] * y + R[8] * z + P[2];
      const tx = R[0] * nx + R[1] * ny + R[2] * nz;
      const ty = R[3] * nx + R[4] * ny + R[5] * nz;
      const tz = R[6] * nx + R[7] * ny + R[8] * nz;
      x = rx; y = ry; z = rz; nx = tx; ny = ty; nz = tz;
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
    normals[i * 3] = nx / len; normals[i * 3 + 1] = ny / len; normals[i * 3 + 2] = nz / len;
  }
  const det = sx * sy * sz;
  return { positions, normals, flipWinding: det < 0 };
}

/**
 * Write one or more mesh "objects" into a single OBJ string.
 * @param {Array<{name:string, mesh:object, material?:string, comp?:object}>} items
 * @param {{mtlFile?:string, applyScale?:boolean, applyCFrame?:boolean, comment?:string}} opts
 */
export function meshesToObj(items, opts = {}) {
  const { mtlFile = null, flipU = false } = opts;
  const out = [];
  out.push('# Exported by Roblox Asset Downloader');
  if (opts.comment) out.push(`# ${opts.comment}`);
  if (mtlFile) out.push(`mtllib ${mtlFile}`);

  let vBase = 0; // OBJ indices are global across objects
  for (const item of items) {
    const { mesh } = item;
    const t = transformMesh(mesh, item.comp || {}, opts);
    const nv = mesh.positions.length / 3;
    out.push(`o ${item.name.replace(/\s+/g, '_')}`);
    for (let i = 0; i < nv; i++) {
      out.push(`v ${num(t.positions[i * 3])} ${num(t.positions[i * 3 + 1])} ${num(t.positions[i * 3 + 2])}`);
    }
    for (let i = 0; i < nv; i++) {
      const u = mesh.uvs[i * 2], v = mesh.uvs[i * 2 + 1];
      out.push(`vt ${num(flipU ? 1 - u : u)} ${num(v)}`);
    }
    for (let i = 0; i < nv; i++) {
      out.push(`vn ${num(t.normals[i * 3])} ${num(t.normals[i * 3 + 1])} ${num(t.normals[i * 3 + 2])}`);
    }
    if (item.material && mtlFile) out.push(`usemtl ${item.material}`);
    out.push('s 1');
    const idx = mesh.indices;
    for (let f = 0; f < idx.length; f += 3) {
      let a = idx[f] + 1 + vBase, b = idx[f + 1] + 1 + vBase, c = idx[f + 2] + 1 + vBase;
      if (t.flipWinding) [b, c] = [c, b];
      out.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
    }
    vBase += nv;
  }
  return out.join('\n') + '\n';
}

/**
 * Build an MTL. Each material: { name, colorMap, normalMap, metalnessMap, roughnessMap } (file names).
 */
export function buildMtl(materials) {
  const out = ['# Exported by Roblox Asset Downloader'];
  for (const m of materials) {
    out.push('', `newmtl ${m.name}`, 'Ka 1.000 1.000 1.000', `Kd ${m.kd && !m.colorMap ? m.kd.map((x) => x.toFixed(3)).join(' ') : '1.000 1.000 1.000'}`, 'Ks 0.000 0.000 0.000', 'd 1.0', 'illum 1');
    if (m.colorMap) out.push(`map_Kd ${m.colorMap}`);
    if (m.normalMap) out.push(`map_Bump ${m.normalMap}`);
    if (m.metalnessMap) out.push(`map_Pm ${m.metalnessMap}`);
    if (m.roughnessMap) out.push(`map_Pr ${m.roughnessMap}`);
  }
  return out.join('\n') + '\n';
}

/** Parse our own OBJ output back (used by tests to validate it). */
export function summariseObj(text) {
  const c = { v: 0, vt: 0, vn: 0, f: 0, o: 0, mtllib: null, usemtl: [], maxIndex: 0, minIndex: Infinity };
  for (const line of text.split('\n')) {
    if (line.startsWith('v ')) c.v++;
    else if (line.startsWith('vt ')) c.vt++;
    else if (line.startsWith('vn ')) c.vn++;
    else if (line.startsWith('o ')) c.o++;
    else if (line.startsWith('mtllib ')) c.mtllib = line.slice(7).trim();
    else if (line.startsWith('usemtl ')) c.usemtl.push(line.slice(7).trim());
    else if (line.startsWith('f ')) {
      c.f++;
      for (const tok of line.slice(2).trim().split(/\s+/)) {
        const i = parseInt(tok.split('/')[0], 10);
        c.maxIndex = Math.max(c.maxIndex, i);
        c.minIndex = Math.min(c.minIndex, i);
      }
    }
  }
  return c;
}
