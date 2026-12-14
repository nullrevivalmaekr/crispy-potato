// LZ4 *block* decompressor (no frame header) - the compression Roblox's binary
// model format uses for its chunks.

export function lz4DecompressBlock(src, uncompressedSize) {
  const dst = new Uint8Array(uncompressedSize);
  const end = src.length;
  let s = 0;
  let d = 0;
  while (s < end) {
    const token = src[s++];

    let litLen = token >>> 4;
    if (litLen === 15) {
      let b;
      do {
        if (s >= end) throw new Error('LZ4: truncated literal length');
        b = src[s++];
        litLen += b;
      } while (b === 255);
    }
    if (s + litLen > end || d + litLen > dst.length) {
      throw new Error('LZ4: literal run out of bounds');
    }
    dst.set(src.subarray(s, s + litLen), d);
    s += litLen;
    d += litLen;

    if (s >= end) break; // the last sequence only has literals

    if (s + 2 > end) throw new Error('LZ4: truncated match offset');
    const offset = src[s] | (src[s + 1] << 8);
    s += 2;
    if (offset === 0 || offset > d) throw new Error('LZ4: invalid match offset');

    let matchLen = token & 15;
    if (matchLen === 15) {
      let b;
      do {
        if (s >= end) throw new Error('LZ4: truncated match length');
        b = src[s++];
        matchLen += b;
      } while (b === 255);
    }
    matchLen += 4;
    if (d + matchLen > dst.length) throw new Error('LZ4: match out of bounds');

    let m = d - offset;
    for (let i = 0; i < matchLen; i++) dst[d++] = dst[m++]; // may overlap on purpose
  }
  if (d !== uncompressedSize) {
    throw new Error(`LZ4: expected ${uncompressedSize} bytes, produced ${d}`);
  }
  return dst;
}
