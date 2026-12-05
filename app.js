'use strict';

/* ---------- Konfiguration ---------- */
const DEFAULT_REPO = 'tsvbr/rezepte';
const BRANCH = 'main';
const DATA_PATH = 'data/rezepte.json';
const LS = { cache: 'rezepte.cache', token: 'rezepte.token', repo: 'rezepte.repo', done: 'rezepte.done' };

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

const state = {
  rezepte: [],
  loaded: false,
  quelle: '',     // woher die Daten zuletzt kamen
  wakeLock: null,
  scale: {},      // id -> gewählte Portionen
};

function repo() { return store.get(LS.repo) || DEFAULT_REPO; }
function token() { return store.get(LS.token) || ''; }

/* ---------- Hilfsfunktionen ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function slug(s) {
  return String(s).toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'rezept';
}

function imgUrl(path) {
  if (!path) return '';
  if (/^https?:/.test(path)) return path;
  return path; // relativ zur Seite (GitHub Pages)
}
function rawUrl(path) {
  return `https://raw.githubusercontent.com/${repo()}/${BRANCH}/${path}`;
}
// Neu hochgeladene Bilder sind auf GitHub Pages erst nach ~1 Min. da → Fallback auf raw
window.imgFallback = function (img) {
  const p = img.dataset.path;
  if (p && !img.dataset.tried && !/^https?:/.test(p)) { img.dataset.tried = '1'; img.src = rawUrl(p); }
  else img.style.visibility = 'hidden';
};

/* ---------- Mengen: parsen, skalieren, formatieren ---------- */
const UNITS = ['g', 'kg', 'mg', 'ml', 'l', 'cl', 'dl', 'el', 'tl', 'msp', 'msp.', 'prise', 'prisen', 'bund', 'dose', 'dosen',
  'pck', 'pck.', 'päckchen', 'packung', 'stück', 'stk', 'stk.', 'becher', 'tasse', 'tassen', 'zehe', 'zehen', 'scheibe',
  'scheiben', 'handvoll', 'glas', 'gläser', 'zweig', 'zweige', 'blatt', 'blätter', 'tropfen', 'schuss', 'tüte', 'tüten', 'cup', 'cups', 'oz'];
const FRAC = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

function parseNum(s) {
  s = s.trim();
  if (FRAC[s] != null) return FRAC[s];
  let m = s.match(/^(\d+)\s*([½¼¾⅓⅔⅛])$/);
  if (m) return +m[1] + FRAC[m[2]];
  m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (m) return +m[1] + m[2] / m[3];
  m = s.match(/^(\d+)\/(\d+)$/);
  if (m) return m[1] / m[2];
  m = s.match(/^\d+(?:[.,]\d+)?$/);
  if (m) return parseFloat(s.replace(',', '.'));
  return null;
}

const NUM_RE = '(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+\\s*[½¼¾⅓⅔⅛]|[½¼¾⅓⅔⅛]|\\d+(?:[.,]\\d+)?)';
const LINE_RE = new RegExp(`^(${NUM_RE})(?:\\s*[-–]\\s*(${NUM_RE}))?\\s*(.*)$`);

