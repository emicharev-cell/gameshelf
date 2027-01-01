// Interfaz de la v2: crear tu estantería, buscador de juegos, Exophase, amigos, compartir, copia y ayuda.
import { esc, toast, debounce, fileToDataUrl } from './lib.js?v=202701011301';
import { PLAT, platStyle, coverSrc, wireCovers } from './platforms.js?v=202701011301';
import { normTitle } from './util.js?v=202701011301';
import { loadList, loadOthers } from './gamelist.js?v=202701011301';
import { parseExoLink, resolveExo } from './exophase.js?v=202701011301';
import {
  api, info, HOST, REPO, publicUrl, createProfile, setProfile, getFriends, setFriends, fetchPublished, fetchHost, readCode, myCatalog,
  shareCode, backupFile, readBackup, exoIds, syncExophase, importExo, fillCovers,
} from './backend.js?v=202701011301';

let ui; // { openModal, closeModal, refresh, openGameForm, openImport, openDetail, fmtH, statuses, formats, qrDataUrl }
const $ = s => document.querySelector(s);
const home = () => { location.href = location.pathname; };
const go = hash => { location.hash = hash; };            // app.js recarga la página al cambiar el #
const cover = g => `<img alt="" loading="lazy" ${coverSrc({ cover_url: g.cover || g.cover_url, cover_local: g.cover_local, title: g.title, platform: g.platform, year: g.year })}>`;
const fdate = d => (d ? new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('es-ES') : '');
const fail = e => toast(e.message, 'err');
const pill = p => `<span class="plat-pill" style="background:${platStyle(p).c};color:${platStyle(p).t || '#fff'}">${esc(platStyle(p).short)}</span>`;

export function setup(deps) {
  ui = deps;
  document.querySelectorAll('[data-social]').forEach(b => b.onclick = () => ({ friends: openFriends, share: openShare, help: openHelp, exo: openExo, search: openSearchAdd })[b.dataset.social]());
  renderBanner();
  const { mode, profile } = info();
  if (mode === 'mine') {
    autoSync();
    setTimeout(() => fillCovers().catch(() => {}), 4000);
    if (!profile.games.length && !sessionStorage.getItem('gs_hello')) { sessionStorage.setItem('gs_hello', '1'); openStart(); }
  }
}

// Juegos de Exophase que aún no están en la estantería y que no se han enseñado antes
let exoNew = null;
const markSeen = list => setProfile({ exo: { ...info().profile.exo, seen: [...new Set([...(info().profile.exo?.seen || []), ...list.map(e => e.id)])] } });

// ---------------------------------------------------------------- Franja superior
export async function renderBanner() {
  const { mode, profile, view, owner } = info();
  const el = $('#banner');
  let html = '';
  if (mode !== 'mine') exoNew = null;
  if (mode === 'host' && !owner) {
    html = profile
      ? `<span>👀 Estás viendo la estantería de <b>${esc(HOST.name)}</b></span><span class="spacer"></span><button class="btn sm" data-b="compare">⚖️ Comparar con la mía</button><button class="btn sm primary" data-b="home">← Mi estantería</button>`
      : `<span><b>¿Quieres una estantería como esta?</b> Gratis y sin registrarte: pones tu nombre y empiezas.</span><span class="spacer"></span><button class="btn sm ghost" data-b="help">¿Cómo funciona?</button><button class="btn sm primary" data-b="new">✨ Crear la mía</button>`;
  } else if (mode === 'view') {
    const friends = await getFriends();
    const has = friends.some(f => sameFriend(f, view));
    html = `<span>👀 Estantería de <b>${esc(view.name || view.login || 'un amigo')}</b>${view.type === 'snap' && view.date ? ` <small>(copia del ${fdate(view.date)})</small>` : ''}</span><span class="spacer"></span>
      ${view.games ? `${has ? '' : '<button class="btn sm" data-b="save">👥 Guardar en amigos</button>'}${profile || owner ? '<button class="btn sm" data-b="compare">⚖️ Comparar</button>' : ''}` : ''}
      ${profile || owner ? '<button class="btn sm primary" data-b="home">← Mi estantería</button>' : '<button class="btn sm ghost" data-b="help">¿Cómo funciona?</button><button class="btn sm primary" data-b="new">✨ Crear la mía</button>'}`;
  } else if (mode === 'mine') {
    const old = !profile.backup_at || Date.now() - Date.parse(profile.backup_at) > 30 * 864e5;
    if (profile.games.length >= 10 && (profile.changes || 0) >= 15 && old && !sessionStorage.getItem('gs_nobk')) {
      html = `<span>💾 <b>Haz una copia de tu estantería.</b> Está guardada solo en este navegador: si borras sus datos, se pierde.</span><span class="spacer"></span><button class="btn sm ghost" data-b="later">Ahora no</button><button class="btn sm primary" data-b="backup">Descargar copia</button>`;
    }
  }
  if (!html && exoNew) html = `<span>🏆 <b>${exoNew.missing.length === 1 ? 'Hay 1 juego nuevo' : `Hay ${exoNew.missing.length} juegos nuevos`} en tu Exophase:</b> ${esc(exoNew.missing.slice(0, 3).map(e => e.title).join(', '))}${exoNew.missing.length > 3 ? '…' : ''}</span><span class="spacer"></span><button class="btn sm ghost" data-b="exoskip">Ahora no</button><button class="btn sm primary" data-b="exonew">Ver y añadir</button>`;
  el.innerHTML = html; el.hidden = !html;
  el.querySelectorAll('[data-b]').forEach(b => b.onclick = async () => {
    const k = b.dataset.b;
    if (k === 'home') home();
    if (k === 'help') openHelp();
    if (k === 'new') openWelcome();
    if (k === 'exoskip') { await markSeen(exoNew.missing); exoNew = null; renderBanner(); }
    if (k === 'exonew') { openExoImport({ updated: 0, missing: exoNew.missing }); exoNew = null; renderBanner(); }
    if (k === 'later') { sessionStorage.setItem('gs_nobk', '1'); renderBanner(); }
    if (k === 'backup') { await backupFile(); renderBanner(); toast('Copia descargada', 'ok'); }
    if (k === 'save') { await addFriend(info().view); renderBanner(); }
    if (k === 'compare') openCompare(mode === 'host' ? await fetchHost() : info().view).catch(fail);
  });
}

