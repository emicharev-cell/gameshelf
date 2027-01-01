// Crea data/gamelist2.json: juegos de PlayStation, Xbox, PC, SEGA y los clásicos que faltan en la lista de Nintendo España.
// Datos de Wikidata y carátula de Wikipedia, para que al añadir un juego baste con escribir su nombre.
// Uso: node tools/build-otherlist.mjs     (lo ejecuta también la acción «Lista de juegos» una vez a la semana; tarda unos minutos)
import fs from 'node:fs';

const OUT = new URL('../data/gamelist2.json', import.meta.url);
const SITE = 'https://emicharev-cell.github.io/gameshelf/';
const UA = 'game-catalog-builder/1.0';
// Consola: [códigos de Wikidata, salida en Europa, último año creíble]
const SYS = {
  'PlayStation 5': [['Q63184502'], '2020-11-19'], 'PlayStation 4': [['Q5014725'], '2013-11-29'], 'PlayStation 3': [['Q10683'], '2007-03-23', 2017],
  'PlayStation 2': [['Q10680'], '2000-11-24', 2013], PlayStation: [['Q10677'], '1995-09-29', 2004], 'PS Vita': [['Q188808'], '2012-02-22', 2021], PSP: [['Q170325'], '2005-09-01', 2014],
  'Xbox Series X|S': [['Q64513817', 'Q98973368'], '2020-11-10'], 'Xbox One': [['Q13361286'], '2013-11-22'], 'Xbox 360': [['Q48263'], '2005-12-02', 2018], Xbox: [['Q132020'], '2002-03-14', 2008],
  PC: [['Q1406', 'Q47604'], '1981-01-01'], 'Mega Drive': [['Q10676'], '1990-09-01', 1998], Dreamcast: [['Q184198'], '1999-10-14', 2002], Saturn: [['Q200912'], '1995-07-08', 1999],
  GameCube: [['Q182172'], '2002-05-03', 2007], 'Nintendo 64': [['Q184839'], '1997-03-01', 2002], SNES: [['Q183259'], '1992-04-11', 1998], NES: [['Q172742'], '1986-09-01', 1995],
  'Game Boy Advance': [['Q188642'], '2001-06-22', 2008], 'Game Boy': [['Q186437', 'Q203992'], '1990-09-28', 2003], 'Nintendo DS': [['Q170323'], '2005-03-11', 2014], Wii: [['Q8079'], '2006-12-08', 2019],
};
const KIND = 'wd:Q7889 wd:Q21125433 wd:Q4393107 wd:Q65963104 wd:Q60997816 wd:Q16070115';
const wait = ms => new Promise(r => setTimeout(r, ms));
async function retry(f, what) {
  for (let n = 0; ; n++) {
    try { return await f(); } catch (e) { if (n >= 4) throw new Error(`${what}: ${e.message}`); await wait(4000 * (n + 1)); }
  }
}
const sparql = (query, what) => retry(async () => {
  const r = await fetch('https://query.wikidata.org/sparql', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json', 'User-Agent': UA },
    body: new URLSearchParams({ query }), signal: AbortSignal.timeout(70000),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return JSON.parse(await r.text()).results.bindings.map(b => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value.replace('http://www.wikidata.org/entity/', '')])));
}, what);

const G = new Map(); // id → { en, es, plats:Set, dates:[], dev, pub, gen:Set }
for (const [plat, [qs]] of Object.entries(SYS)) {
  const head = `VALUES ?p {${qs.map(q => 'wd:' + q).join(' ')}} ?g wdt:P400 ?p. VALUES ?k {${KIND}} ?g wdt:P31 ?k. ?w schema:about ?g; schema:isPartOf <https://en.wikipedia.org/>.`;
  const names = await sparql(`SELECT DISTINCT ?g ?t ?es WHERE { ${head} ?w schema:name ?t. OPTIONAL { ?g rdfs:label ?es FILTER(lang(?es)="es") } }`, plat);
  for (const r of names) {
    const g = G.get(r.g) || { en: r.t, es: r.es, plats: new Set(), dates: [], seen: new Set(), gen: new Set() };
    g.plats.add(plat); G.set(r.g, g);
  }
  console.log(plat, names.length);
}

