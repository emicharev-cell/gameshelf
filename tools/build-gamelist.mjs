// Crea data/gamelist.json: lista de juegos de Nintendo España para el buscador de la web.
// La web no puede consultar el buscador de Nintendo directamente (no lo permite a otras páginas), así que se
// prepara aquí un archivo con: título en español, título en inglés (si es distinto), consola, fecha en España e imagen.
// Uso: node tools/build-gamelist.mjs     (lo ejecuta también la acción «Lista de juegos» una vez al mes)
import fs from 'node:fs';

const OUT = new URL('../data/gamelist.json', import.meta.url);
const PAGE = 2000;
const SYS = {
  hac: 'Nintendo Switch', bee: 'Nintendo Switch 2', ctr: 'Nintendo 3DS', ktr: 'Nintendo 3DS', wup: 'Wii U', rvl: 'Wii',
  ntr: 'Nintendo DS', twl: 'Nintendo DS', agb: 'Game Boy Advance', dol: 'GameCube', nes: 'NES', sns: 'SNES',
  cgb: 'Game Boy', dmg: 'Game Boy', nus: 'Nintendo 64',
};
// Último año creíble de lanzamiento por consola: más tarde es la reedición en consola virtual, no el juego original.
const LAST = { 'Nintendo DS': 2014, 'Game Boy Advance': 2008, GameCube: 2007, NES: 1995, SNES: 1998, 'Game Boy': 2003, 'Nintendo 64': 2002, Wii: 2019 };
const IMG = 'https://www.nintendo.com/eu/media/images/';

async function page(lang, start) {
  const u = new URL(`https://searching.nintendo-europe.com/${lang}/select`);
  u.search = new URLSearchParams({
    q: '*:*', fq: 'type:GAME', sort: 'fs_id asc', rows: PAGE, start, wt: 'json',
    fl: lang === 'es' ? 'fs_id,title,originally_for_t,pretty_date_s,image_url_sq_s,image_url,publisher,developer' : 'fs_id,title',
  });
  for (let n = 0; ; n++) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(40000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return (await r.json()).response;
    } catch (e) { if (n >= 2) throw e; await new Promise(r => setTimeout(r, 1500 * (n + 1))); }
  }
}
async function all(lang) {
  const first = await page(lang, 0);
  const starts = []; for (let s = PAGE; s < first.numFound; s += PAGE) starts.push(s);
  const docs = [...first.docs];
  await Promise.all([0, 1, 2].map(async () => { while (starts.length) docs.push(...(await page(lang, starts.shift())).docs); }));
  if (docs.length < first.numFound * 0.98) throw new Error(`Lista ${lang} incompleta: ${docs.length} de ${first.numFound}`);
  return docs;
}

const [es, en] = await Promise.all([all('es'), all('en')]);
const english = new Map(en.map(d => [d.fs_id, d.title]));
const tidy = s => String(s || '').replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
const plats = [...new Set(Object.values(SYS))], pubs = [], pubIdx = new Map();
const pub = p => { p = tidy(p); if (!p) return -1; if (!pubIdx.has(p)) { pubIdx.set(p, pubs.length); pubs.push(p); } return pubIdx.get(p); };

const games = [];
for (const d of es.sort((a, b) => a.fs_id - b.fs_id)) {
  const plat = SYS[String(d.originally_for_t || '').toLowerCase()];
  const title = tidy(d.title);
  if (!plat || !title) continue;
  const m = /^(\d\d)-(\d\d)-(\d{4})$/.exec(d.pretty_date_s || '');
  const date = m && !(LAST[plat] && +m[3] > LAST[plat]) ? `${m[3]}-${m[2]}-${m[1]}` : '';
  const img = [d.image_url_sq_s, d.image_url].find(u => String(u || '').startsWith(IMG)) || '';
  const alt = tidy(english.get(d.fs_id));
  games.push([+d.fs_id, title, alt && alt.toLowerCase() !== title.toLowerCase() ? alt : 0, plats.indexOf(plat), date || 0, img.slice(IMG.length) || 0, pub(d.publisher), pub(d.developer)]);
}
if (games.length < 15000) throw new Error('Lista sospechosamente corta: no la guardo (' + games.length + ')');
fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), img: IMG, plats, pubs, games }).replace(/\],\[/g, '],\n['));
console.log(`${games.length} juegos · ${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB`);
