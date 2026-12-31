// KarteiKarte for Windows: the window's screens (ports of Sources/App: ContentView, StudyView, CardDetailView,
// ConjugationView, SettingsView, ListenView). The logic lives in core.js (KK).
'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const info = api.info();
document.title = info.title;

// ───────────── Store ─────────────

const store = new KK.Store({
  load: (n) => api.load(n),
  save: (n, o) => api.save(n, o),
  hasShared: () => !!api.sharedName(),
  readShared: () => api.sharedRead(),
  writeShared: (o, stamp) => api.sharedWrite(o, stamp),
  http: (m, u, o) => api.http(m, u, o),
  downloadXLSX: (u) => api.downloadXLSX(u),
  token: async () => {
    const r = await api.token();
    if (!r.ok) throw new Error(r.error);
    return r.value;
  },
  settings: { get: (k) => api.storeGet(k), set: (k, v) => api.storeSet(k, v) },
  defaults: info.defaults,
});
let auth = api.authStatus();
let updateInfo = api.updateState();
api.on('auth:state', (a) => { auth = a; render(); });
api.on('update:state', (u) => { updateInfo = u; render(); });

const ui = { selection: 'all', expanded: new Set(), search: '', overlays: [], menu: null };

// ───────────── Speech (Windows' installed voices) ─────────────

const Speaker = {
  voices: [], timer: null, onFinish: null, token: 0, speaking: false,
  load() { this.voices = speechSynthesis.getVoices(); },
  best(prefixes) {
    for (const p of prefixes) {
      const vs = this.voices.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(p));
      if (vs.length) return vs.sort((a, b) => score(b) - score(a))[0];
    }
    return null;
    function score(v) { return (/natural|neural|online/i.test(v.name) ? 4 : 0) + (v.localService ? 1 : 0) + (/katja|conrad|hedda|stefan|amala|killian/i.test(v.name) ? 1 : 0); }
  },
  get german() { return this.best(['de-de', 'de']); },
  get english() { return this.best(['en-gb', 'en-us', 'en']); },
  speak(text, german = true) { this.play([{ text, german, pauseAfter: 0 }]); },
  /** Speaks the segments one after another with pauses, then calls `then`. */
  play(segments, then) {
    this.stop();
    const my = ++this.token;
    this.onFinish = then || null;
    this.speaking = segments.length > 0;
    const step = (i) => {
      if (my !== this.token) return;
      if (i >= segments.length) { this.speaking = false; const f = this.onFinish; this.onFinish = null; if (f) f(); return; }
      const s = segments[i];
      const u = new SpeechSynthesisUtterance(KK.speakable(s.text));
      const v = s.german ? this.german : this.english;
      if (v) u.voice = v;
      u.lang = s.german ? 'de-DE' : 'en-GB';
      u.rate = 0.9;
      const next = () => { if (my === this.token) this.timer = setTimeout(() => step(i + 1), s.pauseAfter * 1000); };
      u.onend = next; u.onerror = next;
      speechSynthesis.speak(u);
    };
    step(0);
  },
  stop() { this.token++; this.onFinish = null; this.speaking = false; clearTimeout(this.timer); speechSynthesis.cancel(); },
};
Speaker.load();
speechSynthesis.onvoiceschanged = () => { Speaker.load(); if (topOverlay() && topOverlay().type === 'settings') render(); };

// ───────────── Helpers ─────────────

const genderClass = (item) => { const g = KK.gender(item); return g ? 'g-' + g : ''; };
const kindLabel = (item) => (item.type === KK.TYPE.nounVerb ? 'NOMEN-VERB-VERBINDUNG' : item.type.toUpperCase());
const speakBtn = (text, cls = '') => `<button class="icon speak ${cls}" data-speak="${esc(text)}" title="Read aloud">🔊</button>`;
const deckIcon = (d) => (d.kind === 'all' ? '◫' : d.kind === 'level' ? '🎓' : d.kind === 'chapter' ? '📘' : KK.typeInfo(d.type).icon);
const findDeck = (id) => store.allDecks().find((d) => KK.deckID(d) === id) || null;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function relative(ms) {
  const s = (ms - Date.now()) / 1000, rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const a = Math.abs(s);
  if (a < 60) return rtf.format(Math.round(s), 'second');
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}
const topOverlay = () => ui.overlays[ui.overlays.length - 1] || null;
function openOverlay(o) { ui.menu = null; ui.overlays.push(o); render(); }
function closeOverlay() {
  const o = ui.overlays.pop();
  if (o && o.type === 'study') Speaker.stop();
  if (o && o.type === 'listen') player.close();
  render();
}
function confirmDialog(title, message, action, label) { openOverlay({ type: 'confirm', title, message, action, label }); }

async function doSignIn(thenSync = true) {
  const r = await api.signIn();
  auth = api.authStatus();
  if (!r.ok) { if (r.code !== 'cancelled') ui.authError = r.error; render(); return false; }
  ui.authError = null; render();
  if (thenSync) await store.sync();
  return true;
}

// ───────────── Render ─────────────

store.on(() => render());
let rendering = false;
function render() {
  if (rendering) return;
  rendering = true;
  try {
    const active = document.activeElement;
    const focusId = active && active.id, sel = active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
    const scroll = Array.from(document.querySelectorAll('[data-keep-scroll]')).map((el) => [el.dataset.keepScroll, el.scrollTop]);
    renderSidebar();
    renderMain();
    renderOverlays();
    fitTables();
    for (const [k, top] of scroll) { const el = document.querySelector(`[data-keep-scroll="${k}"]`); if (el) el.scrollTop = top; }
    if (focusId && $(focusId) && document.activeElement !== $(focusId)) {
      const el = $(focusId); el.focus();
      if (sel && 'setSelectionRange' in el) try { el.setSelectionRange(sel[0], sel[1]); } catch (e) { /* not a text field */ }
    }
  } finally { rendering = false; }
}

/** "to review" capsule: blue when reviews are due, green when it's only words not tried yet. */
const reviewTag = (text, due, title = '') => `<span class="badge ${due ? '' : 'fresh'}" title="${esc(title)}">${esc(text)}</span>`;

function renderSidebar() {
  const d = store.decks();
  const row = (deck, opts = {}) => {
    const id = KK.deckID(deck), s = store.stats(deck);
    const chev = opts.chapter ? `<button class="chev ${ui.expanded.has(id) ? 'open' : ''}" data-expand="${esc(id)}" title="${ui.expanded.has(id) ? 'Hide word types' : 'Show nouns, verbs … in this chapter'}">▶</button>`
      : opts.indent ? '<span class="indent"></span>' : '';
    return `<div class="deck-row ${ui.selection === id ? 'selected' : ''}" data-deck="${esc(id)}">${chev}
      <span class="ico">${deckIcon(deck)}</span><span class="name" title="${esc(deck.title)}">${esc(deck.title)}</span>
      ${s.toReview > 0 ? reviewTag(s.toReview.toLocaleString('en'), s.due > 0, `${plural(s.toReview, 'card')} to review`) : s.total > 0 ? '<span class="done" title="Nothing to review">✓</span>' : ''}</div>`;
  };
  let h = '';
  if (store.lastError) {
    const again = auth.configured && (!auth.signedIn || /sign/i.test(store.lastError));
    h += `<div class="side-error">⚠ ${esc(store.lastError)}${again ? '<br><button class="btn" id="signAgain">Sign in with Google again</button>' : ''}</div>`;
  }
  h += '<div class="side-section">Study</div>' + d.overview.concat(d.levels).map((x) => row(x)).join('');
  if (d.chapters.length) {
    h += '<div class="side-section">Chapters</div>' + d.chapters.map((c) => row(c, { chapter: true })
      + (ui.expanded.has(KK.deckID(c)) ? store.subdecks(c.chapter).map((x) => row(x, { indent: true })).join('') : '')).join('');
  }
  if (d.types.length) h += '<div class="side-section">Word types</div>' + d.types.map((x) => row(x)).join('');
  $('decks').innerHTML = h;
  $('decks').dataset.keepScroll = 'decks';
  $('syncBtn').innerHTML = store.syncing ? '<span class="spinner"></span>' : '⟳';
  $('syncBtn').disabled = store.syncing;
  let foot = '';
  if (['available', 'downloading'].includes(updateInfo.state)) {
    foot += `<button class="btn primary update-btn" id="updateBtn" ${updateInfo.state === 'downloading' ? 'disabled' : ''}>${updateInfo.state === 'downloading' ? 'Updating…' : '⬇ Update to KarteiKarte for Windows ' + esc(updateInfo.version)}</button>`;
  }
  if (store.lastSyncMessage) foot += `<div class="msg">${esc(store.lastSyncMessage)}</div>`;
  $('sideFoot').innerHTML = foot;
}