function parseZutat(line) {
  line = line.trim().replace(/^[-•*]\s*/, '');
  if (!line) return null;
  if (line.startsWith('#')) return { abschnitt: line.replace(/^#+\s*/, '') };
  const m = line.match(LINE_RE);
  if (!m) return { menge: null, einheit: '', name: line };
  const menge = parseNum(m[1]);
  const bis = m[2] ? parseNum(m[2]) : null;
  let rest = m[3].trim();
  let einheit = '';
  const u = rest.match(/^(\S+)\s*(.*)$/);
  if (u && UNITS.includes(u[1].toLowerCase())) { einheit = u[1]; rest = u[2]; }
  const z = { menge, einheit, name: rest };
  if (bis != null) z.bis = bis;
  return z;
}

function fmtNum(n) {
  if (n == null || isNaN(n)) return '';
  const whole = Math.floor(n + 1e-9);
  const f = n - whole;
  const fr = [[0, ''], [0.25, '¼'], [1 / 3, '⅓'], [0.5, '½'], [2 / 3, '⅔'], [0.75, '¾'], [1, '']];
  if (n < 20) {
    for (const [v, sym] of fr) {
      if (Math.abs(f - v) < 0.04) {
        const w = v === 1 ? whole + 1 : whole;
        if (!sym) return String(w);
        return (w ? w + ' ' : '') + sym;
      }
    }
  }
  const r = n >= 100 ? Math.round(n / 5) * 5 : n >= 10 ? Math.round(n) : Math.round(n * 10) / 10;
  return String(r).replace('.', ',');
}

function fmtMenge(z, factor = 1) {
  if (z.menge == null) return '';
  let s = fmtNum(z.menge * factor);
  if (z.bis != null) s += '–' + fmtNum(z.bis * factor);
  return (s + (z.einheit ? ' ' + z.einheit : '')).trim();
}

function zutatToLine(z) {
  if (z.abschnitt != null) return '# ' + z.abschnitt;
  const m = fmtMenge(z);
  return (m ? m + ' ' : '') + (z.name || '');
}

/* ---------- GitHub ---------- */
async function gh(path, opts = {}) {
  const headers = { Accept: 'application/vnd.github+json', ...(opts.headers || {}) };
  if (token()) headers.Authorization = 'Bearer ' + token();
  const res = await fetch(`https://api.github.com/repos/${repo()}/${path}`, { ...opts, headers, cache: 'no-store' });
  if (!res.ok) {
    const err = new Error('GitHub ' + res.status);
    err.status = res.status;
    try { err.body = await res.json(); } catch {}
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

async function fetchRemote() {
  // 1. GitHub-API (sofort aktuell)
  try {
    const f = await gh(`contents/${DATA_PATH}?ref=${BRANCH}`);
    const data = JSON.parse(b64decode(f.content));
    return { data, sha: f.sha, quelle: 'GitHub' };
  } catch (e) { /* weiter mit Fallback */ }
  // 2. Datei von GitHub Pages
  const res = await fetch(`${DATA_PATH}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Laden fehlgeschlagen');
  return { data: await res.json(), sha: null, quelle: 'Webseite' };
}

function normalize(data) {
  const list = Array.isArray(data) ? data : (data && data.rezepte) || [];
  return list.filter((r) => r && r.id && r.titel);
}

async function load(silent) {
  const cached = store.get(LS.cache);
  if (cached && !state.loaded) {
    try { state.rezepte = normalize(JSON.parse(cached)); state.loaded = true; state.quelle = 'Offline-Kopie'; render(); } catch {}
  }
  try {
    const { data, quelle } = await fetchRemote();
    state.rezepte = normalize(data);
    state.loaded = true;
    state.quelle = quelle;
    store.set(LS.cache, JSON.stringify({ rezepte: state.rezepte }));
    render();
  } catch (e) {
    state.loaded = true;
    if (!silent) toast(cached ? 'Offline – zeige gespeicherte Rezepte' : 'Rezepte konnten nicht geladen werden');
    render();
  }
}

/* Änderung immer auf die neueste Version anwenden, damit nichts überschrieben wird,
   was Claude oder ein anderes Gerät inzwischen hinzugefügt hat. */
async function commit(change, message) {
  if (!token()) throw new Error('Kein Zugangsschlüssel – bitte in den Einstellungen hinterlegen.');
  for (let attempt = 0; attempt < 3; attempt++) {
    let latest = [], sha;
    try {
      const f = await gh(`contents/${DATA_PATH}?ref=${BRANCH}`);
      latest = normalize(JSON.parse(b64decode(f.content)));
      sha = f.sha;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    const next = change(latest.slice());
    const body = { message, branch: BRANCH, content: b64encode(JSON.stringify({ version: 1, rezepte: next }, null, 2) + '\n') };
    if (sha) body.sha = sha;
    try {
      await gh(`contents/${DATA_PATH}`, { method: 'PUT', body: JSON.stringify(body) });
      state.rezepte = next;
      store.set(LS.cache, JSON.stringify({ rezepte: next }));
      return;
    } catch (e) {
      if (e.status === 409 || e.status === 422) continue; // jemand war schneller → neu versuchen
      throw e;
    }
  }
  throw new Error('Speichern fehlgeschlagen, bitte nochmal versuchen.');
}

async function uploadImage(file, id) {
  const blob = await shrink(file, 1400, 0.82);
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  const path = `images/${id}-${Date.now().toString(36)}.jpg`;
  await gh(`contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: `Foto für ${id}`, branch: BRANCH, content: btoa(bin) }) });
  return path;
}

function shrink(file, max, q) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Bild konnte nicht verarbeitet werden'))), 'image/jpeg', q);
    };
    img.onerror = () => reject(new Error('Bild konnte nicht gelesen werden'));
    img.src = url;
  });
}

