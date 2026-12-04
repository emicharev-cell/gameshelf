// Sección Amiibo: lista completa de amiibo con tus marcas (tengo / quiero con prioridad / ocultos).
import { esc, toast } from './lib.js?v=202612041700';
import { loadAmiibo, amiiboState, setAmiibo, setAmiiboHiddenGames } from './backend.js?v=202612041700';

const IMG = a => a.img || `https://raw.githubusercontent.com/N3evin/AmiiboAPI/master/images/icon_${a.id.slice(0, 8)}-${a.id.slice(8)}.png`;
const TYPE_LABEL = { figura: 'Figuras', tarjeta: 'Tarjetas', lana: 'Lana', pulsera: 'Pulseras', bloque: 'Bloques' };
const SORTS = {
  game: { label: 'Franquicia', group: a => a.game },
  series: { label: 'Serie amiibo', group: a => a.series },
  date: { label: 'Fecha de salida', group: a => (a.date ? a.date.slice(0, 4) : 'Sin fecha') },
  want: { label: 'Más deseados', group: null },
  name: { label: 'Nombre', group: null },
};
const FILTERS = { all: 'Todos', want: '★ Quiero', own: '✓ Tengo', missing: 'Me faltan', hidden: '🙈 Ocultos' };

let list = null;
const prefs = Object.assign({ filter: 'all', sort: 'game', dir: 1, types: ['figura', 'lana', 'pulsera', 'bloque'] }, JSON.parse(localStorage.getItem('gs_amiibo') || '{}'));
const savePrefs = () => localStorage.setItem('gs_amiibo', JSON.stringify(prefs));

const TODAY = new Date().toISOString().slice(0, 10);
const fmtDate = (d, r) => {
  if (!d) return 'sin fecha';
  const txt = d.length === 10 ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d.length === 7 ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : d;
  return txt + (r && !['eu', 'ww'].includes(r) ? ` (${r.toUpperCase()})` : '') + (d.slice(0, 10) > TODAY ? ' · próximamente' : '');
};
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const st = id => amiiboState().items[id] || {};
const isHidden = a => !!st(a.id).hidden || amiiboState().hidden_games.includes(a.game);

function visible(q) {
  const nq = norm(q).trim();
  return list.filter(a => {
    if (!prefs.types.includes(a.type)) return false;
    const s = st(a.id), hid = isHidden(a);
    if (prefs.filter === 'hidden' ? !hid : hid) return false;
    if (prefs.filter === 'own' && !s.own) return false;
    if (prefs.filter === 'want' && !s.want) return false;
    if (prefs.filter === 'missing' && s.own) return false;
    return !nq || norm(`${a.name} ${a.game} ${a.series}`).includes(nq);
  });
}
function sortList(arr) {
  const by = prefs.sort, d = prefs.dir;
  const date = a => a.date || '9999';
  const cmp = {
    game: (a, b) => a.game.localeCompare(b.game) * d || date(a).localeCompare(date(b)),
    series: (a, b) => a.series.localeCompare(b.series) * d || date(a).localeCompare(date(b)),
    date: (a, b) => date(a).localeCompare(date(b)) * d || a.name.localeCompare(b.name),
    want: (a, b) => ((st(b.id).want || 0) - (st(a.id).want || 0)) * d || date(a).localeCompare(date(b)),
    name: (a, b) => a.name.localeCompare(b.name) * d,
  }[by];
  return arr.slice().sort(cmp);
}