function renderMain() {
  const deck = findDeck(ui.selection);
  const main = $('main');
  main.dataset.keepScroll = 'main';
  if (!deck || (!store.library.items.length && deck.kind === 'all')) {
    if (!store.library.items.length) {
      const signIn = auth.configured && !auth.signedIn;
      main.innerHTML = `<div class="empty"><div class="big-ico">📥</div><h2>No words yet</h2>
        <p>${esc(ui.authError || store.lastError || 'Sync to load the words from your Google Sheet.')}</p>
        ${signIn ? `<button class="btn primary big" id="emptySignIn" ${auth.signingIn ? 'disabled' : ''}>${auth.signingIn ? 'Waiting for Google in your browser…' : 'Sign in with Google'}</button>`
          : `<button class="btn primary big" id="emptySync">Sync now</button>`}
        ${!auth.configured ? '<p class="small faint">Google sign-in isn\'t set up in this build, so only sheets shared as "Anyone with the link" can be loaded.</p>' : ''}</div>`;
    } else {
      main.innerHTML = '<div class="empty"><div class="big-ico">🗂</div><h2>Pick a deck</h2></div>';
    }
    return;
  }
  const s = store.stats(deck);
  const q = ui.search.toLowerCase();
  const items = store.items(deck).filter((i) => !q || i.german.toLowerCase().includes(q) || i.english.toLowerCase().includes(q));
  const verbs = store.verbCount(deck);
  const now = Date.now();
  const words = items.map((it) => {
    const dues = store.settings.directions.map((d) => store.state(KK.cardID(it.id, d))).filter((st) => st.phase !== 'new').map((st) => st.due);
    const when = store.isToReview(it, now) ? reviewTag('to review', dues.some((x) => x <= now))
      : dues.length ? `<span class="when" title="Next review">${KK.FSRS.format((Math.min(...dues) - now) / 1000)}</span>` : '';
    return `<div class="word" data-item="${esc(it.id)}"><div class="txt"><div class="de ${genderClass(it)}">${esc(it.german)}</div>
      <div class="en">${esc(it.meaning ? `= ${it.meaning} · ${it.english}` : it.english)}</div></div>
      ${when}
      ${it.type === KK.TYPE.verb ? `<button class="icon" data-tenses="${esc(it.id)}" title="Tense table">▦</button>` : ''}
      ${speakBtn(it.german)}</div>`;
  }).join('');
  const searchFocused = document.activeElement && document.activeElement.id === 'search';
  main.innerHTML = `<div class="deck">
    <div class="deck-head"><h2>${esc(KK.deckFullTitle(deck))}</h2><button class="icon" id="deckMore" title="More">⋯</button></div>
    <div class="stats">
      <div class="stat"><div class="n" style="color:var(--blue)">${s.due}</div><div class="l">Due again</div></div>
      <div class="stat"><div class="n" style="color:var(--green)">${s.new}</div><div class="l">Not tried yet</div></div>
      <div class="stat"><div class="n muted">${s.learned}</div><div class="l">Learned</div></div>
    </div>
    <div class="actions">
      <button class="btn primary big" id="studyBtn" ${s.total === 0 ? 'disabled' : ''}>▶ Study now</button>
      <button class="btn big" id="listenBtn">🎧 Listen</button>
    </div>
    ${verbs > 0 ? `<div class="drill"><button class="btn big" id="drillBtn">▦ Verb tense drill (${plural(verbs, 'verb')}) ▾</button></div>` : ''}
    <input class="search" id="search" placeholder="Search this deck" value="${esc(ui.search)}">
    <div class="list-title">${plural(items.length, 'word')} · ${s.toReview > 0 ? `${s.toReview} of ${s.total} cards to review` : 'nothing to review'}</div>
    <div class="word-list">${words}</div></div>${renderMenu()}`;
  if (searchFocused) $('search').focus();
}

function renderMenu(where = 'main') {
  if (!ui.menu || ui.menu.where !== where) return '';
  const m = ui.menu;
  return `<div class="menu" id="menu" style="top:${m.y}px;${m.right != null ? `right:${m.right}px` : `left:${m.x}px`};${m.width ? `width:${m.width}px` : ''}">${m.html}</div>`;
}
function showMenu(anchor, html, { alignRight = false, matchWidth = false } = {}) {
  const r = anchor.getBoundingClientRect();
  const sheet = anchor.closest('.sheet');
  const host = sheet ? sheet.querySelector('.sheet-body') : $('main');
  const hr = host.getBoundingClientRect();
  ui.menu = { where: sheet ? 'overlay' : 'main', html, y: r.bottom - hr.top + host.scrollTop + 4, x: r.left - hr.left, right: alignRight ? hr.right - r.right : null, width: matchWidth ? r.width : null };
  render();
}

// ───────────── Overlays ─────────────

function renderOverlays() {
  const host = $('overlays');
  // Keep the same elements for unchanged layers so scroll positions survive.
  host.innerHTML = ui.overlays.map((o, i) => `<div class="overlay" data-layer="${i}" style="${i < ui.overlays.length - 1 ? 'background:transparent' : ''}">${renderOverlay(o, i === ui.overlays.length - 1)}</div>`).join('');
}

function head(title, left, right) {
  return `<div class="sheet-head"><div class="side">${left || ''}</div><div class="title">${esc(title)}</div><div class="side right">${right || ''}</div></div>`;
}

function renderOverlay(o, top) {
  switch (o.type) {
    case 'study': return renderStudy(o);
    case 'detail': return renderDetail(o, top);
    case 'edit': return renderEdit(o);
    case 'tenses': return renderTenses(o);
    case 'settings': return renderSettings(o);
    case 'listen': return renderListen(o);
    case 'listenOptions': return renderListenOptions();
    case 'confirm': return `<div class="sheet narrow"><div class="confirm"><h3>${esc(o.title)}</h3><div class="muted">${esc(o.message)}</div>
      <div class="btns"><button class="btn" data-close>Cancel</button><button class="btn primary" id="confirmGo">${esc(o.label)}</button></div></div></div>`;
    default: return '';
  }
}

// ───────────── Study (StudyView) ─────────────

function startStudy(deck, tense = null) {
  const s = { type: 'study', deck, tense, queue: [], current: null, revealed: false, reviewed: 0, waitingUntil: null,
    seen: new Map(), person: 0, fly: null };   // seen: cards shown this session, by key
  openOverlay(s);
  studyMore(s);
}
const sameCard = (a, b) => a && b && KK.cardKey(a) === KK.cardKey(b);
const tenseRows = (item, tense) => { const t = (store.conjugation(item) || []).find((x) => x.name === tense); return t ? t.rows : null; };

/** Cards of this deck that are still untried or due. */
const leftToReview = (s) => store.stats(s.deck, s.tense).toReview;

