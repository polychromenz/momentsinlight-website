import { ask, askText } from './dialogs';
// The studio's gallery page (src/pages/studio/gallery.astro): photos, adding photos, details, sharing.
import { plan, run, type Plan } from './gallery-import';

const $ = <T extends HTMLElement = HTMLElement>(s: string, el: ParentNode = document) => el.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string, el: ParentNode = document) => [...el.querySelectorAll<T>(s)];
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const day = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-NZ', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const id = new URLSearchParams(location.search).get('id') ?? '';
let d: any = null; // { gallery, sections, images, url, types }
let links: any[] = [];
let codeUrl = '';
const selected = new Set<string>();
let lastClicked = '';

function toast(msg: string, error = false) {
  const t = $('.s-toast'); t.textContent = msg; t.classList.toggle('error', error); t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 4500);
}
async function api(url: string, method = 'GET', body?: unknown) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Something went wrong (${r.status}).`);
  return j;
}
const tryApi = async (url: string, method: string, body?: unknown) => { try { return await api(url, method, body); } catch (e) { toast((e as Error).message, true); return null; } };

// ---- Tabs ----
function tab(name: string) {
  $$('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  $$('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== name));
  const u = new URL(location.href); u.searchParams.set('tab', name); history.replaceState(null, '', u);
  if (name === 'sharing') loadLinks();
  if (name === 'lists') loadLists();
  if (name === 'albums') loadAlbums();
  if (name === 'activity') loadActivity();
}

// ---- Activity: who has visited and downloaded (functions/api/studio/galleries/insights.js) ----
async function loadActivity() {
  const r = await fetch(`/api/studio/galleries/insights?gallery=${encodeURIComponent(id)}`).catch(() => null);
  const a = r?.ok ? await r.json().catch(() => null) : null;
  if (!a) { $('.ga-act-people').innerHTML = '<p class="muted">Couldn’t load the activity.</p>'; return; }
  const when = (iso: string) => new Date(iso).toLocaleString('en-NZ', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const KIND: Record<string, string> = { main_client: 'Couple', invited: 'Invited', guest: 'Guest', vendor: 'Vendor', list_share: 'Shared list' };
  $('.ga-act-people').innerHTML = a.people.length ? `<div class="act-wrap"><table class="act-tbl"><thead><tr><th>Who</th><th>Link</th><th class="r">Views</th><th class="r">Downloaded</th><th>First seen</th><th>Last seen</th></tr></thead><tbody>${a.people.map((p: any) => `<tr>
      <td>${esc(p.name || '–')}${p.email ? `<br><small>${esc(p.email)}${p.marketing ? ' · ✓ marketing' : ''}</small>` : ''}</td><td>${esc(KIND[p.role] ?? p.role)}${p.link_name ? ` <small>${esc(p.link_name)}</small>` : ''}</td>
      <td class="r">${p.views}</td><td class="r">${p.photos || '–'}</td><td>${when(p.first_seen)}</td><td>${when(p.last_seen)}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted">Nobody yet. Once the gallery is online and shared, visitors show here.</p>';
  $('.ga-act-recent').innerHTML = a.recent.length ? a.recent.map((e: any) => `<li><small>${when(e.at)}</small> ${esc(e.who)} ${e.type === 'view' ? 'opened the gallery' : `downloaded ${e.photos} photo${e.photos === 1 ? '' : 's'}${e.size ? ` (${e.size === 'original' ? 'full size' : 'web size'})` : ''}`}</li>`).join('') : '<li class="muted">Nothing yet.</li>';
}

// ---- Albums (Seldex Boutique Books designed in the studio: src/pages/studio/gallery-album.astro) ----
async function loadAlbums() {
  const r = await tryApi(`/api/studio/galleries/albums?gallery=${encodeURIComponent(id)}`, 'GET');
  if (!r) return;
  const shape = (a: any) => (a.orientation === 'square' ? 'square' : a.orientation);
  $('.ga-albums').innerHTML = r.albums.map((a: any) => `<div class="card ga-list"><div class="top"><span><strong>${esc(a.name)}</strong> <small>Boutique Book ${esc(a.size.replace('x', ' × '))}″ ${esc(shape(a))} · ${a.spreads} spreads</small></span>
      <span><small>Changed ${day(a.updated_at)}${a.exported_at ? ` · files made ${day(a.exported_at)}` : ''}</small></span></div>
      <div class="btns"><a class="s-btn s-btn--solid" href="/studio/gallery-album?id=${a.id}">Design</a><button type="button" class="s-btn s-btn--quiet" data-del-album="${a.id}">Delete</button></div></div>`).join('')
    || '<div class="card"><p>No albums yet.</p></div>';
}
{
  const f = $<HTMLFormElement>('[data-album-form]');
  const orient = () => {
    const sq = ['12x12', '10x10'].includes($<HTMLSelectElement>('[name="size"]', f).value);
    $<HTMLSelectElement>('[name="orientation"]', f).innerHTML = sq ? '<option value="square">Square</option>' : '<option value="portrait">Portrait (upright)</option><option value="landscape">Landscape (wide)</option>';
  };
  $('[name="size"]', f).addEventListener('change', orient);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await tryApi('/api/studio/galleries/albums', 'POST', { gallery_id: id, ...Object.fromEntries(new FormData(f)) });
    if (r) location.href = `/studio/gallery-album?id=${r.album.id}`;
  });
  document.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-del-album]');
    if (b && (await ask('Delete this album design? The photos stay in the gallery.')) && (await tryApi('/api/studio/galleries/albums', 'DELETE', { id: Number(b.dataset.delAlbum) }))) loadAlbums();
  });
}

// ---- Lists (favourites, lists and selections the couple and guests make) ----
const KIND: Record<string, string> = { favourites: 'Favourites', custom: 'List', selection_request: 'Selection request' };
async function loadLists() {
  const [r, l] = await Promise.all([tryApi(`/api/studio/galleries/lists?gallery_id=${id}`, 'GET'), tryApi(`/api/studio/galleries/links?gallery_id=${id}`, 'GET')]);
  if (!r || !l) return;
  const f = $<HTMLFormElement>('[data-request]');
  $<HTMLSelectElement>('[name="link_id"]', f).innerHTML = l.links.filter((x: any) => ['main_client', 'invited'].includes(x.kind)).map((x: any) => `<option value="${x.id}">${esc(x.name)}</option>`).join('');
  $<HTMLSelectElement>('[name="purpose"]', f).innerHTML = Object.entries(r.purposes).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  const thumbOf = (pid: string) => d.images.find((i: any) => i.id === pid)?.thumb;
  $('.ga-lists').innerHTML = r.lists.map((x: any) => {
    const names = x.photos.map((p: any) => (p.filename || '').replace(/\.jpe?g$/i, ''));
    const req = x.kind === 'selection_request';
    return `<div class="card ga-list" data-list="${x.id}">
      <div class="top"><span><span class="kind" style="font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--green)">${KIND[x.kind] ?? x.kind}</span> <strong>${esc(x.name)}</strong> <small>${esc(x.owner)}</small></span>
        <span>${x.photos.length} photo${x.photos.length === 1 ? '' : 's'}${x.status === 'submitted' ? ` · <strong>sent ${day(x.submitted_at)}</strong>` : ''}</span></div>
      <p class="meta">${[x.purpose ? r.purposes[x.purpose] : '', req && (x.min_count || x.max_count) ? `${x.min_count ?? 0} to ${x.max_count ?? 'any'}` : '', x.deadline ? `by ${day(x.deadline)}` : '', x.instructions].filter(Boolean).map(esc).join(' · ')}</p>
      ${x.note ? `<p class="note">${esc(x.note)}</p>` : ''}
      ${x.photos.length ? `<div class="strip">${x.photos.slice(0, 40).map((p: any) => thumbOf(p.id) ? `<img src="${esc(thumbOf(p.id))}" alt="" loading="lazy" title="${esc(p.filename)}" />` : '').join('')}</div>
      <p class="names">${names.map(esc).join(', ')}</p>` : ''}
      <div class="btns">${names.length ? `<button type="button" class="s-btn" data-copy="${esc(names.join(' '))}">Copy file names for Lightroom</button>` : ''}
        ${x.status !== 'open' ? '<button type="button" class="s-btn s-btn--quiet" data-reopen>Reopen so they can change it</button>' : ''}
        <button type="button" class="s-btn s-btn--quiet" data-del-list>Delete</button></div></div>`;
  }).join('') || '<div class="card"><p>No favourites or lists yet. They appear here as the couple and guests make them.</p></div>';
}
$('[data-request]').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = { gallery_id: id, action: 'request', ...Object.fromEntries(new FormData(e.target as HTMLFormElement)) };
  if (await tryApi('/api/studio/galleries/lists', 'POST', body)) { toast('Added. They’ll see it in their Favourites & lists.'); loadLists(); }
});
document.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  const card = t.closest<HTMLElement>('[data-list]');
  if (!card) return;
  const lid = Number(card.dataset.list);
  if (t.closest('[data-reopen]') && (await tryApi('/api/studio/galleries/lists', 'POST', { gallery_id: id, action: 'reopen', id: lid }))) { toast('Reopened.'); loadLists(); }
  if (t.closest('[data-del-list]') && await ask('Delete this list? The photos stay in the gallery.') && (await tryApi('/api/studio/galleries/lists', 'DELETE', { gallery_id: id, id: lid }))) loadLists();
});

// ---- Loading and the header ----
async function load() {
  try { d = await api(`/api/studio/galleries/gallery?id=${id}`); } catch (e) { $('h1').textContent = (e as Error).message; return; }
  const g = d.gallery;
  document.title = `${g.name} · Moments Studio`;
  $('h1').textContent = g.name;
  const ready = d.images.filter((i: any) => i.status === 'ready').length;
  const status = g.status === 'online' && g.expires_at && g.expires_at < new Date().toLocaleDateString('en-CA') ? 'expired' : g.status;
  $('.ga-sub').innerHTML = [esc(g.type), g.event_date ? day(g.event_date) : '', `<span class="st st--${status}">${{ online: 'Online', draft: 'Draft', offline: 'Offline', expired: 'Expired' }[status as string]}</span>`, `${ready} photo${ready === 1 ? '' : 's'}${d.images.length > ready ? ` (+${d.images.length - ready} not finished)` : ''}`].filter(Boolean).join(' · ');
  $<HTMLAnchorElement>('[data-preview]').href = `/g/${g.slug}?preview=1`;
  $('[data-online]').hidden = g.status === 'online';
  drawPhotos();
  fillDetails();
  fillInto();
}

// ---- Photos ----
const sorted = () => [...d.sections].sort((a: any, b: any) => a.sort_order - b.sort_order || a.id - b.id);
const inSection = (sid: number) => d.images.filter((i: any) => i.section_id === sid).sort((a: any, b: any) => a.sort_order - b.sort_order);
const flat = () => sorted().flatMap((s: any) => inSection(s.id));

// Photo size in the grid (Small / Medium / Large), remembered on this computer.
let thumbH = (() => { try { return Number(localStorage.getItem('ga-thumb')) || 120; } catch { return 120; } })();
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-size]');
  if (!b) return;
  thumbH = Number(b.dataset.size);
  try { localStorage.setItem('ga-thumb', String(thumbH)); } catch {}
  drawPhotos();
});

function thumb(i: any) {
  const w = Math.round((thumbH * (i.width || 3)) / (i.height || 2));
  const cover = d.gallery.cover_image_id === i.id;
  if (i.status !== 'ready') return `<div class="th wait" data-id="${i.id}" draggable="true">not finished</div>`;
  return `<div class="th${i.is_hero ? ' hero' : ''}${i.hidden ? ' hid' : ''}${selected.has(i.id) ? ' sel' : ''}" data-id="${i.id}" draggable="true" style="width:${w}px;height:${thumbH}px" title="${esc(i.filename)}">
    <img src="${esc(i.thumb)}" alt="" loading="lazy" />
    <span class="marks">${i.is_hero ? '<span class="hero-mark">★</span>' : ''}${cover ? '<span>Cover</span>' : ''}${i.hidden ? '<span>Hidden</span>' : ''}${d.picks?.[i.id] ? `<span class="ad-mark" title="${d.picks[i.id] === 'added' ? 'In Google Ads' : 'Picked for Google Ads'}">Ad</span>` : ''}${d.social?.includes(i.id) ? '<span class="so-mark" title="Marked for social media posts">Social</span>' : ''}${d.blog?.includes(i.id) ? '<span class="so-mark bl-mark" title="Marked for blog posts">Blog</span>' : ''}</span>
    <span class="tools"><button type="button" class="star" data-t="hero" title="${i.is_hero ? 'Not a highlight' : 'Highlight (a row of its own)'}">${i.is_hero ? '☆' : '★'}</button><button type="button" data-t="cover" title="Use as the cover">◎</button><button type="button" data-t="hide" title="${i.hidden ? 'Show' : 'Hide'}">${i.hidden ? '◉' : '⊘'}</button><button type="button" class="ad-t" data-t="ad" title="${d.ads_blocked ? esc(d.ads_blocked) : d.picks?.[i.id] ? 'Not for Google Ads' : 'Use in Google Ads (only you see this)'}"${d.ads_blocked && !d.picks?.[i.id] ? ' disabled' : ''}>Ad</button><button type="button" class="so-t" data-t="social" title="${d.ads_blocked ? esc(d.ads_blocked.replace('no ads', 'no marketing')) : d.social?.includes(i.id) ? 'Not for social media' : 'Use in social media posts (only you see this)'}"${d.ads_blocked && !d.social?.includes(i.id) ? ' disabled' : ''}>S</button><button type="button" class="so-t bl-t" data-t="blog" title="${d.blog?.includes(i.id) ? 'Not for the blog' : 'Use in a blog post (only you see this)'}">B</button><button type="button" class="so-t all-t" data-t="all3" title="Mark for Google Ads, social media and the blog (already marked: stays marked)">All</button></span></div>`;
}
function drawPhotos() {
  const secs = sorted();
  // The bar of section names at the top, to jump to one.
  const jump = $('.sec-jump');
  jump.hidden = secs.length < 2;
  jump.innerHTML = secs.map((s: any) => `<button type="button" data-jump="${s.id}">${esc(s.name)}<small>${inSection(s.id).length}</small></button>`).join('');
  document.querySelectorAll<HTMLElement>('[data-size]').forEach((b) => b.classList.toggle('on', Number(b.dataset.size) === thumbH));
  $('.sec-order').hidden = secs.length < 2;
  $('.ga-sections').innerHTML = secs.map((s: any, n: number) => {
    const list = inSection(s.id);
    return `<div class="ga-sec${s.hidden ? ' hidden-sec' : ''}" data-sec="${s.id}">
      <div class="sec-head"><input class="sec-name" value="${esc(s.name)}" aria-label="Section name" /><small>${list.length} photo${list.length === 1 ? '' : 's'}</small><button type="button" class="s-btn s-btn--quiet sec-all" data-sec-all="${s.id}">${list.length && list.every((i: any) => selected.has(i.id)) ? 'Unselect all' : 'Select all'}</button><span class="sp"></span>
        <label><input type="checkbox" data-bw ${s.is_bw ? 'checked' : ''}/> B+W</label>
        <label><input type="checkbox" data-hidesec ${s.hidden ? 'checked' : ''}/> Hidden</label>
        <button type="button" data-up ${n === 0 ? 'disabled' : ''} title="Move up">↑</button><button type="button" data-down ${n === secs.length - 1 ? 'disabled' : ''} title="Move down">↓</button>
        <button type="button" data-delsec title="Delete this section">Delete</button></div>
      <div class="thumbs" data-drop="${s.id}">${list.map(thumb).join('') || '<small class="hint">No photos. Drag some here, or add photos.</small>'}</div></div>`;
  }).join('') || '<div class="card"><p>No photos yet. Use <strong>Add photos</strong> to bring in a Pic-Time download.</p></div>';
  // Photos in no section (shouldn't happen) are shown so they can be moved.
  const loose = d.images.filter((i: any) => !d.sections.some((s: any) => s.id === i.section_id));
  if (loose.length) $('.ga-sections').insertAdjacentHTML('beforeend', `<div class="ga-sec"><div class="sec-head"><strong>Not in a section</strong></div><div class="thumbs">${loose.map(thumb).join('')}</div></div>`);
  selbar();
}
function selbar() {
  const n = selected.size;
  $('.ga-selbar').hidden = !n;
  $('.sel-n').textContent = `${n} selected`;
  $<HTMLSelectElement>('[data-move]').innerHTML = `<option value="">a section…</option>${sorted().map((s: any) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}`;
}
/** Ad + Social + Blog: marks the photos for all three (nothing is unmarked). Ads and social are left
 *  out when the couple said no to marketing; the blog is still fine. */
async function markAll3(ids: string[]) {
  const done: string[] = [];
  if (!d.ads_blocked) {
    const a = await tryApi('/api/studio/ads/picks', 'POST', { action: 'pick', gallery_id: id, image_ids: ids });
    if (a) { d.picks = a.picks; done.push('Google Ads'); }
    const so = await tryApi('/api/studio/social', 'POST', { action: 'mark', gallery_id: id, image_ids: ids, on: true });
    if (so) { d.social = so.marked; done.push('social media'); }
  }
  const bl = await tryApi('/api/studio/blog-photos', 'POST', { action: 'mark', gallery_id: id, image_ids: ids, on: true });
  if (bl) { d.blog = bl.marked; done.push('the blog'); }
  drawPhotos();
  if (done.length) toast(`${ids.length} photo${ids.length === 1 ? '' : 's'} marked for ${done.join(', ').replace(/, ([^,]*)$/, ' and $1')}.${d.ads_blocked ? ' (No ads or social: the couple said no to marketing.)' : ''}`);
}

async function patch(ids: string[], set: Record<string, unknown>) {
  if (!(await tryApi('/api/studio/galleries/photos', 'PATCH', { gallery_id: id, ids, set }))) return;
  for (const i of d.images) if (ids.includes(i.id)) Object.assign(i, set);
  drawPhotos();
}

// Reorder sections: a pop-up list with drag handles (pointer events, so mouse and touch both work).
function orderDialog() {
  const dlg = $<HTMLDialogElement>('[data-order-dlg]');
  $('.order-list', dlg).innerHTML = sorted().map((s: any) => `<li data-oid="${s.id}"><span class="grip" aria-hidden="true">⋮⋮</span><span class="oname">${esc(s.name)}</span><small>${inSection(s.id).length}</small>
    <span class="omove"><button type="button" data-omove="-1" aria-label="Move up">↑</button><button type="button" data-omove="1" aria-label="Move down">↓</button></span></li>`).join('');
  dlg.showModal();
}
let grabbed: HTMLElement | null = null;
document.addEventListener('pointerdown', (e) => {
  const grip = (e.target as HTMLElement).closest<HTMLElement>('.order-list .grip, .order-list .oname');
  if (!grip) return;
  grabbed = grip.closest('li');
  grabbed!.classList.add('dragging');
  (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  e.preventDefault();
});
document.addEventListener('pointermove', (e) => {
  if (!grabbed) return;
  const list = grabbed.parentElement!;
  const items = [...list.children].filter((x) => x !== grabbed) as HTMLElement[];
  const after = items.find((x) => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
  if (after) list.insertBefore(grabbed, after); else list.appendChild(grabbed);
  // Keep scrolling when dragging near the edges of a long list.
  const box = list.closest('.order-box')!.getBoundingClientRect();
  if (e.clientY < box.top + 40) list.closest('.order-box')!.scrollBy(0, -12);
  if (e.clientY > box.bottom - 40) list.closest('.order-box')!.scrollBy(0, 12);
});
const drop = () => { grabbed?.classList.remove('dragging'); grabbed = null; };
document.addEventListener('pointerup', drop);
document.addEventListener('pointercancel', drop);
document.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('[data-order-open]')) return orderDialog();
  // Sort by time taken (Tony, 2026-12-04): each section in camera-time order, e.g. when a second
  // camera's photos all landed at the end. Reads the times from the stored originals.
  const st = t.closest<HTMLButtonElement>('[data-sort-time]');
  if (st) {
    if (!await ask('Put the photos in every section in the order they were taken? Any order you’ve set by hand in this gallery will be replaced. (It goes by the camera clocks, so both cameras need to have been set to the same time.)')) return;
    st.disabled = true;
    const label = st.textContent;
    let after = '', n = 0, r: any;
    do {
      st.textContent = `Reading times… ${n}`;
      r = await tryApi('/api/studio/galleries/photos', 'POST', { action: 'sort_by_time', gallery_id: id, after });
      if (!r) break;
      after = r.after ?? ''; n += 120;
    } while (!r.done);
    st.textContent = label; st.disabled = false;
    if (r?.done) { await load(); toast(r.without_time ? `Sorted. ${r.without_time} photo${r.without_time === 1 ? '' : 's'} had no time in the file, so they’re at the end of their sections.` : 'Sorted by time taken.'); }
    return;
  }
  const mv = t.closest<HTMLElement>('[data-omove]');
  if (mv) {
    const li = mv.closest('li')!;
    if (mv.dataset.omove === '-1' && li.previousElementSibling) li.parentElement!.insertBefore(li, li.previousElementSibling);
    if (mv.dataset.omove === '1' && li.nextElementSibling) li.parentElement!.insertBefore(li.nextElementSibling, li);
    return;
  }
  if (t.closest('[data-order-save]')) {
    const order = $$('.order-list li').map((li) => Number(li.dataset.oid));
    if (await tryApi('/api/studio/galleries/sections', 'PUT', { gallery_id: id, order })) {
      order.forEach((sid: number, k: number) => (d.sections.find((x: any) => x.id === sid).sort_order = k));
      $<HTMLDialogElement>('[data-order-dlg]').close();
      drawPhotos();
      toast('Section order saved.');
    }
  }
});

// Dragging photos (the selection, if the dragged photo is in it).
let dragging: string[] = [];
document.addEventListener('dragstart', (e) => {
  const th = (e.target as HTMLElement).closest<HTMLElement>('.th');
  if (!th) return;
  dragging = selected.has(th.dataset.id!) ? flat().filter((i: any) => selected.has(i.id)).map((i: any) => i.id) : [th.dataset.id!];
  e.dataTransfer!.effectAllowed = 'move';
  e.dataTransfer!.setData('text/plain', dragging.join(','));
});
const clearMarks = () => $$('.drop-before, .drop-after, .over').forEach((x) => x.classList.remove('drop-before', 'drop-after', 'over'));
document.addEventListener('dragover', (e) => {
  const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-drop]');
  if (!zone || !dragging.length) return;
  e.preventDefault();
  clearMarks();
  zone.classList.add('over');
  const th = (e.target as HTMLElement).closest<HTMLElement>('.th');
  if (th && !dragging.includes(th.dataset.id!)) {
    const r = th.getBoundingClientRect();
    th.classList.add(e.clientX < r.left + r.width / 2 ? 'drop-before' : 'drop-after');
  }
});
document.addEventListener('dragend', () => { clearMarks(); dragging = []; });
document.addEventListener('drop', async (e) => {
  const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-drop]');
  if (!zone || !dragging.length) return;
  e.preventDefault();
  const sid = Number(zone.dataset.drop);
  const mark = zone.querySelector<HTMLElement>('.drop-before, .drop-after');
  clearMarks();
  const order = inSection(sid).map((i: any) => i.id).filter((x: string) => !dragging.includes(x));
  let at = order.length;
  if (mark) at = order.indexOf(mark.dataset.id!) + (mark.classList.contains('drop-after') ? 1 : 0);
  order.splice(at, 0, ...dragging);
  const moved = dragging;
  dragging = [];
  if (!(await tryApi('/api/studio/galleries/photos', 'PATCH', { gallery_id: id, section_id: sid, order }))) return;
  order.forEach((x: string, n: number) => { const i = d.images.find((y: any) => y.id === x); i.section_id = sid; i.sort_order = n; });
  drawPhotos();
  if (moved.length > 1) toast(`Moved ${moved.length} photos.`);
});

// ---- Add photos ----
// The section photos go into: '' = make sections from the folder names, a section's name, or a new one.
const FOLDERS = '';
const NEW = '__new__';
function fillInto() {
  const sel = $<HTMLSelectElement>('[data-into]');
  const keep = sel.value;
  const names = [...new Set(sorted().map((s: any) => s.name as string))];
  sel.innerHTML = `<option value="${FOLDERS}">Use folder names</option>${names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}<option value="${NEW}">New section…</option>`;
  sel.value = names.includes(keep) ? keep : FOLDERS;
}
// Photos chosen one by one have no folder, so "Use folder names" puts them in Photos.
const into = (folder: boolean) => $<HTMLSelectElement>('[data-into]').value || (folder ? undefined : 'Photos');
let current: { files: File[]; into?: string } | null = null;
let busy = false;
let stop = false;
const skippedNote = (list: string[]) => {
  const web = list.find((x) => /web or social copies/.test(x));
  const other = list.filter((x) => x !== web).length;
  const bits = [other ? (other === 1 ? '1 file that isn’t a JPEG' : `${other} files that aren’t JPEGs`) : '', web ?? ''].filter(Boolean);
  return bits.length ? `<p class="hint">Skipped ${bits.join(' and ')}.</p>` : '';
};
function showPlan(p: Plan) {
  const box = $('.ga-plan');
  box.hidden = false;
  const todo = p.jobs.length;
  const mb = Math.round(p.jobs.reduce((a, j) => a + j.file.size, 0) / 1e6);
  box.innerHTML = `<h2>Ready to add</h2>
    <table><thead><tr><th>Section</th><th>Photos</th><th>Already here</th><th></th></tr></thead><tbody>
    ${p.sections.map((s) => `<tr><td>${esc(s.name)}</td><td>${s.files}</td><td>${s.done}</td><td>${s.is_bw ? 'B+W' : ''}</td></tr>`).join('')}</tbody></table>
    ${skippedNote(p.skipped)}
    <p>${todo ? `${todo} photo${todo === 1 ? '' : 's'} to send (${mb.toLocaleString('en-NZ')} MB).` : 'Everything here is already in the gallery.'}</p>
    <div class="bar"><span></span></div><p class="prog hint"></p><div class="fails"></div>
    ${todo ? '<button type="button" class="s-btn s-btn--solid" data-start>Start</button> <button type="button" class="s-btn" data-stop hidden>Stop</button>' : ''}`;
}
// Dropping a folder (or photos) on the Add photos box: Chrome doesn't ask "Upload 100 files to this
// site?" for a drop. Each file gets its path inside the dropped folder, as "Choose a folder…" gives.
async function droppedFiles(items: DataTransferItemList): Promise<File[]> {
  const out: File[] = [];
  const walk = async (entry: any, path: string): Promise<void> => {
    if (entry.isFile) {
      const f: File = await new Promise((ok, no) => entry.file(ok, no));
      Object.defineProperty(f, 'webkitRelativePath', { value: path + f.name });
      out.push(f);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      // readEntries hands them over in batches (100 at a time in Chrome) until it returns none.
      for (;;) {
        const batch: any[] = await new Promise((ok, no) => reader.readEntries(ok, no));
        if (!batch.length) break;
        for (const e of batch) await walk(e, `${path}${entry.name}/`);
      }
    }
  };
  const entries = [...items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  for (const e of entries) await walk(e, '');
  return out;
}
const dropBox = $('[data-drop]');
dropBox.addEventListener('dragover', (e) => { e.preventDefault(); dropBox.classList.add('over'); });
dropBox.addEventListener('dragleave', () => dropBox.classList.remove('over'));
dropBox.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropBox.classList.remove('over');
  if (busy || !e.dataTransfer) return;
  const files = await droppedFiles(e.dataTransfer.items);
  if (!files.length) return toast('Nothing to add there.', true);
  // A folder: folder names (or the chosen section); loose photos: the chosen section, else Photos.
  choose(files, into(files.some((f) => f.webkitRelativePath.includes('/'))));
});

function choose(files: File[], into?: string) {
  current = { files, into };
  plan(files, d, into).then(showPlan);
}
async function start() {
  if (!current || busy) return;
  busy = true; stop = false;
  const p = await plan(current.files, d, current.into);
  $('[data-start]').hidden = true; $('[data-stop]').hidden = false;
  const t0 = Date.now();
  const res = await run(id, p, d, (pr) => {
    $<HTMLElement>('.bar span').style.width = `${pr.total ? (pr.done / pr.total) * 100 : 100}%`;
    const secs = (Date.now() - t0) / 1000;
    const rate = pr.bytes / 1e6 / Math.max(1, secs);
    const left = pr.done ? ((pr.total - pr.done) * secs) / pr.done : 0;
    $('.prog').textContent = `${pr.done} of ${pr.total} · ${rate.toFixed(1)} MB/s${pr.done && pr.done < pr.total ? ` · about ${Math.ceil(left / 60)} min left` : ''}${pr.current && pr.done < pr.total ? ` · ${pr.current}` : ''}`;
    $('.fails').innerHTML = pr.failed.length ? `<p>${pr.failed.length} didn’t go:</p><ul>${pr.failed.slice(0, 20).map((f) => `<li>${esc(f.name)}: ${esc(f.error)}</li>`).join('')}</ul>` : '';
  }, () => stop).catch((e) => { toast((e as Error).message, true); return null; });
  busy = false;
  await load();
  if (res) {
    toast(stop ? 'Stopped. Choose the same folder again to carry on.' : res.failed.length ? `Done, but ${res.failed.length} didn’t go. Choose the folder again to retry them.` : 'All photos added.');
    showPlan(await plan(current.files, d, current.into));
    if (!res.failed.length && !stop) $('.prog').textContent = 'All done. See them on the Photos tab.';
  }
}
addEventListener('beforeunload', (e) => { if (busy) e.preventDefault(); });

// ---- Details ----
function fillDetails() {
  const g = d.gallery;
  const f = $<HTMLFormElement>('[data-details]');
  const set = (n: string, v: unknown) => { const el = f.elements.namedItem(n) as HTMLInputElement; if (el) el.value = String(v ?? ''); };
  $<HTMLSelectElement>('[name="type"]', f).innerHTML = d.types.map((t: string) => `<option>${t}</option>`).join('');
  $<HTMLSelectElement>('[name="job_id"]', f).innerHTML = '<option value="">Not linked</option>' + (d.jobs ?? []).map((j: any) => `<option value="${j.id}">${esc(j.title)}${j.event_date ? ` (${j.event_date.slice(0, 4)})` : ''}${j.ads_ok ? '' : ' · no ads'}</option>`).join('');
  set('job_id', g.job_id ?? '');
  for (const k of ['name', 'type', 'spouse_a', 'spouse_b', 'family_name', 'event_date', 'venue', 'description', 'slug', 'expires_at']) set(k, g[k]);
  set('ext_mode', g.extension_price === null ? 'default' : g.extension_price === 0 ? 'free' : 'custom');
  set('ext_price', g.extension_price ? g.extension_price / 100 : '');
  $('.ext-custom').hidden = !(g.extension_price > 0);
  (f.elements.namedItem('prints_on') as HTMLInputElement).checked = !g.prints_off;
  $('.addr-base').textContent = 'galleries.momentsinlight.co.nz/';
  $('.ga-form .state').innerHTML = g.status === 'online' ? `Online${g.expires_at ? ` until <strong>${day(g.expires_at)}</strong>` : ''}.` : g.status === 'draft' ? 'A draft: only you can see it (Preview · set highlights). <strong>Put online</strong> when it’s ready; the expiry date is set then.' : 'Offline: nobody can see it.';
  $('[data-offline]').hidden = g.status !== 'online';
}
$('[data-details]').addEventListener('change', (e) => {
  if ((e.target as HTMLElement).getAttribute('name') === 'ext_mode') $('.ext-custom').hidden = (e.target as HTMLSelectElement).value !== 'custom';
});
$('[data-details]').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target as HTMLFormElement);
  const body: Record<string, unknown> = { id };
  for (const k of ['name', 'type', 'spouse_a', 'spouse_b', 'family_name', 'event_date', 'venue', 'description', 'slug', 'expires_at']) body[k] = f.get(k);
  const job = (d.jobs ?? []).find((j: any) => String(j.id) === f.get('job_id'));
  body.job_id = job ? job.id : null;
  body.client_id = job ? job.client_id : null;
  const mode = f.get('ext_mode');
  body.extension_price = mode === 'default' ? null : mode === 'free' ? 0 : Math.round(Number(f.get('ext_price')) * 100);
  body.prints_off = f.get('prints_on') ? 0 : 1;
  if (await tryApi('/api/studio/galleries/gallery', 'PUT', body)) { toast('Saved.'); load(); }
});

// ---- Sharing ----
const DL: Record<string, string> = { highres: 'Full size and web size downloads', web: 'Web size downloads', none: 'No downloads' };
async function loadLinks() {
  const r = await tryApi(`/api/studio/galleries/links?gallery_id=${id}`, 'GET');
  if (!r) return;
  links = r.links; codeUrl = r.code_url;
  const a = $<HTMLAnchorElement>('.code-url'); a.href = codeUrl; a.textContent = codeUrl.replace('https://', '');
  const secName = (sid: number) => d.sections.find((s: any) => s.id === sid)?.name;
  $('.ga-links').innerHTML = links.map((l) => `<div class="card ga-link" data-link="${l.id}">
    <div class="top"><span><span class="kind">${esc(r.kinds[l.kind] ?? l.kind)}</span> <strong>${esc(l.name)}</strong>${l.email ? ` <small>${esc(l.email)}</small>` : ''}</span>
      <span><a class="s-btn s-btn--quiet" href="/g/${esc(d.gallery.slug)}?preview=1&link=${l.id}" target="_blank" rel="noopener">Preview as this</a> <button type="button" class="s-btn" data-edit-link="${l.id}">Change</button></span></div>
    <div class="url"><code>${esc(l.url)}</code><button type="button" class="s-btn s-btn--quiet" data-copy="${esc(l.url)}">Copy link</button><a class="s-btn s-btn--quiet" href="/api/studio/galleries/try?link=${l.id}" target="_blank" rel="noopener" title="Opens the gallery as this link's visitors see it, even as a draft. Your visits aren't counted.">Open as client</a>${l.access_code ? `<span>Code: <code>${esc(l.access_code)}</code> <button type="button" class="s-btn s-btn--quiet" data-copy="${esc(l.access_code)}">Copy</button></span>` : ''}</div>
    <div class="facts">${[DL[l.downloads], l.watermark ? 'Monogram on photos' : '', l.require_email ? 'Name and email first' : '', l.kind === 'vendor' ? `${l.photos ?? 0} chosen photo${l.photos === 1 ? '' : 's'} (select photos, then Vendor link…), free to use with credit` : l.visible_section_ids?.length ? `Only: ${l.visible_section_ids.map(secName).filter(Boolean).map(esc).join(', ')}` : 'All sections', l.expires_at ? `Until ${day(l.expires_at)}` : '', `${l.visitors} visitor${l.visitors === 1 ? '' : 's'}${l.last_seen ? `, last ${day(l.last_seen)}` : ''}`].filter(Boolean).join(' · ')}</div></div>`).join('');
}
function editLink(l: any) {
  const f = $<HTMLFormElement>('[data-link-form]');
  f.dataset.id = String(l.id);
  $('h2', f).textContent = l.name || 'Link';
  for (const k of ['name', 'email', 'access_code', 'downloads', 'expires_at']) (f.elements.namedItem(k) as HTMLInputElement).value = l[k] ?? '';
  (f.elements.namedItem('watermark') as HTMLInputElement).checked = !!l.watermark;
  (f.elements.namedItem('require_email') as HTMLInputElement).checked = !!l.require_email;
  const only: number[] | null = l.visible_section_ids?.length ? l.visible_section_ids : null;
  $('.secs', f).innerHTML = sorted().map((s: any) => `<label class="check"><input type="checkbox" value="${s.id}" ${!only || only.includes(s.id) ? 'checked' : ''}/> ${esc(s.name)}</label>`).join('') || '<small class="hint">No sections yet.</small>';
  $('.err', f).hidden = true;
  $<HTMLDialogElement>('[data-link-dlg]').showModal();
}
$('[data-link-form]').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  const f = new FormData(form);
  const boxes = $$<HTMLInputElement>('.secs input', form);
  const chosen = boxes.filter((b) => b.checked).map((b) => Number(b.value));
  if (boxes.length && !chosen.length) { const p = $('.err', form); p.hidden = false; p.textContent = 'Choose at least one section.'; return; }
  const body = { id: Number(form.dataset.id), name: f.get('name'), email: f.get('email'), access_code: f.get('access_code'), downloads: f.get('downloads'), expires_at: f.get('expires_at'),
    watermark: !!f.get('watermark'), require_email: !!f.get('require_email'), visible_section_ids: chosen.length === boxes.length ? null : chosen };
  try { await api('/api/studio/galleries/links', 'PUT', body); } catch (err) { const p = $('.err', form); p.hidden = false; p.textContent = (err as Error).message; return; }
  $<HTMLDialogElement>('[data-link-dlg]').close();
  loadLinks();
});

// ---- Clicks ----
document.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  const tb = t.closest<HTMLElement>('[data-tab]');
  if (tb) return tab(tb.dataset.tab!);

  // A photo's own buttons
  const tool = t.closest<HTMLElement>('[data-t]');
  if (tool) {
    const iid = tool.closest<HTMLElement>('.th')!.dataset.id!;
    const i = d.images.find((x: any) => x.id === iid);
    if (tool.dataset.t === 'hero') return patch([iid], { is_hero: i.is_hero ? 0 : 1 });
    if (tool.dataset.t === 'hide') return patch([iid], { hidden: i.hidden ? 0 : 1 });
    if (tool.dataset.t === 'ad') {
      const r = await tryApi('/api/studio/ads/picks', 'POST', { action: 'toggle', gallery_id: id, image_id: iid });
      if (r) { d.picks = d.picks ?? {}; if (r.picked) d.picks[iid] = 'picked'; else delete d.picks[iid]; drawPhotos(); toast(r.picked ? 'Picked for Google Ads. Approve its crop in SEO › Google Ads.' : 'Unpicked.'); }
      return;
    }
    if (tool.dataset.t === 'social') {
      const r = await tryApi('/api/studio/social', 'POST', { action: 'mark', gallery_id: id, image_ids: [iid] });
      if (r) { d.social = r.marked; drawPhotos(); toast(r.on ? 'Marked for social media. Drafts use it on the Social page.' : 'Not for social media.'); }
      return;
    }
    if (tool.dataset.t === 'all3') return markAll3([iid]);
    if (tool.dataset.t === 'blog') {
      const r = await tryApi('/api/studio/blog-photos', 'POST', { action: 'mark', gallery_id: id, image_ids: [iid] });
      if (r) { d.blog = r.marked; drawPhotos(); toast(r.on ? 'Marked for the blog. In a post, use “From a gallery” to add it.' : 'Not for the blog.'); }
      return;
    }
    if (tool.dataset.t === 'cover' && (await tryApi('/api/studio/galleries/gallery', 'PUT', { id, cover_image_id: iid }))) { d.gallery.cover_image_id = iid; drawPhotos(); toast('Cover chosen.'); }
    return;
  }
  // Selecting photos
  const th = t.closest<HTMLElement>('.th');
  if (th) {
    const iid = th.dataset.id!;
    if ((e as MouseEvent).shiftKey && lastClicked) {
      const ids = flat().map((i: any) => i.id);
      const [a, b] = [ids.indexOf(lastClicked), ids.indexOf(iid)].sort((x, y) => x - y);
      ids.slice(a, b + 1).forEach((x: string) => selected.add(x));
    } else selected.has(iid) ? selected.delete(iid) : selected.add(iid);
    lastClicked = iid;
    return drawPhotos();
  }
  // Select (or unselect) a whole section, e.g. for a vendor link.
  const all = t.closest<HTMLElement>('[data-sec-all]');
  if (all) {
    const list = inSection(Number(all.dataset.secAll)).filter((i: any) => i.status === 'ready');
    const on = list.every((i: any) => selected.has(i.id));
    for (const i of list) on ? selected.delete(i.id) : selected.add(i.id);
    return drawPhotos();
  }
  const sel = t.closest<HTMLElement>('[data-sel]');
  if (sel) {
    const ids = [...selected];
    const k = sel.dataset.sel;
    if (k === 'none') { selected.clear(); return drawPhotos(); }
    if (k === 'hero' || k === 'unhero') return patch(ids, { is_hero: k === 'hero' ? 1 : 0 });
    if (k === 'hide' || k === 'show') return patch(ids, { hidden: k === 'hide' ? 1 : 0 });
    if (k === 'vendor') {
      // A link for a venue or supplier showing just these photos (web size, free to use with credit).
      const r0 = await tryApi(`/api/studio/galleries/links?gallery_id=${id}`, 'GET');
      const vendors = (r0?.links ?? []).filter((l: any) => l.kind === 'vendor');
      const name = await askText(`Add ${ids.length} photo${ids.length === 1 ? '' : 's'} to which vendor link?\nType the venue or supplier’s name${vendors.length ? ` (existing: ${vendors.map((l: any) => l.name).join(', ')})` : ''}.`, vendors[0]?.name ?? d.gallery.venue ?? '');
      if (!name?.trim()) return;
      const have = vendors.find((l: any) => l.name.toLowerCase() === name.trim().toLowerCase());
      const r = await tryApi('/api/studio/galleries/links', 'POST', { action: 'vendor', gallery_id: id, link_id: have?.id, name: name.trim(), image_ids: ids });
      if (r) { selected.clear(); drawPhotos(); toast(`${r.name}’s vendor link now has ${r.photos} photo${r.photos === 1 ? '' : 's'}. Copy it from the Sharing tab.`); }
      return;
    }
    if (k === 'all3') { await markAll3(ids); selected.clear(); drawPhotos(); return; }
    if (k === 'blog' || k === 'unblog') {
      const r = await tryApi('/api/studio/blog-photos', 'POST', { action: 'mark', gallery_id: id, image_ids: ids, on: k === 'blog' });
      if (r) { d.blog = r.marked; selected.clear(); drawPhotos(); toast(k === 'blog' ? `${ids.length} photo${ids.length === 1 ? '' : 's'} marked for the blog (${r.marked.length} in this gallery).` : 'Unmarked.'); }
      return;
    }
    if (k === 'social' || k === 'unsocial') {
      const r = await tryApi('/api/studio/social', 'POST', { action: 'mark', gallery_id: id, image_ids: ids, on: k === 'social' });
      if (r) { d.social = r.marked; selected.clear(); drawPhotos(); toast(k === 'social' ? `${ids.length} photo${ids.length === 1 ? '' : 's'} marked for social media (${r.marked.length} in this gallery).` : 'Unmarked.'); }
      return;
    }
    if (k === 'delete') {
      if (!await ask(`Delete ${ids.length} photo${ids.length === 1 ? '' : 's'} (all sizes)? This can’t be undone.`)) return;
      if (await tryApi('/api/studio/galleries/photos', 'DELETE', { gallery_id: id, ids })) { selected.clear(); toast('Deleted.'); load(); }
    }
    return;
  }
  // Sections
  const sec = t.closest<HTMLElement>('.ga-sec[data-sec]');
  if (sec && t.closest('[data-up], [data-down]')) {
    const order = sorted().map((s: any) => s.id);
    const n = order.indexOf(Number(sec.dataset.sec));
    const m = n + (t.closest('[data-up]') ? -1 : 1);
    [order[n], order[m]] = [order[m], order[n]];
    if (await tryApi('/api/studio/galleries/sections', 'PUT', { gallery_id: id, order })) { order.forEach((sid: number, k: number) => (d.sections.find((s: any) => s.id === sid).sort_order = k)); drawPhotos(); }
    return;
  }
  if (sec && t.closest('[data-delsec]')) {
    const n = inSection(Number(sec.dataset.sec)).length;
    if (!await ask(n ? `Delete this section and its ${n} photo${n === 1 ? '' : 's'}? To keep the photos, move them to another section first.` : 'Delete this empty section?')) return;
    if (await tryApi('/api/studio/galleries/sections', 'DELETE', { gallery_id: id, id: Number(sec.dataset.sec) })) load();
    return;
  }
  if (t.closest('[data-add-section]')) {
    const name = await askText('Section name:');
    if (name?.trim() && (await tryApi('/api/studio/galleries/photos', 'POST', { action: 'section', gallery_id: id, name: name.trim(), is_bw: / b\+?w$|mono$/i.test(name.trim()) }))) load();
    return;
  }
  // Add photos
  if (t.closest('[data-start]')) return start();
  if (t.closest('[data-stop]')) { stop = true; (t as HTMLButtonElement).disabled = true; return; }
  // Online / offline / delete
  if (t.closest('[data-online]')) {
    if (!d.images.some((i: any) => i.status === 'ready')) return toast('Add some photos first.', true);
    const r = await tryApi('/api/studio/galleries/gallery', 'POST', { id, action: 'online' });
    if (r) { toast(r.expires_at ? `Online until ${day(r.expires_at)}.` : 'Online.'); load(); }
    return;
  }
  if (t.closest('[data-offline]')) {
    if (await ask('Take this gallery offline? Nobody will be able to see it until you put it online again.') && (await tryApi('/api/studio/galleries/gallery', 'POST', { id, action: 'offline' }))) { toast('Offline.'); load(); }
    return;
  }
  if (t.closest('[data-delete]')) {
    const name = await askText(`This deletes “${d.gallery.name}” and every photo in it, for good. Type DELETE to confirm:`, '', { title: 'Delete this gallery?', ok: 'Delete gallery', danger: true });
    if (name === null) return;
    if (await tryApi('/api/studio/galleries/gallery', 'DELETE', { id, confirm: name })) location.href = '/studio/galleries';
    return;
  }
  // Sharing
  const nl = t.closest<HTMLElement>('[data-new-link]');
  if (nl) {
    const r = await tryApi('/api/studio/galleries/links', 'POST', { gallery_id: id, kind: nl.dataset.newLink });
    if (r) { await loadLinks(); editLink(links.find((l) => l.id === r.id)); }
    return;
  }
  const el = t.closest<HTMLElement>('[data-edit-link]');
  if (el) return editLink(links.find((l) => l.id === Number(el.dataset.editLink)));
  if (t.closest('[data-del-link]')) {
    const lid = Number($<HTMLFormElement>('[data-link-form]').dataset.id);
    if (!await ask('Remove this link? Anyone using it won’t be able to open the gallery any more.')) return;
    if (await tryApi('/api/studio/galleries/links', 'DELETE', { id: lid })) { $<HTMLDialogElement>('[data-link-dlg]').close(); loadLinks(); }
    return;
  }
  if (t.closest('[data-gen]')) {
    const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    ($<HTMLInputElement>('[data-link-form] [name="access_code"]')).value = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => abc[b % abc.length]).join('');
    return;
  }
  const cp = t.closest<HTMLElement>('[data-copy]');
  if (cp) { await navigator.clipboard.writeText(cp.dataset.copy!); toast('Copied.'); return; }
  if (t.closest('[data-close]')) (t.closest('dialog') as HTMLDialogElement).close();
});

document.addEventListener('change', async (e) => {
  const t = e.target as HTMLInputElement;
  const sec = t.closest<HTMLElement>('.ga-sec[data-sec]');
  if (sec) {
    const sid = Number(sec.dataset.sec);
    const s = d.sections.find((x: any) => x.id === sid);
    const body: Record<string, unknown> = { gallery_id: id, id: sid };
    if (t.classList.contains('sec-name')) body.name = t.value;
    else if (t.matches('[data-bw]')) body.is_bw = t.checked;
    else if (t.matches('[data-hidesec]')) body.hidden = t.checked;
    else return;
    if (await tryApi('/api/studio/galleries/sections', 'PUT', body)) {
      if ('name' in body) s.name = String(body.name).trim();
      if ('is_bw' in body) s.is_bw = body.is_bw ? 1 : 0;
      if ('hidden' in body) { s.hidden = body.hidden ? 1 : 0; drawPhotos(); }
      fillInto();
    }
    return;
  }
  if (t.matches('[data-move]') && t.value) {
    const ids = flat().filter((i: any) => selected.has(i.id)).map((i: any) => i.id);
    if (await tryApi('/api/studio/galleries/photos', 'PATCH', { gallery_id: id, ids, set: { section_id: Number(t.value) } })) { selected.clear(); toast(`Moved ${ids.length} photo${ids.length === 1 ? '' : 's'}.`); load(); }
    return;
  }
  if (t.matches('[data-into]') && (t as HTMLSelectElement).value === NEW) {
    // Made straight away, so it shows on the Photos tab too.
    const name = (await askText('New section name:'))?.trim();
    if (name && !sorted().some((s: any) => s.name === name) && (await tryApi('/api/studio/galleries/photos', 'POST', { action: 'section', gallery_id: id, name, is_bw: / b\+?w$|mono$/i.test(name) }))) await load();
    fillInto();
    if (name) { (t as HTMLSelectElement).value = name; toast(`Section “${name}” added. Now choose the photos.`); }
    return;
  }
  if (t.matches('[data-folder]') && t.files?.length) { choose([...t.files], into(true)); t.value = ''; return; }
  if (t.matches('[data-files]') && t.files?.length) { choose([...t.files], into(false)); t.value = ''; }
});

load().then(() => tab(new URLSearchParams(location.search).get('tab') ?? 'photos'));

document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-jump]');
  if (b) document.querySelector(`.ga-sec[data-sec="${b.dataset.jump}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
