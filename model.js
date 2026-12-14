// Turn a parsed Roblox model into "components": meshes with their textures,
// plus standalone images (decals, shirt/pants templates, faces, ...).
import { instName, instPath } from './rbx-parser.js';

/**
 * Parse an asset reference string.
 *   rbxassetid://123 | http(s)://www.roblox.com/asset/?id=123 | .../asset/?assetversionid=456
 * @returns {{id?:string, versionId?:string, raw:string} | {builtin:true, raw:string} | null}
 */
export function parseAssetRef(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s) return null;
  let m = /^rbxassetid:\/\/(\d+)/i.exec(s);
  if (m) return { id: m[1], raw: s };
  if (/^rbxasset:\/\//i.test(s)) return { builtin: true, raw: s };
  if (/^rbxthumb:\/\//i.test(s) || /^rbxgameasset:\/\//i.test(s)) return { builtin: true, raw: s };
  m = /^https?:\/\/[^\s]*?roblox\.com\/(?:v1\/)?asset\/?\?[^\s]*?\bassetversionid=(\d+)/i.exec(s);
  if (m) return { versionId: m[1], raw: s };
  m = /^https?:\/\/[^\s]*?roblox\.com\/(?:v1\/)?asset\/?\?[^\s]*?\bid=(\d+)/i.exec(s);
  if (m) return { id: m[1], raw: s };
  return null;
}

export const refKey = (ref) => (ref.versionId ? `v${ref.versionId}` : `a${ref.id}`);

/** Find every asset reference hiding anywhere in raw model text (fallback for unknown property types). */
export function scanRawRefs(text) {
  const found = new Map();
  const re = /(rbxassetid:\/\/\d+|https?:\/\/[^\s"'<>\x00-\x1f]*?roblox\.com\/(?:v1\/)?asset\/?\?[^\s"'<>\x00-\x1f]+)/gi;
  let m;
  while ((m = re.exec(text))) {
    const ref = parseAssetRef(m[1]);
    if (ref && !ref.builtin) found.set(refKey(ref), ref);
  }
  return [...found.values()];
}

const MESH_PROPS = { MeshPart: 'MeshId', SpecialMesh: 'MeshId', FileMesh: 'MeshId', CharacterMesh: 'MeshId' };
const IMAGE_PROPS = {
  Decal: ['Texture'],
  Texture: ['Texture'],
  Shirt: ['ShirtTemplate'],
  Pants: ['PantsTemplate'],
  ShirtGraphic: ['Graphic'],
};
const SURFACE_MAPS = [
  ['ColorMap', 'color'],
  ['NormalMap', 'normal'],
  ['MetalnessMap', 'metalness'],
  ['RoughnessMap', 'roughness'],
];

// Common BrickColor ids -> sRGB hex (legacy parts that only store BrickColor).
const BRICK = {1:'f2f3f3',5:'d7c59a',9:'e8bac8',11:'80bbdc',18:'cc8e69',21:'c4281c',22:'c470a0',23:'0d69ac',24:'f5cd30',25:'624732',26:'1b2a35',27:'6d6e6c',28:'287f47',29:'a1c48c',37:'4b974b',38:'a05f35',45:'b4d2e4',101:'da867a',102:'6e99ca',104:'6b327c',105:'e29b40',106:'da8541',119:'a4bd47',124:'923978',126:'a5a5cb',133:'d5733d',134:'d8dd56',135:'74869d',141:'27462d',192:'694028',194:'a3a2a5',199:'635f62',208:'e5e4df',217:'7c5c46',226:'fdea8d',1001:'f8f8f8',1002:'cdcdcd',1003:'111111',1004:'ff0000',1005:'ffaf00',1006:'b480ff',1007:'a34b4b',1008:'c1be42',1009:'ffff00',1010:'0000ff',1011:'002060',1012:'2154b9',1013:'04afec',1014:'aa5500',1015:'aa00aa',1016:'ff66cc',1017:'ffaf00',1018:'12eed4',1019:'00ffff',1020:'00ff00',1021:'3a7d15',1022:'7f8e64',1023:'8c5b9f',1024:'afddff',1025:'ffc9c9',1026:'b1a7ff',1027:'9ff3e9',1028:'ccffcc',1029:'ffffcc',1030:'ffcc99',1031:'6225d1',1032:'ff00bf'};
const hex = (h) => ({ r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255 });
const isRgb = (c) => c && typeof c === 'object' && 'r' in c && 'g' in c && 'b' in c && !Array.isArray(c.r);
/** Part colour Roblox shows under / multiplies with the texture: Color3uint8 > Color > BrickColor. */
export function partColor(inst) {
  if (!inst) return null;
  const a = inst.props.get('Color3uint8'), b = inst.props.get('Color');
  if (isRgb(a)) return a;
  if (isRgb(b)) return b;
  const bc = BRICK[inst.props.get('BrickColor')];
  return bc ? hex(bc) : null;
}

const asRef = (v) => (typeof v === 'string' ? parseAssetRef(v) : null);
const vec = (v) => (v && typeof v === 'object' && 'x' in v && 'z' in v && 'y' in v ? v : null);

function surfaceTextures(inst) {
  const tex = [];
  for (const child of inst.children) {
    if (child.className !== 'SurfaceAppearance') continue;
    for (const [prop, role] of SURFACE_MAPS) {
      const ref = asRef(child.props.get(prop));
      if (ref) tex.push({ role, ref, sourceProp: `SurfaceAppearance.${prop}` });
    }
  }
  return tex;
}

function cageRefs(inst) {
  const cages = [];
  for (const child of inst.children) {
    if (child.className === 'WrapLayer') {
      const r = asRef(child.props.get('ReferenceMeshId'));
      const c = asRef(child.props.get('CageMeshId'));
      if (c) cages.push({ role: 'cage', ref: c });
      if (r) cages.push({ role: 'reference', ref: r });
    } else if (child.className === 'WrapTarget') {
      const c = asRef(child.props.get('CageMeshId'));
      if (c) cages.push({ role: 'target-cage', ref: c });
    }
  }
  return cages;
}

/**
 * @param {{instances:object[], rawText?:string}} parsed result of parseModel()
 * @returns {{meshes:object[], images:object[], looseRefs:object[], warnings:string[]}}
 */
export function analyzeModel(parsed) {
  const meshes = [];
  const images = [];
  const claimed = new Set();
  const warnings = [];

  for (const inst of parsed.instances) {
    const cls = inst.className;

    if (MESH_PROPS[cls]) {
      const meshRef = asRef(inst.props.get('MeshId'));
      if (!meshRef) {
        if (inst.props.get('MeshId')) warnings.push(`${instPath(inst)} uses a built-in or unsupported mesh reference.`);
        continue;
      }
      const isMeshPart = cls === 'MeshPart';
      const holder = isMeshPart ? inst : inst.parent || inst;
      const comp = {
        name: isMeshPart ? instName(inst) : instName(holder),
        className: cls,
        path: instPath(inst),
        isMeshPart,
        meshRef,
        scale: !isMeshPart ? vec(inst.props.get('Scale')) : null,
        offset: !isMeshPart ? vec(inst.props.get('Offset')) : null,
        size: isMeshPart ? vec(inst.props.get('Size')) : null,
        color: partColor(holder),
        vertexColor: !isMeshPart ? vec(inst.props.get('VertexColor')) : null,
        cframe: holder.props.get('CFrame') && holder.props.get('CFrame').r ? holder.props.get('CFrame') : null,
        textures: [],
        cageRefs: [],
      };
      const texProp = isMeshPart ? 'TextureID' : cls === 'CharacterMesh' ? 'BaseTextureId' : 'TextureId';
      const texRef = asRef(inst.props.get(texProp)) || (isMeshPart ? asRef(inst.props.get('TextureId')) : null);
      if (texRef) comp.textures.push({ role: 'color', ref: texRef, sourceProp: `${cls}.${texProp}` });
      if (cls === 'CharacterMesh') {
        const ov = asRef(inst.props.get('OverlayTextureId'));
        if (ov) comp.textures.push({ role: 'overlay', ref: ov, sourceProp: 'CharacterMesh.OverlayTextureId' });
      }
      if (isMeshPart) {
        for (const t of surfaceTextures(inst)) {
          // SurfaceAppearance.ColorMap takes priority over the legacy TextureID for 'color'
          const existing = comp.textures.findIndex((x) => x.role === t.role);
          if (existing >= 0) comp.textures.splice(existing, 1);
          comp.textures.push(t);
        }
        comp.cageRefs = cageRefs(inst);
        for (const ch of inst.children) if (ch.className === 'SurfaceAppearance') claimed.add(ch);
      }
      meshes.push(comp);
      continue;
    }

    if (IMAGE_PROPS[cls]) {
      for (const prop of IMAGE_PROPS[cls]) {
        const ref = asRef(inst.props.get(prop));
        if (ref) images.push({ name: instName(inst), className: cls, role: 'texture', ref, sourceProp: `${cls}.${prop}` });
      }
    }
  }

  // SurfaceAppearance not attached to a MeshPart we handled
  for (const inst of parsed.instances) {
    if (inst.className !== 'SurfaceAppearance' || claimed.has(inst)) continue;
    for (const [prop, role] of SURFACE_MAPS) {
      const ref = asRef(inst.props.get(prop));
      if (ref) images.push({ name: `${instName(inst.parent || inst)}_${role}`, className: 'SurfaceAppearance', role, ref, sourceProp: `SurfaceAppearance.${prop}` });
    }
  }

  // References we did not attach to anything (unknown property types, scripts, etc.)
  const used = new Set();
  for (const m of meshes) {
    used.add(refKey(m.meshRef));
    m.textures.forEach((t) => used.add(refKey(t.ref)));
    m.cageRefs.forEach((c) => used.add(refKey(c.ref)));
  }
  images.forEach((i) => used.add(refKey(i.ref)));
  const looseRefs = [];
  if (meshes.length === 0 && images.length === 0 && parsed.rawText) {
    for (const ref of scanRawRefs(parsed.rawText)) if (!used.has(refKey(ref))) looseRefs.push(ref);
  }
  return { meshes, images, looseRefs, warnings };
}