// ---------------------------------------------------------------- Bienvenida
export function openWelcome() {
  const body = ui.openModal(`<h2>✨ Crea tu estantería</h2>
    <p class="lead">Un catálogo con tus juegos, sus carátulas y tus horas. Sin registro ni contraseña.</p>
    <div class="steps">
      <div><b>🔎</b><span><strong>Añade tus juegos</strong>Escribes el nombre y salen la carátula y la fecha.</span></div>
      <div><b>🏆</b><span><strong>Conecta Exophase</strong>Tus horas de juego se actualizan solas.</span></div>
      <div><b>👥</b><span><strong>Comparte</strong>Mándala a tus amigos y comparad juegos.</span></div>
    </div>
    <div class="form"><label class="full">¿Cómo te llamas?<input type="text" id="wName" maxlength="30" placeholder="Tu nombre o apodo" autocomplete="nickname"></label></div>
    <div class="callout" style="margin-top:12px">Se guarda <b>en este navegador</b>, no en internet. Para tenerla también en otro dispositivo, o por si borras los datos del navegador, descarga una copia desde 🔗 Compartir.</div>
    <div class="row end" style="margin-top:16px"><button class="btn ghost" id="wRestore">Ya tengo una copia</button><span class="spacer"></span><button class="btn primary" id="wGo">Empezar</button></div>`);
  const start = async () => {
    try {
      await createProfile(body.querySelector('#wName').value);
      // Las carátulas del buscador son cuadradas: cada caja con su forma real
      localStorage.setItem('gs_prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('gs_prefs') || '{}'), shape: 'auto', view: 'grid' }));
      home();
    } catch (e) { fail(e); }
  };
  body.querySelector('#wGo').onclick = start;
  body.querySelector('#wName').onkeydown = e => { if (e.key === 'Enter') start(); };
  body.querySelector('#wRestore').onclick = () => restoreFile();
  body.querySelector('#wName').focus();
}

/** Primeros pasos, con la estantería recién creada. */
function openStart() {
  const body = ui.openModal(`<h2>👋 ¡Hola, ${esc(info().profile.name)}!</h2><p class="lead">Tu estantería está lista. ¿Por dónde empiezas?</p>
    <div class="choice-grid">
      <button class="choice" data-c="exo"><b>🏆 Tengo Exophase</b><span>Importa de golpe tus juegos y horas de Nintendo, PlayStation, Xbox o Steam.</span></button>
      <button class="choice" data-c="search"><b>🔎 Buscar mis juegos</b><span>Ve añadiéndolos uno a uno con el buscador.</span></button>
      <button class="choice" data-c="new"><b>🤔 ¿Qué es Exophase?</b><span>Una web gratuita que apunta tus horas. Te la recomiendo: te cuento cómo va.</span></button>
    </div>`);
  body.querySelectorAll('[data-c]').forEach(b => b.onclick = () => ({ exo: openExo, search: openSearchAdd, new: () => openHelp('exo') })[b.dataset.c]());
}

// ---------------------------------------------------------------- Buscador para añadir juegos
// Solo se pide el nombre: consola, fecha, carátula, estudio y géneros salen de las listas de la web.
const SA_HINT = '<p class="empty">Escribe el nombre, en español o en inglés, y pulsa ＋. Todo lo demás se rellena solo.</p>';
let lastPlat = ''; // se recuerda mientras la web esté abierta, para añadir varios de la misma consola
export async function openSearchAdd() {
  const body = ui.openModal(`<h2>🔎 Añadir juegos</h2>
    <div class="search-add"><input type="text" id="saQ" placeholder="Escribe el nombre de un juego…" autocomplete="off">
      <select id="saPlat" aria-label="Filtrar por consola"><option value="">Todas las consolas</option>${Object.keys(PLAT).filter(p => p !== 'Virtual Boy').map(p => `<option ${p === lastPlat ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
    <div id="saRes" class="sa-res">${SA_HINT}</div>`, { wide: true });
  const q = body.querySelector('#saQ'), plat = body.querySelector('#saPlat'), res = body.querySelector('#saRes');
  let nin = null, oth = null, turn = 0, shown = [];
  q.focus();
  const ready = Promise.all([loadList().then(l => { nin = l; }, () => {}), loadOthers().then(l => { oth = l; }, () => {})]);
  const games = [...await api('/api/games')];
  const key = (t, p) => normTitle(t) + '|' + p;
  const owned = new Set(games.flatMap(g => [g.title, g.alt_title].filter(Boolean).map(t => key(t, g.platform))));
  const has = (g, p) => owned.has(key(g.title, p)) || (g.alt && owned.has(key(g.alt, p)));
  const short = p => esc(platStyle(p).short);
  const card = (g, i) => {
    const one = g.versions.length === 1, v0 = g.versions[0];
    const btn = (v, j) => (has(g, v.platform) ? `<button class="btn sm" disabled title="${esc(v.platform)}">✔ ${one ? 'La tienes' : short(v.platform)}</button>` : `<button class="btn sm primary" data-i="${i}" data-j="${j}" title="Añadir para ${esc(v.platform)}">＋ ${one ? 'Añadir' : short(v.platform)}</button>`);
    return `<div class="sa-card"><div class="cover" data-c="${i}">${cover({ ...g, platform: v0.platform })}</div><div class="sa-t">${one ? pill(v0.platform) : ''}<b>${esc(g.title)}</b><small>${one && v0.date ? fdate(v0.date) : Math.min(...g.versions.map(v => v.year || 9999)) % 9999 || ''}</small></div><div class="sa-btns">${g.versions.map(btn).join('')}</div></div>`;
  };
  function find(text) {
    const a = (nin?.search(text, plat.value, 30) || []).map(g => ({ ...g, versions: [{ platform: g.platform, date: g.date, year: g.date ? +g.date.slice(0, 4) : null }] }));
    const seen = new Set(a.flatMap(g => [g.title, g.alt].filter(Boolean).map(t => key(t, g.platform))));
    const b = (oth?.search(text, plat.value, 24) || []).map(g => ({ ...g, versions: g.versions.filter(v => (!plat.value || v.platform === plat.value) && !seen.has(key(g.title, v.platform)) && !(g.alt && seen.has(key(g.alt, v.platform)))) })).filter(g => g.versions.length);
    return [...a, ...b].sort((x, y) => y.score - x.score).slice(0, 40);
  }
  async function add(g, platform, b, label) {
    b.disabled = true;
    try {
      const c = await api('/api/games', { method: 'POST', body: { title: g.title, alt_title: g.alt || undefined, platform, nid: g.nid, format: platform === 'PC' ? 'digital' : 'fisico', status: 'pendiente', cover_url: g.cover || undefined, auto: true } });
      owned.add(key(g.title, platform));
      b.textContent = `✔ ${label}`; b.classList.remove('primary');
      toast(`✔ ${c.title} añadido`, 'ok');
      ui.refresh();
    } catch (e) { b.disabled = false; fail(e); }
  }
  const run = async () => {
    const t = ++turn, text = q.value.trim();
    if (text.length < 2) { shown = []; res.innerHTML = SA_HINT; return; }
    if (!nin || !oth) { res.innerHTML = '<div class="loading"><span class="spinner"></span> Cargando la lista de juegos (solo la primera vez)…</div>'; await ready; if (t !== turn) return; }
    shown = find(text);
    paint(text);
    // Las carátulas que aún no están en la lista se piden cuando se deja de escribir
    clearTimeout(coverTimer);
    coverTimer = setTimeout(async () => {
      const n = await oth?.fetchCovers(shown).catch(() => 0);
      if (!n || t !== turn) return;
      const fresh = new Map(find(text).map(g => [g.title + g.wiki, g.cover]));
      shown.forEach((g, i) => { if (g.wiki && !g.cover && (g.cover = fresh.get(g.title + g.wiki))) { const box = res.querySelector(`[data-c="${i}"]`); if (box) { box.innerHTML = cover({ ...g, platform: g.versions[0].platform }); wireCovers(box); } } });
    }, 500);
  };
  let coverTimer = 0;
  const paint = text => {
    res.innerHTML = `${shown.length ? `<div class="sa-grid">${shown.map(card).join('')}</div>` : `<p class="empty">No encuentro «${esc(text)}»${plat.value ? ` en ${esc(plat.value)}. Prueba en todas las consolas,` : '. Prueba'} con menos palabras o con el nombre en inglés.<br><button class="linkbtn" id="saManual">Si es un juego muy raro, puedes añadirlo a mano</button></p>`}`;
    wireCovers(res);
    res.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const g = shown[+b.dataset.i], v = g.versions[+b.dataset.j]; add(g, v.platform, b, g.versions.length === 1 ? 'Añadido' : platStyle(v.platform).short); });
    res.querySelector('#saManual')?.addEventListener('click', () => ui.openGameForm({ title: text, platform: plat.value }));
  };
  q.oninput = debounce(run, 180);
  plat.onchange = () => { lastPlat = plat.value; run(); };
}

// ---------------------------------------------------------------- Exophase
const EXO_HOW = `<ol class="how">
  <li>Entra en <a href="https://www.exophase.com/" target="_blank" rel="noopener">exophase.com</a> y abre <b>tu perfil</b>.</li>
  <li>En tu lista de juegos, <b>copia el enlace de cualquier juego</b>: clic derecho → «Copiar dirección de enlace». En el móvil, mantenlo pulsado.</li>
  <li>Pégalo aquí. Tiene que acabar en <code>#</code> y un número.</li></ol>`;

export async function openExo() {
  const ids = exoIds(), { mode, profile } = info();
  const last = profile?.exo?.last;
  const body = ui.openModal(`<h2>🏆 Horas de Exophase</h2>
    ${ids.length ? `<p class="lead">${mode === 'mine' ? `Conectado · ${ids.length === 1 ? '1 cuenta' : ids.length + ' cuentas'}${last ? ` · actualizado el ${new Date(last).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}` : ''}. Se actualiza solo al abrir la web.` : 'Lee tu perfil y actualiza las horas de tu catálogo.'}</p>
      <div class="row"><button class="btn primary" id="exSync">🔄 Actualizar ahora</button></div><div id="exOut" style="margin-top:12px"></div>` : '<p class="lead">Exophase apunta cuánto juegas en Nintendo, PlayStation, Xbox o Steam. Conéctalo una vez y tus horas se pondrán solas.</p>'}
    ${mode === 'mine' ? `<h3>${ids.length ? 'Añadir otra plataforma' : 'Conectar'}</h3>${EXO_HOW}
      <div class="row"><input type="text" id="exLink" placeholder="https://www.exophase.com/game/…/#1234567" style="flex:1;min-width:200px"><button class="btn primary" id="exAdd">Conectar</button></div>
      <p class="hint">Cada enlace sirve para una plataforma. Si juegas en varias, pega uno de Nintendo, otro de PlayStation…</p><div id="exOut2"></div>
      ${ids.length ? '<div class="row"><button class="linkbtn" id="exOff">Desconectar Exophase</button></div>' : ''}` : ''}
    <h3>Otras formas de poner horas</h3><div class="row"><button class="btn sm" data-t="quick">⚡ A mano, en lista</button><button class="btn sm" data-t="csv">📄 Archivo CSV</button><button class="btn sm" data-t="retroarch">🕹 RetroArch</button><button class="btn sm" data-t="exophase">🔖 Exophase con marcador</button></div>`, { wide: true });
  body.querySelectorAll('[data-t]').forEach(b => b.onclick = () => ui.openImport(b.dataset.t));
  const run = async (list, out, btn, isNew) => {
    btn.disabled = true;
    out.innerHTML = '<div class="loading"><span class="spinner"></span> <span id="exN">Leyendo Exophase…</span></div>';
    try {
      const r = await syncExophase(list, n => { const s = out.querySelector('#exN'); if (s) s.textContent = `Leyendo Exophase… ${n} juegos`; });
      ui.refresh();
      if (!isNew && !r.missing.length) { out.innerHTML = `<div class="callout">✔ ${r.updated || r.retro ? `Horas actualizadas: ${r.updated} juegos${r.retro ? ` y ${r.retro} consolas retro` : ''}.` : 'Todo estaba al día.'}</div>`; btn.disabled = false; return; }
      openExoImport(r);
    } catch (e) { btn.disabled = false; out.innerHTML = `<div class="callout bad">${esc(e.message)}</div>`; }
  };
  body.querySelector('#exSync')?.addEventListener('click', e => run(ids, body.querySelector('#exOut'), e.target));
  const addBtn = body.querySelector('#exAdd');
  if (addBtn) addBtn.onclick = async () => {
    let id = parseExoLink(body.querySelector('#exLink').value);
    if (!id) return toast('Ese enlace no vale: cópialo de un juego de tu perfil. Acaba en # y un número.', 'err');
    addBtn.disabled = true; id = await resolveExo(id); addBtn.disabled = false;
    if (ids.includes(id)) return toast('Esa cuenta ya está conectada');
    run([...ids, id], body.querySelector('#exOut2'), addBtn, true);
  };
  body.querySelector('#exOff')?.addEventListener('click', async () => {
    if (!confirm('¿Desconectar Exophase? Tus juegos y horas se quedan como están.')) return;
    await setProfile({ exo: { ids: [] } }); openExo();
  });
}

const isDemo = e => /\bdemo\b|welcome version/i.test(e.title);
function openExoImport(r) {
  if (info().mode === 'mine' && r.missing.length) markSeen(r.missing).catch(() => {});
  const min = 0.5, rows = [...r.missing].sort((a, b) => b.hours - a.hours || a.title.localeCompare(b.title, 'es'));
  const body = ui.openModal(`<h2>${rows.length ? `Hay ${rows.length} juegos que no están en tu estantería` : '✔ Todo al día'}</h2>
    <p class="lead">${r.updated ? `${r.updated} juegos actualizados. ` : ''}${rows.length ? 'Marca los que quieras añadir. Se ponen como digitales; lo puedes cambiar luego en su ficha.' : 'No falta ningún juego por añadir.'}</p>
    ${rows.length ? `<div class="row" style="margin-bottom:8px"><button class="linkbtn" data-m="all">Marcar todos</button><button class="linkbtn" data-m="none">Ninguno</button><button class="linkbtn" data-m="played">Solo los jugados</button><span class="spacer"></span><span id="exSel" class="hint"></span></div>
    <div class="scroll"><table class="tbl"><tbody>${rows.map((e, i) => `<tr><td><input type="checkbox" data-i="${i}" id="ei${i}" ${e.hours >= min && !isDemo(e) ? 'checked' : ''}></td><td><label for="ei${i}">${esc(e.title)}</label></td>
      <td>${e.platforms.length > 1 ? `<select data-p="${i}">${e.platforms.map(p => `<option>${esc(p)}</option>`).join('')}</select>` : esc(e.platforms[0])}</td><td class="num">${ui.fmtH(e.hours)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    <div class="row end" style="margin-top:14px"><button class="btn ghost" data-close>${rows.length ? 'No añadir' : 'Cerrar'}</button>${rows.length ? '<button class="btn primary" id="exGo">Añadir</button>' : ''}</div>`, { wide: true });
  body.querySelectorAll('[data-close]').forEach(b => b.onclick = ui.closeModal);
  if (!rows.length) return;
  const boxes = [...body.querySelectorAll('[data-i]')];
  const count = () => { const n = boxes.filter(b => b.checked).length; body.querySelector('#exSel').textContent = `${n} marcados`; body.querySelector('#exGo').disabled = !n; };
  boxes.forEach(b => b.onchange = count); count();
  body.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { boxes.forEach((x, i) => { x.checked = b.dataset.m === 'all' || (b.dataset.m === 'played' && rows[i].hours >= min && !isDemo(rows[i])); }); count(); });
  body.querySelector('#exGo').onclick = async e => {
    e.target.disabled = true; e.target.textContent = 'Añadiendo…';
    try {
      const n = await importExo(boxes.filter(b => b.checked).map(b => ({ ...rows[+b.dataset.i], platform: body.querySelector(`[data-p="${b.dataset.i}"]`)?.value })));
      ui.closeModal(); ui.refresh(); toast(`✔ ${n} juegos añadidos. Las carátulas que falten se irán buscando solas.`, 'ok');
      fillCovers().catch(() => {});
    } catch (x) { fail(x); e.target.disabled = false; }
  };
}

async function autoSync() {
  const { profile } = info();
  if (!profile.exo?.ids?.length || (profile.exo.last && Date.now() - Date.parse(profile.exo.last) < 6 * 36e5)) return;
  try { const r = await syncExophase(); ui.refresh(); if (r.updated) toast(`🏆 Exophase: ${r.updated} juegos actualizados`, 'ok');
    const seen = new Set(info().profile.exo?.seen || []), fresh = r.missing.filter(e => !seen.has(e.id) && !isDemo(e));
    if (fresh.length) { exoNew = { missing: fresh }; renderBanner(); } }
  catch (e) { console.warn('Exophase:', e.message); }
}

// ---------------------------------------------------------------- Amigos
const sameFriend = (a, b) => (a.type === 'pub' || b.type === 'pub' ? a.type === b.type && a.login === b.login?.toLowerCase() : a.name === b.name);
async function addFriend(v, quiet) {
  const list = await getFriends();
  const f = v.type === 'pub' ? { type: 'pub', login: v.login.toLowerCase(), name: v.name } : { type: 'snap', name: v.name, date: v.date, code: v.code };
  const i = list.findIndex(x => sameFriend(x, f));
  if (i >= 0) list[i] = f; else list.push(f);
  await setFriends(list);
  if (!quiet) toast(i >= 0 ? `Actualizada la estantería de ${f.name}` : `👥 ${f.name} está en tus amigos`, 'ok');
}
const openLink = f => (f.type === 'host' ? go('#host') : f.type === 'pub' ? go('#u=' + f.login) : go('#s=' + f.code));
const loadFriend = f => (f.type === 'host' ? fetchHost() : f.type === 'pub' ? fetchPublished(f.login) : readCode(f.code));

export async function openFriends() {
  const { owner, profile } = info();
  const list = [...(owner ? [] : [{ type: 'host', name: HOST.name }]), ...await getFriends()];
  const can = owner || profile;
  const body = ui.openModal(`<h2>👥 Amigos</h2>
    <div class="friends">${list.map((f, i) => `<div class="friend" data-f="${i}"><div class="f-head"><span class="avatar">${esc([...f.name][0]?.toUpperCase() || '?')}</span><div><b>${esc(f.name)}</b><small data-sub>${f.type === 'snap' ? `Copia del ${fdate(f.date)}` : 'Siempre al día'}</small></div></div>
      <div class="f-covers" data-cov></div>
      <div class="row"><button class="btn sm primary" data-a="open">Ver estantería</button>${can ? '<button class="btn sm" data-a="cmp">⚖️ Comparar</button>' : ''}${f.type === 'host' ? '' : '<button class="btn sm ghost danger" data-a="del" title="Quitar de amigos">✕</button>'}</div></div>`).join('') || '<p class="empty">Aún no tienes amigos guardados.</p>'}</div>
    <h3>Añadir a alguien</h3>
    <div class="row"><input type="text" id="frQ" placeholder="Pega su enlace o su usuario de GitHub" style="flex:1;min-width:200px"><button class="btn primary" id="frAdd">Añadir</button></div>
    <p class="hint">Pídele que pulse 🔗 Compartir en su estantería y te mande el enlace.${profile || owner ? ' ¿Quieres mandarle la tuya? <button class="linkbtn" id="frShare">Compartir la mía</button>' : ''}</p>`, { wide: true });
  body.querySelector('#frShare')?.addEventListener('click', openShare);
  body.querySelectorAll('[data-f]').forEach(el => {
    const f = list[+el.dataset.f];
    loadFriend(f).then(c => {
      const h = c.games.reduce((a, g) => a + (g.hours || 0), 0) + (c.retro || []).reduce((a, r) => a + (r.hours || 0), 0);
      el.querySelector('[data-sub]').textContent = `${c.games.length} juegos · ${Math.round(h).toLocaleString('es')} h${f.type === 'snap' ? ` · copia del ${fdate(f.date)}` : ''}`;
      const box = el.querySelector('[data-cov]');
      box.innerHTML = [...c.games].sort((a, b) => b.hours - a.hours).slice(0, 5).map(g => `<span title="${esc(g.title)}">${cover(g)}</span>`).join('');
      wireCovers(box);
    }).catch(e => { el.querySelector('[data-sub]').textContent = e.message; });
    el.onclick = async e => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'open') openLink(f);
      if (a === 'cmp') loadFriend(f).then(c => openCompare({ ...c, name: f.name })).catch(fail);
      if (a === 'del' && confirm(`¿Quitar a ${f.name} de tus amigos?`)) { await setFriends((await getFriends()).filter(x => !sameFriend(x, f))); openFriends(); }
    };
  });
  const add = async () => {
    const s = body.querySelector('#frQ').value.trim();
    const code = /#s=(GS1[\w-]+)/.exec(s)?.[1] || (/^GS1[\w-]+$/.test(s) ? s : null);
    const login = code ? null : (/#u=([A-Za-z0-9-]{1,39})\b/.exec(s) || /^(?:https?:\/\/github\.com\/|@)?([A-Za-z0-9-]{1,39})\/?$/.exec(s))?.[1];
    if (!code && !login) return toast('Pega el enlace completo que te ha mandado', 'err');
    try { await addFriend(code ? { ...(await readCode(code)), type: 'snap', code } : await fetchPublished(login)); openFriends(); } catch (e) { fail(e); }
  };
  body.querySelector('#frAdd').onclick = add;
  body.querySelector('#frQ').onkeydown = e => { if (e.key === 'Enter') add(); };
}

async function openCompare(other) {
  const me = await myCatalog();
  if (!me) return openWelcome();
  const keys = g => [g.title, g.alt_title].filter(Boolean).map(normTitle).filter(Boolean);
  const mine = new Map(); me.games.forEach(g => keys(g).forEach(k => mine.has(k) || mine.set(k, g)));
  const both = [], theirs = [], used = new Set();
  for (const g of other.games) {
    const m = keys(g).map(k => mine.get(k)).find(Boolean);
    if (!m) theirs.push(g);
    else if (!used.has(m)) { used.add(m); both.push([m, g]); }
  }
  const only = me.games.filter(g => !used.has(g));
  const sum = l => l.reduce((a, g) => a + (g.hours || 0), 0);
  const tot = c => sum(c.games) + sum(c.retro || []);
  both.sort((a, b) => (b[0].hours + b[1].hours) - (a[0].hours + a[1].hours));
  const grid = l => (l.length ? `<div class="cmp-grid">${[...l].sort((a, b) => b.hours - a.hours).map(g => `<div><div class="cover">${cover(g)}</div><small>${esc(g.title)}</small></div>`).join('')}</div>` : '<p class="empty">Nada por aquí.</p>');
  const tabsHtml = {
    both: both.length ? `<div class="scroll"><table class="tbl"><thead><tr><th>Juego</th><th class="num">Tú</th><th class="num">${esc(other.name)}</th></tr></thead><tbody>${both.map(([a, b]) => `<tr><td>${esc(a.title)}<br><small class="hint">${esc(a.platform)}${b.platform !== a.platform ? ` / ${esc(b.platform)}` : ''}</small></td><td class="num ${a.hours > b.hours ? 'win' : ''}">${ui.fmtH(a.hours)}</td><td class="num ${b.hours > a.hours ? 'win' : ''}">${ui.fmtH(b.hours)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No tenéis ningún juego en común… todavía.</p>',
    theirs: grid(theirs), only: grid(only),
  };
  const body = ui.openModal(`<h2>⚖️ Tú y ${esc(other.name)}</h2>
    <div class="stats-grid cmp-top"><div class="stat"><b>${me.games.length} – ${other.games.length}</b><span>juegos</span></div><div class="stat"><b>${Math.round(tot(me)).toLocaleString('es')} – ${Math.round(tot(other)).toLocaleString('es')}</b><span>horas</span></div><div class="stat"><b>${both.length}</b><span>en común</span></div></div>
    <div class="tabs" id="cmT"><button data-t="both" class="on">En común (${both.length})</button><button data-t="theirs">Solo ${esc(other.name)} (${theirs.length})</button><button data-t="only">Solo tú (${only.length})</button></div><div id="cmB"></div>`, { wide: true });
  const show = t => { body.querySelectorAll('#cmT button').forEach(b => b.classList.toggle('on', b.dataset.t === t)); body.querySelector('#cmB').innerHTML = tabsHtml[t]; wireCovers(body.querySelector('#cmB')); };
  body.querySelector('#cmT').onclick = e => { if (e.target.dataset.t) show(e.target.dataset.t); };
  show('both');
}

// ---------------------------------------------------------------- Compartir y copia
const ISSUE = `https://github.com/${REPO.owner}/${REPO.repo}/issues/new`;
const PUB = '[GameShelf] Publicar mi estantería', UNPUB = '[GameShelf] Retirar mi estantería';

/** El dueño de la web comparte la dirección normal: solo lectura, sin su token. */
async function openInvite() {
  const url = publicUrl(), qr = await ui.qrDataUrl(url);
  const text = '¡Mira mi estantería de juegos! Puedes crearte la tuya gratis y sin registrarte.';
  const body = ui.openModal(`<h2>🔗 Compartir con amigos</h2>
    <p class="lead">Con este enlace ven tu estantería, sin poder cambiar nada, y pueden crear la suya con <b>✨ Crear la mía</b>.</p>
    <div class="qr-wrap"><img src="${qr}" alt="Código QR para tus amigos"><div><div class="url-box">${esc(url)}</div>
      <div class="row" style="margin-top:12px"><button class="btn primary" id="ivCopy">📋 Copiar enlace</button>${navigator.share ? '<button class="btn" id="ivSend">📤 Enviar…</button>' : ''}</div>
      <p class="hint">Para ver la suya, pídeles que pulsen 🔗 Compartir en su estantería y te manden el enlace. Lo añades en 👥 Amigos.</p></div></div>
    <div class="callout">No les mandes el QR de <b>editor</b> del botón ▣ QR: ese permite cambiar tu catálogo.</div>`);
  body.querySelector('#ivCopy').onclick = () => navigator.clipboard.writeText(url).then(() => toast('Enlace copiado', 'ok'), fail);
  body.querySelector('#ivSend')?.addEventListener('click', () => navigator.share({ title: 'GameShelf', text, url }).catch(e => { if (e.name !== 'AbortError') fail(e); }));
}

export async function openShare() {
  const { profile, mode, owner } = info();
  if (mode === 'host' && owner) return openInvite();
  if (mode !== 'mine') return profile ? home() : openWelcome();
  if (!profile.games.length) { toast('Añade primero algún juego'); return openSearchAdd(); }
  const body = ui.openModal(`<h2>🔗 Compartir</h2>
    <h3>Mandar un enlace</h3><p class="hint">Quien lo abra verá tu estantería tal como está hoy. Si luego añades juegos, mándale otro.</p>
    <label class="hint"><input type="checkbox" id="shNotes"> Incluir mis notas</label>
    <div class="row" style="margin-top:8px"><button class="btn primary" id="shLink">📋 Copiar enlace</button>${navigator.share ? '<button class="btn" id="shNative">📤 Enviar…</button>' : ''}</div>
    <h3>Publicarla <small class="hint">(opcional)</small></h3><p class="hint">Tendrás una dirección fija y tus amigos verán siempre la última versión que publiques. Necesitas una cuenta gratuita de GitHub y la podrá ver <b>cualquiera</b>: tu nombre, tus juegos y tus horas.</p>
    <div class="row"><button class="btn" id="shPub">🌍 Publicar o actualizar</button>${profile.login ? `<button class="btn ghost" id="shMine">Copiar mi dirección fija</button><button class="linkbtn" id="shUn">Dejar de publicarla</button>` : ''}</div>
    <div id="shOut"></div>
    <h3>Copia de seguridad y otros dispositivos</h3><p class="hint">Tu estantería vive en este navegador. Descarga la copia, guárdala y ábrela en tu otro dispositivo con «Recuperar».${profile.backup_at ? ` Última copia: ${fdate(profile.backup_at)}.` : ' <b>Aún no has hecho ninguna.</b>'}</p>
    <div class="row"><button class="btn" id="shBk">💾 Descargar copia</button><button class="btn" id="shRe">📂 Recuperar</button><span class="spacer"></span><button class="linkbtn" id="shName">Cambiar mi nombre</button></div>`);
  const base = publicUrl();
  const link = async () => `${base}#s=${await shareCode({ notes: body.querySelector('#shNotes').checked })}`;
  const photos = () => { const n = profile.games.filter(g => g.cover_local).length; return n ? ` Las carátulas que subiste tú (${n}) no caben en el enlace.` : ''; };
  body.querySelector('#shLink').onclick = async () => { try { await navigator.clipboard.writeText(await link()); toast('Enlace copiado.' + photos(), 'ok'); } catch (e) { fail(e); } };
  body.querySelector('#shNative')?.addEventListener('click', async () => { try { await navigator.share({ title: `La estantería de ${profile.name}`, url: await link() }); } catch (e) { if (e.name !== 'AbortError') fail(e); } });
  body.querySelector('#shPub').onclick = async () => {
    const code = await shareCode();
    const out = body.querySelector('#shOut');
    const full = `${ISSUE}?${new URLSearchParams({ title: PUB, body: code })}`;
    const short = full.length < 7500;
    out.innerHTML = `<div class="callout" style="margin-top:12px"><b>Último paso, en GitHub:</b><ol class="how"><li>Pulsa el botón e inicia sesión si te lo pide.</li>${short ? '' : '<li>Pega en el cuadro grande el código que te he copiado (Ctrl+V).</li>'}<li>Pulsa el botón verde para crearlo. En un minuto estará publicada.</li></ol>
      <div class="row"><a class="btn primary" target="_blank" rel="noopener" id="shGo" href="${esc(short ? full : `${ISSUE}?${new URLSearchParams({ title: PUB })}`)}">Ir a GitHub</a></div>
      <div class="row" style="margin-top:10px"><input type="text" id="shLogin" placeholder="Tu usuario de GitHub" value="${esc(profile.login || '')}" style="flex:1"><button class="btn" id="shSaveL">Ver mi dirección fija</button></div></div>`;
    if (!short) out.querySelector('#shGo').addEventListener('click', () => { navigator.clipboard.writeText(code).catch(() => prompt('Copia este código y pégalo en GitHub:', code)); });
    out.querySelector('#shSaveL').onclick = async () => {
      const l = out.querySelector('#shLogin').value.trim().replace(/^@/, '').toLowerCase();
      if (!/^[a-z0-9-]{1,39}$/.test(l)) return toast('Escribe tu usuario de GitHub', 'err');
      try { await fetchPublished(l); } catch (e) { return toast(e.status === 404 ? 'Todavía no está publicada. Espera un minuto y vuelve a probar.' : e.message, 'err'); }
      await setProfile({ login: l }); await navigator.clipboard.writeText(`${base}#u=${l}`).catch(() => {});
      toast('✔ Publicada. Te he copiado tu dirección fija.', 'ok'); openShare();
    };
  };
  body.querySelector('#shMine')?.addEventListener('click', async () => { await navigator.clipboard.writeText(`${base}#u=${profile.login}`); toast('Dirección copiada', 'ok'); });
  body.querySelector('#shUn')?.addEventListener('click', () => { window.open(`${ISSUE}?${new URLSearchParams({ title: UNPUB, body: 'Retirar' })}`, '_blank', 'noopener'); toast('Crea el aviso en GitHub y se retirará en un minuto'); });
  body.querySelector('#shBk').onclick = async () => { await backupFile(); renderBanner(); toast('Copia descargada', 'ok'); };
  body.querySelector('#shRe').onclick = () => restoreFile();
  body.querySelector('#shName').onclick = async () => { const n = prompt('Tu nombre', profile.name)?.trim().slice(0, 30); if (n) { await setProfile({ name: n.replace(/[<>]/g, '') }); home(); } };
}

function restoreFile() {
  const i = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
  i.onchange = async () => {
    try {
      const c = readBackup(await i.files[0].text()), { profile } = info();
      if (profile?.games.length && !confirm(`Vas a sustituir tu estantería actual (${profile.games.length} juegos) por la de la copia (${c.games.length} juegos). ¿Seguir?`)) return;
      await createProfile(c.name, c); home();
    } catch (e) { fail(e); }
  };
  i.click();
}

// ---------------------------------------------------------------- Ayuda
export function openHelp(part) {
  const { profile, owner } = info();
  const d = (id, t, h) => `<details ${part === id || (!part && id === 'what') ? 'open' : ''}><summary>${t}</summary><div>${h}</div></details>`;
  const body = ui.openModal(`<h2>❓ Cómo funciona</h2><div class="help">
    ${d('what', '¿Qué es GameShelf?', '<p>Una estantería virtual con tus juegos: carátulas, horas, lo que has terminado y lo que tienes pendiente. Es gratis, no hay que registrarse y nadie tiene que mantenerla por ti.</p>')}
    ${d('add', 'Añadir juegos', '<p>Pulsa <b>＋ Añadir</b> y escribe el nombre, en español o en inglés. No tienes que rellenar nada más: la carátula, la consola, la fecha, el estudio y los géneros se ponen solos. Si el juego salió en varias consolas, pulsa la tuya. Luego puedes abrirlo para apuntar tus horas o cambiar cualquier dato.</p>')}
    ${d('cover', 'Cambiar una carátula', '<p>Abre el juego y pulsa <b>🖼 Cambiar carátula</b>. Puedes elegir otra de las que salen, pegar la dirección de una imagen o subir una foto tuya.</p>')}
    ${d('exo', '¿Qué es Exophase y por qué me conviene?', `<p>Es una web gratuita que apunta los juegos y las horas de tus cuentas de Nintendo, PlayStation, Xbox, Steam… Si la conectas, aquí no tendrás que escribir las horas.</p><ol class="how"><li>Crea tu cuenta en <a href="https://www.exophase.com/" target="_blank" rel="noopener">exophase.com</a>.</li><li>Añade allí tus consolas y espera a que lea tus juegos. Tu perfil tiene que ser público.</li><li>Vuelve aquí y conéctala:</li></ol>${EXO_HOW}<p>A partir de ahí las horas se actualizan cada vez que abres GameShelf, como mucho cada 6 horas. Las consolas antiguas (3DS, Wii U, DS…) no salen en Exophase: esas horas se ponen a mano.</p>`)}
    ${d('friends', 'Amigos', '<p>Pulsa <b>🔗 Compartir</b> y manda tu enlace. Cuando abras el de un amigo, dale a <b>Guardar en amigos</b>: podrás volver a verlo y comparar qué juegos tenéis en común y quién ha jugado más.</p>')}
    ${d('data', '¿Dónde se guardan mis datos?', '<p>En tu navegador. Ni el dueño de la web ni nadie puede verlos si no los compartes. Por eso, si borras los datos del navegador o cambias de móvil, se pierden: descarga de vez en cuando una <b>copia</b> desde 🔗 Compartir. No uses una ventana de incógnito.</p>')}
  </div><div class="row end" style="margin-top:16px">${profile || owner ? '<button class="btn primary" data-x="close">Entendido</button>' : '<button class="btn primary" data-x="new">✨ Crear mi estantería</button>'}</div>`);
  body.querySelector('[data-x]').onclick = e => (e.target.dataset.x === 'new' ? openWelcome() : ui.closeModal());
}
