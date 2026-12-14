'use strict';
/* Pure helpers for the Aquaration desktop app (no Electron here, so they can be unit tested with plain node). */

const DEFAULT_SETTINGS = { serverUrl: 'https://toxim.win', fullscreen: false, quality: 'high', sens: 1, fps: false, vflip: true, lastUser: '' };

/* Accepts "toxim.win", "localhost:3000", "http://192.168.1.5:3000/anything" ... returns "https://host[:port]" or null. */
function normalizeServer(input) {
  let s = String(input == null ? '' : input).trim();
  if (!s || s.length > 200 || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    const local = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\])(:\d+)?(\/|$)/i.test(s);
    s = (local ? 'http://' : 'https://') + s;
  }
  let u; try { u = new URL(s); } catch (e) { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname || u.username || u.password) return null;
  return u.origin;
}

/* aquaration://play/123  ->  "123"   (anything else -> null) */
function parseDeepLink(raw) {
  const m = /^aquaration:\/\/play\/(\d{1,9})\/?$/i.exec(String(raw || '').trim());
  return m ? m[1] : null;
}
const placeId = v => (/^\d{1,9}$/.test(String(v)) ? String(v) : '0');

/* Picks the session cookie out of Set-Cookie header values -> { name, value, maxAge } or null */
function parseSessionCookie(headers, name) {
  for (const h of [].concat(headers || [])) {
    const parts = String(h).split(';').map(x => x.trim());
    const i = parts[0].indexOf('=');
    if (i > 0 && parts[0].slice(0, i) === name) {
      const ma = parts.find(p => /^max-age=/i.test(p));
      return { name, value: parts[0].slice(i + 1), maxAge: ma ? Math.max(0, parseInt(ma.split('=')[1], 10) || 0) : 0 };
    }
  }
  return null;
}

function cleanSettings(raw, base) {
  const s = Object.assign({}, DEFAULT_SETTINGS, base || {});
  if (!raw || typeof raw !== 'object') return s;
  if (typeof raw.serverUrl === 'string') { const n = normalizeServer(raw.serverUrl); if (n) s.serverUrl = n; }
  if (typeof raw.fullscreen === 'boolean') s.fullscreen = raw.fullscreen;
  if (['low', 'medium', 'high'].includes(raw.quality)) s.quality = raw.quality;
  if (typeof raw.sens === 'number' && raw.sens >= 0.4 && raw.sens <= 2.5) s.sens = raw.sens;
  if (typeof raw.fps === 'boolean') s.fps = raw.fps;
  if (typeof raw.vflip === 'boolean') s.vflip = raw.vflip;
  if (typeof raw.lastUser === 'string') s.lastUser = raw.lastUser.slice(0, 254);
  return s;
}

module.exports = { DEFAULT_SETTINGS, normalizeServer, parseDeepLink, placeId, parseSessionCookie, cleanSettings };