/** Start a round: up to "cards per session" that haven't been shown yet. */
function studyMore(s) {
  const size = store.settings.sessionSize;
  s.queue = store.session(s.deck, { tense: s.tense, size, excluding: s.seen });
  // Everything left was already shown in this session, so allow repeats.
  if (!s.queue.length && leftToReview(s) > 0) s.queue = store.session(s.deck, { tense: s.tense, size });
  next(s);
}
function next(s) {
  s.revealed = false; s.fly = null; s.waitingUntil = null;
  clearTimeout(s.waitTimer);
  if (!s.queue.length) {
    // Cards missed earlier come back once their short learning gap is over.
    const now = Date.now(), learning = store.learning(s.seen.values());
    s.queue = learning.filter(([, due]) => due <= now).map(([id]) => id);
    if (!s.queue.length) {
      s.current = null;
      const up = learning.find(([, due]) => due <= now + 20 * 60000);
      s.waitingUntil = up ? up[1] : null;
      if (up) s.waitTimer = setTimeout(() => { if (ui.overlays.includes(s)) next(s); }, up[1] - now + 200);
      render();
      return;
    }
  }
  const id = s.queue.shift();
  s.current = id;
  s.seen.set(KK.cardKey(id), id);
  const item = store.item(id.item);
  if (id.tense && item) s.person = Math.floor(Math.random() * Math.max(1, (tenseRows(item, id.tense) || [1]).length));
  if (store.settings.autoSpeak && !id.tense && id.direction === 'de2en' && item) Speaker.speak(item.german, true);
  render();
}
function reveal(s) {
  if (s.revealed || !s.current) return;
  s.revealed = true;
  render();
  if (!store.settings.autoSpeak) return;
  const item = store.item(s.current.item);
  if (s.current.tense) { const row = (tenseRows(item, s.current.tense) || [])[s.person]; if (row) Speaker.speak(row.form, true); }
  else if (s.current.direction === 'en2de') Speaker.speak(item.german, true);
}
function swipe(s, rating, toRight) {
  if (!s.current || s.fly) return;
  const id = s.current;
  s.fly = toRight ? 'fly-right' : 'fly-left';
  const card = document.querySelector('.card');
  if (card) card.classList.add(s.fly);
  setTimeout(() => rate(s, id, rating), 180);
}
function rate(s, id, r) {
  if (!sameCard(s.current, id)) return;
  Speaker.stop();
  store.answer(id, r);
  s.reviewed++;
  next(s);
}

