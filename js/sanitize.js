// Limpieza de catálogos que vienen de fuera (enlaces de amigos, catálogos publicados, copias de seguridad).
// IMPORTANTE: esta web puede tener guardado el token de GitHub del dueño, así que nada de lo que llegue de otra
// persona se pinta sin pasar por aquí: solo campos conocidos, con su tipo, longitud y valores permitidos.
// Sin dependencias del navegador: lo usa también tools/publish-catalog.mjs en GitHub Actions.
import { PLATFORMS } from './util.js?v=202701011301';

export const STATUSES = ['jugando', 'pendiente', 'completado', 'masterizado'];
export const FORMATS = ['fisico', 'digital', 'especial'];
export const SOURCES = ['manual', 'exophase', 'retroarch', 'csv'];
export const MAX_GAMES = 5000;
const PLATS = new Set([...Object.keys(PLATFORMS), 'Virtual Boy']);
const RETRO_ICON = { 'Nintendo 64': 'n64', 'Game Boy Advance': 'gba', 'Game Boy': 'gb', SNES: 'snes', NES: 'nes', GameCube: 'gc', 'Mega Drive': 'md', 'Virtual Boy': 'vb' };
const IMG_HOSTS = ['www.nintendo.com', 'upload.wikimedia.org', 'm.exophase.com', 'emicharev-cell.github.io'];

// eslint-disable-next-line no-control-regex
export const str = (v, max = 200) => (v == null ? '' : String(v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max));
const text = (v, max) => (v == null ? '' : String(v).replace(/[\u0000-\u0009\u000b-\u001f\u007f<>]/g, ' ').trim().slice(0, max));
const num = (v, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min; };
export const day = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : null);
const stamp = v => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v || '') ? v : null);

/** Imagen remota: solo https y, si viene de otra persona, solo de sitios conocidos (evita rastreadores). */
export function imageUrl(v, trusted = false) {
  try {
    const u = new URL(String(v));
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (!trusted && !IMG_HOSTS.includes(u.hostname)) return null;
    return u.href.length < 600 ? u.href : null;
  } catch { return null; }
}
const dataImage = v => (typeof v === 'string' && v.length < 3e6 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : null);

/** own = es una copia del propio usuario (se conservan sus fotos y notas). */
export function cleanGame(g, id, { own = false } = {}) {
  const title = str(g?.title, 160);
  if (!title) return null;
  const release = day(g.release_eu);
  return {
    id, title, alt_title: str(g.alt_title, 160) || null,
    platform: PLATS.has(g.platform) ? g.platform : 'Otra',
    year: release ? +release.slice(0, 4) : (num(g.year, 0, 2100) >= 1970 ? Math.round(num(g.year, 0, 2100)) : null),
    release_eu: release,
    genres: (Array.isArray(g.genres) ? g.genres : []).slice(0, 8).map(x => str(x, 40)).filter(Boolean),
    developer: str(g.developer, 80) || null, publisher: str(g.publisher, 80) || null,
    format: FORMATS.includes(g.format) ? g.format : 'fisico',
    edition: str(g.edition, 80) || null, region: str(g.region, 12) || null,
    status: STATUSES.includes(g.status) ? g.status : 'pendiente',
    rating: g.rating == null || g.rating === '' ? null : Math.round(num(g.rating, 0, 5)),
    hours: num(g.hours, 0, 99999), hours_source: SOURCES.includes(g.hours_source) ? g.hours_source : 'manual',
    notes: text(g.notes, 2000) || null,
    cover_url: imageUrl(g.cover_url, own), cover_local: own ? dataImage(g.cover_local) : null,
    cover_locked: !!g.cover_locked, cover_tried: !!g.cover_tried,
    nid: Number.isSafeInteger(g.nid) && g.nid > 0 ? g.nid : null,
    exophase_id: /^[\d+]{1,80}$/.test(g.exophase_id || '') ? String(g.exophase_id) : null,
    exophase_title: str(g.exophase_title, 300) || null,
    in_exophase: typeof g.in_exophase === 'boolean' ? g.in_exophase : null,
    last_played: day(g.last_played),
    added_at: stamp(g.added_at) || '2000-01-01 00:00:00', updated_at: stamp(g.updated_at) || '2000-01-01 00:00:00',
  };
}

export function cleanRetro(list, { own = false } = {}) {
  return (Array.isArray(list) ? list : []).slice(0, 30).map((r, i) => ({
    id: /^[\w-]{1,40}$/.test(r?.id || '') ? r.id : `retro-${i}`,
    title: str(r?.title, 120) || 'Retro',
    platform: PLATS.has(r?.platform) ? r.platform : 'Otra',
    icon: RETRO_ICON[r?.platform] ? `covers/retro/nso-${RETRO_ICON[r.platform]}.jpg` : null,
    exophase_titles: (Array.isArray(r?.exophase_titles) ? r.exophase_titles : []).slice(0, 10).map(x => str(x, 160)).filter(Boolean),
    hours: num(r?.hours, 0, 99999), last_played: day(r?.last_played),
    games: (Array.isArray(r?.games) ? r.games : []).slice(0, 300).map(x => ({
      title: str(x?.title, 160), hours: num(x?.hours, 0, 99999), notes: text(x?.notes, 500) || null,
      cover: own ? dataImage(x?.cover) : null, cover_url: imageUrl(x?.cover_url, own),
    })).filter(x => x.title),
  }));
}

export function cleanCatalog(c, opts = {}) {
  const src = Array.isArray(c?.games) ? c.games.slice(0, MAX_GAMES) : [];
  const games = [];
  for (const g of src) { const x = cleanGame(g, games.length + 1, opts); if (x) games.push(x); }
  return { games, retro: cleanRetro(c?.retro, opts) };
}

export function cleanAmiibo(a) {
  const items = {};
  for (const [id, it] of Object.entries(a?.items && typeof a.items === 'object' ? a.items : {}).slice(0, 3000)) {
    if (!/^[\w-]{1,60}$/.test(id) || !it || id === '__proto__') continue;
    const o = {};
    if (it.own) o.own = true;
    if (it.want) o.want = Math.round(num(it.want, 0, 3));
    if (it.hidden) o.hidden = true;
    if (Object.keys(o).length) items[id] = o;
  }
  return { version: 1, items, hidden_games: (Array.isArray(a?.hidden_games) ? a.hidden_games : []).slice(0, 200).map(x => str(x, 80)).filter(Boolean) };
}
