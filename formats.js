// Sniff what a downloaded Roblox asset actually is, from its bytes.
import { latin1 } from './util.js';

const startsWith = (b, ...vals) => vals.every((v, i) => b[i] === v);

/**
 * @returns {{kind:'image'|'mesh'|'model'|'unknown', ext:string, mime?:string, container?:string, version?:string}}
 */
export function detectFormat(b) {
  if (!b || b.length < 4) return { kind: 'unknown', ext: 'bin' };

  if (startsWith(b, 0x89, 0x50, 0x4e, 0x47)) return { kind: 'image', ext: 'png', mime: 'image/png' };
  if (startsWith(b, 0xff, 0xd8, 0xff)) return { kind: 'image', ext: 'jpg', mime: 'image/jpeg' };
  if (startsWith(b, 0x47, 0x49, 0x46, 0x38)) return { kind: 'image', ext: 'gif', mime: 'image/gif' };
  if (b.length > 12 && latin1(b, 0, 4) === 'RIFF' && latin1(b, 8, 12) === 'WEBP') {
    return { kind: 'image', ext: 'webp', mime: 'image/webp' };
  }
  if (startsWith(b, 0x42, 0x4d)) return { kind: 'image', ext: 'bmp', mime: 'image/bmp' };

  const head = latin1(b, 0, Math.min(b.length, 64));
  if (head.startsWith('<roblox!')) return { kind: 'model', ext: 'rbxm', container: 'binary' };
  const trimmed = head.replace(/^﻿|^\xEF\xBB\xBF/, '').trimStart();
  if (trimmed.startsWith('<roblox') || trimmed.startsWith('<?xml')) {
    return { kind: 'model', ext: 'rbxmx', container: 'xml' };
  }
  const mv = /^version (\d+\.\d\d)/.exec(head);
  if (mv) return { kind: 'mesh', ext: 'mesh', version: mv[1] };

  // Legacy "Package" assets (classic body-part bundles) are just "123;456;789"
  if (b.length < 4096) {
    const txt = latin1(b).trim();
    if (/^\d+(\s*;\s*\d+)*;?$/.test(txt)) {
      return { kind: 'package', ext: 'txt', ids: txt.split(';').map((s) => s.trim()).filter(Boolean) };
    }
  }

  return { kind: 'unknown', ext: 'bin' };
}