function renderStudy(s) {
  const title = s.tense ? `${KK.deckFullTitle(s.deck)} · ${s.tense}` : KK.deckFullTitle(s.deck);
  const right = `<button class="btn toggle-btn ${store.settings.autoSpeak ? 'on' : ''}" id="autoSpeak" title="Read the German aloud automatically">${store.settings.autoSpeak ? '🔊' : '🔇'} Read aloud</button>`;
  let body;
  const item = s.current && store.item(s.current.item);
  if (s.current && item) body = studyCard(s, item, s.current);
  else if (s.waitingUntil) {
    body = `<div class="center-box"><div class="big-ico">⌛</div><div style="font-weight:600">Next card in</div>
      <div class="timer" id="timer" data-until="${s.waitingUntil}">${countdown(s.waitingUntil)}</div>
      <div class="muted">Cards you're still learning come back after a short gap.</div>
      ${leftToReview(s) > 0 ? '<button class="btn primary" id="studyMore">Study more now</button>' : ''}
      <button class="btn" data-close>End session</button></div>`;
  } else {
    const left = leftToReview(s);
    const extra = left > 0 ? `<div class="muted">${left} still to review in this deck.</div><button class="btn primary" id="studyMore">Study ${Math.min(left, store.settings.sessionSize)} more</button>`
      : s.reviewed > 0 ? '<button class="btn" id="practiseAgain">Practise again</button>' : '';
    body = `<div class="center-box"><div class="big-ico" style="color:var(--green)">✔</div>
      <h2 style="margin:0">${s.reviewed > 0 ? 'Done for now' : 'Nothing to study here'}</h2>
      ${s.reviewed > 0 ? `<div class="muted">You reviewed ${plural(s.reviewed, 'card')}.</div>` : ''}
      ${extra}<button class="btn" data-close>Close</button></div>`;
  }
  return `<div class="sheet tall">${head(title, '<button class="btn" data-close>Done</button>', right)}<div class="sheet-body">${body}</div></div>`;
}
function countdown(until) {
  const t = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
setInterval(() => { const t = $('timer'); if (t) t.textContent = countdown(+t.dataset.until); }, 500);

const HINT = 'Space shows the answer · → knew it · ← didn\'t';

function studyCard(s, item, id) {
  const top = `<div class="study-top"><span>${esc(id.tense ? `${id.tense} · ${KK.tenseEnglish(id.tense)}` : KK.directionShort(id.direction))}</span><span>${s.queue.length + 1} left</span></div>`;
  const content = id.tense ? tenseContent(s, item, id.tense) : vocabContent(s, item, id);
  return `<div class="study">${top}<div class="card ${s.fly || ''}" id="card">${content}</div>${controls(s, id)}</div>`;
}

/** The example sentence (click to hear it) with its English translation underneath. */
const exampleView = (item) => (item.example ? `<div class="example" data-speak="${esc(item.example)}" title="Click to hear it">${esc(item.example)}</div>`
  + (item.exampleEnglish ? `<div class="example-en">${esc(item.exampleEnglish)}</div>` : '') : '');
/** "Ähnlich" box: other German words for the same thing (click to hear them), with their English below in the same order. */
function similarView(item) {
  const list = KK.parseRelated(item.similar), german = list.map((w) => w.german), english = list.map((w) => w.english).filter((x) => x);
  return list.length ? `<div class="related similar"><div class="related-title">≈ ÄHNLICH</div>`
    + `<div class="related-word" data-speak="${esc(german.join(', '))}" title="Click to hear them">${esc(german.join(' · '))}</div>`
    + (english.length ? `<div class="related-en">${esc(english.join(' · '))}</div>` : '') + '</div>' : '';
}
/** "Gegenteil" box with the word's opposites (click one to hear it); nothing when the word has none. */
function oppositeView(item) {
  const list = KK.parseRelated(item.opposite);
  return list.length ? `<div class="related opposite"><div class="related-title">⇄ GEGENTEIL</div>${list.map((o) => `<div class="related-word" data-speak="${esc(o.german)}" title="Click to hear it">${esc(o.german)}`
    + (o.english ? `<div class="related-en">${esc(o.english)}</div>` : '') + '</div>').join('')}</div>` : '';
}
const germanText = (item) => `<div class="big ${genderClass(item)}">${esc(item.german)} ${speakBtn(item.german)}</div>`;
const meaningText = (item) => (item.meaning ? `<div class="meaning">= ${esc(item.meaning)} ${speakBtn(item.meaning)}</div>` : '');
function details(item) {
  return (item.forms ? `<div class="forms">${esc(item.forms)}</div>` : '')
    + exampleView(item)
    + similarView(item)
    + oppositeView(item)
    + (item.notes ? `<div class="notes">${esc(item.notes)}</div>` : '')
    + `<div class="chapters">${esc(item.chapters.join(' · '))}</div>`;
}

function vocabContent(s, item, id) {
  const promptGerman = id.direction === 'de2en';
  let h = `<div class="kind">${kindLabel(item)}</div>`;
  h += promptGerman ? germanText(item) : `<div class="big">${esc(item.english)}</div>`;
  if (s.revealed) {
    h += '<hr>';
    h += promptGerman ? meaningText(item) + `<div class="mid">${esc(item.english)}</div>` : germanText(item) + meaningText(item);
    h += details(item);
  }
  if (item.type === KK.TYPE.verb && (promptGerman || s.revealed)) h += `<button class="btn" data-tenses="${esc(item.id)}" title="Tense table (T)">▦ Tenses</button>`;
  if (!s.revealed) h += `<div class="hint">${HINT}</div>`;
  return h;
}

function tenseContent(s, item, tense) {
  const rows = tenseRows(item, tense) || [];
  const row = rows[s.person];
  const parts = store.verbParts(item);
  let h = `<div class="big">${esc(parts ? KK.fullInfinitive(parts) : item.german)}</div><div class="muted" style="font-size:18px">${esc(item.english)}</div>
    <div class="pill"><span>${esc(tense)}</span><span>·</span><span class="who">${esc(row ? row.pronoun : '')}</span></div>`;
  if (s.revealed && row) {
    const answer = tense === 'Imperativ' ? row.form : `${row.pronoun.split('/')[0]} ${row.form}`;
    h += `<div class="big" style="font-size:28px;cursor:pointer" data-speak="${esc(row.form)}">${esc(answer)}</div>`;
    if (row.english) h += `<div class="muted" style="font-size:18px">${esc(row.english)}</div>`;
    const t = (store.conjugation(item) || []).find((x) => x.name === tense);
    if (t) h += `<div class="table-box">${tenseTable(t, row.pronoun)}</div>`;
    h += `<button class="btn" data-tenses="${esc(item.id)}" data-tense="${esc(tense)}" data-highlight="${esc(row.pronoun)}">▦ All tenses</button>`;
  } else h += `<div class="hint">${HINT}</div>`;
  return h;
}

function controls(s, id) {
  if (store.settings.fourButtons && s.revealed) {
    const p = store.fsrs.previewIntervals(store.state(id));
    return `<div class="controls">${KK.RATINGS.map((r) => `<button class="rate r${r}" data-rate="${r}" title="${r}">${KK.RATING_LABEL[r]}<small>${p[r]}</small></button>`).join('')}</div>`;
  }
  return `<div class="controls"><button class="btn tint-red" data-answer="again" title="←">✕ Didn't know</button>
    ${s.revealed ? '' : '<button class="btn show" id="showBtn" title="Space">Show</button>'}
    <button class="btn tint-green" data-answer="good" title="→">✓ Knew it</button></div>`;
}

// ───────────── Tense table (ConjugationView) ─────────────

function tenseTable(t, highlight) {
  return `<div class="table-title">${esc(t.name)} · ${esc(t.english)}</div><table class="table">${t.rows.map((r) =>
    `<tr class="${r.pronoun === highlight ? 'hl' : ''}"><td>${esc(r.pronoun)}</td><td class="de">${esc(r.form)}</td><td class="en">${esc(r.english)}</td></tr>`).join('')}</table>`;
}
/** English beside the German where every row fits on one line, otherwise underneath it. */
function fitTables() {
  for (const t of document.querySelectorAll('#overlays .table')) if (t.scrollWidth > t.parentNode.clientWidth) t.classList.add('stacked');
}
function renderTenses(o) {
  const item = store.item(o.itemID);
  const p = item && store.verbParts(item);
  let body;
  if (p) {
    const ts = store.conjugation(item);
    const t = ts.find((x) => x.name === o.selected) || ts[0];
    const meta = [`Hilfsverb: ${p.auxiliary}`, p.particle ? `trennbar (${p.particle}-)` : null].filter(Boolean).join(' · ');
    body = `<div style="font-size:22px;font-weight:600">${esc(KK.fullInfinitive(p))} ${speakBtn(KK.fullInfinitive(p))}</div>
      <div class="muted">${esc(item.english)}</div><div class="small muted" style="margin:2px 0 12px">${esc(meta)}</div>
      <div class="chips" id="chips">${ts.map((x) => `<button class="chip ${x.name === t.name ? 'sel' : ''}" data-chip="${esc(x.name)}">${esc(x.name)}<small>${esc(x.english)}</small></button>`).join('')}</div>
      <div style="margin-top:12px" class="selectable">${tenseTable(t, o.highlight)}</div>
      <div class="tiny faint" style="margin-top:14px">${p.fromWiktionary ? 'Principal parts from Wiktionary and your sheet; other forms by rule.'
        : 'Built from your sheet\'s forms by rule. Exact forms load from Wiktionary after the next sync.'}</div>`;
  } else {
    body = `<div class="muted">No verb forms found for \u201C${esc(item ? item.german : '')}\u201D. Check its Plural / Forms column in the sheet (e.g. \u201Cspricht · sprach · hat gesprochen\u201D).</div>`;
  }
  return `<div class="sheet narrow">${head('Tenses', '', '<button class="btn" data-close>Done</button>')}<div class="sheet-body">${body}</div></div>`;
}

// ───────────── Card detail + edit (CardDetailView) ─────────────

function renderDetail(o, top) {
  const item = store.item(o.itemID);
  if (!item) return `<div class="sheet narrow">${head('Card', '<button class="btn" data-close>Done</button>', '')}<div class="sheet-body"><div class="empty">Word not found</div></div></div>`;
  const now = Date.now();
  const status = KK.DIRECTIONS.map((d) => {
    const st = store.state(KK.cardID(item.id, d));
    const txt = st.phase === 'new' ? 'New' : st.due <= now ? 'Due now' : `Next review in ${KK.FSRS.format((st.due - now) / 1000)}`;
    return `<div class="status-row"><b>${KK.directionShort(d)}</b><span>${txt}</span>${st.phase === 'new' ? '' : `<span class="muted">${plural(st.reps, 'review')}</span>`}</div>`;
  }).join('');
  const body = `<div class="face-title" style="color:var(--blue)">FRONT</div>
    <div class="card-face"><div class="kind tiny faint" style="letter-spacing:.15em;font-weight:700">${kindLabel(item)}</div>
      <div style="font-size:26px;font-weight:600" class="${genderClass(item)}">${esc(item.german)} ${speakBtn(item.german)}</div>
      ${item.type === KK.TYPE.verb ? `<button class="btn" data-tenses="${esc(item.id)}">▦ Tenses</button>` : ''}</div>
    <div class="face-title" style="color:var(--green)">BACK</div>
    <div class="card-face">${item.meaning ? `<div style="font-size:19px;font-weight:500">= ${esc(item.meaning)}</div>` : ''}
      <div style="font-size:21px">${esc(item.english)}</div>
      ${item.forms ? `<div class="muted">${esc(item.forms)}</div>` : ''}
      ${exampleView(item)}
      ${similarView(item)}
      ${oppositeView(item)}
      ${item.notes ? `<div class="small muted">${esc(item.notes)}</div>` : ''}</div>
    ${status}<div class="tiny faint" style="padding:4px">${esc(item.chapters.join(' · '))}</div>
    ${top ? renderMenu('overlay') : ''}`;
  return `<div class="sheet narrow">${head('Card', '<button class="btn" data-close>Done</button>', '<button class="icon" id="detailMore" title="More">⋯</button>')}<div class="sheet-body">${body}</div></div>`;
}

function openEdit(item, detail) {
  openOverlay({ type: 'edit', item, detail, saving: false, error: null,
    f: { german: item.german, meaning: item.meaning || '', english: item.english, type: item.type, forms: item.forms, example: item.example, exampleEnglish: item.exampleEnglish || '', similar: item.similar || '', opposite: item.opposite || '', notes: item.notes } });
}
function renderEdit(o) {
  const f = o.f;
  const field = (key, label) => `<div class="form-row col"><span class="lbl">${esc(label)}</span>
    <textarea class="text" rows="1" id="ed-${key}" data-field="${key}">${esc(f[key])}</textarea></div>`;
  const ok = f.german.trim() && f.english.trim();
  const body = `<div class="form-section"><h3>Front</h3><div class="form-box">${field('german', 'German')}
      <div class="form-row"><span class="lbl">Type</span><select class="text" id="ed-type">${KK.WORD_TYPES.map((t) => `<option ${t.raw === f.type ? 'selected' : ''}>${t.raw}</option>`).join('')}</select></div></div></div>
    <div class="form-section"><h3>Back</h3><div class="form-box">${field('meaning', 'Bedeutung (German meaning, optional)')}${field('english', 'English')}
      ${field('forms', f.type === KK.TYPE.verb ? 'Forms: er-form · Präteritum · Perfekt' : 'Plural / forms')}${field('example', 'Example sentence')}${field('exampleEnglish', 'Example in English')}${field('similar', 'Similar words (e.g. anfangen = to begin; starten = to start)')}${field('opposite', 'Opposite (e.g. fleißig = hard-working)')}${field('notes', 'Notes')}</div></div>
    ${o.item.source ? `<div class="form-foot">Saved to the \u201C${esc(o.item.source.tab)}\u201D tab of your Google Sheet.</div>` : ''}
    ${auth.signedIn && !auth.canEdit ? '<div class="form-foot warn">Your Google sign-in only allows reading. Sign in again in Settings and allow editing.</div>' : ''}
    ${o.error ? `<div class="form-foot error">${esc(o.error)}</div>` : ''}`;
  const save = o.saving ? '<span class="spinner"></span>' : `<button class="btn primary" id="editSave" ${ok ? '' : 'disabled'}>Save</button>`;
  return `<div class="sheet narrow">${head('Edit card', '<button class="btn" data-close>Cancel</button>', save)}<div class="sheet-body">${body}</div></div>`;
}
async function saveEdit(o) {
  const f = o.f, t = (x) => x.trim();
  const neu = Object.assign({}, o.item, { german: t(f.german), english: t(f.english), type: f.type, meaning: t(f.meaning) || null,
    forms: t(f.forms), example: t(f.example), exampleEnglish: t(f.exampleEnglish) || null, similar: t(f.similar) || null, opposite: t(f.opposite) || null, notes: t(f.notes) });
  o.saving = true; o.error = null; render();
  try {
    const newID = await store.update(o.item, neu);
    if (o.detail) o.detail.itemID = newID;
    ui.overlays = ui.overlays.filter((x) => x !== o);
  } catch (e) { o.error = e.message; }
  o.saving = false; render();
}

// ───────────── Settings (SettingsView) ─────────────

function renderSettings(o) {
  const st = store.settings;
  const sw = (id, on) => `<input type="checkbox" class="switch" id="${id}" ${on ? 'checked' : ''}>`;
  const stepper = (id, label) => `<div class="form-row"><span class="lbl">${label}</span><div class="stepper"><button data-step="${id}" data-d="-1">−</button><button data-step="${id}" data-d="1">+</button></div></div>`;
  let account;
  if (!auth.configured) account = '<div class="form-row muted small">Google sign-in isn\'t set up in this build yet: add the Desktop OAuth client to Windows/Personal.json and rebuild.</div>';
  else if (auth.signedIn) {
    account = `<div class="form-row"><span class="lbl">Signed in</span><span class="muted">${esc(auth.email || 'Google account')}</span></div>
      ${auth.canEdit ? '' : '<div class="form-row col"><span class="warn small">This sign-in only lets KarteiKarte read your sheets. To edit cards, sign in again and allow editing.</span><button class="btn" id="reSignIn" style="align-self:flex-start">Sign in again to allow editing</button></div>'}
      <div class="form-row"><button class="btn danger" id="signOut">Sign out</button></div>`;
  } else if (auth.signingIn) {
    account = '<div class="form-row"><span class="spinner"></span><span class="lbl">Finish signing in in your web browser…</span><button class="btn" id="cancelSignIn">Cancel</button></div>';
  } else account = '<div class="form-row"><button class="btn primary" id="signIn">Sign in with Google</button></div>';
  if (ui.authError) account += `<div class="form-row error small">${esc(ui.authError)}</div>`;

  const de = Speaker.german;
  const folder = api.sharedName();
  const upd = updateInfo;
  const updText = { checking: 'Checking…', upToDate: 'You have the newest version.', available: `KarteiKarte for Windows ${upd.version} is available.`,
    downloading: 'Downloading and installing…', failed: upd.message }[upd.state] || '';
  const updBtn = upd.state === 'available' ? `<button class="btn primary" id="updGo">Update to ${esc(upd.version)}</button>`
    : ['checking', 'downloading'].includes(upd.state) ? '<span class="spinner"></span>' : '<button class="btn" id="updCheck">Check for updates</button>';

  const body = `
  <div class="form-section"><h3>Google account</h3><div class="form-box">${account}</div>
    <div class="form-foot">KarteiKarte reads your Google Sheets and writes only when you save a card you edited. Your sheets stay private.</div></div>
  <div class="form-section"><h3>Vocabulary source</h3><div class="form-box">
    <div class="form-row col"><span class="lbl">Google Sheets link</span><textarea class="text" rows="2" id="sheetLink" spellcheck="false">${esc(st.sheetLink)}</textarea></div>
    <div class="form-row"><button class="btn" id="setSync" ${store.syncing ? 'disabled' : ''}>Sync now</button>${store.syncing ? '<span class="spinner"></span>' : ''}
      <span class="lbl"></span>${store.library.syncedAt ? `<span class="small muted">Last sync ${relative(store.library.syncedAt)}</span>` : ''}</div>
    ${store.lastError ? `<div class="form-row error small">${esc(store.lastError)}</div>` : ''}
    <div class="form-row"><button class="btn" id="importXLSX">Import an .xlsx file instead…</button>${o.importError ? `<span class="error small">${esc(o.importError)}</span>` : ''}</div></div>
    <div class="form-foot">Every tab whose first column is headed German becomes a deck; tabs starting with _ are skipped. Add a tab and sync to get a new deck.</div></div>
  <div class="form-section"><h3>Words looked up in WortBar</h3><div class="form-box">
    <div class="form-row col"><span class="lbl">WortBar's spreadsheet link</span><textarea class="text" rows="2" id="lookupLink" spellcheck="false">${esc(st.lookupSheetLink)}</textarea></div></div>
    <div class="form-foot">The spreadsheet WortBar saves your lookups to. Its \u201Cwords i had to look up\u201D tab becomes a deck, so new lookups show up at the next sync. Leave empty to turn this off.</div></div>
  <div class="form-section"><h3>Study</h3><div class="form-box">
    ${stepper('sessionSize', `Cards per study session: <b>${st.sessionSize}</b>`)}
    <div class="form-row small muted">Study now picks this many cards: due reviews first, then a random mix of words you haven't tried.</div>
    <div class="form-row col"><span>Target recall: <b>${Math.round(st.retention * 100)}%</b></span>
      <input type="range" id="retention" min="0.8" max="0.97" step="0.01" value="${st.retention}">
      <span class="small muted">Higher means more frequent reviews. 90% is the recommended FSRS default.</span></div>
    <div class="form-row"><span class="lbl">Read words aloud automatically</span>${sw('autoSpeakSw', st.autoSpeak)}</div>
    <div class="form-row"><span class="lbl">Show Again / Hard / Good / Easy buttons</span>${sw('fourSw', st.fourButtons)}</div>
    <div class="form-row"><span class="lbl">German → English cards</span>${sw('dirDE', st.directions.includes('de2en'))}</div>
    <div class="form-row"><span class="lbl">English → German cards</span>${sw('dirEN', st.directions.includes('en2de'))}</div>
    <div class="form-row"><span class="lbl">German voice</span><span class="small ${de ? 'muted' : 'warn'}">${de ? esc(de.name) : 'None installed'}</span></div></div>
    ${de ? '' : '<div class="form-foot warn">To hear German, add a voice: Windows Settings → Time &amp; language → Speech → Manage voices → Add voices → Deutsch (Deutschland). Then restart KarteiKarte.</div>'}</div>
  <div class="form-section"><h3>Sync progress with your Mac and iPhone</h3><div class="form-box">
    ${folder ? `<div class="form-row"><span class="lbl">Folder</span><span class="small muted" title="${esc(folder)}">${esc(folder.split(/[\\/]/).pop())}</span></div>
      ${store.progressSyncedAt ? `<div class="form-row"><span class="lbl">Last synced</span><span class="small muted">${relative(store.progressSyncedAt)}</span></div>` : ''}
      <div class="form-row"><button class="btn" id="syncProgress">Sync progress now</button><button class="btn danger" id="stopFolder">Stop syncing progress</button></div>`
      : '<div class="form-row"><button class="btn" id="chooseFolder">Choose a folder…</button></div>'}
    ${store.progressSyncError ? `<div class="form-row small error">${esc(store.progressSyncError)}</div>${folder ? '<div class="form-row"><button class="btn" id="chooseFolder">Choose the folder again…</button></div>' : ''}` : ''}</div>
    <div class="form-foot">Pick the same iCloud Drive folder you chose on the Mac and iPhone (with iCloud for Windows, for example iCloud Drive › KarteiKarte). Review progress is merged card by card a few seconds after you study, and whenever you open or close the app.</div></div>
  <div class="form-section"><h3>About</h3><div class="form-box">
    <div class="form-row"><span class="lbl">Version</span><span class="muted">${esc(info.title)}</span></div>
    <div class="form-row"><span class="lbl small ${upd.state === 'failed' ? 'error' : 'muted'}">${esc(updText)}</span>${updBtn}</div>
    <div class="form-row"><button class="link" id="ghLink">KarteiKarte on GitHub</button></div></div></div>`;
  return `<div class="sheet narrow tall">${head('Settings', '', '<button class="btn" data-close>Done</button>')}<div class="sheet-body" data-keep-scroll="settings">${body}</div></div>`;
}

// ───────────── Listen (ListenView + ListenPlayer; the logic is KK.ListenPlayer) ─────────────

let listenUtterance = null;   // kept alive so Chromium still reports its end
const player = new KK.ListenPlayer({
  speak: (text, german, rate) => new Promise((res) => {
    const u = new SpeechSynthesisUtterance(text);
    const v = german ? Speaker.german : Speaker.english;
    if (v) u.voice = v;
    u.lang = german ? 'de-DE' : 'en-GB';
    u.rate = rate;
    u.onend = () => res(); u.onerror = () => res();
    listenUtterance = u;
    speechSynthesis.speak(u);
  }),
  stopSpeech: () => { listenUtterance = null; speechSynthesis.cancel(); },
  sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
  prefs: { get: (k) => api.storeGet(k), set: (k, v) => api.storeSet(k, v) },
  random: Math.random,
}, listenChanged);

// A silent track runs while playing, so Windows treats KarteiKarte as playing media: the media keys,
// headphone buttons and the volume flyout's controls then reach the Media Session handlers below.
const silence = (() => {
  const rate = 8000, n = rate * 2, b = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) b.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, n * 2, true);
  const a = new Audio(URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' })));
  a.loop = true;
  return a;
})();
if ('mediaSession' in navigator) {
  const on = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, () => { if (player.deck) fn(); }); } catch (e) { /* not supported */ } };
  on('play', () => player.play());
  on('pause', () => player.pause());
  on('nexttrack', () => player.skip());
  on('previoustrack', () => player.back());
}
let lastNowPlaying = '', listenFrame = 0;
function listenChanged(p) {
  // Show words keeps the display on; Audio only keeps playing when the screen turns off.
  api.keepAwake(p.deck ? (p.keepScreenOn ? 'display' : p.playing ? 'app' : null) : null);
  if (p.playing && p.deck) silence.play().catch(() => {}); else silence.pause();
  if ('mediaSession' in navigator) {
    const np = p.nowPlaying();
    const key = JSON.stringify(np);
    if (key !== lastNowPlaying) {
      lastNowPlaying = key;
      navigator.mediaSession.metadata = np ? new MediaMetadata({ title: np.title, artist: np.artist, album: np.album }) : null;
    }
    navigator.mediaSession.playbackState = !np ? 'none' : np.playing ? 'playing' : 'paused';
  }
  // Many changes come at once while a word plays; draw once per frame, and not while a slider is held.
  if (!listenFrame) listenFrame = requestAnimationFrame(() => { listenFrame = 0; if (!ui.dragging) render(); });
}

