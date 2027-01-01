// "Servidor" de GameShelf sobre GitHub.
// · Lectura (todos): data/games.json servido por GitHub Pages.
// · Escritura (editor): la API de GitHub hace un commit de data/games.json con un token
//   de acceso fine-grained limitado a ESTE repositorio (permiso Contents: read & write).
// · El token llega en el fragmento (#k=...) del QR: el fragmento nunca se envía a ningún servidor,
//   se guarda en localStorage del dispositivo y se borra de la barra de direcciones.
// · Tres modos (v2): 'host' = la estantería del dueño de la web (lo de arriba), 'mine' = la estantería de cualquier
//   otra persona, guardada en SU navegador (store.js), y 'view' = la de un amigo, en solo lectura.
// Expone api(url, {method, body}) con las mismas rutas que tenía el servidor Node, para que la UI no cambie.
import { normalizePlatform, normTitle, bestMatch, round1, parseHours } from './util.js?v=202701011301';
import { parseCSV, parseRetroArch, parseExophase } from './importers.js?v=202701011301';
import { searchCovers } from './covers.js?v=202701011301';
import * as store from './store.js?v=202701011301';
import { cleanCatalog, cleanAmiibo, cleanRetro, str } from './sanitize.js?v=202701011301';
import { encode, decode } from './codec.js?v=202701011301';
import { loadList, loadOthers } from './gamelist.js?v=202701011301';
import { fetchExo, planSync, isRetroApp, retroApp } from './exophase.js?v=202701011301';
import { identifyItem, identifyShelf, setVisionKey, visionAvailable } from './vision.js?v=202701011301';

// ---------------------------------------------------------------- Configuración del repo
const DEFAULT = { owner: 'emicharev-cell', repo: 'gameshelf', branch: 'main' };
export const REPO = (() => {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return m && seg ? { ...DEFAULT, owner: m[1], repo: seg } : DEFAULT;
})();
const DATA_PATH = 'data/games.json';
const GH = `https://api.github.com/repos/${REPO.owner}/${REPO.repo}`;

let creds = JSON.parse(localStorage.getItem('gs_creds') || '{}'); // { gh, ak }
setVisionKey(creds.ak);
let verified = false;
let games = [];
let retro = [];          // apps retro (NSO / Nintendo Classics) con sus juegos detallados
let retroDirty = false;
let sha = null;

const STATUSES = ['jugando', 'pendiente', 'completado', 'masterizado'];
const FORMATS = ['fisico', 'digital', 'especial'];

// ---------------------------------------------------------------- Modo
export const HOST = { name: 'EmiChaRev', login: DEFAULT.owner, exo: [4497718] }; // dueño de la web
let mode = 'host', profile = null, view = null;
export const info = () => ({ mode, profile, view, owner: !!creds.gh });
const canWrite = () => (mode === 'mine' ? !!profile : mode === 'host' && !!creds.gh && verified);
const RO = () => err(mode === 'view' ? 'Estás viendo la estantería de otra persona.' : 'Modo solo lectura: escanea el QR de editor para hacer cambios.', 403);