// Fechas, estudio, editora y géneros, por lotes (pedirlo de una vez para PC es demasiado)
const all = [...G.keys()], LOT = 700;
for (let i = 0; i < all.length; i += LOT) {
  const head = `VALUES ?g {${all.slice(i, i + LOT).map(q => 'wd:' + q).join(' ')}}`;
  const [dates, props] = await Promise.all([
    sparql(`SELECT ?g ?s ?d ?pr ?pl ?pf WHERE { ${head} ?g p:P577 ?s. ?s psv:P577 ?v. ?v wikibase:timeValue ?d; wikibase:timePrecision ?pr. OPTIONAL { ?s pq:P291 ?pl } OPTIONAL { ?s pq:P400 ?pf } }`, 'fechas'),
    sparql(`SELECT ?g ?t ?x WHERE { ${head} VALUES ?t { wdt:P178 wdt:P123 wdt:P136 } ?g ?t ?x }`, 'estudios'),
  ]);
  for (const r of dates) {
    const g = G.get(r.g), key = [r.s, r.pl, r.pf].join();
    if (g.seen.has(key)) continue;
    g.seen.add(key); g.dates.push({ d: r.d.slice(0, 10), day: +r.pr >= 11, pl: r.pl, pf: r.pf });
  }
  for (const r of props) {
    const g = G.get(r.g);
    if (r.t.endsWith('P136')) g.gen.add(r.x); else g[r.t.endsWith('P178') ? 'dev' : 'pub'] ??= r.x;
  }
  console.log('datos', Math.min(i + LOT, all.length), '/', all.length);
}

// Nombres de estudios y géneros (en español si los hay)
const label = new Map();
const need = [...new Set([...G.values()].flatMap(g => [g.dev, g.pub, ...g.gen]).filter(x => /^Q\d+$/.test(x || '')))];
for (let i = 0; i < need.length; i += 500) {
  for (const r of await sparql(`SELECT ?x ?l (lang(?l) AS ?n) WHERE { VALUES ?x {${need.slice(i, i + 500).map(q => 'wd:' + q).join(' ')}} ?x rdfs:label ?l FILTER(lang(?l) IN ("es","en","mul")) }`, 'nombres')) {
    const o = label.get(r.x) || {}; o[r.n] = r.l; label.set(r.x, o);
  }
}
for (const [id, g] of G) if ([...g.gen].some(x => /^(eroge|hentai)/i.test(label.get(x)?.en || ''))) G.delete(id); // juegos para adultos, fuera
const nameOf = (q, es) => { const o = label.get(q); return o ? (es && o.es) || o.en || o.mul || o.es : null; };

// Carátulas: imagen principal del artículo, 50 por petición y sin prisa (Wikipedia limita el ritmo). Las que ya se
// encontraron otras veces se reutilizan; si Wikipedia pide parar, se guarda lo que haya y la próxima vez se sigue.
const BASE = 'https://upload.wikimedia.org/wikipedia/';
const cover = new Map(), old = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')).games : [];
for (const a of old) { const g = G.get('Q' + a[0]); if (g && a[4]) cover.set(g.en, a[4]); }
async function covers() {
  // Primero los que salieron en más consolas (los más conocidos). Como mucho, lo que diga MINUTES; el resto, otro día.
  const until = Date.now() + (Number(process.env.MINUTES) || 20) * 60000;
  const titles = [...new Set([...G.values()].sort((a, b) => b.plats.size - a.plats.size).map(g => g.en))].filter(t => !cover.has(t));
  for (let i = 0, fails = 0; i < titles.length && Date.now() < until;) {
    const u = new URL('https://en.wikipedia.org/w/api.php');
    const r = await fetch(u, {
      method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(40000),
      body: new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', prop: 'pageimages', piprop: 'original', pilimit: '50', pilicense: 'any', titles: titles.slice(i, i + 50).join('|') }),
    }).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) : null;
    if (!j?.query) {
      if (++fails > 6) { console.log('Wikipedia pide parar: sigo otro día'); return; }
      await wait(Math.max(20, Math.min(120, +r?.headers.get('retry-after') || 0)) * 1000); continue;
    }
    fails = 0;
    for (const p of j.query.pages || []) { const s = p.original?.source; if (s?.startsWith(BASE) && !/\.svg|logo|icon/i.test(s)) cover.set(p.title, s.slice(BASE.length).replace(/\?.*$/, '')); }
    i += 50;
    if (i % 1000 === 0) { console.log('carátulas', i, '/', titles.length, '·', cover.size); save(); }
    await wait(1000);
  }
}