function startListen(deck) { Speaker.stop(); openOverlay({ type: 'listen', deck }); player.open(deck, store); }

function renderListen(o) {
  const p = player, item = p.current, first = p.mode === 'deEn', big = p.keepScreenOn;
  const line = (text, german, hidden) => `<div class="lw ${big ? 'big' : ''} ${p.speakingGerman === german ? 'speaking' : ''}" style="${hidden ? 'opacity:0' : ''}">${esc(text)}</div>`;
  const word = item ? `<div class="now">
      ${line(first ? item.german : item.english, first, false)}
      ${line(first ? item.english : item.german, !first, !(p.answerShown || (!p.playing && !p.keepScreenOn)))}
      ${p.keepScreenOn && p.answerShown && item.meaning ? `<div class="lmeaning">= ${esc(item.meaning)}</div>` : ''}
      <div class="tiny faint">${p.index + 1} of ${p.items.length}</div></div>`
    : '<div class="now"><div class="muted">No words in this deck</div></div>';
  const body = `<div class="listen">
    <div class="seg"><button class="${big ? '' : 'on'}" data-screen="0">Audio only</button><button class="${big ? 'on' : ''}" data-screen="1">Show words</button></div>
    ${word}
    ${p.lastRated ? `<div class="small muted">${esc(p.lastRated)}</div>` : ''}
    ${Speaker.german ? '' : '<div class="warn small">No German voice is installed, so German is read with another voice. Add one in Windows Settings → Time &amp; language → Speech.</div>'}
    <div class="transport"><button class="icon" id="lBack" title="Hear again (media key: previous)">⏮</button>
      <button class="play" id="lPlay" title="${p.playing ? 'Pause' : 'Play'} (Space)">${p.playing ? '⏸' : '▶'}</button>
      <button class="icon" id="lSkip" title="Skip (media key: next)">⏭</button></div>
    <div class="lrate"><button class="btn lno" id="lAgain" title="←">✕ Don't know</button><button class="btn lyes" id="lGood" title="→">✓ Know it</button></div>
    <div class="row" title="Speed"><span>🐢</span><input type="range" id="lSpeed" min="0.6" max="1.4" step="0.05" value="${p.speed}"><span>🐇</span><span class="lspeed">${p.speed.toFixed(2)}×</span></div></div>`;
  return `<div class="sheet narrow tall">${head(o.deck.title, '<button class="btn" data-close>Done</button>', '<button class="btn" id="lOptions" title="Options">⚙ Options</button>')}<div class="sheet-body">${body}</div></div>`;
}

