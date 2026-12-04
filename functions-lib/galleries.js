// MIL Galleries: shared code for the studio's gallery API, the Lightroom plugin's API and the
// client gallery (docs/MIL-Galleries-Spec.md, docs/MIL-Galleries-Phase1-Plan.md).
//
// Storage (wrangler.toml):
//   GALLERY_FILES  R2 bucket mil-galleries (private): full-size originals
//   GALLERY_WEB    R2 bucket mil-galleries-web, public at photos.momentsinlight.co.nz: 2048px + 600px
import { exifTakenAt } from './exif.js';

export const PHOTOS = 'https://photos.momentsinlight.co.nz';
export const SIZES = { original: null, web: 2048, thumb: 600 };
export const TYPES = ['Wedding', 'Portraits', 'Headshots', 'Events'];

/** A long random id (letters and digits) for galleries, images and links. */
export function newId(len = 20) {
  const abc = 'abcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return [...bytes].map((b) => abc[b % abc.length]).join('');
}
export const slugify = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

/** Where each size of an image is kept. */
export function fileKey(galleryId, imageId, size) {
  if (size === 'original') return `galleries/${galleryId}/original/${imageId}.jpg`;
  return `${galleryId}/${imageId}_${SIZES[size]}.jpg`;
}
// v: the web copy's checksum, so a replaced copy gets a new address (they're cached for a year).
export const webUrl = (galleryId, imageId, size = 'web', v = null) => `${PHOTOS}/${fileKey(galleryId, imageId, size)}${v ? `?v=${Number(v).toString(36)}` : ''}`;

