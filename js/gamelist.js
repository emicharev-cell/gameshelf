// Lista de juegos de Nintendo España (data/gamelist.json, la crea tools/build-gamelist.mjs). Se descarga solo cuando hace falta.
import { normTitle } from './util.js?v=202701011157';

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
    cover: a[5] ? j.img + a[5] : null, publisher: j.pubs[a[6]] || null, developer: j.pubs[a[7]] || null,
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
        if (platform && r.a[3] !== pi) continue;
        let best = 0;
        for (const t of [r.n, r.m]) {
          if (!t) continue;
          let s = 0;
          if (t === nq) s = 100;
          else if (t.startsWith(nq)) s = 80;
          else if ((' ' + t).includes(' ' + nq)) s = 65;
          else { const tw = t.split(' '); if (words.every(w => tw.some(x => x.startsWith(w)))) s = 50; }
          if (s) s -= Math.min(15, (t.length - nq.length) * 0.25);
          if (s > best) best = s;
        }
        if (!best) continue;
        if (r.a[5]) best += 2;
        if (j.pubs[r.a[6]] === 'Nintendo') best += 6;
        out.push({ r, s: best });
      }
      return out.sort((x, y) => y.s - x.s || String(y.r.a[4]).localeCompare(String(x.r.a[4]))).slice(0, max).map(x => full(x.r));
    },
  };
}