function renderListenOptions() {
  const p = player;
  const pause = (label, key, max) => `<div class="form-row col"><div class="row"><span class="lbl" style="flex:1;font-size:inherit;color:inherit">${label}</span><span class="muted lgap">${p[key].toFixed(1)} s</span></div>
    <input type="range" data-pause="${key}" min="0.4" max="${max}" step="0.1" value="${p[key]}" aria-label="${label}"></div>`;
  const sel = (id, list, value) => `<select class="text" id="${id}">${list.map((x) => `<option value="${x.id}" ${x.id === value ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`;
  const body = `<div class="form-box">
      <div class="form-row"><span class="lbl">Direction</span>${sel('loMode', KK.LISTEN_MODES, p.mode)}</div>
      <div class="form-row"><span class="lbl">Order</span>${sel('loOrder', KK.LISTEN_ORDERS, p.orderBy)}</div>
      ${p.mode === 'deEn' ? pause('Between the two German readings', 'repeatGap', 4) + pause('After the English, before the next word', p.pauseKey, 8) : pause('Time to say the German', p.pauseKey, 8)}</div>
    <div class="form-foot">${p.mode === 'deEn' ? 'German twice, then the English.' : 'English, then a pause for you to say the German, then the German.'}</div>
    <div class="form-box"><div class="form-row"><span class="lbl">Skipping means</span>${sel('loSkip', KK.LISTEN_SKIPS, p.skipMeans)}</div></div>
    <div class="form-foot">Applies to the skip button here and to the media keys on your keyboard and headphones. It updates when the word is due next. Words that simply play through are not rated.</div>`;
  return `<div class="sheet narrow">${head('Listening options', '', '<button class="btn" data-close>Done</button>')}<div class="sheet-body">${body}</div></div>`;
}

// ───────────── Events ─────────────

document.addEventListener('click', async (e) => {
  const t = e.target.closest('button, [data-deck], [data-item], [data-speak], .menu .mi');
  const inMenu = e.target.closest('#menu');
  if (ui.menu && !inMenu && !(t && ['deckMore', 'detailMore', 'drillBtn'].includes(t.id))) { ui.menu = null; render(); if (!t) return; }
  if (!t) return;
  const o = topOverlay();
  if (t.dataset.speak !== undefined) { e.stopPropagation(); Speaker.speak(t.dataset.speak, true); return; }
  if (t.dataset.expand) { e.stopPropagation(); ui.expanded.has(t.dataset.expand) ? ui.expanded.delete(t.dataset.expand) : ui.expanded.add(t.dataset.expand); render(); return; }
  if (t.dataset.deck) { ui.selection = t.dataset.deck; ui.search = ''; $('main').scrollTop = 0; render(); return; }
  if (t.dataset.tenses) {
    e.stopPropagation();
    openOverlay({ type: 'tenses', itemID: t.dataset.tenses, selected: t.dataset.tense || (o && o.type === 'study' && o.current && o.current.tense) || 'Präsens', highlight: t.dataset.highlight || null });
    return;
  }
  if (t.dataset.item) { openOverlay({ type: 'detail', itemID: t.dataset.item }); return; }
  if (t.dataset.close !== undefined) { closeOverlay(); return; }
  if (t.dataset.chip) { o.selected = t.dataset.chip; render(); return; }
  if (t.dataset.menu) { const fn = menuActions[t.dataset.menu]; ui.menu = null; render(); if (fn) fn(t.dataset.arg); return; }
  if (t.dataset.rate) { rate(o, o.current, +t.dataset.rate); return; }
  if (t.dataset.answer) { swipe(o, t.dataset.answer === 'good' ? 3 : 1, t.dataset.answer === 'good'); return; }
  if (t.dataset.screen) { player.setOption('keepScreenOn', t.dataset.screen === '1'); return; }
  if (t.dataset.step) {
    const k = t.dataset.step, d = +t.dataset.d;
    const [lo, hi] = [5, 500];
    store.set(k, Math.min(hi, Math.max(lo, store.settings[k] + d * 5)));
    return;
  }
  const deck = findDeck(ui.selection);
  switch (t.id) {
    case 'syncBtn': case 'emptySync': case 'setSync': store.sync(); break;
    case 'settingsBtn': openOverlay({ type: 'settings' }); break;
    case 'signAgain': api.signOut(); doSignIn(); break;
    case 'emptySignIn': case 'signIn': doSignIn(); break;
    case 'reSignIn': api.signOut(); doSignIn(); break;
    case 'signOut': api.signOut(); break;
    case 'cancelSignIn': api.cancelSignIn(); break;
    case 'updateBtn': case 'updGo': api.installUpdate(); break;
    case 'updCheck': api.checkForUpdate(); break;
    case 'ghLink': api.open(`https://github.com/${info.repo}`); break;
    case 'studyBtn': startStudy(deck); break;
    case 'listenBtn': startListen(deck); break;
    case 'drillBtn':
      if (ui.menu) { ui.menu = null; render(); break; }
      showMenu(t, '<div class="mh">Drill one tense of this deck\'s verbs</div>' + KK.TENSES.map((x) => `<button class="mi" data-menu="drill" data-arg="${esc(x.name)}">${esc(x.name)} · ${esc(x.english)}</button>`).join(''), { matchWidth: true });
      break;
    case 'deckMore':
      if (ui.menu) { ui.menu = null; render(); break; }
      showMenu(t, '<button class="mi danger" data-menu="resetDeck">Reset progress for this deck</button>', { alignRight: true });
      break;
    case 'detailMore': {
      if (ui.menu) { ui.menu = null; render(); break; }
      const item = store.item(o.itemID);
      showMenu(t, `<button class="mi" data-menu="edit">✎ Edit…</button>${item && item.source ? '<button class="mi" data-menu="openSheet">▦ Open in Google Sheets</button>' : ''}
        <hr><button class="mi danger" data-menu="resetItem">↺ Reset progress for this word</button>`, { alignRight: true });
      break;
    }
    case 'confirmGo': { const fn = o.action; ui.overlays.pop(); fn(); render(); break; }
    case 'showBtn': reveal(o); break;
    case 'studyMore': studyMore(o); break;
    case 'practiseAgain': o.seen = new Map(); studyMore(o); break;
    case 'autoSpeak': store.set('autoSpeak', !store.settings.autoSpeak); break;
    case 'editSave': saveEdit(o); break;
    case 'importXLSX': {
      const r = await api.importXLSX();
      if (!r) break;
      if (r.error) o.importError = r.error; else { o.importError = null; store.importSheets(r.sheets); }
      render(); break;
    }
    case 'chooseFolder': if (await api.sharedChoose()) store.folderChanged(); break;
    case 'syncProgress': store.syncProgress(); break;
    case 'stopFolder': api.sharedClear(); store.folderChanged(); break;
    case 'lPlay': player.toggle(); break;
    case 'lBack': player.back(); break;
    case 'lSkip': player.skip(); break;
    case 'lAgain': player.rate(1); break;
    case 'lGood': player.rate(3); break;
    case 'lOptions': openOverlay({ type: 'listenOptions' }); break;
    default: break;
  }
});