// Fecha para España: España > Europe/PAL > mundial. Sin país indicado solo vale desde 2010, cuando ya se lanzaba a la vez;
// si no hay nada fiable se guarda solo el año, para no dar por española una fecha de Japón o EE. UU.
const RANK = { Q29: 0, Q46: 1, Q458: 1, Q2729044: 1, Q13780930: 2 };
function when(g, plat) {
  const [qs, from, last = 9999] = SYS[plat];
  const fits = g.dates.filter(x => (!x.pf || qs.includes(x.pf)) && x.d >= from && +x.d.slice(0, 4) <= last)
    .map(x => ({ ...x, r: x.pl ? RANK[x.pl] ?? 9 : 3 })).sort((a, b) => !!b.pf - !!a.pf || a.r - b.r || a.d.localeCompare(b.d));
  const ok = [...fits].sort((a, b) => Math.min(a.r, 3) - Math.min(b.r, 3) || !!b.pf - !!a.pf || a.d.localeCompare(b.d)).find(x => x.day && (x.r <= 2 || (x.r === 3 && x.d >= '2010')));
  // Una fecha sin consola no sirve si el juego se llevó después a otras: no se sabe a cuál corresponde. Queda el año.
  const ported = ok && !ok.pf && [...g.plats].some(p => SYS[p][1] > ok.d);
  if (ok && !ported) return ok.d;
  // Si el juego salió antes que la consola, su año original no dice nada de esta versión
  if (!fits.length || (!fits[0].pf && g.dates.some(x => x.d < from))) return 0;
  return +fits[0].d.slice(0, 4);
}

function save() {
  const plats = Object.keys(SYS), names = [], nameIdx = new Map(), genres = [], genIdx = new Map();
  const idx = (v, list, map) => { if (!v) return -1; if (!map.has(v)) { map.set(v, list.length); list.push(v); } return map.get(v); };
  const cap = s => s && s[0].toUpperCase() + s.slice(1);
  const games = [...G].map(([id, g]) => {
    const en = g.en.replace(/\s*\([^)]*\)$/, ''), es = (g.es || en).replace(/\s*\((videojuego|video game)[^)]*\)$/i, '');
    return [+id.slice(1), cap(es), en.toLowerCase() === es.toLowerCase() ? 0 : en, [...g.plats].map(p => [plats.indexOf(p), when(g, p)]), cover.get(g.en) || 0,
      idx(nameOf(g.pub), names, nameIdx), idx(nameOf(g.dev), names, nameIdx), [...new Set([...g.gen].map(x => genreOf(nameOf(x, true))).filter(Boolean))].slice(0, 3).map(x => idx(cap(x), genres, genIdx)),
      ...(!cover.has(g.en) && g.en !== (en.toLowerCase() === es.toLowerCase() ? cap(es) : en) ? [g.en] : [])]; // título exacto del artículo, para pedir la carátula que falta
  }).sort((a, b) => a[0] - b[0]);
  // Juegos que faltan en Wikidata, apuntados a mano en tools/extra-games.json
  const extra = JSON.parse(fs.readFileSync(new URL('extra-games.json', import.meta.url), 'utf8'));
  extra.forEach((x, i) => games.push([9e9 + i, x.title, x.alt || 0, Object.entries(x.versions).map(([p, d]) => [plats.indexOf(p), d]), x.cover ? SITE + x.cover : 0,
    idx(x.publisher, names, nameIdx), idx(x.developer, names, nameIdx), (x.genres || []).map(g => idx(g, genres, genIdx))]));
  if (games.length < 12000 || games.length < old.length * 0.9) throw new Error(`Lista sospechosamente corta: no la guardo (${games.length} juegos)`);
  fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), img: BASE, plats, names, genres, games }).replace(/\],\[(?=\d+,")/g, '],\n['));
  return `${games.length} juegos · ${games.filter(g => g[4]).length} carátulas · ${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB`;
}
const genreOf = s => {
  const x = s?.replace(/^(videojuegos?|juegos?) (de )?(la )?/i, '').trim();
  return !x || /game\b|lgbt|crossover/i.test(x) ? null : x.replace(/^rol\b/i, 'RPG').replace(/^lógica$/i, 'Puzles').replace(/^disparos$/i, 'Shooter');
};
console.log(save());
await covers();
console.log(save());