/** Decide qué estantería se abre según el enlace: #s=código, #u=usuario de GitHub, #host; sin nada, la tuya si la tienes. */
export async function initMode() {
  const h = location.hash;
  const saved = await store.get('catalog').catch(() => null);
  if (saved?.name) profile = saved;
  let m;
  if ((m = /^#s=(GS1[\w-]+)/.exec(h))) { mode = 'view'; view = { type: 'snap', code: m[1] }; }
  else if ((m = /^#u=([A-Za-z0-9-]{1,39})$/.exec(h))) {
    if (m[1].toLowerCase() === HOST.login.toLowerCase()) mode = 'host';
    else { mode = 'view'; view = { type: 'pub', login: m[1] }; }
  } else if (h === '#host' || creds.gh || !profile) mode = 'host';
  else mode = 'mine';
}

/** Catálogo publicado por un usuario de GitHub (data/users/<usuario>.json). */
export async function fetchPublished(login) {
  const l = login.toLowerCase();
  if (!/^[a-z0-9-]{1,39}$/.test(l)) throw err('Ese nombre de usuario no es válido.');
  const r = await fetch(`https://raw.githubusercontent.com/${REPO.owner}/${REPO.repo}/${REPO.branch}/data/users/${l}.json`, { cache: 'no-cache' });
  if (r.status === 404) throw err(`«${l}» no ha publicado su estantería.`, 404);
  if (!r.ok) throw err('No pude cargar esa estantería. Prueba más tarde.');
  const j = await r.json();
  return { ...(await decode(j.code, { list: await loadList() })), type: 'pub', login: l };
}
export const readCode = async code => decode(code, { list: await loadList() });
/** La estantería del dueño de la web, para verla o compararse con ella. */
export async function fetchHost() {
  const j = await (await fetch(`${DATA_PATH}?t=${Date.now()}`, { cache: 'no-store' })).json();
  return { games: j.games || [], retro: j.retro || [], name: HOST.name, type: 'host' };
}
/** Tu propia estantería (o null si aún no tienes), estés donde estés. */
export async function myCatalog() {
  if (creds.gh) return mode === 'host' ? { games, retro, name: HOST.name } : fetchHost();
  return profile ? { games: profile.games, retro: profile.retro, name: profile.name } : null;
}

// ---------------------------------------------------------------- Mi estantería (guardada en este navegador)
const tabs = 'BroadcastChannel' in globalThis ? new BroadcastChannel('gameshelf') : null;
if (tabs) tabs.onmessage = async e => {
  // Otra pestaña ha guardado: nos quedamos con lo último para no pisarlo.
  if (e.data !== 'catalog' || mode !== 'mine') return;
  const c = await store.get('catalog'); if (!c) return;
  profile = c; games = c.games; retro = c.retro || []; am = c.amiibo || am;
  window.dispatchEvent(new CustomEvent('gs-games-changed'));
};
async function saveProfile(change = true) {
  Object.assign(profile, { games, retro, amiibo: am, updated_at: new Date().toISOString() });
  if (change) profile.changes = (profile.changes || 0) + 1;
  await store.set('catalog', JSON.parse(JSON.stringify(profile, (k, v) => (k === 'cover_preview' ? undefined : v))));
  tabs?.postMessage('catalog');
}
export async function createProfile(name, data = null) {
  name = str(name, 30);
  if (!name) throw err('Escribe un nombre para tu estantería.');
  const c = data || {};
  profile = { version: 1, name, created_at: new Date().toISOString(), exo: c.exo || { ids: [] }, games: c.games || [], retro: c.retro || [], amiibo: c.amiibo || { version: 1, items: {}, hidden_games: [] }, changes: 0, backup_at: null };
  await store.set('catalog', profile);
  tabs?.postMessage('catalog');
  store.persist();
}
export async function setProfile(patch) { Object.assign(profile, patch); await store.set('catalog', profile); tabs?.postMessage('catalog'); }
export const getFriends = async () => (await store.get('friends').catch(() => null)) || [];
export const setFriends = list => store.set('friends', list);

const myData = () => ({ name: profile.name, games: profile.games, retro: profile.retro, amiibo: profile.amiibo, exo: profile.exo });
export async function shareCode({ notes = false, full = false } = {}) { return encode(myData(), { notes, full, list: await loadList() }); }
export function backupFile() {
  const blob = new Blob([JSON.stringify({ app: 'gameshelf', v: 2, exported_at: new Date().toISOString(), ...myData() })], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `gameshelf-copia-${new Date().toISOString().slice(0, 10)}.json` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return setProfile({ backup_at: new Date().toISOString(), changes: 0 });
}
export function readBackup(txt) {
  let j; try { j = JSON.parse(txt); } catch { throw err('Ese archivo no es una copia de GameShelf.'); }
  if (!Array.isArray(j?.games)) throw err('Ese archivo no es una copia de GameShelf.');
  const ids = (Array.isArray(j.exo?.ids) ? j.exo.ids : []).map(Number).filter(n => Number.isSafeInteger(n) && n > 0).slice(0, 12);
  return { name: str(j.name, 30) || 'Mi estantería', ...cleanCatalog(j, { own: true }), amiibo: cleanAmiibo(j.amiibo), exo: { ids } };
}

// ---------------------------------------------------------------- Exophase desde la propia web
export const exoIds = () => (mode === 'mine' ? profile?.exo?.ids || [] : canWrite() ? HOST.exo : []);
/** Lee Exophase y actualiza horas. Devuelve { updated, missing } (missing = juegos que no están en la estantería). */
export async function syncExophase(ids = exoIds(), onPage) {
  if (!canWrite()) throw RO();
  const all = new Map();
  for (const id of ids) for (const e of await fetchExo(id, n => onPage?.(all.size + n))) { const o = all.get(e.id); if (!o || (e.complete && !o.complete)) all.set(e.id, e); }
  const exo = [...all.values()];
  if (!exo.length) throw err('Exophase no ha devuelto ningún juego. ¿Está tu perfil en público?');
  if (mode === 'mine') {
    // Las apps de Nintendo Switch Online van a la sección Retro: suman horas, pero no son juegos.
    for (const e of exo) {
      const app = isRetroApp(e.title) && retroApp(e.title);
      if (!app) continue;
      let r = retro.find(x => x.id === app.id);
      if (!r) retro.push(r = { ...cleanRetro([{ ...app }])[0], exophase_titles: [] });
      if (!r.exophase_titles.includes(e.title)) r.exophase_titles.push(e.title);
    }
  }
  const plan = planSync(games, retro, exo);
  for (const u of plan.updates) update(u.id, u.set);
  for (const u of plan.retroUpdates) { Object.assign(retro.find(r => r.id === u.id), u.set); retroDirty = true; }
  if (mode === 'mine') { profile.exo = { ...profile.exo, ids, last: new Date().toISOString() }; await saveProfile(false); }
  else if (plan.updates.length || plan.retroUpdates.length) await saveNow('horas de Exophase');
  const real = plan.updates.filter(u => 'hours' in u.set || 'status' in u.set);
  return { updated: real.length, retro: plan.retroUpdates.length, missing: plan.missing.filter(e => !isRetroApp(e.title)), total: exo.length };
}
/** Añade juegos de Exophase a la estantería, con el nombre español, la fecha y la carátula si están en la lista de Nintendo. */
export async function importExo(items) {
  if (!canWrite()) throw RO();
  const list = await loadList().catch(() => null);
  let n = 0;
  for (const e of items) {
    const platform = e.platform || e.platforms[0];
    const ref = list?.find(e.title.replace(/\s*\(Spanish Ver\.\)/i, '').replace(/ Version$/i, ''), platform) || list?.find(e.title.replace(/\s*\(Spanish Ver\.\)/i, ''), platform);
    const title = ref?.title || e.title;
    if (findDuplicate(title, platform)?.kind === 'exact') continue;
    create(await complete({
      title, alt_title: e.title, platform, hours: e.hours, hours_source: 'exophase', format: 'digital', last_played: e.last_played,
      status: e.percent >= 100 ? 'masterizado' : e.complete ? 'completado' : e.hours >= 1 ? 'jugando' : 'pendiente',
      exophase_id: e.id, exophase_title: e.title, in_exophase: true, nid: ref?.nid || null, cover_url: ref?.cover || null, release_eu: ref?.date || undefined, publisher: ref?.publisher || null, developer: ref?.developer || null,
    }, false));
    n++;
  }
  if (n) await saveNow(`añadidos ${n} juegos de Exophase`);
  return n;
}
/** Busca en Wikipedia las carátulas que faltan, poco a poco y una sola vez por juego. */
export async function fillCovers(max = 40) {
  const todo = mode === 'mine' ? games.filter(g => !g.cover_url && !g.cover_local && !g.cover_tried).slice(0, max) : [];
  for (const g of todo) {
    let found;
    try { found = await searchCovers(g.title, g.platform); } catch { break; }
    if (found.failed && !found.length) break; // sin conexión o Wikipedia pide calma: otro día
    const best = found.find(c => c.score >= 0.75);
    if (get(g.id) === g && !g.cover_url && !g.cover_local) update(g.id, { cover_tried: true, ...(best ? { cover_url: best.cover } : {}) });
    await new Promise(r => setTimeout(r, 400));
  }
  if (todo.length) { await saveProfile(false); window.dispatchEvent(new CustomEvent('gs-games-changed')); }
}

// ---------------------------------------------------------------- Utilidades
const err = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, data: extra }, extra);
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}
async function blobToB64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function gh(path, { method = 'GET', body, token = creds.gh } = {}) {
  const r = await fetch(`${GH}${path}`, {
    method,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const noWrite = r.status === 403 || (r.status === 404 && method !== 'GET');
    const msg = r.status === 401 ? 'El token de GitHub no es válido o ha caducado.'
      : noWrite ? `Tu token de GitHub no tiene permiso de escritura en "${REPO.repo}". Crea uno nuevo con Repository access → ${REPO.repo} y Permissions → Contents: Read and write, y pégalo en 🔑 Configuración.`
      : data.message || `GitHub ${r.status}`;
    throw err(msg, r.status);
  }
  return data;
}

// ---------------------------------------------------------------- Sesión de editor
export const hasCreds = () => !!creds.gh;
export const getCreds = () => ({ ...creds });

/** Comprueba que el token puede escribir en el repo. */
export async function verifyToken(token) {
  const repo = await gh('', { token });
  if (!repo.permissions?.push) throw err('Ese token no tiene permiso de escritura en el repositorio.', 403);
  // "permissions" refleja tu usuario, no el token: probamos de verdad que el token puede escribir.
  await gh('/git/blobs', { method: 'POST', body: { content: 'gameshelf write check', encoding: 'utf-8' }, token });
  return true;
}

let writeChecked = null;
/** Comprueba (una vez por sesión) que el token guardado puede escribir. */
export function checkWrite() {
  if (!creds.gh) return Promise.resolve(false);
  return (writeChecked ??= verifyToken(creds.gh));
}

export async function saveCreds({ gh: token, ak }) {
  if (token) await verifyToken(token);
  creds = { gh: token || creds.gh, ak: ak === undefined ? creds.ak : ak || undefined };
  localStorage.setItem('gs_creds', JSON.stringify(creds));
  setVisionKey(creds.ak);
  verified = !!creds.gh;
  await load();
}
export function clearCreds() {
  creds = {}; verified = false; setVisionKey(null);
  localStorage.removeItem('gs_creds');
}

/** Lee #k=... del QR (base64url de {gh, ak}), lo guarda y limpia la URL. */
export async function claimFromHash() {
  const m = location.hash.match(/^#k=([A-Za-z0-9_\-+/=]+)/);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);
  let payload;
  try { payload = JSON.parse(b64decode(m[1].replace(/-/g, '+').replace(/_/g, '/'))); }
  catch { throw err('El QR de editor no es válido.'); }
  await saveCreds(payload);
  return true;
}

export function editorLink(includeClaude = true) {
  const payload = { gh: creds.gh, ...(includeClaude && creds.ak ? { ak: creds.ak } : {}) };
  const k = b64encode(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${publicUrl()}#k=${k}`;
}
export const publicUrl = () => (location.hostname.endsWith('github.io') ? `${location.origin}/${REPO.repo}/` : location.origin + location.pathname);

// ---------------------------------------------------------------- Carga / guardado
export async function load() {
  if (mode === 'mine') {
    games = profile.games; retro = profile.retro ||= []; am = profile.amiibo || am;
    return games;
  }
  if (mode === 'view') {
    const c = view.type === 'pub' ? await fetchPublished(view.login) : await readCode(view.code);
    view = { ...view, ...c };
    games = c.games; retro = c.retro;
    return games;
  }
  if (creds.gh) {
    try {
      const f = await gh(`/contents/${DATA_PATH}?ref=${REPO.branch}`);
      sha = f.sha;
      const text = f.content ? b64decode(f.content) : await (await fetch(f.download_url, { cache: 'no-store' })).text();
      const parsed = JSON.parse(text);
      games = parsed.games || [];
      retro = parsed.retro || [];
      verified = true;
      return games;
    } catch (e) {
      if (e.status === 401 || e.status === 403) { verified = false; console.warn(e.message); }
      else throw e;
    }
  }
  // Invitado (o token inválido): copia publicada en GitHub Pages
  const r = await fetch(`${DATA_PATH}?t=${Date.now()}`, { cache: 'no-store' });
  const parsed = await r.json();
  games = parsed.games || [];
  retro = parsed.retro || [];
  return games;
}

let saveTimer = null, saving = Promise.resolve(), pendingMsg = new Set();
// Cambios locales pendientes de subir, campo a campo, para poder fusionarlos si otra persona/dispositivo
// (o un script) ha guardado mientras tanto: así nunca se pisan cambios ajenos.
const dirty = new Map();      // id → Set(campos modificados)
const created = new Set();    // ids creados aquí
const deleted = new Set();    // ids borrados aquí
const markDirty = (id, fields) => { if (!dirty.has(id)) dirty.set(id, new Set()); fields.forEach(f => dirty.get(id).add(f)); };

/** Aplica los cambios locales (snapshot) sobre la versión remota más reciente. */
function mergeInto(remoteGames, snap, local) {
  const out = remoteGames.filter(r => !snap.deleted.has(r.id)).map(r => ({ ...r }));
  for (const [id, fields] of snap.dirty) {
    if (snap.created.has(id)) continue;
    const l = local.find(x => x.id === id), r = out.find(x => x.id === id);
    if (!l || !r) continue;                       // borrado en remoto: respetamos el borrado
    for (const f of fields) r[f] = l[f];
    r.updated_at = l.updated_at;
  }
  for (const id of snap.created) {
    const l = local.find(x => x.id === id);
    if (!l) continue;
    const g = { ...l };
    if (out.some(x => x.id === g.id)) g.id = out.reduce((m, x) => Math.max(m, x.id), 0) + 1; // id ocupado en remoto
    out.push(g);
  }
  return out;
}
export let onSaveState = () => {};
export function setSaveListener(fn) { onSaveState = fn; }

/** Guarda inmediatamente y devuelve la promesa del commit (lanza si falla). */
function saveNow(msg) {
  pendingMsg.add(msg);
  clearTimeout(saveTimer);
  const p = saving.catch(() => {}).then(flush);
  saving = p.catch(() => {});
  return p;
}

/** Agrupa cambios seguidos (p. ej. varios +1h) en un solo commit. */
function scheduleSave(msg) {
  pendingMsg.add(msg);
  onSaveState('pending');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saving = saving.then(flush).catch(() => {}); }, mode === 'mine' ? 150 : 1200);
  return saving;
}

async function flush() {
  if (mode === 'mine') {
    pendingMsg.clear(); dirty.clear(); created.clear(); deleted.clear(); retroDirty = false;
    try { await saveProfile(); onSaveState('saved'); }
    catch (e) { onSaveState('error', e.message); throw e; }
    return;
  }
  const msgs = [...pendingMsg]; pendingMsg.clear();
  const message = msgs.length === 1 ? msgs[0] : `${msgs.length} cambios: ${msgs.slice(0, 3).join(' · ')}${msgs.length > 3 ? '…' : ''}`;
  const body = () => ({
    message: `GameShelf: ${message}`.slice(0, 200),
    content: b64encode(JSON.stringify({ version: 1, updated_at: new Date().toISOString(), games, retro }, (k, v) => (k === 'cover_preview' ? undefined : v), 1)),
    sha, branch: REPO.branch,
  });
  onSaveState('saving');
  const snap = { dirty: new Map([...dirty].map(([k, v]) => [k, new Set(v)])), created: new Set(created), deleted: new Set(deleted), retro: retroDirty };
  dirty.clear(); created.clear(); deleted.clear(); retroDirty = false;
  try {
    let res;
    for (let attempt = 0; ; attempt++) {
      try { res = await gh(`/contents/${DATA_PATH}`, { method: 'PUT', body: body() }); break; }
      catch (e) {
        if ((e.status !== 409 && e.status !== 422) || attempt >= 3) throw e;
        // Otro dispositivo (o un script) guardó antes: traemos lo último y aplicamos encima SOLO nuestros cambios.
        const f = await gh(`/contents/${DATA_PATH}?ref=${REPO.branch}`);
        const remoteAll = JSON.parse(f.content ? b64decode(f.content) : await (await fetch(f.download_url, { cache: 'no-store' })).text());
        games = mergeInto(remoteAll.games || [], snap, games);
        if (!snap.retro) retro = remoteAll.retro || retro; // si no tocamos retro, nos quedamos con lo remoto (p. ej. horas de Exophase)
        sha = f.sha;
      }
    }
    sha = res.content.sha;
    onSaveState('saved');
    window.dispatchEvent?.(new CustomEvent('gs-games-changed'));
  } catch (e) {
    // devolvemos los cambios a la cola para el siguiente intento
    for (const [k, v] of snap.dirty) markDirty(k, v);
    snap.created.forEach(x => created.add(x)); snap.deleted.forEach(x => deleted.add(x));
    if (snap.retro) retroDirty = true;
    onSaveState('error', e.message);
    throw e;
  }
}

// ---------------------------------------------------------------- Amiibo
// La lista completa (data/amiibo.json) es estática; tus marcas van en data/amiibo-state.json, un archivo aparte
// para que la sincronización diaria de Exophase y las ediciones de juegos nunca choquen con ellas.
// Estado: { items: { <id>: { own, want (0-3), hidden, img } }, hidden_games: [franquicias ocultas] }
const AM_PATH = 'data/amiibo-state.json';
let am = { version: 1, items: {}, hidden_games: [] }, amSha = null, amLoaded = null;
const amDirty = new Set();   // 'i:<id>' o 'hidden_games'
let amTimer = null, amSaving = Promise.resolve();

export async function loadAmiibo() {
  amLoaded ||= (async () => {
    const [cat] = await Promise.all([
      fetch('data/amiibo.json', { cache: 'no-cache' }).then(r => r.json()),
      (async () => {
        if (mode !== 'host') { if (mode === 'view') am = { version: 1, items: {}, hidden_games: [] }; am.items ||= {}; am.hidden_games ||= []; return; }
        try {
          if (creds.gh && verified) {
            const f = await gh(`/contents/${AM_PATH}?ref=${REPO.branch}`);
            amSha = f.sha;
            am = JSON.parse(b64decode(f.content));
          } else {
            const r = await fetch(`${AM_PATH}?t=${Date.now()}`, { cache: 'no-store' });
            if (r.ok) am = await r.json();
          }
        } catch (e) { if (e.status !== 404) console.warn('amiibo-state:', e.message); }
        am.items ||= {}; am.hidden_games ||= [];
      })(),
    ]);
    return cat.amiibo;
  })();
  return amLoaded;
}
export const amiiboState = () => am;

const amEditorCheck = () => { if (!canWrite()) throw RO(); };
export function setAmiibo(id, patch) {
  amEditorCheck();
  const it = { ...(am.items[id] || {}), ...patch };
  for (const k of Object.keys(it)) if (it[k] === false || it[k] === 0 || it[k] === null || it[k] === '') delete it[k];
  if (Object.keys(it).length) am.items[id] = it; else delete am.items[id];
  amDirty.add('i:' + id);
  scheduleAmiibo();
}
export function setAmiiboHiddenGames(list) {
  amEditorCheck();
  am.hidden_games = [...new Set(list)].sort();
  amDirty.add('hidden_games');
  scheduleAmiibo();
}
function scheduleAmiibo() {
  onSaveState('pending');
  clearTimeout(amTimer);
  amTimer = setTimeout(() => { amSaving = amSaving.then(flushAmiibo).catch(() => {}); }, 1500);
}
async function flushAmiibo() {
  const keys = new Set(amDirty); amDirty.clear();
  if (!keys.size) return;
  if (mode === 'mine') { try { await saveProfile(); onSaveState('saved'); } catch (e) { onSaveState('error', e.message); } return; }
  const body = () => ({ message: `GameShelf: amiibo (${keys.size} ${keys.size === 1 ? 'cambio' : 'cambios'})`, content: b64encode(JSON.stringify(am, null, 1)), branch: REPO.branch, ...(amSha ? { sha: amSha } : {}) });
  onSaveState('saving');
  try {
    let res;
    for (let attempt = 0; ; attempt++) {
      try { res = await gh(`/contents/${AM_PATH}`, { method: 'PUT', body: body() }); break; }
      catch (e) {
        if ((e.status !== 409 && e.status !== 422) || attempt >= 3) throw e;
        // guardado desde otro dispositivo: traemos lo último y aplicamos solo nuestros cambios
        const f = await gh(`/contents/${AM_PATH}?ref=${REPO.branch}`);
        const remote = JSON.parse(b64decode(f.content));
        remote.items ||= {}; remote.hidden_games ||= [];
        const local = am; // incluye cambios hechos mientras se guardaba (siguen en amDirty)
        for (const k of new Set([...keys, ...amDirty])) {
          if (k === 'hidden_games') remote.hidden_games = local.hidden_games;
          else { const id = k.slice(2); if (local.items[id]) remote.items[id] = local.items[id]; else delete remote.items[id]; }
        }
        am = remote; amSha = f.sha;
      }
    }
    amSha = res.content.sha;
    onSaveState('saved');
  } catch (e) {
    keys.forEach(k => amDirty.add(k));
    onSaveState('error', e.message);
    throw e;
  }
}

// ---------------------------------------------------------------- Modelo
function clean(input) {
  const out = {};
  const F = ['cover_locked', 'title', 'platform', 'year', 'release_eu', 'genres', 'developer', 'publisher', 'format', 'edition', 'region', 'status', 'rating', 'hours', 'hours_source', 'notes', 'cover_url', 'cover_local', 'exophase_id', 'last_played', 'added_at', 'alt_title', 'nid', 'in_exophase', 'exophase_title', 'cover_tried'];
  for (const f of F) if (input[f] !== undefined) out[f] = input[f];
  if (out.title !== undefined) out.title = String(out.title).trim();
  if (out.platform !== undefined) out.platform = normalizePlatform(out.platform);
  if (out.genres !== undefined) out.genres = (Array.isArray(out.genres) ? out.genres : String(out.genres || '').split(',')).map(s => String(s).trim()).filter(Boolean);
  if (out.year !== undefined) out.year = out.year ? parseInt(out.year, 10) || null : null;
  if (out.hours !== undefined) out.hours = Math.max(0, Math.round((parseHours(out.hours) ?? 0) * 10000) / 10000);
  if (out.release_eu !== undefined) { out.release_eu = /^\d{4}-\d{2}-\d{2}$/.test(out.release_eu || '') ? out.release_eu : null; if (out.release_eu) out.year = +out.release_eu.slice(0, 4); }
  if (out.rating !== undefined) out.rating = out.rating === null || out.rating === '' ? null : Math.max(0, Math.min(5, parseInt(out.rating, 10) || 0));
  if (out.status !== undefined && !STATUSES.includes(out.status)) out.status = 'pendiente';
  if (out.format !== undefined && !FORMATS.includes(out.format)) out.format = 'fisico';
  for (const k of ['developer', 'publisher', 'edition', 'region', 'notes', 'cover_url']) if (out[k] != null) out[k] = String(out[k]).trim() || null;
  return out;
}

/** Guarda una imagen: en el repositorio (dueño) o dentro del propio catálogo (los demás). Devuelve su ruta. */
async function putImage(path, b64, type, message) {
  if (mode === 'mine') return `data:image/${type === 'jpg' ? 'jpeg' : type};base64,${b64}`;
  await gh(`/contents/${path}`, { method: 'PUT', body: { message, content: b64, branch: REPO.branch } });
  return path;
}

const get = id => games.find(g => g.id === id) || null;

function create(input) {
  const g = clean(input);
  if (!g.title) throw err('El título es obligatorio');
  const game = {
    id: games.reduce((m, x) => Math.max(m, x.id), 0) + 1,
    title: g.title, platform: g.platform || 'Otra', year: null, genres: [], developer: null, publisher: null,
    format: 'fisico', edition: null, region: null, status: 'pendiente', rating: null, hours: 0, hours_source: 'manual',
    notes: null, cover_url: null, cover_local: null, exophase_id: null, last_played: null, added_at: now(), updated_at: now(),
    ...g,
  };
  games.push(game);
  created.add(game.id);
  return game;
}

function update(id, input) {
  const g = get(id);
  if (!g) throw err('No encontrado', 404);
  const ch = clean(input);
  Object.assign(g, ch, { updated_at: now() });
  markDirty(id, Object.keys(ch));
  return g;
}

/** Completa lo que falte de un juego nuevo (fecha, estudio, géneros, carátula) con las listas de la web. Nunca pisa lo que ya trae. */
async function complete(input, live = true) {
  const [nin, oth] = await Promise.all([loadList().catch(() => null), loadOthers().catch(() => null)]);
  const platform = normalizePlatform(input.platform), names = [input.title, input.alt_title].filter(Boolean);
  const a = (input.nid && nin?.byId(input.nid)) || names.map(t => nin?.find(t, platform)).find(Boolean);
  let b = [...names, a?.alt].filter(Boolean).map(t => oth?.find(t, platform)).find(Boolean);
  const v = b?.versions.find(x => x.platform === platform);
  if (v && !b.cover && !a?.cover && !input.cover_url && live && await oth.fetchCovers([b]).catch(() => 0)) b = oth.find(b.title, platform) || b;
  const out = { ...input, platform };
  const put = (k, ...vals) => { if (out[k] == null || out[k] === '' || (Array.isArray(out[k]) && !out[k].length)) { const x = vals.find(y => y != null && y !== '' && !(Array.isArray(y) && !y.length)); if (x != null) out[k] = x; } };
  put('nid', a?.nid);
  if (!out.year) put('release_eu', a?.date, v?.date);
  if (!out.release_eu) put('year', v?.year);
  put('developer', a?.developer, b?.developer); put('publisher', a?.publisher, b?.publisher); put('genres', a?.genres, b?.genres);
  put('alt_title', a?.alt, b?.alt);
  put('cover_url', a?.cover, v && b.cover);
  return out;
}
function findDuplicate(title, platform) {
  const nt = normTitle(title), p = normalizePlatform(platform);
  const same = games.find(g => normTitle(g.title) === nt && g.platform === p);
  if (same) return { kind: 'exact', game: same };
  const other = games.find(g => normTitle(g.title) === nt);
  return other ? { kind: 'other_platform', game: other } : null;
}

// ---------------------------------------------------------------- Carátulas
/** Guarda la carátula: intenta subir una copia al repo (covers/) para que nunca se rompa; si no, deja la URL. */
async function setCover(id, url, { lock = true } = {}) {
  const g = get(id);
  if (!g) throw err('No encontrado', 404);
  let blob = null, type = '';
  if (url && !/^https:\/\//i.test(url)) throw err('La dirección de la imagen tiene que empezar por https://');
  if (url && mode !== 'mine') {
    try { // muchas webs no dejan descargar sus imágenes desde otra página (CORS): entonces se guarda solo la URL
      const r = await fetch(url);
      type = r.headers.get('content-type') || '';
      if (r.ok && type.startsWith('image/')) blob = await r.blob();
    } catch (e) { console.warn('No se pudo descargar la imagen, se usará la URL:', e.message); }
  }
  let path = null;
  if (blob && blob.size < 8 * 1024 * 1024) {
    const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
    path = `covers/${id}-${Date.now().toString(36)}.${ext}`;
    await gh(`/contents/${path}`, { method: 'PUT', body: { message: `GameShelf: carátula de ${g.title}`, content: await blobToB64(blob), branch: REPO.branch } });
  }
  update(id, { cover_url: url || null, cover_local: path, cover_locked: lock });
  await saveNow(`carátula de ${g.title}`);
  return g;
}

/** Sube una imagen elegida desde el dispositivo (data URL JPEG/PNG) como carátula. */
async function uploadCover(id, dataUrl) {
  const g = get(id);
  if (!g) throw err('No encontrado', 404);
  const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw err('Imagen no válida');
  const path = `covers/${id}-user-${Date.now().toString(36)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
  const saved = await putImage(path, m[2], m[1] === 'jpeg' ? 'jpg' : m[1], `GameShelf: carátula de ${g.title} (subida)`);
  update(id, { cover_url: null, cover_local: saved, cover_locked: true });
  await saveNow(`carátula de ${g.title}`);
  return g;
}

async function autoCovers(list) {
  for (const g of list) {
    if (g.cover_url || g.cover_local) continue;
    try {
      const found = await searchCovers(g.title, g.platform);
      const best = found.find(c => c.score >= 0.6);
      if (best) await setCover(g.id, best.cover, { lock: false });
    } catch { /* sin carátula: se usa la generada */ }
  }
  window.dispatchEvent(new CustomEvent('gs-games-changed'));
}

// ---------------------------------------------------------------- Importación
function previewImport(rows) {
  return rows.map(r => {
    const m = bestMatch(r.title, r.platform, games, 0.7);
    const action = !m ? 'new' : r.hours == null ? 'skip' : Math.abs((m.game.hours || 0) - r.hours) < 0.05 ? 'same' : 'update';
    return { ...r, match: m ? { id: m.game.id, title: m.game.title, platform: m.game.platform, hours: m.game.hours, score: round1(m.score * 100) / 100 } : null, action };
  });
}
function applyImport(items, { mode = 'max', createMissing = false } = {}) {
  let updated = 0, created = 0;
  for (const it of items) {
    if (it.match?.id && it.hours != null) {
      const cur = get(it.match.id);
      if (!cur) continue;
      const hours = mode === 'overwrite' ? it.hours : Math.max(cur.hours || 0, it.hours);
      update(cur.id, { hours, hours_source: it.source || 'csv', last_played: it.last_played || cur.last_played, exophase_id: it.source === 'exophase' ? it.external_id : cur.exophase_id });
      updated++;
    } else if (!it.match && createMissing) {
      create({ title: it.title, platform: it.platform, hours: it.hours || 0, hours_source: it.source || 'csv', format: 'digital', status: it.hours > 0 ? 'jugando' : 'pendiente', last_played: it.last_played });
      created++;
    }
  }
  return { updated, created };
}

// ---------------------------------------------------------------- Router (mismas rutas que el antiguo servidor)
export async function api(url, { method = 'GET', body = {} } = {}) {
  const u = new URL(url, location.href);
  const p = u.pathname.replace(/^.*\/api\//, '/api/');
  const q = Object.fromEntries(u.searchParams);
  const idm = p.match(/^\/api\/games\/(\d+)/);
  const id = idm ? +idm[1] : null;
  const write = method !== 'GET' && !/^\/api\/import\/preview$/.test(p);
  if (write && !canWrite()) throw RO();

  if (p === '/api/me') return { editor: canWrite(), mode, vision: visionAvailable(), igdb: false, steamgriddb: false, repo: REPO };
  if (p === '/api/games' && method === 'GET') return games;
  if (p === '/api/retro' && method === 'GET') return retro;
  const rm = p.match(/^\/api\/retro\/([\w-]+)\/games(?:\/(\d+))?(\/cover)?$/);
  if (rm) {
    const emu = retro.find(r => r.id === rm[1]);
    if (!emu) throw err('Emulador no encontrado', 404);
    emu.games ||= [];
    const idx = rm[2] !== undefined ? +rm[2] : null;
    if (rm[3] && method === 'POST' && idx !== null && emu.games[idx]) {
      // imagen propia subida desde el dispositivo
      const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(body.image || '');
      if (!m) throw err('Imagen no válida');
      const path = `covers/retro/${emu.id}-${Date.now().toString(36)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
      emu.games[idx].cover = await putImage(path, m[2], m[1] === 'jpeg' ? 'jpg' : m[1], `GameShelf: imagen de ${emu.games[idx].title}`);
      emu.games[idx].cover_preview = body.image; // solo en memoria (no se guarda): se ve al instante hasta que Pages publique la copia
    } else if (method === 'POST' && idx === null) {
      const title = String(body.title || '').trim();
      if (!title) throw err('Falta el nombre del juego');
      const game = { title, hours: Math.max(0, parseHours(body.hours) ?? 0), notes: body.notes || null, cover: null };
      try { // miniatura automática (Wikipedia), copiada al repo para que no se rompa
        const found = await searchCovers(title, emu.platform);
        // la mejor coincidencia; si el título está en español y nada supera el umbral, el primer resultado de la búsqueda
        const best = found.find(c => c.score >= 0.6) || found[0];
        if (best && mode === 'mine') game.cover_url = best.thumb || best.cover;
        else if (best) {
          const r = await fetch(best.thumb || best.cover);
          const type = r.headers.get('content-type') || '';
          if (r.ok && type.startsWith('image/')) {
            const ext = type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg';
            const path = `covers/retro/${emu.id}-${Date.now().toString(36)}.${ext}`;
            await gh(`/contents/${path}`, { method: 'PUT', body: { message: `GameShelf: imagen de ${title}`, content: await blobToB64(await r.blob()), branch: REPO.branch } });
            game.cover = path;
            game.cover_url = best.cover;
          }
        }
      } catch (e) { console.warn('Sin miniatura automática para', title, e.message); }
      emu.games.push(game);
    } else if (method === 'PATCH' && idx !== null && emu.games[idx]) {
      if (body.title !== undefined) emu.games[idx].title = String(body.title).trim() || emu.games[idx].title;
      if (body.hours !== undefined) emu.games[idx].hours = Math.max(0, parseHours(body.hours) ?? 0);
    } else if (method === 'DELETE' && idx !== null && emu.games[idx]) {
      emu.games.splice(idx, 1);
    } else throw err('Petición no válida');
    retroDirty = true;
    await saveNow(`retro: ${emu.title}`);
    return emu;
  }
  if (p === '/api/covers/search') return searchCovers(q.title || '', q.platform || '');

  if (p === '/api/games' && method === 'POST') {
    const { force, ...input } = body;
    const dup = findDuplicate(input.title, input.platform);
    if (dup?.kind === 'exact' && !force) throw err('Ya está en tu catálogo', 409, { duplicate: dup });
    const auto = await complete(input), g = create(auto);
    if (auto.cover_url) await setCover(g.id, auto.cover_url, { lock: !!input.cover_url && !input.nid && !input.auto });
    else { scheduleSave(`añadido ${g.title}`); autoCovers([g]); }
    return g;
  }
  if (p === '/api/games/bulk') {
    const created = [], skipped = [];
    for (const input of body.games || []) {
      if (findDuplicate(input.title, input.platform)?.kind === 'exact') { skipped.push({ title: input.title, reason: 'duplicado' }); continue; }
      created.push(create(await complete(input)));
    }
    if (created.length) { scheduleSave(`añadidos ${created.length} juegos desde foto de estantería`); autoCovers(created); }
    return { created, skipped };
  }
  if (id && p.endsWith('/hours')) {
    const g = get(id); if (!g) throw err('No encontrado', 404);
    const hours = body.set !== undefined ? Number(body.set) : (g.hours || 0) + Number(body.delta || 0);
    update(id, { hours: Math.max(0, hours), hours_source: 'manual', last_played: new Date().toISOString().slice(0, 10) });
    scheduleSave(`horas de ${g.title}: ${round1(g.hours)}`);
    return g;
  }
  if (id && p.endsWith('/cover-upload')) return uploadCover(id, body.image);
  if (id && p.endsWith('/cover')) return setCover(id, body.url);
  if (id && method === 'PATCH') {
    const b = { ...body };
    if (b.hours !== undefined && b.hours_source === undefined) {
      const cur = get(id);
      const nh = parseHours(b.hours);
      // el formulario reenvía las horas aunque no se toquen: solo pasan a "manual" si cambian de verdad
      if (cur && nh != null && Math.abs(nh - (cur.hours || 0)) < 1 / 120) delete b.hours;
      else b.hours_source = 'manual';
    }
    const g = update(id, b);
    scheduleSave(`editado ${g.title}`);
    return g;
  }
  if (id && method === 'DELETE') {
    const g = get(id); if (!g) throw err('No encontrado', 404);
    games = games.filter(x => x.id !== id);
    if (created.has(id)) created.delete(id); else deleted.add(id);
    dirty.delete(id);
    scheduleSave(`borrado ${g.title}`);
    return { ok: true };
  }
  if (p === '/api/vision/identify') {
    const r = await identifyItem(body.images);
    if (!r.found || !r.title) return { result: r, duplicate: null, covers: [] };
    r.platform = normalizePlatform(r.platform);
    const covers = await searchCovers(r.title, r.platform).catch(() => []);
    return { result: r, duplicate: findDuplicate(r.title, r.platform), covers: covers.slice(0, 12) };
  }
  if (p === '/api/vision/shelf') {
    const per = await Promise.all((body.images || []).slice(0, 8).map(img => identifyShelf(img).catch(e => ({ error: e.message }))));
    const errors = per.filter(x => x.error).map(x => x.error);
    const seen = new Set(), detections = [];
    per.forEach((list, photo) => {
      if (!Array.isArray(list)) return;
      for (const d of list) {
        const platform = normalizePlatform(d.platform);
        const key = `${normTitle(d.title)}|${platform}`;
        if (seen.has(key)) continue;
        seen.add(key);
        detections.push({ ...d, platform, photo, duplicate: findDuplicate(d.title, platform) });
      }
    });
    if (!detections.length && errors.length) throw err(errors[0], 502);
    return { detections, errors };
  }
  if (p === '/api/import/preview') {
    const { source, text, files, payload, defaultPlatform } = body;
    const rows = source === 'csv' ? parseCSV(text, defaultPlatform) : source === 'retroarch' ? parseRetroArch(files || []) : parseExophase(payload ?? JSON.parse(text || '[]'));
    return previewImport(rows);
  }
  if (p === '/api/import/apply') {
    const r = applyImport(body.items || [], body);
    if (r.updated || r.created) scheduleSave(`importadas horas (${r.updated} actualizados, ${r.created} nuevos)`);
    return r;
  }
  throw err(`Ruta desconocida: ${method} ${p}`, 404);
}

export function exportJSON() {
  const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), games }, null, 1)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `gameshelf-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