// Clicking the study card shows the answer.
document.addEventListener('click', (e) => {
  const o = topOverlay();
  if (o && o.type === 'study' && e.target.closest('#card') && !e.target.closest('button, [data-speak]')) reveal(o);
});
// Clicking the dimmed background closes sheets that have nothing to lose.
document.addEventListener('mousedown', (e) => {
  if (e.target.classList && e.target.classList.contains('overlay')) {
    const o = topOverlay();
    if (o && ['tenses', 'detail', 'confirm', 'settings', 'listenOptions'].includes(o.type)) closeOverlay();
  }
});

const menuActions = {
  drill: (tense) => startStudy(findDeck(ui.selection), tense),
  resetDeck: () => {
    const d = findDeck(ui.selection);
    confirmDialog(`Reset all review progress for ${KK.deckFullTitle(d)}?`, "Every card in this deck goes back to new. This can't be undone.", () => store.resetDeck(d), 'Reset progress');
  },
  edit: () => { const o = topOverlay(); openEdit(store.item(o.itemID), o); },
  openSheet: () => { const it = store.item(topOverlay().itemID); if (it && it.source) api.open(KK.sheetURL(it.source.spreadsheet)); },
  resetItem: () => { const it = store.item(topOverlay().itemID); confirmDialog('Reset review progress for this word?', 'Both of its cards go back to new.', () => store.resetItem(it), 'Reset'); },
};