/* ---------- Abgehakte Zutaten/Schritte (nur lokal) ---------- */
function doneSet(id) {
  try { return new Set((JSON.parse(store.get(LS.done) || '{}')[id]) || []); } catch { return new Set(); }
}
function saveDone(id, set) {
  let all = {};
  try { all = JSON.parse(store.get(LS.done) || '{}'); } catch {}
  if (set.size) all[id] = [...set]; else delete all[id];
  store.set(LS.done, JSON.stringify(all));
}

/* ---------- Wake Lock (Bildschirm bleibt an) ---------- */
async function setWake(on) {
  try {
    if (on && 'wakeLock' in navigator) {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
      return true;
    }
    if (!on && state.wakeLock) { await state.wakeLock.release(); state.wakeLock = null; }
  } catch { return false; }
  return !!state.wakeLock;
}
document.addEventListener('visibilitychange', () => {
  const box = $('#wakeToggle');
  if (document.visibilityState === 'visible' && box && box.checked && !state.wakeLock) setWake(true);
});

/* ---------- Routing & Rendering ---------- */
const ICON = {
  plus: '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  gear: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
  pot: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 11h16v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/><path d="M2 11h2M20 11h2M9 7c0-1 1-1 1-2M14 7c0-1 1-1 1-2"/></svg>',
};

function setTop(title, { back = false, actions = [] } = {}) {
  $('#title').textContent = title;
  document.title = title === 'Rezepte' ? 'Rezepte' : title + ' – Rezepte';
  $('#backBtn').hidden = !back;
  const ta = $('#topActions');
  ta.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'iconbtn'; b.innerHTML = ICON[a.icon]; b.setAttribute('aria-label', a.label); b.onclick = a.onClick;
    ta.appendChild(b);
  }
}

$('#backBtn').onclick = () => {
  if (history.length > 1 && document.referrer !== undefined && state.navigated) history.back();
  else location.hash = '#/';
};
window.addEventListener('hashchange', () => { state.navigated = true; render(); window.scrollTo(0, 0); });

function render() {
  if (state.wakeLock && !location.hash.startsWith('#/r/')) setWake(false);
  const h = location.hash.replace(/^#/, '') || '/';
  const parts = h.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'r' && parts[1]) return viewDetail(parts[1]);
  if (parts[0] === 'neu') return viewEdit(null);
  if (parts[0] === 'bearbeiten' && parts[1]) return viewEdit(parts[1]);
  if (parts[0] === 'einstellungen') return viewSettings();
  return viewList();
}

function viewList() {
  setTop('Rezepte', {
    actions: [
      { icon: 'gear', label: 'Einstellungen', onClick: () => (location.hash = '#/einstellungen') },
      { icon: 'plus', label: 'Neues Rezept', onClick: () => (location.hash = '#/neu') },
    ],
  });
  const v = $('#view');
  const q = state.query || '';
  v.innerHTML = `
    <input class="search" type="search" placeholder="Suchen (Name, Zutat, Tag) …" value="${esc(q)}" aria-label="Rezepte durchsuchen">
    <div class="list" id="list"></div>
    <p class="status" id="status"></p>`;
  const input = $('.search', v);
  input.oninput = () => { state.query = input.value; fillList(); };
  fillList();
}

function fillList() {
  const list = $('#list');
  if (!list) return;
  const q = (state.query || '').toLowerCase().trim();
  const items = state.rezepte
    .filter((r) => !q || [r.titel, (r.tags || []).join(' '), (r.zutaten || []).map((z) => z.name || z.abschnitt).join(' ')]
      .join(' ').toLowerCase().includes(q))
    .sort((a, b) => a.titel.localeCompare(b.titel, 'de'));
  if (!state.loaded) { list.innerHTML = '<div class="empty">Lade Rezepte …</div>'; return; }
  if (!state.rezepte.length) {
    list.innerHTML = `<div class="empty">${ICON.pot}<p><strong>Noch keine Rezepte</strong></p><p>Tippe auf ＋ oder schick Claude ein Kochvideo.</p></div>`;
  } else if (!items.length) {
    list.innerHTML = `<div class="empty"><p>Nichts gefunden für „${esc(q)}“.</p></div>`;
  } else {
    list.innerHTML = items.map((r) => `
      <a class="card" href="#/r/${encodeURIComponent(r.id)}">
        ${r.bild ? `<img class="thumb" loading="lazy" alt="" src="${esc(imgUrl(r.bild))}" data-path="${esc(r.bild)}" onerror="imgFallback(this)">` : `<div class="thumb">${ICON.pot}</div>`}
        <div>
          <h2>${esc(r.titel)}</h2>
          <div class="meta">${[r.zeit, r.portionen ? r.portionen + ' Portionen' : '', (r.tags || []).slice(0, 3).join(', ')].filter(Boolean).map(esc).join(' · ')}</div>
        </div>
      </a>`).join('');
  }
  const st = $('#status');
  if (st) st.textContent = state.rezepte.length ? `${state.rezepte.length} ${state.rezepte.length === 1 ? "Rezept" : "Rezepte"} · ${state.quelle}` : '';
}

