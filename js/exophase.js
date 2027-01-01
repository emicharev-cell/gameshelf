// Exophase sin Claude y sin marcadores: el navegador de cada persona lee la lista pública de SU perfil.
// No es una API oficial: si algún día deja de responder, siguen funcionando el marcador y el resto de importadores.
// Cada enlace de juego del perfil termina en #número, que identifica esa cuenta EN UNA plataforma (Nintendo, PSN…):
// quien tenga varias pega un enlace de cada una.
import { normTitle, normalizePlatform, similarity, parseHours, PLATFORMS } from './util.js?v=202701011301';

export function parseExoLink(text) {
  const s = String(text || '').trim();
  const m = /^(\d{1,12})$/.exec(s) || /^https?:\/\/(?:www\.)?exophase\.com\/[^#\s]*#(\d{1,12})\b/.exec(s);
  return m ? +m[1] : null;
}

const ENV = { steam: 'PC', gog: 'PC', epic: 'PC', origin: 'PC', ubisoft: 'PC', blizzard: 'PC', psn: 'PlayStation 4', xbox: 'Xbox One', nintendo: 'Nintendo Switch', retro: 'Otra' };
// Nombres propios de Exophase que no son una consola: PC de PlayStation o Xbox y gafas de realidad virtual
const SLUG = s => (/\bpc\b|windows/.test(s) ? 'PC' : /vr2/.test(s) ? 'PlayStation 5' : /vr/.test(s) ? 'PlayStation 4' : /series/.test(s) ? 'Xbox Series X|S' : normalizePlatform(s));
function platformsOf(g) {
  const out = (g.meta?.platforms || []).map(p => SLUG(String(p.slug || p.name || '').toLowerCase().replace(/-/g, ' '))).filter(p => p in PLATFORMS);
  return out.length ? [...new Set(out)] : [ENV[g.meta?.environment_slug] || 'Otra'];
}
export function normalizeExo(g) {
  const u = g.playtimeUnits;
  return {
    id: String(g.master_id), title: String(g.meta?.title || '').slice(0, 160), platforms: platformsOf(g), env: g.meta?.environment_slug || '',
    hours: u ? (Number(u.hours) || 0) + (Number(u.minutes) || 0) / 60 : parseHours(String(g.playtime || '').replace(/,/g, '')) || 0,
    last_played: g.lastplayed > 0 ? new Date(g.lastplayed * 1000).toISOString().slice(0, 10) : null,
    complete: g.status === 'complete', percent: Number(g.percent) || 0,
  };
}

/** Lee todas las páginas de una cuenta. Lanza un error claro si no se puede (y entonces no se toca nada). */
export async function fetchExo(id, onPage = () => {}) {
  const out = new Map();
  for (let p = 1; p <= 60; p++) {
    let j;
    try {
      const r = await fetch(`https://api.exophase.com/public/player/${id}/games?page=${p}&environment=&sort=1&showHidden=0`, { credentials: 'omit', signal: AbortSignal.timeout(20000) });
      if (r.status === 404 && p === 1) throw Object.assign(new Error('Exophase no encuentra esa cuenta. Revisa el enlace.'), { known: true });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      j = await r.json();
    } catch (e) { throw e.known ? e : new Error('Exophase no responde ahora mismo. Tus horas se quedan como estaban; prueba más tarde.'); }
    const list = Array.isArray(j.games) ? j.games : [];
    const before = out.size;
    for (const g of list) { const x = normalizeExo(g); if (x.title) out.set(x.id, x); }
    onPage(out.size);
    if (!list.length || j.more === false || out.size === before || list.length < 50) break;
    await new Promise(r => setTimeout(r, 250));
  }
  return [...out.values()];
}

/**
 * El enlace de un juego da el número de la cuenta en UNA plataforma (solo horas). El número del perfil completo suele ser
 * el anterior y trae además todas las plataformas y lo marcado como completado. Solo se usa si sus juegos llevan el
 * número del enlace, es decir, si es seguro que es la misma persona.
 */
export async function resolveExo(id) {
  try {
    const r = await fetch(`https://api.exophase.com/public/player/${id - 1}/games?page=1&environment=&sort=1&showHidden=0`, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
    if (r.ok && ((await r.json()).games || []).some(g => g.master_playerid === id)) return id - 1;
  } catch { /* nos quedamos con el del enlace */ }
  return id;
}

const clean = t => normTitle(String(t).replace(/[’`´]/g, "'").replace(/\s[–-]\s?nintendo switch 2 edition/i, '').replace(/\bdemo( version)?\b/gi, ''));
const family = p => (p === 'Nintendo Switch 2' ? 'Nintendo Switch' : p);
export const isRetroApp = t => /nintendo switch online|nintendo classics/i.test(t);
const RETRO = [
  ['nso-n64', 'Nintendo 64', /^nintendo 64/i], ['nso-gba', 'Game Boy Advance', /^game boy advance|^ゲームボーイアドバンス/i], ['nso-gb', 'Game Boy', /^game boy|^ゲームボーイ/i],
  ['nso-snes', 'SNES', /^super (nintendo|famicom)|^スーパーファミコン/i], ['nso-nes', 'NES', /^nintendo entertainment|^family computer|^ファミリーコンピュータ/i],
  ['nso-gc', 'GameCube', /gamecube/i], ['nso-md', 'Mega Drive', /genesis|mega drive|メガドライブ/i], ['nso-vb', 'Virtual Boy', /virtual boy/i],
];
/** Consola a la que corresponde una app de Nintendo Switch Online (las variantes y la japonesa van juntas). */
export function retroApp(title) {
  const r = RETRO.find(x => x[2].test(title));
  return r ? { id: r[0], platform: r[1], title: `${r[1]} – Nintendo ${/classics/i.test(title) ? 'Classics' : 'Switch Online'}` } : null;
}

/** Mismas reglas que tools/sync-exophase.mjs. Devuelve los cambios, sin aplicarlos. */
export function planSync(games, retro, exo) {
  const covered = new Set(exo.flatMap(e => e.platforms.map(family)));
  const keys = exo.map(e => ({ e, k: clean(e.title), fam: new Set(e.platforms.map(family)) }));
  const byId = new Map(exo.map(e => [e.id, e]));
  const used = new Set(), updates = [], retroUpdates = [];
  const r4 = h => Math.round(h * 10000) / 10000;
  const match = g => {
    const fam = family(g.platform);
    if (Array.isArray(g.exophase_titles)) return g.exophase_titles.map(t => keys.find(x => x.k === clean(t))?.e).filter(Boolean);
    if (g.exophase_id) { const l = String(g.exophase_id).split('+').map(i => byId.get(i)).filter(Boolean); if (l.length) return l; }
    let best = null;
    const ts = [g.title, g.alt_title].filter(Boolean).map(clean);
    for (const x of keys) {
      if (!x.fam.has(fam)) continue;
      for (const t of ts) { const s = x.k === t ? 1 : similarity(x.k, t); if (!best || s > best.s) best = { e: x.e, s }; }
    }
    return best && best.s >= 0.9 ? [best.e] : [];
  };
  for (const g of games) {
    if (!covered.has(family(g.platform))) continue;
    const m = match(g);
    if (!m.length) { if (g.in_exophase !== false) updates.push({ id: g.id, set: { in_exophase: false } }); continue; }
    m.forEach(e => used.add(e.id));
    const hours = r4(m.reduce((a, e) => a + e.hours, 0));
    const last = m.map(e => e.last_played).filter(Boolean).sort().pop() || null;
    const set = { in_exophase: true, exophase_id: m.map(e => e.id).join('+'), exophase_title: m.map(e => e.title).join(' + ') };
    if (hours > 0) Object.assign(set, { hours, hours_source: 'exophase' });
    if (last && (!g.last_played || last > g.last_played)) set.last_played = last;
    if (g.status !== 'masterizado') {
      if (m.every(e => e.complete)) { if (g.status !== 'completado') set.status = 'completado'; }
      else if (g.status === 'pendiente' && hours >= 1) set.status = 'jugando';
    }
    for (const k of Object.keys(set)) if (String(g[k] ?? '') === String(set[k] ?? '')) delete set[k];
    if (Object.keys(set).length) updates.push({ id: g.id, set });
  }
  for (const r of retro) {
    const wanted = new Set((r.exophase_titles || []).map(clean));
    const m = exo.filter(e => wanted.has(clean(e.title)));
    if (!m.length) continue;
    m.forEach(e => used.add(e.id));
    const hours = r4(m.reduce((a, e) => a + e.hours, 0)), last = m.map(e => e.last_played).filter(Boolean).sort().pop() || null;
    if (r.hours !== hours || (last && r.last_played !== last)) retroUpdates.push({ id: r.id, set: { hours, last_played: last } });
  }
  return { updates, retroUpdates, missing: exo.filter(e => !used.has(e.id)) };
}
