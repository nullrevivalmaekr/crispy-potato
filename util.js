// Small shared helpers. No DOM or chrome.* usage so this runs in Node tests too.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Error with a machine-readable code so the UI can show a friendly message. */
export class RobloxError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'RobloxError';
    this.code = code;
    this.status = status;
  }
}

/** Marks a file/feature we recognise but deliberately cannot convert. */
export class UnsupportedError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'UnsupportedError';
    this.code = code;
  }
}

/** Make a string safe to use as a file or folder name. */
export function safeName(s, fallback = 'asset') {
  let t = String(s ?? '')
    .normalize('NFKD')
    .replace(/[^\w\-. ()]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 60)
    .trim();
  if (!/[A-Za-z0-9]/.test(t)) t = fallback;
  return t;
}

/** Decode bytes as latin1 (1 byte = 1 char). Used for header sniffing and raw string scans. */
export function latin1(bytes, start = 0, end = bytes.length) {
  let out = '';
  const CH = 0x8000;
  for (let i = start; i < end; i += CH) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + CH, end)));
  }
  return out;
}

export function formatBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/** Run fn over items with at most `limit` in flight; preserves result order. */
export async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Hands out unique file names inside one folder/zip. */
export class NameAllocator {
  constructor() {
    this.used = new Set();
  }
  take(path) {
    const lower = path.toLowerCase();
    if (!this.used.has(lower)) {
      this.used.add(lower);
      return path;
    }
    const dot = path.lastIndexOf('.');
    const base = dot > path.lastIndexOf('/') ? path.slice(0, dot) : path;
    const ext = dot > path.lastIndexOf('/') ? path.slice(dot) : '';
    for (let i = 2; ; i++) {
      const cand = `${base}_${i}${ext}`;
      if (!this.used.has(cand.toLowerCase())) {
        this.used.add(cand.toLowerCase());
        return cand;
      }
    }
  }
}