function viewDetail(id) {
  const r = state.rezepte.find((x) => x.id === id);
  const v = $('#view');
  if (!r) {
    setTop('Rezept', { back: true });
    v.innerHTML = state.loaded ? '<div class="empty"><p>Rezept nicht gefunden.</p><p><a href="#/">Zur Übersicht</a></p></div>' : '<div class="empty">Lade …</div>';
    return;
  }
  setTop(r.titel, { back: true, actions: [{ icon: 'edit', label: 'Bearbeiten', onClick: () => (location.hash = '#/bearbeiten/' + encodeURIComponent(id)) }] });
  const base = r.portionen || 0;
  const cur = state.scale[id] || base;
  const factor = base ? cur / base : 1;
  const done = doneSet(id);

  v.innerHTML = `
    <div class="detail">
      ${r.bild ? `<img class="hero" alt="" src="${esc(imgUrl(r.bild))}" data-path="${esc(r.bild)}" onerror="imgFallback(this)">` : ''}
      <h2>${esc(r.titel)}</h2>
      <div class="chips">${[r.zeit, ...(r.tags || [])].filter(Boolean).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>

      <div class="section">
        <h3>Zutaten</h3>
        <div class="box">
          ${base ? `<div class="servings"><span>Portionen</span><div class="stepper">
            <button id="minus" aria-label="Weniger Portionen">−</button><span id="srv">${fmtNum(cur)}</span><button id="plus" aria-label="Mehr Portionen">+</button>
          </div></div>` : ''}
          <ul class="ing">${(r.zutaten || []).map((z, i) => z.abschnitt != null
            ? `<li class="head">${esc(z.abschnitt)}</li>`
            : `<li data-k="z${i}" class="${done.has('z' + i) ? 'done' : ''}"><span class="amt">${esc(fmtMenge(z, factor))}</span><span>${esc(z.name)}</span></li>`).join('')}</ul>
        </div>
      </div>

      ${(r.schritte || []).length ? `<div class="section"><h3>Zubereitung</h3><div class="box"><ol class="steps">
        ${r.schritte.map((s, i) => `<li data-k="s${i}" class="${done.has('s' + i) ? 'done' : ''}">${esc(s)}</li>`).join('')}
      </ol></div></div>` : ''}

      ${r.notizen ? `<div class="section"><h3>Notizen</h3><div class="box notes">${esc(r.notizen)}</div></div>` : ''}

      <label class="wake"><span>Bildschirm anlassen beim Kochen</span><span class="switch"><input type="checkbox" id="wakeToggle" ${state.wakeLock ? 'checked' : ''}><i></i></span></label>

      ${r.quelle ? `<p class="source">Quelle: ${/^https?:\/\//.test(r.quelle) ? `<a href="${esc(r.quelle)}" target="_blank" rel="noopener">${esc(r.quelle)}</a>` : esc(r.quelle)}</p>` : ''}
      ${done.size ? '<div class="row"><button class="btn secondary" id="reset">Abhaken zurücksetzen</button></div>' : ''}
    </div>`;

  const step = (d) => {
    const n = Math.max(1, (state.scale[id] || base) + d);
    state.scale[id] = n;
    viewDetail(id);
  };
  if (base) { $('#minus').onclick = () => step(-1); $('#plus').onclick = () => step(1); }

  v.querySelectorAll('[data-k]').forEach((li) => {
    li.onclick = () => {
      const k = li.dataset.k;
      const s = doneSet(id);
      s.has(k) ? s.delete(k) : s.add(k);
      saveDone(id, s);
      li.classList.toggle('done');
    };
  });
  const reset = $('#reset');
  if (reset) reset.onclick = () => { saveDone(id, new Set()); viewDetail(id); };
  $('#wakeToggle').onchange = async (e) => {
    const ok = await setWake(e.target.checked);
    if (e.target.checked && !ok) { e.target.checked = false; toast('Dein Gerät unterstützt das leider nicht'); }
  };
}

function viewEdit(id) {
  const r = id ? state.rezepte.find((x) => x.id === id) : null;
  if (id && !r) { location.hash = '#/'; return; }
  setTop(r ? 'Bearbeiten' : 'Neues Rezept', { back: true });
  const v = $('#view');
  const hasToken = !!token();
  v.innerHTML = `
    ${hasToken ? '' : `<div class="info">Zum Speichern brauchst du einmalig deinen GitHub-Zugangsschlüssel. <a href="#/einstellungen">Jetzt einrichten</a></div>`}
    <form id="f" autocomplete="off">
      <label class="field"><span>Name</span><input name="titel" required value="${esc(r?.titel)}" placeholder="z. B. Linsencurry"></label>
      <div class="grid2">
        <label class="field"><span>Portionen</span><input name="portionen" inputmode="numeric" value="${esc(r?.portionen || '')}" placeholder="4"></label>
        <label class="field"><span>Zeit</span><input name="zeit" value="${esc(r?.zeit)}" placeholder="30 Min."></label>
      </div>
      <label class="field"><span>Zutaten</span>
        <textarea name="zutaten" placeholder="200 g Linsen&#10;1 Dose Kokosmilch&#10;2 Zehen Knoblauch&#10;# Für das Topping&#10;1 Bund Koriander">${esc((r?.zutaten || []).map(zutatToLine).join('\n'))}</textarea>
        <small>Eine Zutat pro Zeile, Menge vorne. Zwischenüberschriften mit #.</small>
      </label>
      <label class="field"><span>Zubereitung</span>
        <textarea name="schritte" placeholder="Zwiebeln anschwitzen …&#10;Linsen dazugeben …">${esc((r?.schritte || []).join('\n'))}</textarea>
        <small>Ein Schritt pro Zeile.</small>
      </label>
      <label class="field"><span>Notizen</span><textarea name="notizen" style="min-height:90px">${esc(r?.notizen)}</textarea></label>
      <label class="field"><span>Tags</span><input name="tags" value="${esc((r?.tags || []).join(', '))}" placeholder="vegetarisch, schnell"></label>
      <label class="field"><span>Quelle</span><input name="quelle" value="${esc(r?.quelle)}" placeholder="Link oder Name"></label>
      <div class="field"><span>Foto</span>
        ${r?.bild ? `<img class="photo-prev" id="prev" alt="" src="${esc(imgUrl(r.bild))}" data-path="${esc(r.bild)}" onerror="imgFallback(this)">` : '<img class="photo-prev" id="prev" alt="" hidden>'}
        <input type="file" name="foto" accept="image/*">
      </div>
      <div class="row"><button class="btn block" type="submit" id="save">Speichern</button></div>
      ${r ? '<div class="row"><button class="btn danger block" type="button" id="del">Rezept löschen</button></div>' : ''}
    </form>`;

  const f = $('#f');
  f.foto.onchange = () => {
    const file = f.foto.files[0];
    if (!file) return;
    const p = $('#prev'); p.hidden = false; p.style.visibility = ''; p.src = URL.createObjectURL(file);
  };

  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!token()) { toast('Bitte zuerst den Zugangsschlüssel einrichten'); return; }
    const btn = $('#save'); btn.disabled = true; btn.textContent = 'Speichere …';
    try {
      const titel = f.titel.value.trim();
      const recId = r ? r.id : uniqueId(slug(titel));
      let bild = r?.bild || '';
      if (f.foto.files[0]) { btn.textContent = 'Lade Foto hoch …'; bild = await uploadImage(f.foto.files[0], recId); }
      const now = new Date().toISOString().slice(0, 10);
      const rec = {
        id: recId,
        titel,
        portionen: parseInt(f.portionen.value, 10) || null,
        zeit: f.zeit.value.trim(),
        tags: f.tags.value.split(',').map((t) => t.trim()).filter(Boolean),
        bild,
        quelle: f.quelle.value.trim(),
        zutaten: f.zutaten.value.split('\n').map(parseZutat).filter(Boolean),
        schritte: f.schritte.value.split('\n').map((s) => s.trim()).filter(Boolean),
        notizen: f.notizen.value.trim(),
        erstellt: r?.erstellt || now,
        geaendert: now,
      };
      btn.textContent = 'Speichere …';
      await commit((list) => {
        const i = list.findIndex((x) => x.id === recId);
        if (i >= 0) list[i] = { ...list[i], ...rec }; else list.push(rec);
        return list;
      }, `${r ? 'Rezept geändert' : 'Neues Rezept'}: ${titel}`);
      toast('Gespeichert');
      location.replace('#/r/' + encodeURIComponent(recId));
    } catch (err) {
      toast(errText(err), 4000);
      btn.disabled = false; btn.textContent = 'Speichern';
    }
  };

  const del = $('#del');
  if (del) del.onclick = async () => {
    if (!token()) { toast('Bitte zuerst den Zugangsschlüssel einrichten'); return; }
    if (!confirm(`„${r.titel}“ wirklich löschen?`)) return;
    del.disabled = true;
    try {
      await commit((list) => list.filter((x) => x.id !== r.id), `Rezept gelöscht: ${r.titel}`);
      toast('Gelöscht');
      location.replace('#/');
    } catch (err) { toast(errText(err), 4000); del.disabled = false; }
  };
}

function uniqueId(base) {
  let id = base, n = 2;
  while (state.rezepte.some((r) => r.id === id)) id = `${base}-${n++}`;
  return id;
}

function errText(err) {
  if (err.status === 401) return 'Zugangsschlüssel ungültig oder abgelaufen';
  if (err.status === 403 || err.status === 404) return 'Keine Schreibrechte – prüfe den Zugangsschlüssel';
  if (!navigator.onLine) return 'Keine Internetverbindung';
  return err.message || 'Etwas ist schiefgelaufen';
}

function viewSettings() {
  setTop('Einstellungen', { back: true });
  const v = $('#view');
  v.innerHTML = `
    <div class="info">
      Zum Anlegen und Bearbeiten in der App braucht sie einen GitHub-Zugangsschlüssel. Er bleibt nur auf diesem Gerät.<br><br>
      So bekommst du ihn: <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub → Neuer Zugangsschlüssel</a>
      <ol style="margin:8px 0 0; padding-left:20px">
        <li>Name: „Rezepte-App“, Ablauf: „No expiration“ oder ein langes Datum</li>
        <li>Repository access: <em>Only select repositories</em> → <strong>${esc(repo())}</strong></li>
        <li>Permissions → Repository → <strong>Contents: Read and write</strong></li>
        <li>„Generate token“ tippen, kopieren und hier einfügen</li>
      </ol>
    </div>
    <label class="field"><span>Zugangsschlüssel</span><input id="tok" type="password" autocomplete="off" placeholder="github_pat_…" value="${esc(token())}"></label>
    <label class="field"><span>Projekt</span><input id="rep" value="${esc(repo())}" autocapitalize="off" spellcheck="false"><small>Normalerweise nicht ändern.</small></label>
    <div class="row"><button class="btn" id="saveTok">Speichern &amp; prüfen</button></div>
    ${token() ? '<div class="row"><button class="btn danger block" id="rmTok">Schlüssel von diesem Gerät entfernen</button></div>' : ''}
    <div class="row"><button class="btn secondary block" id="reload">${ICON.refresh} Rezepte neu laden</button></div>
    <p class="status">${state.rezepte.length} Rezepte · zuletzt geladen von: ${esc(state.quelle || '–')}</p>`;

  $('#saveTok').onclick = async () => {
    const t = $('#tok').value.trim();
    const rp = $('#rep').value.trim() || DEFAULT_REPO;
    store.set(LS.repo, rp);
    if (t) store.set(LS.token, t); else store.del(LS.token);
    if (!t) { toast('Gespeichert'); return viewSettings(); }
    try {
      const info = await gh('');
      if (info.permissions && !info.permissions.push) { toast('Schlüssel hat keine Schreibrechte', 4000); return; }
      toast('Passt! Du kannst jetzt Rezepte speichern.');
      load(true);
      viewSettings();
    } catch (err) { toast(errText(err), 4000); }
  };
  const rm = $('#rmTok');
  if (rm) rm.onclick = () => { store.del(LS.token); toast('Entfernt'); viewSettings(); };
  $('#reload').onclick = async () => { await load(); toast('Aktualisiert'); viewSettings(); };
}

/* ---------- Start ---------- */
render();
load();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(true); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
