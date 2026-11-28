// Descarga la lista completa de amiibo (base de datos abierta de AmiiboAPI en GitHub) y genera data/amiibo.json.
// Vuelve a ejecutarlo cuando salgan amiibo nuevos:  node tools/amiibo-update.mjs
// Tus marcas (tengo / quiero / ocultos) están aparte, en data/amiibo-state.json, y no se tocan.
import fs from 'node:fs';

const SRC = 'https://raw.githubusercontent.com/N3evin/AmiiboAPI/master/database/amiibo.json';
const db = await (await fetch(SRC)).json();
const NAMES = { Pokemon: 'Pokémon', 'Legend Of Zelda': 'The Legend of Zelda', Megaman: 'Mega Man', 'Pac-man': 'Pac-Man', 'Punch Out': 'Punch-Out!!', 'Banjo Kazooie': 'Banjo-Kazooie', 'Chibi Robo': 'Chibi-Robo!', Earthbound: 'EarthBound' };
const nice = s => NAMES[s] || s;
const TYPES = { '0x00': 'figura', '0x01': 'tarjeta', '0x02': 'lana', '0x03': 'pulsera', '0x04': 'bloque' };

const list = Object.entries(db.amiibos).map(([key, a]) => {
  const h = key.slice(2); // 16 dígitos hex
  const r = a.release || {};
  return {
    id: h,
    name: a.name,
    series: nice(db.amiibo_series['0x' + h.slice(12, 14)] || 'Otros'),
    game: nice(db.game_series['0x' + h.slice(0, 3)] || 'Otros'),
    type: TYPES['0x' + h.slice(6, 8)] || 'figura',
    date: r.eu || r.na || r.jp || r.au || null,
    region: r.eu ? 'eu' : r.na ? 'na' : r.jp ? 'jp' : r.au ? 'au' : null,
  };
}).map(a => (a.series === 'Super Smash Bros.' ? { ...a, game: 'Super Smash Bros.' } : a)) // los de la serie Smash van a su propia franquicia
  .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.name.localeCompare(b.name));

// Amiibo nuevos que la base de datos aún no tiene (lista mantenida a mano desde la wiki de amiibo, con imagen local)
const key = s => s.toLowerCase().replace(/(.*?)/g, '').replace(/[^a-z0-9]/g, '');
const known = new Set(list.map(a => a.game + '|' + key(a.name)));
const extra = JSON.parse(fs.readFileSync('tools/amiibo-extra.json', 'utf8')).amiibo.filter(a => !known.has(a.game + '|' + key(a.name)));
list.push(...extra);
list.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || a.name.localeCompare(b.name));
console.log(`+ ${extra.length} amiibo recientes de tools/amiibo-extra.json`);
fs.writeFileSync('data/amiibo.json', JSON.stringify({ source: SRC, updated_at: new Date().toISOString(), amiibo: list }));
const t = {}; list.forEach(a => t[a.type] = (t[a.type] || 0) + 1);
console.log(`✔ data/amiibo.json: ${list.length} amiibo`, t);