function card(a, ed) {
  const s = st(a.id), w = s.want || 0, hid = isHidden(a);
  const stars = [1, 2, 3].map(i => ed
    ? `<button class="am-star ${i <= w ? 'on' : ''}" data-a="want" data-v="${i}" title="${['', 'Lo quiero', 'Lo quiero mucho', '¡Lo quiero ya!'][i]}">★</button>`
    : `<span class="am-star ${i <= w ? 'on' : ''}">★</span>`).join('');
  return `<div class="am-card${s.own ? ' own' : ''}${w ? ' want' : ''}${hid ? ' hid' : ''}" data-id="${a.id}">
    <div class="am-img">${s.own ? '<span class="am-badge">✓</span>' : ''}
      <img loading="lazy" alt="" src="${esc(s.img || IMG(a))}" onerror="this.closest('.am-img').classList.add('noimg');this.remove()">
      <span class="am-noimg">${ed ? '＋ Añadir imagen' : 'Sin imagen'}</span></div>
    <div class="am-name" title="${esc(a.name)}">${esc(a.name)}</div>
    <div class="am-meta">${esc(a.game)} · ${fmtDate(a.date, a.region)}${a.type !== 'figura' ? ` · ${esc(TYPE_LABEL[a.type].replace(/s$/, '').toLowerCase())}` : ''}</div>
    <div class="am-actions">
      ${ed ? `<button class="am-own" data-a="own">${s.own ? '✓ Lo tengo' : 'No lo tengo'}</button>` : (s.own ? '<span class="am-own on">✓ Lo tengo</span>' : '')}
      <span class="am-stars${w ? ' has' : ''}">${stars}</span>
      ${ed ? `<button class="am-more" data-a="more" title="Más opciones">⋯</button>` : ''}
    </div>
  </div>`;
}

