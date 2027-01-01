// Catálogo ⇄ código corto de texto (GS1…), para enlaces y para publicar.
// Cada juego ocupa muy poco porque la carátula y la fecha se omiten si son las de la lista de Nintendo (nid).
// Lo que se lee de un código SIEMPRE pasa por sanitize.js.
import { cleanCatalog, cleanAmiibo, str, day, STATUSES, FORMATS, SOURCES, MAX_GAMES } from './sanitize.js?v=202701011204';

const PREFIX = 'GS1';
const MAX_CODE = 400_000, MAX_JSON = 6_000_000;

async function pipe(bytes, stream, limit = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) { reader.cancel().catch(() => {}); throw new Error('El catálogo es demasiado grande.'); }
    parts.push(value);
  }
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const toB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const trim = a => { while (a.length && (a[a.length - 1] === 0 || a[a.length - 1] == null)) a.pop(); return a; };

/** cat = { name, games, retro, amiibo?, exo? } · full = copia para mí (notas, edición, amiibo y Exophase). */
export async function encode(cat, { full = false, notes = false, list = null } = {}) {
  const plats = [...new Set(cat.games.map(g => g.platform))];
  const g = cat.games.map(x => {
    const ref = x.nid && list?.byId(x.nid);
    const extra = {};
    if ((full || notes) && x.notes) extra.n = x.notes;
    if (full) {
      for (const [k, f] of [['e', 'edition'], ['r', 'region'], ['a', 'added_at'], ['x', 'exophase_id'], ['t', 'exophase_title']]) if (x[f]) extra[k] = x[f];
      if (x.genres?.length) extra.g = x.genres;
      if (x.cover_locked) extra.l = 1;
    }
    if (x.developer && x.developer !== ref?.developer) extra.d = x.developer;
    if (x.publisher && x.publisher !== ref?.publisher) extra.p = x.publisher;
    return trim([
      x.title, plats.indexOf(x.platform), x.nid || 0,
      STATUSES.indexOf(x.status), Math.round((x.hours || 0) * 60), x.rating == null ? 0 : x.rating + 1, FORMATS.indexOf(x.format),
      x.release_eu ? (x.release_eu === ref?.date ? 0 : x.release_eu) : (x.year || (ref?.date ? 1 : 0)),
      x.cover_url ? (x.cover_url === ref?.cover ? 0 : x.cover_url) : (ref?.cover ? 1 : 0),
      x.last_played || 0, SOURCES.indexOf(x.hours_source), x.alt_title && x.alt_title !== ref?.alt ? x.alt_title : 0,
      Object.keys(extra).length ? extra : 0,
    ]);
  });
  const retro = (cat.retro || []).map(r => ({ id: r.id, title: r.title, platform: r.platform, hours: r.hours, last_played: r.last_played, ...(full ? { exophase_titles: r.exophase_titles } : {}), games: (r.games || []).map(x => ({ title: x.title, hours: x.hours, cover_url: x.cover_url || undefined })) }));
  const json = JSON.stringify({ v: 1, full: full ? 1 : 0, n: cat.name || '', d: new Date().toISOString().slice(0, 10), p: plats, g, r: retro, ...(full ? { am: cat.amiibo, xo: cat.exo?.ids } : {}) });
  return PREFIX + toB64(await pipe(new TextEncoder().encode(json), new CompressionStream('deflate-raw')));
}

export async function decode(code, { list = null } = {}) {
  const m = /^GS1([A-Za-z0-9_-]+)$/.exec(String(code || '').trim());
  if (!m || m[1].length > MAX_CODE) throw new Error('El enlace está incompleto o no es de GameShelf.');
  let j;
  try { j = JSON.parse(new TextDecoder().decode(await pipe(fromB64(m[1]), new DecompressionStream('deflate-raw'), MAX_JSON))); }
  catch (e) { throw new Error(/grande/.test(e.message) ? e.message : 'El enlace está incompleto o dañado. Pide que te lo manden otra vez.'); }
  if (j?.v !== 1 || !Array.isArray(j.g)) throw new Error('Este enlace es de una versión que no conozco.');
  const full = !!j.full, plats = Array.isArray(j.p) ? j.p : [];
  const games = j.g.slice(0, MAX_GAMES).filter(Array.isArray).map(a => {
    const ref = a[2] && list?.byId(a[2]);
    const x = a[12] && typeof a[12] === 'object' ? a[12] : {};
    return {
      title: a[0], platform: plats[a[1]], nid: a[2] || null, status: STATUSES[a[3] || 0], hours: (Number(a[4]) || 0) / 60,
      rating: a[5] ? a[5] - 1 : null, format: FORMATS[a[6] || 0],
      release_eu: !a[7] ? ref?.date : typeof a[7] === 'string' ? a[7] : null, year: typeof a[7] === 'number' ? a[7] : null,
      cover_url: !a[8] ? ref?.cover : a[8] === 1 ? null : a[8], last_played: a[9] || null, hours_source: SOURCES[a[10] || 0],
      alt_title: a[11] || ref?.alt || null, developer: x.d || ref?.developer, publisher: x.p || ref?.publisher,
      notes: x.n, edition: x.e, region: x.r, added_at: x.a, exophase_id: x.x, exophase_title: x.t, genres: x.g, cover_locked: !!x.l,
    };
  });
  return {
    full, name: str(j.n, 30) || 'Sin nombre', date: day(j.d), ...cleanCatalog({ games, retro: j.r }, { own: full }),
    ...(full ? { amiibo: cleanAmiibo(j.am), exo: { ids: (Array.isArray(j.xo) ? j.xo : []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0).slice(0, 12) } } : {}),
  };
}
