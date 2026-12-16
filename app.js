'use strict';

/* ---------- Konfiguration ---------- */
const DEFAULT_REPO = 'tsvbr/Rezepte';
const BRANCH = 'main';
const DATA_PATH = 'data/rezepte.json';
const LS = {
  cache: 'rezepte.cache', token: 'rezepte.token', repo: 'rezepte.repo', done: 'rezepte.done',
  shop: 'rezepte.einkauf', timers: 'rezepte.timer', cook: 'rezepte.kochschritt',
  shortcut: 'rezepte.kurzbefehl', shortcutOk: 'rezepte.kurzbefehlOk',
  week: 'rezepte.woche', fridge: 'rezepte.kuehlschrank', theme: 'rezepte.theme', cat: 'rezepte.kategorie',
};

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
  json(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  put(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const state = {
  rezepte: [],
  loaded: false,
  quelle: '',
  wakeLock: null,
  scale: {},
  query: '',
};

function repo() {
  const r = store.get(LS.repo);
  return !r || r.toLowerCase() === DEFAULT_REPO.toLowerCase() ? DEFAULT_REPO : r;
}
function token() { return store.get(LS.token) || ''; }

/* ---------- Hilfsfunktionen ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

function rawUrl(path) { return `https://raw.githubusercontent.com/${repo()}/${BRANCH}/${path}`; }
window.imgFallback = function (img) {
  const p = img.dataset.path;
  if (p && !img.dataset.tried && !/^https?:/.test(p)) { img.dataset.tried = '1'; img.src = rawUrl(p); }
  else { img.remove(); }
};

/* ---------- Optik: Farbe & Emoji pro Rezept ---------- */
const PALETTE = [
  ['#c2562b', '#f6c8a8'], ['#b3261e', '#f4b4a8'], ['#5b3a29', '#e9cfb4'], ['#2f7d5b', '#bfe3cd'],
  ['#c28a12', '#f6dc9a'], ['#3d6aa8', '#c4d6ef'], ['#8a3f8f', '#e5c4e6'], ['#a0522d', '#f0cdb2'],
];
const EMOJI = [
  [/chili|scharf/, '🌶️'], [/hähnchen|huhn|chicken|geflügel|pute/, '🍗'], [/spaghetti|pasta|nudel|lasagne|penne/, '🍝'],
  [/spätzle|knödel/, '🥟'], [/curry|dal|linsen/, '🍛'], [/suppe|eintopf|brühe/, '🍲'], [/salat|bowl/, '🥗'],
  [/fisch|lachs|thunfisch|garnele/, '🐟'], [/kuchen|torte|muffin|kekse|backen/, '🍰'], [/pizza/, '🍕'], [/burger/, '🍔'],
  [/reis|risotto/, '🍚'], [/ei\b|omelett|rührei/, '🍳'], [/brot|toast|sandwich/, '🥪'], [/rind|steak|hack/, '🥩'],
  [/taco|wrap|burrito|tortilla/, '🌯'], [/kartoffel|pommes/, '🥔'], [/pfannkuchen|pancake|waffel/, '🥞'], [/vegetarisch|vegan|gemüse/, '🥦'],
];
function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
function looks(r) {
  const text = (r.titel + ' ' + (r.tags || []).join(' ')).toLowerCase();
  const emoji = r.emoji || (EMOJI.find(([re]) => re.test(text)) || [, '🍽️'])[1];
  const [c1, c2] = PALETTE[hash(r.id) % PALETTE.length];
  return { emoji, c1: r.farbe || c1, c2 };
}
function artStyle(r) { const l = looks(r); return `--c1:${l.c1};--c2:${l.c2}`; }
function photoOrArt(r, cls) {
  const l = looks(r);
  return `<div class="${cls} art" style="${artStyle(r)}"><span class="emo">${l.emoji}</span>${r.bild
    ? `<img alt="" loading="lazy" src="${esc(r.bild)}" data-path="${esc(r.bild)}" onerror="imgFallback(this)">` : ''}</div>`;
}

/* ---------- Mengen: parsen, skalieren, formatieren ---------- */
const UNITS = ['g', 'kg', 'mg', 'ml', 'l', 'cl', 'dl', 'el', 'tl', 'msp', 'msp.', 'prise', 'prisen', 'bund', 'dose', 'dosen',
  'pck', 'pck.', 'päckchen', 'packung', 'stück', 'stk', 'stk.', 'becher', 'tasse', 'tassen', 'zehe', 'zehen', 'scheibe',
  'scheiben', 'handvoll', 'glas', 'gläser', 'zweig', 'zweige', 'blatt', 'blätter', 'tropfen', 'schuss', 'tüte', 'tüten',
  'cup', 'cups', 'oz', 'lb', 'lbs', 'tbsp', 'tsp', 'tbs', 'pinch', 'clove', 'cloves'];

/* Amerikanische Einheiten → metrisch (Tassen je nach Zutat) */
const CUP_G = [[/mehl|flour/, 125], [/puderzucker|powdered/, 120], [/zucker|sugar/, 200], [/butter/, 227], [/reis|rice/, 185],
  [/haferflocken|oats/, 90], [/käse|cheese/, 100], [/kakao|cocoa/, 85], [/nüsse|mandeln|nuts|almond/, 140], [/linsen|lentil/, 190]];
const LIQUID = /milch|milk|wasser|water|sahne|cream|brühe|broth|stock|öl|oil|saft|juice|wein|wine|essig|vinegar|joghurt|yogurt/;
function metric(z) {
  const u = (z.einheit || '').toLowerCase();
  const n = (z.name || '').toLowerCase();
  const conv = (f, e) => ({ ...z, menge: z.menge * f, bis: z.bis != null ? z.bis * f : z.bis, einheit: e, conv: true });
  if (u === 'cup' || u === 'cups' || u === 'tasse' || u === 'tassen') {
    if (u.startsWith('tasse') && !/cup/.test(n)) { /* deutsche Tasse bleibt */ }
    if (u.startsWith('cup')) {
      if (LIQUID.test(n)) return conv(240, 'ml');
      const hit = CUP_G.find(([re]) => re.test(n));
      return hit ? conv(hit[1], 'g') : conv(240, 'ml');
    }
  }
  if (u === 'oz') return LIQUID.test(n) ? conv(30, 'ml') : conv(28.35, 'g');
  if (u === 'lb' || u === 'lbs') return conv(453.6, 'g');
  if (u === 'tbsp' || u === 'tbs') return { ...z, einheit: 'EL' };
  if (u === 'tsp') return { ...z, einheit: 'TL' };
  if (u === 'pinch') return { ...z, einheit: 'Prise' };
  if (u === 'clove' || u === 'cloves') return { ...z, einheit: 'Zehen' };
  return z;
}

/* Ersatz-Vorschläge (Reihenfolge wichtig: spezifisch vor allgemein) */
const SUBS = [
  [/buttermilch/, 'Milch mit 1 EL Zitronensaft je 250 ml, 10 Min. stehen lassen'],
  [/crème fraîche|creme fraiche/, 'Schmand, Frischkäse oder saure Sahne (flockt beim Kochen eher aus)'],
  [/schmand|saure sahne/, 'Crème fraîche oder griechischer Joghurt'],
  [/kokosmilch/, 'Sahne oder Kochsahne'],
  [/sahne/, 'Kokosmilch, Kochsahne oder Milch mit etwas Butter'],
  [/butter/, 'Margarine oder Öl (etwa ¾ der Menge)'],
  [/hack/, 'Sojagranulat (eingeweicht) oder rote Linsen'],
  [/hähnchen|huhn/, 'Putenbrust, Tofu oder Kichererbsen'],
  [/kidneybohnen/, 'Schwarze Bohnen oder Pintobohnen'],
  [/passierte tomaten/, 'Stückige Tomaten (püriert) oder Tomatenmark mit Wasser'],
  [/tomatenmark/, 'Ketchup (süßer) oder eingekochte passierte Tomaten'],
  [/champignons|pilze/, 'Braune Champignons, Austernpilze oder Zucchini'],
  [/spätzle/, 'Bandnudeln oder Gnocchi'],
  [/spaghetti/, 'Linguine oder andere lange Pasta'],
  [/parmesan/, 'Grana Padano, Pecorino oder Hefeflocken'],
  [/frühlingszwiebel/, 'Schnittlauch oder eine milde rote Zwiebel'],
  [/zwiebel/, 'Schalotten oder Frühlingszwiebeln'],
  [/knoblauch/, 'Knoblauchpulver (¼ TL je Zehe)'],
  [/zitronensaft|zitrone/, 'Limettensaft oder ein Spritzer Essig'],
  [/honig/, 'Ahornsirup, Agavendicksaft oder Zucker'],
  [/kreuzkümmel/, 'Currypulver oder etwas Kümmel'],
  [/oregano/, 'Thymian oder italienische Kräuter'],
  [/petersilie/, 'Schnittlauch, Koriander oder Basilikum'],
  [/mais/, 'Erbsen oder gewürfelte Paprika'],
  [/\beier?\b/, 'Beim Backen: 1 EL gemahlene Leinsamen mit 3 EL Wasser je Ei'],
  [/mehl/, 'Dinkelmehl (1:1) oder Speisestärke zum Andicken (halbe Menge)'],
];
function subFor(name) { const n = String(name).toLowerCase(); const s = SUBS.find(([re]) => re.test(n)); return s ? s[1] : ''; }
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
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return parseFloat(s.replace(',', '.'));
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
  z = metric(z);
  let s = fmtNum(z.menge * factor);
  if (z.bis != null) s += '–' + fmtNum(z.bis * factor);
  return (s + (z.einheit ? ' ' + z.einheit : '')).trim();
}

function zutatToLine(z) {
  if (z.abschnitt != null) return '# ' + z.abschnitt;
  const m = fmtMenge(z);
  return (m ? m + ' ' : '') + (z.name || '');
}

function factorFor(r) {
  const base = r.portionen || 0;
  const cur = state.scale[r.id] || base;
  return { base, cur, factor: base ? cur / base : 1 };
}

/* ---------- GitHub ---------- */
async function gh(path, opts = {}) {
  const headers = { Accept: 'application/vnd.github+json', ...(opts.headers || {}) };
  if (token()) headers.Authorization = 'Bearer ' + token();
  const url = `https://api.github.com/repos/${repo()}` + (path ? '/' + path : '');
  const res = await fetch(url, { ...opts, headers, cache: 'no-store' });
  if (!res.ok) {
    const err = new Error('GitHub ' + res.status);
    err.status = res.status;
    try { err.body = await res.json(); } catch {}
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

async function fetchRemote() {
  try {
    const f = await gh(`contents/${DATA_PATH}?ref=${BRANCH}`);
    return { data: JSON.parse(b64decode(f.content)), quelle: 'GitHub' };
  } catch (e) { /* Fallback */ }
  const res = await fetch(`${DATA_PATH}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Laden fehlgeschlagen');
  return { data: await res.json(), quelle: 'Webseite' };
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
    const before = JSON.stringify(state.rezepte);
    state.rezepte = normalize(data);
    state.loaded = true;
    state.quelle = quelle;
    store.set(LS.cache, JSON.stringify({ rezepte: state.rezepte }));
    // Kochmodus/Formulare nicht unterbrechen, wenn sich nichts geändert hat
    if (before !== JSON.stringify(state.rezepte) || !silent) render(true);
  } catch (e) {
    state.loaded = true;
    if (!silent) toast(cached ? 'Offline – zeige gespeicherte Rezepte' : 'Rezepte konnten nicht geladen werden');
    render(true);
  }
}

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
      if (e.status === 409 || e.status === 422) continue;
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
function doneSet(id) { return new Set((store.json(LS.done, {})[id]) || []); }
function saveDone(id, set) {
  const all = store.json(LS.done, {});
  if (set.size) all[id] = [...set]; else delete all[id];
  store.put(LS.done, all);
}

/* ---------- Wake Lock ---------- */
async function setWake(on) {
  try {
    if (on && 'wakeLock' in navigator) {
      if (state.wakeLock) return true;
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => { state.wakeLock = null; });
      return true;
    }
    if (!on && state.wakeLock) { await state.wakeLock.release(); state.wakeLock = null; }
  } catch { return false; }
  return !!state.wakeLock;
}

/* ---------- Timer ---------- */
const TIME_RE = /(\d+\s*½|\d+(?:[.,]\d+)?|½)(?:\s*[–-]\s*(\d+))?\s*(Minuten|Minute|Min\.?|Std\.?|Stunden|Stunde)(?![a-zäöü])/gi;
function findTimes(text) {
  const out = [];
  for (const m of String(text).matchAll(TIME_RE)) {
    let n = parseNum(m[1].replace(/\s+/, ' ')) ?? parseFloat(m[1].replace(',', '.'));
    if (/^s/i.test(m[3])) n *= 60;
    const sec = Math.round(n * 60);
    if (sec > 0 && sec <= 6 * 3600 && !out.some((o) => o.sec === sec)) out.push({ sec, label: m[0].replace(/\s+/g, ' ') });
  }
  return out.slice(0, 3);
}
function splitStep(s) {
  const m = String(s).match(/^([^:]{3,60}):\s+([\s\S]+)$/);
  return m ? { title: m[1].trim(), text: m[2].trim() } : { title: '', text: String(s) };
}
const fmtClock = (s) => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(sec).padStart(2, '0');
};

const timers = {
  list: store.json(LS.timers, []),
  loop: null,
  audio: null,
  save() { store.put(LS.timers, this.list); },
  left(t) { return t.paused ? t.left : Math.max(0, (t.end - Date.now()) / 1000); },
  unlock() {
    try {
      this.audio = this.audio || new (window.AudioContext || window.webkitAudioContext)();
      this.audio.resume();
    } catch {}
  },
  start(rezept, step, label, sec) {
    this.unlock();
    const key = `${rezept}|${step}|${sec}`;
    const ex = this.list.find((t) => t.key === key);
    if (ex) { this.toggle(ex.key); return; }
    this.list.push({ key, rezept, step, label, dauer: sec, end: Date.now() + sec * 1000, paused: false, left: sec, done: false });
    this.save(); this.run(); paintTimers();
  },
  toggle(key) {
    this.unlock();
    const t = this.list.find((x) => x.key === key);
    if (!t || t.done) return;
    if (t.paused) { t.end = Date.now() + t.left * 1000; t.paused = false; }
    else { t.left = this.left(t); t.paused = true; }
    this.save(); this.run(); paintTimers();
  },
  remove(key) { this.list = this.list.filter((t) => t.key !== key); this.save(); paintTimers(); },
  run() {
    if (this.loop) return;
    this.loop = setInterval(() => this.tick(), 500);
  },
  tick() {
    let fired = false;
    for (const t of this.list) {
      if (!t.done && !t.paused && this.left(t) <= 0) { t.done = true; fired = t; }
    }
    if (fired) { this.save(); this.alarm(fired); }
    if (!this.list.some((t) => !t.done && !t.paused) && !this.list.some((t) => t.done)) { clearInterval(this.loop); this.loop = null; }
    paintTimers();
  },
  alarm(t) {
    try {
      const a = this.audio;
      if (a) {
        const now = a.currentTime;
        for (let i = 0; i < 4; i++) {
          const o = a.createOscillator(), g = a.createGain();
          o.frequency.value = i % 2 ? 1046 : 880;
          o.connect(g); g.connect(a.destination);
          g.gain.setValueAtTime(0.35, now + i * 0.35);
          g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.35 + 0.3);
          o.start(now + i * 0.35); o.stop(now + i * 0.35 + 0.3);
        }
      }
    } catch {}
    try { navigator.vibrate && navigator.vibrate([300, 150, 300]); } catch {}
    toast(`⏰ ${t.label} ist fertig!`, 5000);
  },
};

function timerChip(t) {
  const r = state.rezepte.find((x) => x.id === t.rezept);
  const l = timers.left(t);
  const pct = t.dauer ? 100 - (l / t.dauer) * 100 : 100;
  return `<button class="tchip ${t.done ? 'done' : ''} ${t.paused ? 'paused' : ''}" data-tkey="${esc(t.key)}" style="--p:${pct.toFixed(1)}%">
    <span class="tlabel">${r ? looks(r).emoji + ' ' : ''}${esc(t.label)}</span>
    <span class="ttime">${t.done ? 'fertig!' : (t.paused ? '⏸ ' : '') + fmtClock(l)}</span>
  </button>`;
}

function paintTimers() {
  // Leiste (Kochmodus) oder schwebende Anzeige (überall sonst)
  const tray = $('#tray');
  const html = timers.list.map(timerChip).join('');
  if (tray) tray.innerHTML = html;
  const fl = $('#floatTimers');
  fl.innerHTML = tray ? '' : html;
  fl.hidden = !!tray || !timers.list.length;
  // Timer-Knöpfe im aktuellen Schritt
  document.querySelectorAll('[data-start]').forEach((b) => {
    const t = timers.list.find((x) => x.key === b.dataset.start);
    b.classList.toggle('running', !!t && !t.done);
    b.classList.toggle('done', !!t && t.done);
    const time = $('.ct', b);
    if (time) time.textContent = t ? (t.done ? 'fertig ✓' : (t.paused ? '⏸ ' : '') + fmtClock(timers.left(t))) : fmtClock(+b.dataset.sec);
  });
}

document.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-tkey]');
  if (!chip) return;
  const t = timers.list.find((x) => x.key === chip.dataset.tkey);
  if (!t) return;
  if (t.done) { timers.remove(t.key); return; }
  const onCook = location.hash.startsWith('#/kochen/' + encodeURIComponent(t.rezept));
  if (!onCook) { store.put(LS.cook, { ...store.json(LS.cook, {}), [t.rezept]: t.step }); location.hash = '#/kochen/' + encodeURIComponent(t.rezept); }
  else timers.toggle(t.key);
});

/* ---------- Einkaufsliste (nur auf diesem Gerät) ---------- */
const shop = {
  get() { return store.json(LS.shop, []); },
  set(list) { store.put(LS.shop, list); updateBadge(); },
  cleanName(n) { return String(n).replace(/\s*\(.*?\)\s*/g, ' ').split(',')[0].trim(); },
  add(items, titel) {
    const list = this.get();
    for (const z of items) {
      const name = this.cleanName(z.name);
      const key = (name + '|' + (z.einheit || '')).toLowerCase();
      const ex = list.find((x) => x.key === key && !x.done);
      if (ex) {
        if (ex.menge != null && z.menge != null) { ex.menge += z.menge; if (ex.bis != null || z.bis != null) ex.bis = (ex.bis ?? ex.menge) + (z.bis ?? z.menge); }
        if (!ex.rezepte.includes(titel)) ex.rezepte.push(titel);
      } else {
        list.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), key, name, einheit: z.einheit || '', menge: z.menge, bis: z.bis ?? null, rezepte: titel ? [titel] : [], done: false });
      }
    }
    this.set(list);
  },
};
function updateBadge() {
  const n = shop.get().filter((x) => !x.done).length;
  for (const b of [$('#shopBadge'), $('#tabBadge')]) if (b) { b.textContent = n; b.hidden = !n; }
}

/* ---------- Routing & Rendering ---------- */
const ICON = {
  plus: '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  gear: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  cart: '<svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6"/><circle cx="10" cy="20.5" r="1.2"/><circle cx="17" cy="20.5" r="1.2"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="24" height="24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>',
  share: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7.5 7.5L12 3l4.5 4.5"/><path d="M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
  mic: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
  speak: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  cal: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  timer: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>',
};

const KATEGORIEN = ['Hauptgericht', 'Beilage', 'Suppe', 'Salat', 'Frühstück', 'Snack', 'Dessert', 'Backen', 'Getränk'];
const KAT_EMO = { Hauptgericht: '🍲', Beilage: '🥔', Suppe: '🥣', Salat: '🥗', Frühstück: '🥐', Snack: '🥨', Dessert: '🍮', Backen: '🧁', Getränk: '🥤' };
const WOCHENTAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso + (iso.length === 10 ? 'T12:00:00' : ''));
  return isNaN(d) ? iso : d.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
}
function isoDay(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

function nutriHtml(r) {
  const n = r.naehrwerte;
  if (!n || !(n.kcal || n.eiweiss || n.kohlenhydrate || n.fett)) return '';
  const cell = (v, u, l) => `<div><b>${v != null && v !== '' ? esc(v) + u : '–'}</b><span>${l}</span></div>`;
  return `<div class="section"><h3>Nährwerte pro Portion</h3><div class="nutri">
    ${cell(n.kcal, '', 'kcal')}${cell(n.eiweiss, ' g', 'Eiweiß')}${cell(n.kohlenhydrate, ' g', 'Kohlenh.')}${cell(n.fett, ' g', 'Fett')}
  </div>${n.geschaetzt !== false ? '<p class="hint">Geschätzte Werte, nur zur Orientierung.</p>' : ''}</div>`;
}

function recipeText(r) {
  const { factor, cur } = factorFor(r);
  const lines = [`${looks(r).emoji} ${r.titel}`];
  const meta = [r.portionen ? `${fmtNum(cur)} Portionen` : '', r.zeit].filter(Boolean).join(' · ');
  if (meta) lines.push(meta);
  lines.push('', 'ZUTATEN');
  for (const z of r.zutaten || []) lines.push(z.abschnitt != null ? `\n${z.abschnitt}:` : `• ${[fmtMenge(z, factor), z.name].filter(Boolean).join(' ')}`);
  if ((r.schritte || []).length) { lines.push('', 'ZUBEREITUNG'); r.schritte.forEach((s, i) => lines.push(`${i + 1}. ${s}`)); }
  if (r.notizen) lines.push('', r.notizen);
  return lines.join('\n');
}

async function shareRecipe(r) {
  const text = recipeText(r);
  const url = location.href.split('#')[0] + '#/r/' + encodeURIComponent(r.id);
  try {
    if (navigator.share) { await navigator.share({ title: r.titel, text: text + '\n\n' + url }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text + '\n\n' + url); toast('Rezept kopiert – jetzt einfach einfügen'); }
  catch { toast('Teilen wird hier nicht unterstützt'); }
}

function openSheet(inner) {
  const sheet = document.createElement('div');
  sheet.className = 'sheet-wrap';
  sheet.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${inner}</div>`;
  document.body.appendChild(sheet);
  requestAnimationFrame(() => sheet.classList.add('open'));
  const close = () => { sheet.classList.remove('open'); setTimeout(() => sheet.remove(), reduceMotion() ? 0 : 250); };
  sheet.addEventListener('click', (e) => { if (e.target === sheet || e.target.closest('[data-x]')) close(); });
  return { el: sheet, close };
}

async function addCookNote(r, text) {
  const note = { datum: isoDay(new Date()), text };
  await commit((list) => {
    const i = list.findIndex((x) => x.id === r.id);
    if (i >= 0) list[i] = { ...list[i], kochnotizen: [...(list[i].kochnotizen || []), note] };
    return list;
  }, `Kochnotiz: ${r.titel}`);
}

function noteSheet(r) {
  if (!token()) { toast('Für Notizen bitte zuerst den Zugangsschlüssel einrichten (Einstellungen)', 3500); return; }
  const { el, close } = openSheet(`
    <h3>Notiz fürs nächste Mal</h3>
    <p class="meta">${esc(r.titel)} · ${esc(fmtDate(isoDay(new Date())))}</p>
    <div class="field" style="margin-top:12px"><textarea id="noteT" style="min-height:120px;width:100%;padding:12px 14px;border-radius:14px;border:1px solid var(--line);background:var(--card);font-size:17px" placeholder="z. B. Weniger Salz, dafür mehr Knoblauch. Hat 5 Personen satt gemacht."></textarea></div>
    <div class="row"><button class="btn secondary" data-x>Abbrechen</button><button class="btn tint" id="noteS">Speichern</button></div>`);
  el.querySelector('.sheet').setAttribute('style', artStyle(r));
  const ta = $('#noteT', el);
  setTimeout(() => ta.focus(), 300);
  $('#noteS', el).onclick = async () => {
    const t = ta.value.trim();
    if (!t) return;
    const b = $('#noteS', el); b.disabled = true; b.textContent = 'Speichere …';
    try { await addCookNote(r, t); close(); toast('Notiz gespeichert ✓'); render(); }
    catch (err) { toast(errText(err), 4000); b.disabled = false; b.textContent = 'Speichern'; }
  };
}

function setTop(title, { back = false, actions = [], cls = '', tab = '' } = {}) {
  $('#title').textContent = title;
  document.title = title === 'Rezepte' ? 'Rezepte' : title + ' – Rezepte';
  $('#backBtn').hidden = !back;
  document.body.className = cls + (tab ? ' has-tabs' : '');
  document.querySelectorAll('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  const ta = $('#topActions');
  ta.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'iconbtn'; b.innerHTML = ICON[a.icon]; b.setAttribute('aria-label', a.label); b.onclick = a.onClick;
    if (a.badge) { const s = document.createElement('span'); s.className = 'badge'; s.id = 'shopBadge'; b.appendChild(s); }
    ta.appendChild(b);
  }
  updateBadge();
}

$('#backBtn').onclick = () => {
  if (state.navigated) history.back();
  else location.hash = '#/';
};
window.addEventListener('hashchange', () => {
  state.navigated = true;
  document.querySelectorAll('.sheet-wrap').forEach((el) => el.remove()); // offene Blätter schließen
  render(); window.scrollTo(0, 0);
});

let lastRoute = '';
function render(fromData) {
  const h = location.hash.replace(/^#/, '') || '/';
  // Bei Daten-Updates offene Formulare nicht neu zeichnen
  if (fromData && lastRoute === h && /^\/(neu|bearbeiten|einstellungen)/.test(h)) return;
  const changed = lastRoute !== h;
  lastRoute = h;
  const parts = h.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] !== 'kochen') setWake(false);
  const v = $('#view');
  if (changed && !reduceMotion()) { v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); }
  if (parts[0] === 'r' && parts[1]) viewDetail(parts[1]);
  else if (parts[0] === 'kochen' && parts[1]) viewCook(parts[1]);
  else if (parts[0] === 'neu') viewEdit(null);
  else if (parts[0] === 'bearbeiten' && parts[1]) viewEdit(parts[1]);
  else if (parts[0] === 'einkauf') viewShop();
  else if (parts[0] === 'woche') viewWeek();
  else if (parts[0] === 'kuehlschrank') viewFridge();
  else if (parts[0] === 'einstellungen') viewSettings();
  else viewList();
  paintTimers();
}

/* ----- Übersicht ----- */
function viewList() {
  setTop('Rezepte', {
    actions: [
      { icon: 'gear', label: 'Einstellungen', onClick: () => (location.hash = '#/einstellungen') },
      { icon: 'plus', label: 'Neues Rezept', onClick: () => (location.hash = '#/neu') },
    ],
    tab: 'liste',
  });
  const v = $('#view');
  v.innerHTML = `
    <div id="today"></div>
    <button class="btn secondary block spinbtn" id="spin">🎲 Was koche ich heute?</button>
    <input class="search" type="search" placeholder="Suchen (Name, Zutat, Tag) …" value="${esc(state.query)}" aria-label="Rezepte durchsuchen">
    <div class="cats" id="cats"></div>
    <div class="tiles" id="list"></div>
    <p class="status" id="status"></p>`;
  const input = $('.search', v);
  input.oninput = () => { state.query = input.value; fillList(); };
  $('#spin').onclick = () => spinSheet();
  $('#spin').hidden = state.rezepte.length < 2;
  fillList();
}

function todayPick() {
  const list = state.rezepte.filter((r) => !(r.tags || []).includes('Beispiel'));
  const pool = list.length ? list : state.rezepte;
  if (!pool.length) return null;
  const d = new Date();
  const seed = d.getFullYear() * 1000 + Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5);
  return pool.slice().sort((a, b) => a.id.localeCompare(b.id))[hash(String(seed)) % pool.length];
}

function fillList() {
  const list = $('#list');
  if (!list) return;
  const q = state.query.toLowerCase().trim();
  const cat = store.get(LS.cat) || '';
  const present = KATEGORIEN.filter((k) => state.rezepte.some((r) => r.kategorie === k));
  const others = [...new Set(state.rezepte.map((r) => r.kategorie).filter((k) => k && !KATEGORIEN.includes(k)))];
  const catList = [...present, ...others];
  const cats = $('#cats');
  cats.hidden = catList.length < 1;
  cats.innerHTML = ['', ...catList].map((k) => `<button class="cat ${k === cat ? 'on' : ''}" data-cat="${esc(k)}">${k ? (KAT_EMO[k] || '🍽️') + ' ' + esc(k) : 'Alle'}</button>`).join('');
  cats.onclick = (e) => { const b = e.target.closest('[data-cat]'); if (!b) return; store.set(LS.cat, b.dataset.cat); fillList(); };
  const today = $('#today');
  const pick = !q && !cat && todayPick();
  today.innerHTML = pick ? `
    <a class="hero-card" href="#/r/${encodeURIComponent(pick.id)}" style="${artStyle(pick)}">
      ${photoOrArt(pick, 'hero-art')}
      <div class="hero-txt">
        <span class="kicker">Vorschlag für heute</span>
        <strong>${esc(pick.titel)}</strong>
        <span>${[pick.zeit, pick.portionen ? pick.portionen + ' Portionen' : ''].filter(Boolean).map(esc).join(' · ')}</span>
      </div>
    </a>` : '';

  const items = state.rezepte
    .filter((r) => !cat || r.kategorie === cat)
    .filter((r) => !q || [r.titel, r.kategorie, (r.tags || []).join(' '), (r.zutaten || []).map((z) => z.name || z.abschnitt).join(' ')]
      .join(' ').toLowerCase().includes(q))
    .sort((a, b) => a.titel.localeCompare(b.titel, 'de'));
  if (!state.loaded) { list.innerHTML = '<div class="empty">Lade Rezepte …</div>'; return; }
  if (!state.rezepte.length) {
    list.innerHTML = `<div class="empty"><div class="bigemo">🍳</div><p><strong>Noch keine Rezepte</strong></p><p>Tippe auf ＋ oder schick Claude ein Kochvideo.</p></div>`;
  } else if (!items.length) {
    list.innerHTML = `<div class="empty"><div class="bigemo">🔍</div><p>${q ? `Nichts gefunden für „${esc(q)}“.` : 'In dieser Kategorie ist noch nichts.'}</p></div>`;
  } else {
    list.innerHTML = items.map((r, i) => `
      <a class="tile" href="#/r/${encodeURIComponent(r.id)}" style="${artStyle(r)};--i:${Math.min(i, 12)}">
        ${photoOrArt(r, 'tile-art')}
        <div class="tile-txt">
          <h2>${esc(r.titel)}</h2>
          <div class="meta">${[r.zeit, r.portionen ? r.portionen + ' Port.' : ''].filter(Boolean).map(esc).join(' · ')}</div>
        </div>
      </a>`).join('');
  }
  const st = $('#status');
  if (st) st.textContent = state.rezepte.length ? `${state.rezepte.length} ${state.rezepte.length === 1 ? 'Rezept' : 'Rezepte'} · ${state.quelle}` : '';
}

/* ----- Rezept ----- */
function viewDetail(id) {
  const r = state.rezepte.find((x) => x.id === id);
  const v = $('#view');
  if (!r) {
    setTop('Rezept', { back: true });
    v.innerHTML = state.loaded ? '<div class="empty"><p>Rezept nicht gefunden.</p><p><a href="#/">Zur Übersicht</a></p></div>' : '<div class="empty">Lade …</div>';
    return;
  }
  setTop(r.titel, { back: true, cls: 'detail-page', actions: [{ icon: 'edit', label: 'Bearbeiten', onClick: () => (location.hash = '#/bearbeiten/' + encodeURIComponent(id)) }] });
  const { base, cur, factor } = factorFor(r);
  const done = doneSet(id);
  const l = looks(r);

  v.innerHTML = `
    <div class="detail" style="${artStyle(r)}">
      ${photoOrArt(r, 'hero')}
      <h2>${esc(r.titel)}</h2>
      <div class="chips">${[r.kategorie ? (KAT_EMO[r.kategorie] || '') + ' ' + r.kategorie : '', r.zeit, ...(r.tags || [])].filter(Boolean).map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>

      <div class="actions">
        <a class="btn big tint" href="#/kochen/${encodeURIComponent(id)}">${ICON.play} Kochen</a>
        <button class="btn secondary icon" id="plan" aria-label="In den Wochenplan">${ICON.cal}</button>
        <button class="btn secondary icon" id="toShop" aria-label="Zur Einkaufsliste">${ICON.cart}</button>
        <button class="btn secondary icon" id="share" aria-label="Teilen">${ICON.share}</button>
      </div>
      ${nutriHtml(r)}

      <div class="section">
        <h3>Zutaten</h3>
        <div class="box">
          ${base ? `<div class="servings"><span>Portionen</span><div class="stepper">
            <button id="minus" aria-label="Weniger Portionen">−</button><span id="srv">${fmtNum(cur)}</span><button id="plus" aria-label="Mehr Portionen">+</button>
          </div></div>` : ''}
          <ul class="ing">${(r.zutaten || []).map((z, i) => z.abschnitt != null
            ? `<li class="head">${esc(z.abschnitt)}</li>`
            : `<li data-k="z${i}" class="${done.has('z' + i) ? 'done' : ''}"><span class="tick"></span><span class="amt">${esc(fmtMenge(z, factor))}</span><span class="nm">${esc(z.name)}</span>${subFor(z.name) ? `<button class="subbtn" data-sub="${i}" aria-label="Ersatz für ${esc(z.name)}">⇄</button>` : ''}</li>`).join('')}</ul>
        </div>
        ${(r.zutaten || []).some((z) => subFor(z.name || '')) ? '<p class="hint">⇄ antippen für Ersatz-Ideen</p>' : ''}
      </div>

      ${(r.schritte || []).length ? `<div class="section"><h3>Zubereitung</h3><div class="box"><ol class="steps">
        ${r.schritte.map((s, i) => { const p = splitStep(s); return `<li data-k="s${i}" class="${done.has('s' + i) ? 'done' : ''}">${p.title ? `<strong>${esc(p.title)}</strong><br>` : ''}${esc(p.text)}</li>`; }).join('')}
      </ol></div></div>` : ''}

      ${r.notizen ? `<div class="section"><h3>Notizen</h3><div class="box notes">${esc(r.notizen)}</div></div>` : ''}

      <div class="section"><h3>Meine Kochnotizen <button id="addNote">+ Notiz</button></h3>
        ${(r.kochnotizen || []).length ? `<div class="box"><ul class="cnotes">${r.kochnotizen.slice().reverse().map((n) => `<li><small>${esc(fmtDate(n.datum))}</small>${esc(n.text)}</li>`).join('')}</ul></div>`
          : '<p class="meta" style="margin:0">Noch keine. Nach dem Kochen kannst du hier festhalten, was du beim nächsten Mal anders machst.</p>'}
      </div>

      ${r.quelle ? `<p class="source">Quelle: ${/^https?:\/\//.test(r.quelle) ? `<a href="${esc(r.quelle)}" target="_blank" rel="noopener">${esc(r.quelle)}</a>` : esc(r.quelle)}</p>` : ''}
      ${done.size ? '<div class="row"><button class="btn secondary" id="reset">Abhaken zurücksetzen</button></div>' : ''}
    </div>`;

  const step = (d) => {
    const n = Math.max(1, (state.scale[id] || base) + d);
    state.scale[id] = n;
    const srv = $('#srv'); srv.textContent = n;
    srv.classList.remove('bump'); void srv.offsetWidth; srv.classList.add('bump');
    const f = n / base;
    v.querySelectorAll('.ing li[data-k]').forEach((li) => {
      const z = r.zutaten[+li.dataset.k.slice(1)];
      $('.amt', li).textContent = fmtMenge(z, f);
    });
  };
  if (base) { $('#minus').onclick = () => step(-1); $('#plus').onclick = () => step(1); }

  v.querySelectorAll('[data-k]').forEach((li) => {
    li.onclick = (e) => {
      const sb = e.target.closest('[data-sub]');
      if (sb) {
        const z = r.zutaten[+sb.dataset.sub];
        openSheet(`<h3>⇄ Ersatz für ${esc(shop.cleanName(z.name))}</h3><p style="font-size:18px;margin:12px 0 4px">${esc(subFor(z.name))}</p>
          <p class="meta">Geschmack und Konsistenz können sich etwas ändern.</p><div class="row"><button class="btn tint" data-x>Alles klar</button></div>`);
        return;
      }
      const k = li.dataset.k;
      const s = doneSet(id);
      s.has(k) ? s.delete(k) : s.add(k);
      saveDone(id, s);
      li.classList.toggle('done');
    };
  });
  const reset = $('#reset');
  if (reset) reset.onclick = () => { saveDone(id, new Set()); viewDetail(id); };
  $('#toShop').onclick = () => shopSheet(r);
  $('#plan').onclick = () => planSheet(r);
  $('#share').onclick = () => shareRecipe(r);
  $('#addNote').onclick = () => noteSheet(r);
  void l;
}

/* ----- Einkaufs-Auswahl ----- */
function shopSheet(r) {
  const { factor, cur } = factorFor(r);
  const items = (r.zutaten || []).map((z, i) => ({ z, i })).filter(({ z }) => z.abschnitt == null);
  const sheet = document.createElement('div');
  sheet.className = 'sheet-wrap';
  sheet.innerHTML = `
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Zur Einkaufsliste">
      <div class="grab"></div>
      <h3>Was brauchst du noch?</h3>
      <p class="meta">${esc(r.titel)}${r.portionen ? ` · ${fmtNum(cur)} Portionen` : ''}. Was du schon zu Hause hast, einfach abwählen.</p>
      <div class="sheet-list">${items.map(({ z, i }) => `
        <label class="pick"><input type="checkbox" data-i="${i}" ${z.menge != null && !/^optional/i.test(z.name) ? 'checked' : ''}>
          <span class="box2"></span><span class="amt">${esc(fmtMenge(z, factor))}</span><span>${esc(z.name)}</span></label>`).join('')}
      </div>
      <div class="row"><button class="btn secondary" data-x>Abbrechen</button><button class="btn tint" id="addShop">Hinzufügen</button></div>
    </div>`;
  document.body.appendChild(sheet);
  requestAnimationFrame(() => sheet.classList.add('open'));
  const close = () => { sheet.classList.remove('open'); setTimeout(() => sheet.remove(), reduceMotion() ? 0 : 250); };
  sheet.onclick = (e) => { if (e.target === sheet || e.target.closest('[data-x]')) close(); };
  const btn = $('#addShop', sheet);
  const upd = () => { const n = sheet.querySelectorAll('input:checked').length; btn.textContent = n ? `${n} hinzufügen` : 'Nichts ausgewählt'; btn.disabled = !n; };
  sheet.addEventListener('change', upd); upd();
  btn.onclick = () => {
    const chosen = [...sheet.querySelectorAll('input:checked')].map((c) => {
      const z = r.zutaten[+c.dataset.i];
      return { ...z, menge: z.menge != null ? z.menge * factor : null, bis: z.bis != null ? z.bis * factor : null };
    });
    shop.add(chosen, r.titel);
    close();
    toast(`🛒 ${chosen.length} Zutaten auf der Einkaufsliste`);
  };
}

/* ----- Einkaufsliste ----- */
function viewShop() {
  setTop('Einkaufsliste', { tab: 'einkauf' });
  const v = $('#view');
  const list = shop.get();
  const open = list.filter((x) => !x.done), got = list.filter((x) => x.done);
  const item = (x) => `
    <li class="sitem ${x.done ? 'done' : ''}" data-sid="${esc(x.id)}">
      <span class="tick"></span>
      <span class="sname">${x.menge != null ? `<b>${esc(fmtMenge(x))}</b> ` : ''}${esc(x.name)}
        ${x.rezepte && x.rezepte.length ? `<small>${esc(x.rezepte.join(', '))}</small>` : ''}</span>
      <button class="del" data-del="${esc(x.id)}" aria-label="Entfernen">${ICON.close}</button>
    </li>`;
  v.innerHTML = `
    <form class="addline" id="addF"><input id="addI" placeholder="Etwas hinzufügen, z. B. 1 l Milch" autocomplete="off" enterkeyhint="done"><button class="btn tint" aria-label="Hinzufügen">${ICON.plus}</button></form>
    ${!list.length ? `<div class="empty"><div class="bigemo">🛒</div><p><strong>Die Liste ist leer</strong></p><p>Öffne ein Rezept und tippe auf „Einkaufen“.</p></div>` : ''}
    ${open.length ? `<ul class="box slist">${open.map(item).join('')}</ul>` : list.length ? '<div class="empty"><div class="bigemo">🎉</div><p>Alles im Korb!</p></div>' : ''}
    ${got.length ? `<div class="section"><h3>Im Korb (${got.length})</h3><ul class="box slist">${got.map(item).join('')}</ul></div>` : ''}
    ${open.length ? `<div class="row"><button class="btn secondary" id="toRem">📝 An Erinnerungen</button><button class="btn secondary" id="shareShop">${ICON.share} Teilen</button></div>` : ''}
    ${list.length ? `<div class="row">${got.length ? '<button class="btn secondary" id="clrDone">Abgehakte entfernen</button>' : ''}<button class="btn danger" id="clrAll">Alles löschen</button></div>` : ''}
    <p class="status">Die Einkaufsliste wird nur auf diesem Gerät gespeichert.</p>`;

  $('#addF').onsubmit = (e) => {
    e.preventDefault();
    const val = $('#addI').value.trim();
    if (!val) return;
    const z = parseZutat(val) || { name: val };
    shop.add([z], '');
    viewShop();
    $('#addI').focus();
  };
  v.querySelectorAll('.sitem').forEach((li) => {
    li.onclick = (e) => {
      if (e.target.closest('[data-del]')) return;
      const l2 = shop.get();
      const x = l2.find((y) => y.id === li.dataset.sid);
      if (!x) return;
      x.done = !x.done;
      shop.set(l2);
      li.classList.toggle('done');
      setTimeout(viewShop, reduceMotion() ? 0 : 280);
    };
  });
  v.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = () => { shop.set(shop.get().filter((y) => y.id !== b.dataset.del)); viewShop(); };
  });
  const shopText = () => open.map((x) => [x.menge != null ? fmtMenge(x) : '', x.name].filter(Boolean).join(' ')).join('\n');
  const tr = $('#toRem');
  if (tr) tr.onclick = async () => {
    const name = store.get(LS.shortcut) || 'Einkauf an Erinnerungen';
    try { await navigator.clipboard.writeText(shopText()); } catch {}
    if (!store.get(LS.shortcutOk)) {
      const { el, close } = openSheet(`<h3>📝 Einkaufsliste → Erinnerungen</h3>
        <p>Dafür brauchst du einmalig einen kleinen Kurzbefehl auf dem iPhone:</p>
        <ol class="howto">
          <li>App <b>Kurzbefehle</b> öffnen, oben rechts <b>＋</b> tippen und den Kurzbefehl <b>„${esc(name)}“</b> nennen</li>
          <li>Aktion <b>„Text teilen“</b> hinzufügen: Text = <b>Kurzbefehleingabe</b>, trennen nach <b>Neue Zeilen</b></li>
          <li>Aktion <b>„Wiederholen mit jedem Objekt“</b> hinzufügen</li>
          <li>Darin Aktion <b>„Erinnerung hinzufügen“</b>: Text = <b>Wiederholungsobjekt</b>, Liste = deine Einkaufsliste</li>
          <li>Fertig tippen</li>
        </ol>
        <p class="meta">Die Liste ist auch schon in der Zwischenablage, falls du sie lieber selbst einfügst.</p>
        <div class="row"><button class="btn secondary" data-x>Später</button><button class="btn tint" id="goSc">Ist eingerichtet – los</button></div>`);
      $('#goSc', el).onclick = () => { store.set(LS.shortcutOk, '1'); close(); runShortcut(name, shopText()); };
      return;
    }
    runShortcut(name, shopText());
  };
  const ss = $('#shareShop');
  if (ss) ss.onclick = async () => {
    try { if (navigator.share) { await navigator.share({ title: 'Einkaufsliste', text: shopText() }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(shopText()); toast('Liste kopiert'); } catch { toast('Teilen wird hier nicht unterstützt'); }
  };
  const cd = $('#clrDone');
  if (cd) cd.onclick = () => { shop.set(shop.get().filter((y) => !y.done)); viewShop(); };
  const ca = $('#clrAll');
  if (ca) ca.onclick = () => { if (confirm('Ganze Einkaufsliste löschen?')) { shop.set([]); viewShop(); } };
}

/* ----- Kochmodus ----- */
function stepIngredients(r, text, factor) {
  const t = ' ' + text.toLowerCase() + ' ';
  const out = [];
  for (const z of r.zutaten || []) {
    if (z.abschnitt != null || z.menge == null) continue;
    const words = shop.cleanName(z.name).toLowerCase().replace(/^optional:\s*/, '').split(/[\s/&-]+/).filter((w) => w.length >= 4);
    const hit = words.some((w) => {
      const stem = w.replace(/(en|n|e|s)$/, '');
      return new RegExp(`[^a-zäöüß]${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[a-zäöüß]{0,3}[^a-zäöüß]`).test(t);
    });
    if (hit) out.push(z);
  }
  return out;
}

function viewCook(id) {
  const r = state.rezepte.find((x) => x.id === id);
  const v = $('#view');
  if (!r) { setTop('Kochen', { back: true }); v.innerHTML = '<div class="empty">Lade …</div>'; return; }
  setWake(true);
  const steps = r.schritte || [];
  const total = steps.length + 1; // Schritt 0 = Bereitlegen
  const pos = store.json(LS.cook, {});
  let cur = Math.min(pos[id] || 0, total - 1);
  const { factor, cur: portions } = factorFor(r);

  setTop(r.titel, { cls: 'cook-page', actions: [
    { icon: 'speak', label: 'Schritt vorlesen', onClick: () => speakStep() },
    { icon: 'mic', label: 'Sprachsteuerung', onClick: () => voice.toggle() },
    { icon: 'close', label: 'Kochmodus beenden', onClick: () => (location.hash = '#/r/' + encodeURIComponent(id)) },
  ] });
  $('#topActions').children[1].classList.add('micbtn');

  v.innerHTML = `
    <div class="cook" style="${artStyle(r)}">
      <div class="cbar"><i id="cprog"></i></div>
      <div class="cdots" id="cdots"></div>
      <div class="cstage" id="cstage"></div>
    </div>
    <nav class="cnav">
      <div id="tray" class="tray"></div>
      <div class="crow"><button class="btn secondary" id="cback">Zurück</button><button class="btn tint" id="cnext">Weiter</button></div>
    </nav>`;

  const done = doneSet(id);

  function paint(dir) {
    pos[id] = cur; store.put(LS.cook, pos);
    $('#cprog').style.width = (cur / (total - 1)) * 100 + '%';
    $('#cdots').innerHTML = Array.from({ length: total }, (_, i) =>
      `<button class="${i === cur ? 'on' : i < cur ? 'past' : ''}" data-go="${i}" aria-label="Schritt ${i}">${i === 0 ? '✓' : i}</button>`).join('');
    let html;
    if (cur === 0) {
      html = `
        <p class="cmeta">${looks(r).emoji} Los geht's${r.zeit ? ' · ' + esc(r.zeit) : ''}${r.portionen ? ' · ' + fmtNum(portions) + ' Portionen' : ''}</p>
        <h2>Alles bereitlegen</h2>
        <div class="ccard">
          <ul class="ing">${(r.zutaten || []).map((z, i) => z.abschnitt != null
            ? `<li class="head">${esc(z.abschnitt)}</li>`
            : `<li data-k="z${i}" class="${done.has('z' + i) ? 'done' : ''}"><span class="tick"></span><span class="amt">${esc(fmtMenge(z, factor))}</span><span class="nm">${esc(z.name)}</span></li>`).join('')}</ul>
          <p class="cmeta" id="cnt"></p>
        </div>`;
    } else {
      const raw = steps[cur - 1];
      const p = splitStep(raw);
      const times = findTimes(raw);
      const ings = stepIngredients(r, raw, factor);
      html = `
        <p class="cmeta">Schritt ${cur} von ${steps.length}</p>
        <h2>${esc(p.title || 'Schritt ' + cur)}</h2>
        <div class="ccard">
          <p class="ctext">${esc(p.text)}</p>
          ${ings.length ? `<div class="cings">${ings.map((z) => `<span class="ching"><b>${esc(fmtMenge(z, factor))}</b> ${esc(shop.cleanName(z.name))}</span>`).join('')}</div>` : ''}
          ${times.length ? `<div class="ctimers">${times.map((t) => {
            const key = `${id}|${cur}|${t.sec}`;
            return `<button class="ctimer" data-start="${esc(key)}" data-sec="${t.sec}" data-label="${esc((p.title || 'Schritt ' + cur).slice(0, 28))}">${ICON.timer}<span class="ct">${fmtClock(t.sec)}</span></button>`;
          }).join('')}</div>` : ''}
        </div>`;
    }
    if (cur === total - 1 && cur > 0) html += `<div class="fin">🎉 Letzter Schritt – guten Appetit!</div>
      <div class="cnote-box"><label class="field"><span>Notiz fürs nächste Mal (optional)</span>
      <textarea id="cnoteT" placeholder="z. B. Weniger Chili, hat für 6 gereicht …"></textarea></label></div>`;
    if (voice.on) html += `<p class="voicehint">🎙️ Sag „weiter“, „zurück“, „Timer“ oder „vorlesen“</p>`;
    const stage = $('#cstage');
    stage.innerHTML = `<div class="cslide ${dir ? 'from-' + dir : ''}">${html}</div>`;
    $('#cback').disabled = cur === 0;
    $('#cnext').textContent = cur === 0 ? "Los geht's" : cur === total - 1 ? 'Fertig' : 'Weiter';
    if (cur === 0) count();
    paintTimers();
  }
  function count() {
    const n = (r.zutaten || []).filter((z) => z.abschnitt == null).length;
    const c = doneSet(id); let k = 0;
    (r.zutaten || []).forEach((z, i) => { if (z.abschnitt == null && c.has('z' + i)) k++; });
    const e = $('#cnt'); if (e) e.textContent = `${k} von ${n} Zutaten bereit`;
  }
  function go(i, dir) {
    if (i < 0 || i >= total) return;
    cur = i; paint(dir); window.scrollTo({ top: 0 });
  }

  $('#cnext').onclick = async () => {
    if (cur !== total - 1) { go(cur + 1, 'right'); return; }
    const note = ($('#cnoteT')?.value || '').trim();
    if (note) {
      if (!token()) { toast('Für Notizen bitte zuerst den Zugangsschlüssel einrichten (Einstellungen)', 3500); return; }
      const b = $('#cnext'); b.disabled = true; b.textContent = 'Speichere Notiz …';
      try { await addCookNote(r, note); toast('Notiz gespeichert ✓'); }
      catch (err) { toast(errText(err), 4000); b.disabled = false; b.textContent = 'Fertig'; return; }
    }
    pos[id] = 0; store.put(LS.cook, pos); saveDone(id, new Set()); voice.stop();
    location.hash = '#/r/' + encodeURIComponent(id);
  };
  cookCtl = { next: () => go(cur + 1, 'right'), back: () => go(cur - 1, 'left'), timer: () => $('#cstage [data-start]')?.click(),
    text: () => cur === 0 ? 'Alles bereitlegen. ' + (r.zutaten || []).filter((z) => z.abschnitt == null).map((z) => [fmtMenge(z, factor), z.name].join(' ')).join(', ')
      : steps[cur - 1] };
  $('#cback').onclick = () => go(cur - 1, 'left');
  $('#cdots').onclick = (e) => { const b = e.target.closest('[data-go]'); if (b) go(+b.dataset.go, +b.dataset.go > cur ? 'right' : 'left'); };
  $('#cstage').onclick = (e) => {
    const li = e.target.closest('[data-k]');
    if (li) {
      const s = doneSet(id); const k = li.dataset.k;
      s.has(k) ? s.delete(k) : s.add(k); saveDone(id, s); li.classList.toggle('done'); count(); return;
    }
    const tb = e.target.closest('[data-start]');
    if (tb) timers.start(id, cur, `${tb.dataset.label}`, +tb.dataset.sec);
  };
  // Wischen
  let sx = null, sy = null;
  const stage = $('#cstage');
  stage.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) dx < 0 ? go(cur + 1, 'right') : go(cur - 1, 'left');
  }, { passive: true });
  paint();
}

document.addEventListener('keydown', (e) => {
  if (!location.hash.startsWith('#/kochen/') || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight') $('#cnext')?.click();
  if (e.key === 'ArrowLeft') $('#cback')?.click();
});

/* ----- Bearbeiten ----- */
function viewEdit(id) {
  const r = id ? state.rezepte.find((x) => x.id === id) : null;
  if (id && !r) { if (state.loaded) location.hash = '#/'; return; }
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
        <textarea name="schritte" placeholder="Zwiebeln anschwitzen (ca. 5 Min.) …&#10;Linsen dazugeben …">${esc((r?.schritte || []).join('\n'))}</textarea>
        <small>Ein Schritt pro Zeile. Mit „Titel: Text“ bekommt der Schritt eine Überschrift, Zeitangaben wie „10 Min.“ werden im Kochmodus zu Timern.</small>
      </label>
      <label class="field"><span>Notizen</span><textarea name="notizen" style="min-height:90px">${esc(r?.notizen)}</textarea></label>
      <div class="grid2">
        <label class="field"><span>Tags</span><input name="tags" value="${esc((r?.tags || []).join(', '))}" placeholder="vegetarisch, schnell"></label>
        <label class="field"><span>Emoji</span><input name="emoji" value="${esc(r?.emoji || '')}" placeholder="${r ? looks(r).emoji : '🍽️'}" maxlength="4"></label>
      </div>
      <label class="field"><span>Kategorie</span><select name="kategorie"><option value="">– keine –</option>${KATEGORIEN.map((k) => `<option ${r?.kategorie === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <div class="field"><span>Nährwerte pro Portion (optional, geschätzt)</span>
        <div class="grid4">
          <input name="kcal" inputmode="numeric" placeholder="kcal" value="${esc(r?.naehrwerte?.kcal ?? '')}" aria-label="Kilokalorien">
          <input name="eiweiss" inputmode="numeric" placeholder="Eiweiß g" value="${esc(r?.naehrwerte?.eiweiss ?? '')}" aria-label="Eiweiß in Gramm">
          <input name="kh" inputmode="numeric" placeholder="KH g" value="${esc(r?.naehrwerte?.kohlenhydrate ?? '')}" aria-label="Kohlenhydrate in Gramm">
          <input name="fett" inputmode="numeric" placeholder="Fett g" value="${esc(r?.naehrwerte?.fett ?? '')}" aria-label="Fett in Gramm">
        </div><small>Claude kann die Werte für dich schätzen und eintragen.</small></div>
      <label class="field"><span>Quelle</span><input name="quelle" value="${esc(r?.quelle)}" placeholder="Link oder Name"></label>
      <div class="field"><span>Foto</span>
        ${r?.bild ? `<img class="photo-prev" id="prev" alt="" src="${esc(r.bild)}" data-path="${esc(r.bild)}" onerror="imgFallback(this)">` : '<img class="photo-prev" id="prev" alt="" hidden>'}
        <input type="file" name="foto" accept="image/*">
      </div>
      <div class="row"><button class="btn tint block" type="submit" id="save">Speichern</button></div>
      ${r ? '<div class="row"><button class="btn danger block" type="button" id="del">Rezept löschen</button></div>' : ''}
    </form>`;

  const f = $('#f');
  f.foto.onchange = () => {
    const file = f.foto.files[0];
    if (!file) return;
    let p = $('#prev');
    if (!p) { p = document.createElement('img'); p.className = 'photo-prev'; p.id = 'prev'; f.foto.before(p); }
    p.hidden = false; p.src = URL.createObjectURL(file);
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
      const emo = f.emoji.value.trim();
      if (emo) rec.emoji = emo;
      rec.kategorie = f.kategorie.value || '';
      const num = (x) => { const n = parseFloat(String(x).replace(',', '.')); return isNaN(n) ? null : n; };
      const nw = { kcal: num(f.kcal.value), eiweiss: num(f.eiweiss.value), kohlenhydrate: num(f.kh.value), fett: num(f.fett.value) };
      rec.naehrwerte = Object.values(nw).some((x) => x != null) ? { ...nw, geschaetzt: true } : null;
      btn.textContent = 'Speichere …';
      await commit((list) => {
        const i = list.findIndex((x) => x.id === recId);
        const clean = (o) => { if (!emo) delete o.emoji; if (!o.kategorie) delete o.kategorie; if (!o.naehrwerte) delete o.naehrwerte; return o; };
        if (i >= 0) list[i] = clean({ ...list[i], ...rec }); else list.push(clean(rec));
        return list;
      }, `${r ? 'Rezept geändert' : 'Neues Rezept'}: ${titel}`);
      toast('Gespeichert ✓');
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
  const gm = err.body && err.body.message ? ` (GitHub ${err.status}: ${err.body.message})` : err.status ? ` (GitHub ${err.status})` : '';
  if (err.status === 404) return 'Projekt nicht gefunden oder Schlüssel hat keinen Zugriff darauf' + gm;
  if (err.status === 403) return 'Schlüssel darf das nicht' + gm;
  if (!navigator.onLine) return 'Keine Internetverbindung';
  return err.message || 'Etwas ist schiefgelaufen';
}

/* ----- Einstellungen ----- */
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
    <div class="row"><button class="btn tint" id="saveTok">Speichern &amp; prüfen</button></div>
    ${token() ? '<div class="row"><button class="btn danger block" id="rmTok">Schlüssel von diesem Gerät entfernen</button></div>' : ''}
    <div class="section"><h3>Darstellung</h3>
      <div class="seg" id="theme">${[['auto', 'Automatisch'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([k, l]) => `<button data-t="${k}" class="${(store.get(LS.theme) || 'auto') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div>
    <div class="section"><h3>Einkaufsliste → Erinnerungen</h3>
      <label class="field"><span>Name des Kurzbefehls</span><input id="scName" value="${esc(store.get(LS.shortcut) || 'Einkauf an Erinnerungen')}"></label>
      <button class="btn secondary block" id="scHelp">Anleitung nochmal zeigen</button>
    </div>
    <div class="row"><button class="btn secondary block" id="reload">${ICON.refresh} Rezepte neu laden</button></div>
    <p class="status">${state.rezepte.length} Rezepte · zuletzt geladen von: ${esc(state.quelle || '–')}</p>`;

  $('#saveTok').onclick = async () => {
    const t = $('#tok').value.replace(/[\s\u200B-\u200D\uFEFF]/g, '');
    const rp = $('#rep').value.trim() || DEFAULT_REPO;
    store.set(LS.repo, rp);
    if (t) store.set(LS.token, t); else store.del(LS.token);
    if (!t) { toast('Gespeichert'); return viewSettings(); }
    if (/\s/.test(t) || !/^(github_pat_|ghp_)/.test(t)) {
      toast('Der Schlüssel sieht unvollständig aus. Er muss mit „github_pat_“ beginnen und darf keine Leerzeichen enthalten.', 6000); return;
    }
    try {
      const info = await gh('');
      if (info.permissions && info.permissions.push === false && info.permissions.admin === false) {
        toast('Schlüssel kann das Projekt lesen, aber nicht ändern. Bei „Contents“ muss „Read and write“ stehen.', 6000); return;
      }
      if (info.full_name && info.full_name !== rp) store.set(LS.repo, info.full_name);
      toast('Passt! Du kannst jetzt Rezepte speichern.');
      load(true);
      viewSettings();
    } catch (err) { toast(errText(err), 8000); }
  };
  const rm = $('#rmTok');
  if (rm) rm.onclick = () => { store.del(LS.token); toast('Entfernt'); viewSettings(); };
  $('#reload').onclick = async () => { await load(); toast('Aktualisiert'); viewSettings(); };
  $('#theme').onclick = (e) => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    const t = b.dataset.t;
    if (t === 'auto') { store.del(LS.theme); delete document.documentElement.dataset.theme; }
    else { store.set(LS.theme, t); document.documentElement.dataset.theme = t; }
    $('#theme').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  };
  $('#scName').onchange = (e) => { const n = e.target.value.trim(); n ? store.set(LS.shortcut, n) : store.del(LS.shortcut); toast('Gespeichert'); };
  $('#scHelp').onclick = () => { store.del(LS.shortcutOk); toast('Die Anleitung erscheint beim nächsten Tippen auf „An Erinnerungen“', 3500); };
}

/* ---------- Kurzbefehl (Erinnerungen) ---------- */
function runShortcut(name, text) {
  location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(name) + '&input=text&text=' + encodeURIComponent(text);
}

/* ---------- Sprachsteuerung & Vorlesen (Kochmodus) ---------- */
let cookCtl = null;
function speakStep() {
  if (!('speechSynthesis' in window) || !cookCtl) { toast('Vorlesen wird hier nicht unterstützt'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(cookCtl.text());
  u.lang = 'de-DE'; u.rate = 0.98;
  const de = speechSynthesis.getVoices().find((v) => v.lang && v.lang.startsWith('de'));
  if (de) u.voice = de;
  speechSynthesis.speak(u);
}
const voice = {
  on: false, rec: null, last: 0, seen: '',
  toggle() { this.on ? this.stop() : this.start(); },
  start() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Sprachsteuerung geht hier leider nicht. Tipp: In Safari statt vom Home-Bildschirm öffnen.', 4500); return; }
    const rec = new SR();
    rec.lang = 'de-DE'; rec.continuous = true; rec.interimResults = true;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const said = e.results[i][0].transcript.toLowerCase();
        const fresh = said.slice(this.seen && said.startsWith(this.seen) ? this.seen.length : 0);
        if (e.results[i].isFinal) this.seen = ''; else this.seen = said;
        this.command(fresh);
      }
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('Mikrofon-Zugriff wurde nicht erlaubt', 3500); this.stop(); }
    };
    rec.onend = () => { if (this.on) { try { rec.start(); } catch {} } };
    try { rec.start(); } catch { toast('Sprachsteuerung konnte nicht starten'); return; }
    this.rec = rec; this.on = true; this.paint();
    toast('🎙️ Sag „weiter“, „zurück“, „Timer“ oder „vorlesen“', 3500);
  },
  stop() {
    this.on = false;
    try { this.rec && this.rec.stop(); } catch {}
    this.rec = null; this.paint();
  },
  command(t) {
    if (!cookCtl || Date.now() - this.last < 1200) return;
    let hit = true;
    if (/\b(weiter|nächste|next)/.test(t)) cookCtl.next();
    else if (/\b(zurück|vorher)/.test(t)) cookCtl.back();
    else if (/\b(timer|stoppuhr|wecker)/.test(t)) cookCtl.timer();
    else if (/\b(vorlesen|lies|wiederhol)/.test(t)) speakStep();
    else hit = false;
    if (hit) this.last = Date.now();
  },
  paint() { const b = $('.micbtn'); if (b) b.classList.toggle('listening', this.on); },
};
window.addEventListener('hashchange', () => {
  if (!location.hash.startsWith('#/kochen/')) { voice.stop(); cookCtl = null; try { speechSynthesis.cancel(); } catch {} }
});

/* ---------- Rezept-Auswahl & Planen ---------- */
function weekStart(off = 0) {
  const d = new Date(); d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + off * 7);
  return d;
}
function plan() { return store.json(LS.week, {}); }
function savePlan(p) {
  // alte Wochen (älter als 4 Wochen) aufräumen
  const cut = isoDay(weekStart(-4));
  for (const k of Object.keys(p)) if (k < cut || !p[k].length) delete p[k];
  store.put(LS.week, p);
}
function addToPlan(day, r) {
  const p = plan();
  (p[day] = p[day] || []).push({ id: r.id, portionen: state.scale[r.id] || r.portionen || null });
  savePlan(p);
}

function pickRecipe(title, onPick) {
  const sorted = state.rezepte.slice().sort((a, b) => a.titel.localeCompare(b.titel, 'de'));
  const { el, close } = openSheet(`
    <h3>${esc(title)}</h3>
    <input class="search" id="pq" type="search" placeholder="Suchen …" style="margin:10px 0 0">
    <div class="sheet-list" id="pl"></div>
    <div class="row"><button class="btn secondary" data-x>Abbrechen</button><button class="btn tint" id="pz">🎲 Zufall</button></div>`);
  const fill = () => {
    const q = $('#pq', el).value.toLowerCase();
    $('#pl', el).innerHTML = sorted.filter((r) => !q || r.titel.toLowerCase().includes(q))
      .map((r) => `<button class="rpick" data-id="${esc(r.id)}" style="${artStyle(r)}"><div class="art"><span class="emo">${looks(r).emoji}</span></div>${esc(r.titel)}</button>`).join('')
      || '<p class="meta" style="padding:12px">Nichts gefunden.</p>';
  };
  $('#pq', el).oninput = fill; fill();
  $('#pl', el).onclick = (e) => { const b = e.target.closest('[data-id]'); if (!b) return; close(); onPick(state.rezepte.find((r) => r.id === b.dataset.id)); };
  $('#pz', el).onclick = () => { if (!sorted.length) return; close(); onPick(sorted[Math.floor(Math.random() * sorted.length)]); };
}

function planSheet(r) {
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + i); return d; });
  const { el, close } = openSheet(`
    <h3>📅 Wann kochst du es?</h3>
    <p class="meta">${esc(r.titel)}</p>
    <div class="sheet-list">${days.map((d, i) => `<button class="rpick" data-day="${isoDay(d)}">${i === 0 ? 'Heute' : i === 1 ? 'Morgen' : WOCHENTAGE[(d.getDay() + 6) % 7]}<span class="meta" style="margin-left:auto;font-weight:500">${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}</span></button>`).join('')}</div>
    <div class="row"><button class="btn secondary" data-x>Abbrechen</button></div>`);
  el.querySelector('.sheet').setAttribute('style', artStyle(r));
  $('.sheet-list', el).onclick = (e) => {
    const b = e.target.closest('[data-day]'); if (!b) return;
    addToPlan(b.dataset.day, r); close();
    toast(`📅 Eingeplant für ${b.firstChild.textContent}`);
  };
}

/* ----- Wochenplan ----- */
function viewWeek() {
  setTop('Wochenplan', { tab: 'woche' });
  const off = state.weekOff || 0;
  const start = weekStart(off);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return d; });
  const p = plan();
  const today = isoDay(new Date());
  const end = days[6];
  const label = off === 0 ? 'Diese Woche' : off === 1 ? 'Nächste Woche' : off === -1 ? 'Letzte Woche' : '';
  const range = `${start.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })} – ${end.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' })}`;
  const planned = days.flatMap((d) => (p[isoDay(d)] || []).map((m) => ({ ...m, r: state.rezepte.find((x) => x.id === m.id) })).filter((m) => m.r));
  const v = $('#view');
  v.innerHTML = `
    <div class="weeknav"><button id="wprev" aria-label="Vorherige Woche">‹</button><div style="text-align:center"><strong>${label || range}</strong>${label ? `<div class="meta">${range}</div>` : ''}</div><button id="wnext" aria-label="Nächste Woche">›</button></div>
    ${days.map((d, i) => {
      const k = isoDay(d);
      const meals = (p[k] || []).map((m, j) => ({ ...m, j, r: state.rezepte.find((x) => x.id === m.id) })).filter((m) => m.r);
      return `<div class="day ${k === today ? 'today' : ''}">
        <div class="dayhead"><b>${WOCHENTAGE[i]}<span>${d.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric' })}${k === today ? ' · heute' : ''}</span></b>
          <button data-add="${k}" aria-label="Rezept für ${WOCHENTAGE[i]} planen">${ICON.plus}</button></div>
        ${meals.length ? meals.map((m) => `<div class="meal" style="${artStyle(m.r)}">
            <a href="#/r/${encodeURIComponent(m.r.id)}" data-scale="${m.portionen || ''}" data-rid="${esc(m.r.id)}"><div class="art"><span class="emo">${looks(m.r).emoji}</span></div><span>${esc(m.r.titel)}</span>${m.portionen ? `<small class="meta">&nbsp;· ${m.portionen} P.</small>` : ''}</a>
            <button class="del" data-rm="${k}|${m.j}" aria-label="Entfernen">${ICON.close}</button></div>`).join('')
          : '<div class="dayempty">Noch nichts geplant</div>'}
      </div>`;
    }).join('')}
    ${planned.length ? `<div class="row"><button class="btn tint block" id="wshop">${ICON.cart} Einkauf für diese Woche (${planned.length} ${planned.length === 1 ? 'Gericht' : 'Gerichte'})</button></div>` : ''}
    <p class="status">Der Wochenplan wird nur auf diesem Gerät gespeichert.</p>`;
  $('#wprev').onclick = () => { state.weekOff = off - 1; viewWeek(); };
  $('#wnext').onclick = () => { state.weekOff = off + 1; viewWeek(); };
  v.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = () => {
      if (!state.rezepte.length) { toast('Noch keine Rezepte vorhanden'); return; }
      pickRecipe(`Rezept für ${b.closest('.day').querySelector('b').firstChild.textContent}`, (r) => { addToPlan(b.dataset.add, r); viewWeek(); toast(`${looks(r).emoji} ${r.titel} eingeplant`); });
    };
  });
  v.querySelectorAll('[data-rm]').forEach((b) => {
    b.onclick = () => { const [k, j] = b.dataset.rm.split('|'); const pp = plan(); pp[k].splice(+j, 1); savePlan(pp); viewWeek(); };
  });
  v.querySelectorAll('[data-rid]').forEach((a) => {
    a.addEventListener('click', () => { if (a.dataset.scale) state.scale[a.dataset.rid] = +a.dataset.scale; });
  });
  const ws = $('#wshop');
  if (ws) ws.onclick = () => multiShopSheet(planned.map((m) => ({ r: m.r, factor: m.r.portionen && m.portionen ? m.portionen / m.r.portionen : 1 })));
}

function multiShopSheet(entries) {
  const { el, close } = openSheet(`
    <h3>🛒 Einkauf für die Woche</h3>
    <p class="meta">Was du schon zu Hause hast, einfach abwählen. Gleiche Zutaten werden zusammengerechnet.</p>
    ${entries.map((en, ei) => `<div class="section" style="margin-top:14px"><h3>${looks(en.r).emoji} ${esc(en.r.titel)}</h3><div class="sheet-list" style="margin-top:0;${artStyle(en.r)}">
      ${(en.r.zutaten || []).map((z, i) => z.abschnitt != null ? '' : `<label class="pick"><input type="checkbox" data-e="${ei}" data-i="${i}" ${z.menge != null && !/^optional/i.test(z.name) ? 'checked' : ''}><span class="box2"></span><span class="amt">${esc(fmtMenge(z, en.factor))}</span><span>${esc(z.name)}</span></label>`).join('')}
    </div></div>`).join('')}
    <div class="row" style="position:sticky;bottom:0;background:var(--bg);padding:10px 0 0"><button class="btn secondary" data-x>Abbrechen</button><button class="btn tint" id="mAdd">Hinzufügen</button></div>`);
  const btn = $('#mAdd', el);
  const upd = () => { const n = el.querySelectorAll('input:checked').length; btn.textContent = n ? `${n} hinzufügen` : 'Nichts ausgewählt'; btn.disabled = !n; };
  el.addEventListener('change', upd); upd();
  btn.onclick = () => {
    let n = 0;
    entries.forEach((en, ei) => {
      const chosen = [...el.querySelectorAll(`input[data-e="${ei}"]:checked`)].map((c) => {
        const z = en.r.zutaten[+c.dataset.i];
        return { ...metric(z), menge: z.menge != null ? metric(z).menge * en.factor : null, bis: z.bis != null ? metric(z).bis * en.factor : null };
      });
      n += chosen.length;
      if (chosen.length) shop.add(chosen, en.r.titel);
    });
    close();
    toast(`🛒 ${n} Zutaten auf der Einkaufsliste`);
  };
}

/* ----- Was koche ich heute? ----- */
function minutesOf(r) {
  const t = findTimes(r.zeit || '');
  return t.length ? t[0].sec / 60 : null;
}
function spinSheet() {
  let quick = store.get('rezepte.nurSchnell') === '1';
  const { el, close } = openSheet(`
    <h3>🎲 Was koche ich heute?</h3>
    <label class="wake" style="margin-top:12px"><span>Nur schnelle Gerichte (bis 30 Min.)</span><span class="switch"><input type="checkbox" id="quick" ${quick ? 'checked' : ''}><i></i></span></label>
    <div class="spin" id="spinBox"></div>
    <div class="row"><button class="btn secondary" data-x>Schließen</button><button class="btn tint" id="again">🎲 Nochmal</button></div>`);
  const box = $('#spinBox', el);
  let timer = null;
  const pool = () => state.rezepte.filter((r) => !quick || (minutesOf(r) != null && minutesOf(r) <= 30));
  const show = (r, final) => {
    box.style.cssText = artStyle(r);
    box.innerHTML = `<div class="spin-emo ${final ? 'land' : ''}">${looks(r).emoji}</div><div class="spin-title">${esc(r.titel)}</div>
      ${final ? `<div class="meta">${[r.zeit, r.portionen ? r.portionen + ' Portionen' : ''].filter(Boolean).map(esc).join(' · ')}</div>
      <div class="row" style="margin-top:12px"><a class="btn secondary" href="#/r/${encodeURIComponent(r.id)}" data-x>Ansehen</a><button class="btn secondary" id="planToday">📅 Für heute planen</button></div>` : ''}`;
    if (final) $('#planToday', box).onclick = () => { addToPlan(isoDay(new Date()), r); close(); toast(`📅 ${r.titel} ist für heute geplant`); };
  };
  const spin = () => {
    clearTimeout(timer);
    const list = pool();
    if (!list.length) { box.innerHTML = '<div class="meta" style="padding:30px 0">Keine passenden Rezepte. Schalte den Filter aus oder trag bei deinen Rezepten eine Zeit ein.</div>'; return; }
    const winner = list[Math.floor(Math.random() * list.length)];
    if (reduceMotion() || list.length === 1) { show(winner, true); return; }
    let delay = 50, n = 0, last = null;
    const tickSpin = () => {
      let r; do { r = list[Math.floor(Math.random() * list.length)]; } while (list.length > 1 && r === last);
      last = r;
      if (delay > 260) { show(winner, true); try { navigator.vibrate && navigator.vibrate(30); } catch {} return; }
      show(r, false); n++; delay *= 1.13;
      timer = setTimeout(tickSpin, delay);
    };
    tickSpin();
  };
  $('#quick', el).onchange = (e) => { quick = e.target.checked; store.set('rezepte.nurSchnell', quick ? '1' : '0'); spin(); };
  $('#again', el).onclick = spin;
  spin();
}

/* ----- Kühlschrank ----- */
const STAPLE = /^(salz|pfeffer|salz & pfeffer|öl|olivenöl|wasser|kaltes wasser|zucker)$|pulver|kreuzkümmel|oregano|chili|gewürz|^optional|nudelwasser|zum anbraten|zum servieren/i;
function fridgeMatch(r, have) {
  const items = (r.zutaten || []).filter((z) => z.abschnitt == null && !STAPLE.test(shop.cleanName(z.name).toLowerCase()) && !STAPLE.test(z.name));
  const norm = (s) => s.toLowerCase().replace(/(en|n|e|s)$/, '');
  const hits = [], miss = [];
  for (const z of items) {
    const name = shop.cleanName(z.name).toLowerCase();
    const words = name.split(/[\s/&-]+/).map(norm).filter((w) => w.length >= 4);
    const ok = have.some((h) => {
      const hn = norm(h.toLowerCase().replace(/hühnchen|huhn|chicken|hühner/, 'hähnchen').replace(/hackfleisch/, 'hack').replace(/^tomate$/, 'tomaten').replace(/nudeln|pasta/, 'spaghetti'));
      if (hn.length < 3) return false;
      return name.includes(hn) || hn.includes(norm(name)) || words.some((w) => hn.includes(w) || w.includes(hn));
    });
    (ok ? hits : miss).push(shop.cleanName(z.name));
  }
  return { hits, miss, total: items.length, score: items.length ? hits.length / items.length : 0 };
}
function viewFridge() {
  setTop('Kühlschrank', { tab: 'kuehlschrank' });
  const have = store.json(LS.fridge, []);
  const v = $('#view');
  const res = have.length ? state.rezepte.map((r) => ({ r, ...fridgeMatch(r, have) })).filter((x) => x.hits.length)
    .sort((a, b) => b.score - a.score || a.miss.length - b.miss.length) : [];
  v.innerHTML = `
    <p class="meta" style="margin:0 0 10px">Was hast du da? Ich suche passende Rezepte. Salz, Öl und Gewürze setze ich voraus.</p>
    <form class="addline" id="fF"><input id="fI" placeholder="z. B. Hähnchen, Paprika, Reis" autocomplete="off" enterkeyhint="done"><button class="btn tint" aria-label="Hinzufügen">${ICON.plus}</button></form>
    <div class="fridge-in">${have.map((h, i) => `<span class="fchip">${esc(h)}<button data-rmf="${i}" aria-label="${esc(h)} entfernen">×</button></span>`).join('')}
      ${have.length > 1 ? '<button class="cat" id="fClr">Alle löschen</button>' : ''}</div>
    <div id="fRes">${!have.length ? '<div class="empty"><div class="bigemo">🧊</div><p>Gib ein paar Zutaten ein, die du zu Hause hast.</p></div>'
      : !res.length ? '<div class="empty"><div class="bigemo">🤷</div><p>Kein Rezept passt dazu. Probier andere Zutaten oder schick Claude ein neues Rezept.</p></div>'
      : res.map((x, i) => `<a class="match" href="#/r/${encodeURIComponent(x.r.id)}" style="${artStyle(x.r)};animation-delay:${Math.min(i, 8) * 40}ms">
          <div class="art"><span class="emo">${looks(x.r).emoji}</span></div>
          <div><h2>${esc(x.r.titel)}</h2>
            <div class="mbar"><i style="width:${Math.round(x.score * 100)}%"></i></div>
            <div class="miss">${x.miss.length ? `Dir fehlt: ${esc(x.miss.slice(0, 5).join(', '))}${x.miss.length > 5 ? ' …' : ''}` : '✓ Du hast alles da!'}</div></div>
        </a>`).join('')}</div>`;
  $('#fF').onsubmit = (e) => {
    e.preventDefault();
    const vals = $('#fI').value.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
    if (!vals.length) return;
    const h = store.json(LS.fridge, []);
    for (const x of vals) if (!h.some((y) => y.toLowerCase() === x.toLowerCase())) h.push(x);
    store.put(LS.fridge, h); viewFridge(); $('#fI').focus();
  };
  v.querySelectorAll('[data-rmf]').forEach((b) => { b.onclick = () => { const h = store.json(LS.fridge, []); h.splice(+b.dataset.rmf, 1); store.put(LS.fridge, h); viewFridge(); }; });
  const fc = $('#fClr'); if (fc) fc.onclick = () => { store.put(LS.fridge, []); viewFridge(); };
}

/* ---------- Start ---------- */
render();
load();
if (timers.list.length) timers.run();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  load(true);
  if (location.hash.startsWith('#/kochen/')) setWake(true);
  timers.tick();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
