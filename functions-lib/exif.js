// When a photo was taken, from its JPEG's EXIF data (DateTimeOriginal + SubSecTimeOriginal).
// Used by the studio importer (in the browser) and the gallery API, so a gallery shot on two
// cameras sorts by time, not file name (Tony, 2026-12-04: Candice and Chanu's ceremony).
// The camera's own clock, no time zone: good for ordering, not for showing as a real time.

/** "YYYY-MM-DDTHH:MM:SS.sss" or null. Only the start of the file is needed (the first 128 KB). */
export function exifTakenAt(b) {
  let i = 2;
  if (!b || b[0] !== 0xff || b[1] !== 0xd8) return null;
  while (i + 4 < b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xda || marker === 0xd9) return null; // image data: no EXIF before it
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) return fromTiff(b, i + 10, i + 2 + len);
    i += 2 + len;
  }
  return null;
}

function fromTiff(b, t, end) {
  const le = b[t] === 0x49;
  const u16 = (p) => (le ? b[p] | (b[p + 1] << 8) : (b[p] << 8) | b[p + 1]);
  const u32 = (p) => (le ? (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0 : ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0);
  const ok = (p) => p > t && p + 2 <= Math.min(end, b.length);
  const tags = (ifd) => {
    const out = new Map();
    if (!ok(ifd)) return out;
    for (let k = 0, n = u16(ifd); k < n && ok(ifd + 2 + k * 12 + 12); k++) {
      const e = ifd + 2 + k * 12;
      out.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
    }
    return out;
  };
  const ascii = (e) => {
    if (!e || e.type !== 2) return '';
    const p = e.count <= 4 ? e.at : t + u32(e.at);
    let s = '';
    for (let k = 0; k < e.count && p + k < b.length && b[p + k]; k++) s += String.fromCharCode(b[p + k]);
    return s.trim();
  };
  const ifd0 = tags(t + u32(t + 4));
  const ptr = ifd0.get(0x8769);
  const exif = ptr ? tags(t + u32(ptr.at)) : new Map();
  const when = ascii(exif.get(0x9003)) || ascii(exif.get(0x9004)) || ascii(ifd0.get(0x0132));
  const m = when.match(/^(\d{4}):(\d\d):(\d\d)[ T](\d\d):(\d\d):(\d\d)/);
  if (!m || m[1] === '0000') return null;
  const sub = (ascii(exif.get(0x9291)).replace(/\D/g, '') + '000').slice(0, 3);
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${sub}`;
}