document.addEventListener('pointerdown', (e) => { if (e.target.matches && e.target.matches('input[type=range]')) ui.dragging = true; });
document.addEventListener('pointerup', () => { if (ui.dragging) { ui.dragging = false; render(); } });
document.addEventListener('input', (e) => {
  const t = e.target, o = topOverlay();
  if (t.id === 'search') {
    ui.search = t.value;
    render();
  } else if (t.dataset.field && o && o.type === 'edit') {
    o.f[t.dataset.field] = t.value;
    const b = $('editSave'); if (b) b.disabled = !(o.f.german.trim() && o.f.english.trim());
  } else if (t.id === 'retention') { store.settings.retention = +t.value; api.storeSet('retention', +t.value); t.previousElementSibling.innerHTML = `Target recall: <b>${Math.round(+t.value * 100)}%</b>`; }
  else if (t.id === 'lSpeed') { player.speed = +t.value; t.parentNode.querySelector('.lspeed').textContent = player.speed.toFixed(2) + '×'; }
  else if (t.dataset.pause) { player[t.dataset.pause] = +t.value; t.parentNode.querySelector('.lgap').textContent = (+t.value).toFixed(1) + ' s'; }
});
document.addEventListener('change', (e) => {
  const t = e.target, o = topOverlay();
  if (t.dataset.pause) { player.setOption(t.dataset.pause, +t.value); return; }
  switch (t.id) {
    case 'sheetLink': store.set('sheetLink', t.value.trim()); break;
    case 'lookupLink': store.set('lookupSheetLink', t.value.trim()); break;
    case 'retention': store.set('retention', +t.value); break;
    case 'autoSpeakSw': store.set('autoSpeak', t.checked); break;
    case 'fourSw': store.set('fourButtons', t.checked); break;
    case 'dirDE': case 'dirEN': {
      const d = t.id === 'dirDE' ? 'de2en' : 'en2de';
      let dirs = store.settings.directions.filter((x) => x !== d);
      if (t.checked) dirs.push(d); else if (!dirs.length) dirs = [d];   // keep at least one direction
      store.set('directions', KK.DIRECTIONS.filter((x) => dirs.includes(x)));
      break;
    }
    case 'ed-type': o.f.type = t.value; render(); break;
    case 'lSpeed': player.setOption('speed', +t.value); break;
    case 'loMode': player.setOption('mode', t.value); break;
    case 'loOrder': player.setOption('orderBy', t.value); break;
    case 'loSkip': player.setOption('skipMeans', t.value); break;
    default: break;
  }
});

document.addEventListener('keydown', (e) => {
  const o = topOverlay();
  const typing = e.target.matches && e.target.matches('input[type=text], input:not([type]), textarea, select');
  if (e.key === 'Escape') {
    if (ui.menu) { ui.menu = null; render(); return; }
    if (o) { e.preventDefault(); closeOverlay(); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') { e.preventDefault(); store.sync(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); if (!o || o.type !== 'settings') openOverlay({ type: 'settings' }); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (o && o.type === 'study' && o.current) {
    const item = store.item(o.current.item);
    if (e.key === ' ') { e.preventDefault(); reveal(o); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); store.settings.fourButtons && o.revealed ? rate(o, o.current, 3) : swipe(o, 3, true); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); store.settings.fourButtons && o.revealed ? rate(o, o.current, 1) : swipe(o, 1, false); }
    else if (['1', '2', '3', '4'].includes(e.key) && store.settings.fourButtons && o.revealed) { e.preventDefault(); rate(o, o.current, +e.key); }
    else if (e.key.toLowerCase() === 't' && item && item.type === KK.TYPE.verb && !o.current.tense && (o.current.direction === 'de2en' || o.revealed)) {
      openOverlay({ type: 'tenses', itemID: item.id, selected: 'Präsens', highlight: null });
    }
  } else if (o && o.type === 'listen' && !(e.target.matches && e.target.matches('input[type=range]'))) {
    if (e.key === ' ') { e.preventDefault(); player.toggle(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); player.rate(1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); player.rate(3); }
  }
});

// ───────────── Start-up: pull the sheet when the app opens or comes back, at most every 10 minutes ─────────────

function autoSync() {
  store.syncProgress();
  if (store.library.syncedAt && Date.now() - store.library.syncedAt < 600000) return;
  store.sync();
}
api.on('app:leaving', async () => { await store.syncProgress(); api.readyToLeave(); });
api.on('app:focus', () => { auth = api.authStatus(); if (!info.snapshot) autoSync(); });
render();
setInterval(() => { if (!topOverlay() || topOverlay().type !== 'study') renderSidebar(); }, 60000);   // due counts change with time

api.on('snapshot:run', async (view) => {
  const deck = store.allDecks().find((d) => d.kind === 'chapter') || store.allDecks()[0];
  if (deck) ui.selection = KK.deckID(deck);
  const verb = store.library.items.find((i) => i.type === KK.TYPE.verb && store.verbParts(i));
  if (view === 'study' && deck) { startStudy(deck); const o = topOverlay(); if (view === 'study' && o.current) reveal(o); }
  else if (view === 'drill' && deck) startStudy(store.allDecks()[0], 'Präteritum');
  else if (view === 'drillAnswer') { startStudy({ kind: 'all', title: 'All words' }, 'Perfekt'); topOverlay().revealed = true; }
  else if (view === 'detail' && verb) openOverlay({ type: 'detail', itemID: verb.id });
  else if (view === 'tenses' && verb) openOverlay({ type: 'tenses', itemID: verb.id, selected: 'Perfekt' });
  else if (view === 'tensesLong') {   // a reflexive verb with a preposition: the widest table
    const v = store.library.items.find((i) => { const p = store.verbParts(i); return p && p.reflexive && p.preposition; }) || verb;
    openOverlay({ type: 'tenses', itemID: v.id, selected: 'Futur II', highlight: 'du' });
  } else if (view === 'done' && deck) { startStudy(deck); const o = topOverlay(); o.current = null; o.queue = []; o.reviewed = 20; }
  else if (view === 'settings') { openOverlay({ type: 'settings' }); await store.syncProgress(); }
  else if (view === 'leave' && deck) store.answer(store.session(deck, { size: 1 })[0], 3);
  else if (view === 'listen' && deck) { player.setOption('keepScreenOn', false); startListen(deck); }
  else if (view === 'listenWords' && deck) {   // Show words, part-way through a word (nothing is spoken)
    player.setOption('keepScreenOn', true); startListen(deck);
    const i = player.items.findIndex((x) => x.meaning); if (i > 0) player.index = i;
    player.answerShown = true; player.speakingGerman = player.mode !== 'deEn';
    player.lastRated = `${player.items[0].german}: marked as known`;
  } else if (view === 'listenOptions' && deck) { startListen(deck); openOverlay({ type: 'listenOptions' }); }
  else if (view.startsWith('related')) {   // a word with similar words, or else opposites: card details, answer side, edit form
    const it = store.library.items.find((i) => i.similar && i.opposite) || store.library.items.find((i) => i.similar || i.opposite);
    if (it && view === 'relatedStudy') {
      startStudy({ kind: 'all', title: 'All words' });
      const o = topOverlay(); o.current = KK.cardID(it.id, 'de2en'); o.revealed = true;
    } else if (it) { openOverlay({ type: 'detail', itemID: it.id }); if (view === 'relatedEdit') openEdit(it, topOverlay()); }
  }
  else if (view === 'edit' && verb) { openOverlay({ type: 'detail', itemID: verb.id }); openEdit(verb, topOverlay()); }
  render();
  const scrollTo = document.querySelector('#syncProgress'); if (scrollTo) scrollTo.scrollIntoView({ block: 'center' });
  setTimeout(() => api.snapshotReady(), 300);
});
if (!info.snapshot) autoSync();