// CRC-32 (for ZIP files, worked out once at upload so downloads only copy bytes).
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes, crc = 0) {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---- Settings (defaults Tony can change in the studio) ----
export async function gallerySettings(db) {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = 'galleries'`).first();
  // expiry_from: 'date' (the wedding/shoot date) or 'online' (when it goes online); min_months: at least this
  // long online however old the date (Tony 2026-11-20: 6 months from going online, then the annual keep).
  return { expiry_months: 6, expiry_from: 'online', min_months: 6, extension_price: 4900, extension_months: 12, ...(row ? JSON.parse(row.value) : {}) };
}
const addMonths = (iso, m) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };

// ---- Galleries ----
export async function createGallery(env, input) {
  const db = env.DB;
  const name = String(input.name ?? '').trim().slice(0, 120);
  if (!name) throw new Error('What’s the gallery called?');
  const type = TYPES.includes(input.type) ? input.type : 'Wedding';
  let slug = slugify(input.slug || name) || newId(8);
  // Keep addresses unique: add -2, -3… if needed.
  for (let n = 2; await db.prepare('SELECT 1 FROM photo_galleries WHERE slug = ?1').bind(slug).first(); n++) slug = `${slugify(input.slug || name)}-${n}`;
  const now = new Date().toISOString();
  const id = newId();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(input.event_date ?? '') ? input.event_date : null;
  await db.prepare(`INSERT INTO photo_galleries (id, slug, name, type, event_date, venue, spouse_a, spouse_b, client_id, job_id, source, expires_at, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, ?12, ?12)`)
    .bind(id, slug, name, type, date, String(input.venue ?? '').slice(0, 120), String(input.spouse_a ?? '').slice(0, 60), String(input.spouse_b ?? '').slice(0, 60),
      input.client_id ? Number(input.client_id) : null, input.job_id ? Number(input.job_id) : null, ['studio', 'lightroom', 'pictime'].includes(input.source) ? input.source : 'studio', now).run();
  return { id, slug };
}
/** The expiry a gallery gets when it first goes online (Galleries > Defaults): the free months from its
 *  wedding/shoot date (its own, else its client's), or from today, but at least min_months from today. */
export async function firstExpiry(db, g, s) {
  if (!s.expiry_months) return null;
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
  const date = g.event_date || (g.job_id ? (await db.prepare('SELECT event_date FROM jobs WHERE id = ?1').bind(g.job_id).first())?.event_date : null);
  const from = s.expiry_from === 'date' && date ? addMonths(date, s.expiry_months) : addMonths(today, s.expiry_months);
  const least = addMonths(today, s.min_months ?? 0);
  return from > least ? from : least;
}
/** When a gallery first goes online it gets its expiry date (firstExpiry), then lines up with the
 *  client's other galleries (lineUpExpiry). */
export async function setOnline(env, galleryId) {
  const g = await env.DB.prepare('SELECT status, expires_at, event_date, job_id, client_id FROM photo_galleries WHERE id = ?1').bind(galleryId).first();
  if (!g) throw new Error('That gallery doesn’t exist.');
  const s = await gallerySettings(env.DB);
  const expires = g.expires_at ?? (await firstExpiry(env.DB, g, s));
  await env.DB.prepare(`UPDATE photo_galleries SET status = 'online', expires_at = ?2, updated_at = ?3 WHERE id = ?1`).bind(galleryId, expires, new Date().toISOString()).run();
  return (expires && g.client_id ? await lineUpExpiry(env.DB, g.client_id) : null) ?? expires;
}

/** One expiry date for all of a client's galleries (Tony, 2026-11-20: keeping galleries online is per
 *  client). Their online galleries with an expiry all move to `date`, or, without one, to the latest
 *  of their dates, so a new gallery (e.g. a family shoot after the wedding) keeps the older ones online
 *  free until it expires. Called when a gallery goes online, is linked to a client, or Tony sets a
 *  gallery's expiry date. Returns the shared date (null if none of them expires). */
export async function lineUpExpiry(db, clientId, date = null) {
  if (!clientId) return null;
  const gs = (await db.prepare(`SELECT id, expires_at FROM photo_galleries WHERE client_id = ?1 AND status = 'online' AND expires_at IS NOT NULL`).bind(clientId).all()).results;
  if (!gs.length) return null;
  const until = date ?? gs.reduce((a, g) => (g.expires_at > a ? g.expires_at : a), '');
  const move = gs.filter((g) => g.expires_at !== until);
  const now = new Date().toISOString();
  if (move.length) await db.batch(move.map((g) => db.prepare('UPDATE photo_galleries SET expires_at = ?2, reminded_for = NULL, updated_at = ?3 WHERE id = ?1').bind(g.id, until, now)));
  return until;
}

export async function addSection(env, galleryId, { name, is_bw = 0, source_key = null }) {
  const db = env.DB;
  if (source_key) {
    const have = await db.prepare('SELECT id FROM gallery_sections WHERE gallery_id = ?1 AND source_key = ?2').bind(galleryId, source_key).first();
    if (have) { await db.prepare('UPDATE gallery_sections SET name = ?2 WHERE id = ?1').bind(have.id, String(name).slice(0, 80)).run(); return have.id; }
  }
  const next = await db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 n FROM gallery_sections WHERE gallery_id = ?1').bind(galleryId).first();
  const r = await db.prepare('INSERT INTO gallery_sections (gallery_id, name, sort_order, is_bw, source_key) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING id')
    .bind(galleryId, String(name).slice(0, 80) || 'Photos', next.n, is_bw ? 1 : 0, source_key).first();
  return r.id;
}

/** A new image record (before its files are uploaded). Re-publishing the same Lightroom photo reuses it. */
export async function registerImage(env, galleryId, input) {
  const db = env.DB;
  if (input.lightroom_id) {
    const have = await db.prepare('SELECT id FROM gallery_images WHERE gallery_id = ?1 AND lightroom_id = ?2').bind(galleryId, String(input.lightroom_id)).first();
    if (have) {
      // Width and height from the uploaded JPEG win over what the sender says (see storeFile).
      await db.prepare('UPDATE gallery_images SET section_id = ?2, sort_order = ?3, filename = ?4, width = CASE WHEN has_original = 1 THEN width ELSE ?5 END, height = CASE WHEN has_original = 1 THEN height ELSE ?6 END, checksum = ?7, taken_at = COALESCE(?8, taken_at) WHERE id = ?1')
        .bind(have.id, input.section_id ?? null, Number(input.sort_order ?? 0), String(input.filename ?? '').slice(0, 200), input.width ?? null, input.height ?? null, input.checksum ?? null, input.taken_at ?? null).run();
      return { id: have.id, existing: true };
    }
  }
  const id = newId();
  await db.prepare(`INSERT INTO gallery_images (id, gallery_id, section_id, filename, width, height, sort_order, lightroom_id, checksum, taken_at, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`)
    .bind(id, galleryId, input.section_id ?? null, String(input.filename ?? '').slice(0, 200), input.width ?? null, input.height ?? null, Number(input.sort_order ?? 0),
      input.lightroom_id ? String(input.lightroom_id) : null, input.checksum ?? null, input.taken_at ?? null, new Date().toISOString()).run();
  return { id, existing: false };
}

/** Width and height from a JPEG's frame header (SOF), allowing for EXIF rotation. */
export function jpegSize(b) {
  let i = 2, orientation = 1;
  while (i + 9 < b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78) { // APP1 "Exif": find the orientation tag
      const t = i + 10, le = b[t] === 0x49;
      const u16 = (p) => (le ? b[p] | (b[p + 1] << 8) : (b[p] << 8) | b[p + 1]);
      const u32 = (p) => (le ? (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0 : ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0);
      const ifd = t + u32(t + 4);
      for (let k = 0, n = u16(ifd); k < n; k++) if (u16(ifd + 2 + k * 12) === 0x0112) orientation = u16(ifd + 2 + k * 12 + 8);
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const h = (b[i + 5] << 8) | b[i + 6], w = (b[i + 7] << 8) | b[i + 8];
      return orientation >= 5 ? { width: h, height: w } : { width: w, height: h };
    }
    i += 2 + len;
  }
  return null;
}

/** Store one size of an image (the request body is the JPEG). */
export async function storeFile(env, imageId, size, request) {
  if (!(size in SIZES)) throw new Error('Unknown size.');
  const img = await env.DB.prepare('SELECT id, gallery_id FROM gallery_images WHERE id = ?1').bind(imageId).first();
  if (!img) throw new Error('That image doesn’t exist.');
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length < 100 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('That isn’t a JPEG.');
  const key = fileKey(img.gallery_id, imageId, size);
  if (size === 'original') {
    await env.GALLERY_FILES.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg' } });
    await env.DB.prepare('UPDATE gallery_images SET has_original = 1, bytes = ?2, crc32 = ?3 WHERE id = ?1').bind(imageId, bytes.length, crc32(bytes)).run();
    // The photo's real width and height (as it's shown, after cropping), from the JPEG itself.
    const dims = jpegSize(bytes);
    if (dims) await env.DB.prepare('UPDATE gallery_images SET width = ?2, height = ?3 WHERE id = ?1').bind(imageId, dims.width, dims.height).run();
    // When it was taken (camera clock), if the sender didn't say: galleries can sort by it.
    const taken = exifTakenAt(bytes);
    if (taken) await env.DB.prepare('UPDATE gallery_images SET taken_at = ?2 WHERE id = ?1 AND taken_at IS NULL').bind(imageId, taken).run();
  } else {
    await env.GALLERY_WEB.put(key, bytes, { httpMetadata: { contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000, immutable' } });
    if (size === 'web') await env.DB.prepare('UPDATE gallery_images SET has_web = 1, web_bytes = ?2, web_crc = ?3 WHERE id = ?1').bind(imageId, bytes.length, crc32(bytes)).run();
    else await env.DB.prepare('UPDATE gallery_images SET has_thumb = 1 WHERE id = ?1').bind(imageId).run();
  }
  await env.DB.prepare(`UPDATE gallery_images SET status = 'ready' WHERE id = ?1 AND has_original = 1 AND has_web = 1 AND has_thumb = 1`).bind(imageId).run();
  return { size, bytes: bytes.length };
}

/** A gallery with its sections and images, for the studio. */
export async function galleryDetail(env, galleryId) {
  const db = env.DB;
  const g = await db.prepare('SELECT * FROM photo_galleries WHERE id = ?1').bind(galleryId).first();
  if (!g) return null;
  const sections = (await db.prepare('SELECT * FROM gallery_sections WHERE gallery_id = ?1 ORDER BY sort_order, id').bind(galleryId).all()).results;
  const images = (await db.prepare('SELECT * FROM gallery_images WHERE gallery_id = ?1 ORDER BY sort_order, created_at').bind(galleryId).all()).results
    .map((i) => ({ ...i, web: i.has_web ? webUrl(galleryId, i.id, 'web', i.web_crc) : null, thumb: i.has_thumb ? webUrl(galleryId, i.id, 'thumb', i.web_crc) : null }));
  return { gallery: { ...g, settings: JSON.parse(g.settings || '{}') }, sections, images };
}

/** Sort by time taken (Tony, 2026-12-04): fills in each photo's taken_at from its stored original
 *  (up to `batch` per call, from the id after `after`, so a big gallery takes a few calls), then,
 *  once all are read, orders every section by it (file name breaks ties; no time goes last). */
export async function sortByTime(env, galleryId, after = '', batch = 120) {
  const db = env.DB;
  const todo = (await db.prepare(`SELECT id FROM gallery_images WHERE gallery_id = ?1 AND taken_at IS NULL AND has_original = 1 AND id > ?2 ORDER BY id LIMIT ?3`).bind(galleryId, String(after), batch).all()).results;
  for (const img of todo) {
    const obj = await env.GALLERY_FILES.get(fileKey(galleryId, img.id, 'original'), { range: { offset: 0, length: 131072 } });
    const taken = obj ? exifTakenAt(new Uint8Array(await obj.arrayBuffer())) : null;
    if (taken) await db.prepare('UPDATE gallery_images SET taken_at = ?2 WHERE id = ?1').bind(img.id, taken).run();
  }
  if (todo.length === batch) return { done: false, after: todo[todo.length - 1].id };
  await db.prepare(`UPDATE gallery_images SET sort_order = x.n FROM (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY section_id ORDER BY taken_at IS NULL, taken_at, sort_order, filename) - 1 AS n
      FROM gallery_images WHERE gallery_id = ?1) x
    WHERE gallery_images.id = x.id`).bind(galleryId).run();
  const none = await db.prepare('SELECT COUNT(*) n FROM gallery_images WHERE gallery_id = ?1 AND taken_at IS NULL').bind(galleryId).first();
  await db.prepare('UPDATE photo_galleries SET updated_at = ?2 WHERE id = ?1').bind(galleryId, new Date().toISOString()).run();
  return { done: true, without_time: none.n };
}