function html(ed, q) {
  const vis = sortList(visible(q));
  const base = list.filter(a => prefs.types.includes(a.type) && !isHidden(a));
  const own = base.filter(a => st(a.id).own).length;
  const want = base.filter(a => st(a.id).want && !st(a.id).own);
  const want3 = want.filter(a => st(a.id).want === 3).length;
  const hiddenN = list.filter(a => prefs.types.includes(a.type) && isHidden(a)).length;
  const typeCount = t => list.filter(a => a.type === t && !isHidden(a)).length;
  const grp = SORTS[prefs.sort].group;
  let body = '';
  if (grp) {
    const groups = new Map();
    for (const a of vis) { const k = grp(a); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(a); }
    for (const [k, items] of groups) {
      const o = items.filter(a => st(a.id).own).length;
      const hideBtn = ed && prefs.sort === 'game' && prefs.filter !== 'hidden' ? `<button class="am-hide-game" data-game="${esc(k)}" title="Ocultar todos los amiibo de ${esc(k)}">🙈 Ocultar franquicia</button>` : '';
      const showBtn = ed && prefs.sort === 'game' && prefs.filter === 'hidden' && amiiboState().hidden_games.includes(k) ? `<button class="am-hide-game" data-show="${esc(k)}">👁 Volver a mostrar</button>` : '';
      body += `<section class="am-group"><h3>${esc(k)} <small>${o}/${items.length}</small>${hideBtn}${showBtn}</h3><div class="am-grid">${items.map(a => card(a, ed)).join('')}</div></section>`;
    }
  } else body = `<div class="am-grid">${vis.map(a => card(a, ed)).join('')}</div>`;
  return {
    count: vis.length,
    html: `<section class="amiibo">
    <div class="am-head">
      <div class="am-sum">
        <div><b>${own}</b><span>de ${base.length} tengo</span></div>
        <div><b>${want.length}</b><span>quiero${want3 ? ` · ${want3} ★★★` : ''}</span></div>
        <div class="am-prog"><i style="width:${base.length ? own / base.length * 100 : 0}%"></i></div>
      </div>
      <div class="am-tools">
        <div class="seg am-filter">${Object.entries(FILTERS).map(([k, l]) => `<button data-filter="${k}" class="${prefs.filter === k ? 'on' : ''}">${l}${k === 'hidden' && hiddenN ? ` <small>${hiddenN}</small>` : ''}</button>`).join('')}</div>
        <div class="am-types">${Object.entries(TYPE_LABEL).map(([t, l]) => `<button class="chip ${prefs.types.includes(t) ? 'on' : ''}" data-type="${t}">${l} <small>${typeCount(t)}</small></button>`).join('')}</div>
        <div class="am-sort">
          <select id="amSort">${Object.entries(SORTS).map(([k, s]) => `<option value="${k}" ${prefs.sort === k ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
          <button class="btn icon" id="amDir" title="Invertir orden">${prefs.dir === 1 ? '↑' : '↓'}</button>
          ${ed ? '<button class="btn sm" id="amGames">🙈 Elegir franquicias</button>' : ''}
        </div>
      </div>
    </div>
    ${vis.length ? body : `<p class="am-empty">${prefs.filter === 'want' ? 'Aún no has marcado ningún amiibo como deseado: pulsa las ★ de los que quieras.' : prefs.filter === 'hidden' ? 'No tienes amiibo ocultos.' : 'No hay amiibo con estos filtros.'}</p>`}
    <p class="am-note">Lista completa de amiibo (${list.length}, incluidas tarjetas) de la base de datos abierta AmiiboAPI. ${ed ? 'Las ★ marcan cuánto lo quieres (1 a 3); pulsa la misma otra vez para quitarla.' : ''}</p>
  </section>`,
  };
}

export async function renderAmiibo(root, { editor, q, openModal, closeModal, onCount }) {
  root.innerHTML = '<p class="am-empty">Cargando amiibo…</p>';
  try { list = await loadAmiibo(); }
  catch (e) { root.innerHTML = `<p class="am-empty">No se pudo cargar la lista de amiibo: ${esc(e.message)}</p>`; return; }
  const draw = () => {
    const scroll = window.scrollY;
    const r = html(editor, q);
    root.innerHTML = r.html;
    onCount?.(r.count, list.length);
    window.scrollTo(0, scroll);
  };
  draw();
  const safe = fn => { try { fn(); } catch (e) { toast(e.message, 'err'); } };
  const redrawCard = id => {
    const a = list.find(x => x.id === id), el = root.querySelector(`.am-card[data-id="${id}"]`);
    if (!a || !el) return draw();
    // si con el filtro actual ya no debería verse, redibujamos todo; si no, solo la tarjeta
    if (prefs.filter !== 'all' && !visible(q).includes(a)) return draw();
    el.outerHTML = card(a, editor);
  };

  root.onclick = e => {
    const t = e.target.closest('button, .am-img.noimg');
    if (!t || !root.contains(t)) return;
    if (t.dataset.filter) { prefs.filter = t.dataset.filter; savePrefs(); return draw(); }
    if (t.dataset.type) {
      const on = prefs.types.includes(t.dataset.type);
      prefs.types = on ? prefs.types.filter(x => x !== t.dataset.type) : [...prefs.types, t.dataset.type];
      savePrefs(); return draw();
    }
    if (t.id === 'amDir') { prefs.dir *= -1; savePrefs(); return draw(); }
    if (t.id === 'amGames') return openGames();
    if (t.dataset.game) return safe(() => { setAmiiboHiddenGames([...amiiboState().hidden_games, t.dataset.game]); toast(`Ocultados los amiibo de ${t.dataset.game} (puedes recuperarlos en 🙈 Ocultos)`); draw(); });
    if (t.dataset.show) return safe(() => { setAmiiboHiddenGames(amiiboState().hidden_games.filter(g => g !== t.dataset.show)); draw(); });
    const cardEl = t.closest('.am-card');
    if (!cardEl || !editor) return;
    const id = cardEl.dataset.id, s = st(id);
    if (t.dataset.a === 'own') return safe(() => { setAmiibo(id, { own: !s.own }); redrawCard(id); });
    if (t.dataset.a === 'want') return safe(() => { const v = +t.dataset.v; setAmiibo(id, { want: s.want === v ? 0 : v }); redrawCard(id); });
    if (t.dataset.a === 'more') return openMore(id);
    if (t.classList.contains('noimg')) return openMore(id, true);
  };
  root.onchange = e => { if (e.target.id === 'amSort') { prefs.sort = e.target.value; prefs.dir = prefs.sort === 'want' ? 1 : prefs.sort === 'date' ? -1 : 1; savePrefs(); draw(); } };

  function openMore(id, focusImg = false) {
    const a = list.find(x => x.id === id), s = st(id), byGame = amiiboState().hidden_games.includes(a.game);
    const body = openModal(`<h2>${esc(a.name)}</h2>
      <p class="lead">${esc(a.game)} · serie ${esc(a.series)} · ${fmtDate(a.date, a.region)}</p>
      <div class="am-more-img"><img alt="" src="${esc(s.img || IMG(a))}" onerror="this.style.display='none'"></div>
      <label class="field"><span>Imagen propia (URL)</span><input id="amImg" type="url" placeholder="https://…/amiibo.png" value="${esc(s.img || '')}"></label>
      <p style="color:var(--muted);font-size:13px;margin:4px 0 14px">Déjalo vacío para usar la imagen de la base de datos.</p>
      <div class="row end">
        <button class="btn ghost" id="amHide">${s.hidden ? '👁 Volver a mostrar' : '🙈 Ocultar este amiibo'}</button>
        ${byGame ? `<button class="btn ghost" id="amShowGame">👁 Mostrar franquicia ${esc(a.game)}</button>` : ''}
        <span class="spacer"></span>
        <button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="amSave">Guardar</button>
      </div>`);
    if (focusImg) body.querySelector('#amImg').focus();
    body.querySelector('#amSave').onclick = () => safe(() => {
      const v = body.querySelector('#amImg').value.trim();
      if (v && !/^https?:\/\//i.test(v)) throw new Error('La imagen tiene que ser un enlace que empiece por http(s)://');
      setAmiibo(id, { img: v || null }); closeModal(); draw();
    });
    body.querySelector('#amHide').onclick = () => safe(() => { setAmiibo(id, { hidden: !s.hidden }); closeModal(); toast(s.hidden ? 'Vuelve a aparecer' : 'Ocultado (lo tienes en 🙈 Ocultos)'); draw(); });
    body.querySelector('#amShowGame')?.addEventListener('click', () => safe(() => { setAmiiboHiddenGames(amiiboState().hidden_games.filter(g => g !== a.game)); closeModal(); draw(); }));
  }

  function openGames() {
    const counts = {};
    list.filter(a => prefs.types.includes(a.type)).forEach(a => counts[a.game] = (counts[a.game] || 0) + 1);
    const games = Object.keys(counts).sort((a, b) => a.localeCompare(b));
    const hidden = new Set(amiiboState().hidden_games);
    const body = openModal(`<h2>🙈 Elegir franquicias</h2>
      <p class="lead">Desmarca las franquicias que no te interesan: sus amiibo dejarán de aparecer (y de contar en el total). Siempre puedes recuperarlas.</p>
      <div class="row" style="margin-bottom:10px"><button class="btn sm" id="amAll">Marcar todas</button><button class="btn sm" id="amNone">Desmarcar todas</button></div>
      <div class="am-games">${games.map(g => `<label><input type="checkbox" value="${esc(g)}" ${hidden.has(g) ? '' : 'checked'}> ${esc(g)} <small>${counts[g]}</small></label>`).join('')}</div>
      <div class="row end" style="margin-top:14px"><button class="btn ghost" data-close>Cancelar</button><button class="btn primary" id="amGSave">Guardar</button></div>`, { wide: true });
    const boxes = [...body.querySelectorAll('.am-games input')];
    body.querySelector('#amAll').onclick = () => boxes.forEach(b => b.checked = true);
    body.querySelector('#amNone').onclick = () => boxes.forEach(b => b.checked = false);
    body.querySelector('#amGSave').onclick = () => safe(() => {
      // conservamos las ocultas de tipos que ahora no se están mostrando
      const keep = amiiboState().hidden_games.filter(g => !games.includes(g));
      setAmiiboHiddenGames([...keep, ...boxes.filter(b => !b.checked).map(b => b.value)]);
      closeModal(); draw();
    });
  }
}
