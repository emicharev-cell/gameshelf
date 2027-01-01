// Lista de juegos de Nintendo España (data/gamelist.json, la crea tools/build-gamelist.mjs). Se descarga solo cuando hace falta.
import { normTitle } from './util.js?v=202701011301';

let loading = null;
export function loadList(url = 'data/gamelist.json') {
  return (loading ??= fetch(url).then(r => { if (!r.ok) throw new Error('No pude cargar la lista de juegos'); return r.json(); }).then(makeList).catch(e => { loading = null; throw e; }));
}

export function makeList(j) {
  const ids = new Map(), names = new Map();
  const rows = j.games.map(a => ({ a, n: normTitle(a[1]), m: a[2] ? normTitle(a[2]) : '' }));
  for (const r of rows) {
    ids.set(r.a[0], r);
    for (const k of [r.n, r.m]) if (k) { const key = k + '|' + j.plats[r.a[3]]; if (!names.has(key)) names.set(key, r); }
  }
  const full = ({ a }) => ({
    nid: a[0], title: a[1], alt: a[2] || null, platform: j.plats[a[3]], date: a[4] || null,
    cover: a[5] ? j.img + a[5] : null, publisher: j.pubs[a[6]] || null, developer: j.pubs[a[7]] || null, genres: (a[8] || []).map(i => j.genres[i]),
  });
  return {
    updated: j.updated, size: rows.length, plats: j.plats,
    byId: id => { const r = ids.get(id); return r ? full(r) : null; },
    find: (title, platform) => { const r = names.get(normTitle(title) + '|' + platform); return r ? full(r) : null; },
    search(q, platform = '', max = 30) {
      const nq = normTitle(q);
      if (!nq) return [];
      const words = nq.split(' '), pi = platform ? j.plats.indexOf(platform) : -1;
      const out = [];
      for (const r of rows) {
        if (r.a[9] || (platform && r.a[3] !== pi)) continue; // a[9]: no es un juego
        let best = Math.max(scoreTitle(r.n, nq, words), scoreTitle(r.m, nq, words));
        if (!best) continue;
        if (r.a[5]) best += 2;
        if (j.pubs[r.a[6]] === 'Nintendo') best += 6;
        out.push({ r, s: best });
      }
      return out.sort((x, y) => y.s - x.s || String(y.r.a[4]).localeCompare(String(x.r.a[4]))).slice(0, max).map(x => ({ ...full(x.r), score: x.s }));
    },
  };
}

// Juegos de PlayStation, Xbox, PC, SEGA y clásicos (data/gamelist2.json, la crea tools/build-otherlist.mjs).
let loading2 = null;
export function loadOthers(url = 'data/gamelist2.json') {
  return (loading2 ??= fetch(url).then(r => { if (!r.ok) throw new Error('No pude cargar la lista de juegos'); return r.json(); }).then(makeOthers).catch(e => { loading2 = null; throw e; }));
}
export function makeOthers(j) {
  const rows = j.games.map(a => ({ a, n: normTitle(a[1]), m: a[2] ? normTitle(a[2]) : '' }));
  const names = new Map();
  for (const r of rows) for (const k of [r.n, r.m]) if (k) { if (!names.has(k)) names.set(k, []); names.get(k).push(r); }
  const wiki = a => a[8] || a[2] || a[1], found = new Map(); // carátulas pedidas en el momento
  const full = ({ a }) => ({
    title: a[1], alt: a[2] || null, cover: a[4] ? (a[4].startsWith('https:') ? '' : j.img) + a[4] : found.get(wiki(a)) || null, wiki: a[4] ? null : wiki(a), publisher: j.names[a[5]] || null, developer: j.names[a[6]] || null, genres: a[7].map(i => j.genres[i]),
    // el dato es una fecha completa, solo un año, o 0 si no se sabe
    versions: a[3].map(([p, d]) => ({ platform: j.plats[p], date: typeof d === 'string' ? d : null, year: typeof d === 'string' ? +d.slice(0, 4) : d || null })),
  });
  return {
    size: rows.length,
    /** Pide a Wikipedia, de una vez, las carátulas que falten de estos juegos. Devuelve cuántas ha encontrado. */
    async fetchCovers(list) {
      const todo = [...new Set(list.map(g => g.wiki).filter(t => t && !found.has(t)))].slice(0, 50);
      if (!todo.length) return 0;
      const u = new URL('https://en.wikipedia.org/w/api.php');
      u.search = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'pageimages', piprop: 'original', pilimit: '50', pilicense: 'any', redirects: '1', origin: '*', titles: todo.join('|') });
      const r = await fetch(u); if (!r.ok) return 0;
      const q = (await r.json()).query || {}, to = new Map((q.redirects || []).map(x => [x.to, x.from]));
      let n = 0;
      todo.forEach(t => found.set(t, null));
      for (const p of q.pages || []) {
        const s = p.original?.source?.replace(/\?.*$/, '');
        if (s?.startsWith(j.img) && !/\.svg|logo|icon/i.test(s)) { found.set(to.get(p.title) || p.title, s); n++; }
      }
      return n;
    },
    /** Ficha por título. Si hay varias con el mismo nombre (original y remake), la que salió en esa consola. */
    find(title, platform) {
      const l = (names.get(normTitle(title)) || []).map(full);
      return l.find(g => g.versions.some(v => v.platform === platform)) || (l.length === 1 ? l[0] : null);
    },
    search(q, platform = '', max = 24) {
      const nq = normTitle(q);
      if (!nq) return [];
      const words = nq.split(' '), pi = platform ? j.plats.indexOf(platform) : -1, out = [];
      for (const r of rows) {
        if (platform && !r.a[3].some(v => v[0] === pi)) continue;
        const s = Math.max(scoreTitle(r.n, nq, words), scoreTitle(r.m, nq, words));
        if (s) out.push({ r, s: s + (r.a[4] ? 2 : 0) + Math.min(5, r.a[3].length) });
      }
      return out.sort((x, y) => y.s - x.s).slice(0, max).map(x => ({ ...full(x.r), score: x.s }));
    },
  };
}
function scoreTitle(t, nq, words) {
  if (!t) return 0;
  let s = 0;
  if (t === nq) s = 100;
  else if (t.startsWith(nq)) s = 80;
  else if ((' ' + t).includes(' ' + nq)) s = 65;
  else if (nq.length >= 5 && t.replace(/ /g, '').startsWith(nq.replace(/ /g, ''))) s = 78; // «little big planet» = «LittleBigPlanet»
  else { const tw = t.split(' '); if (words.every(w => tw.some(x => x.startsWith(w)))) s = 50; }
  return s && s - Math.min(15, (t.length - nq.length) * 0.25);
}
