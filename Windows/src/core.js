// KarteiKarte for Windows: the app's logic, ported line by line from the Mac app's Swift code
// (Sources/Core: Models, FSRS, SheetImporter, SheetsAPI, Verbs, Store). No Electron or DOM here, so the node tests
// load the same file the app runs. Dates are kept as milliseconds; progress.json uses the Mac's format
// (ISO 8601 dates without fractions), so a shared folder can merge progress between the Mac, iPhone and Windows.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KK = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ───────────── Small helpers (Swift string behaviour) ─────────────

  const WS = /^[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+|[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+$/g;
  /** trimmingCharacters(in: .whitespaces): spaces and tabs, not line breaks. */
  const trimWS = (s) => String(s).replace(WS, '');
  /** trimmingCharacters(in: .whitespacesAndNewlines) */
  const trim = (s) => String(s).trim();
  const chars = (s) => Array.from(s);
  const capitalizedFirst = (s) => { const c = chars(s); return c.length ? c[0].toUpperCase() + c.slice(1).join('') : ''; };
  /** split(separator:) without empty pieces */
  const splitNE = (s, sep) => s.split(sep).filter((x) => x.length > 0);
  const DISTANT_PAST = Date.parse('0001-01-01T00:00:00Z');

  /** Swift's JSONEncoder .iso8601: whole seconds, Z. */
  function isoDate(ms) {
    const d = new Date(Math.floor(ms / 1000) * 1000);
    let s = d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    if (s.startsWith('+') || s.startsWith('-0')) s = s.replace(/^[+-]0*(\d{4})/, '$1');
    return s;
  }
  function parseDate(v) {
    if (v == null) return null;
    if (typeof v === 'number') return v;
    const t = Date.parse(v);
    return isNaN(t) ? null : t;
  }

  // ───────────── Models.swift ─────────────

  const WORD_TYPES = [
    { raw: 'Noun', plural: 'Nouns', icon: '▣' },
    { raw: 'Verb', plural: 'Verbs', icon: '➜' },
    { raw: 'Adjective', plural: 'Adjectives', icon: '◐' },
    { raw: 'Adverb', plural: 'Adverbs', icon: '◔' },
    { raw: 'Phrase', plural: 'Phrases', icon: '❝' },
    { raw: 'Nomen-Verb', plural: 'Nomen-Verb-Verbindungen', icon: '⛓' },
    { raw: 'Other', plural: 'Other words', icon: '…' },
  ];
  const TYPE = { noun: 'Noun', verb: 'Verb', adjective: 'Adjective', adverb: 'Adverb', phrase: 'Phrase', nounVerb: 'Nomen-Verb', other: 'Other' };
  const typeInfo = (raw) => WORD_TYPES.find((t) => t.raw === raw) || WORD_TYPES[6];

  function wordType(sheetValue) {
    const v = trimWS(sheetValue || '').toLowerCase();
    if (v.startsWith('nomen-verb') || v.startsWith('nomen verb') || v === 'nvv' || v.startsWith('noun-verb')) return TYPE.nounVerb;
    const m = WORD_TYPES.find((t) => t.raw.toLowerCase() === v || t.plural.toLowerCase() === v);
    if (m) return m.raw;
    return v.startsWith('adj') ? TYPE.adjective : v.startsWith('adv') ? TYPE.adverb : v.startsWith('n') ? TYPE.noun
      : v.startsWith('v') ? TYPE.verb : v.startsWith('p') || v.startsWith('exp') ? TYPE.phrase : TYPE.other;
  }

  function gender(item) {
    if (item.type !== TYPE.noun) return null;
    const g = item.german.toLowerCase();
    if (g.startsWith('der/die ')) return 'mixed';
    if (g.startsWith('der ')) return 'masculine';
    if (g.startsWith('das ')) return 'neuter';
    if (g.startsWith('die ')) return item.forms.toLowerCase().includes('plural only') ? 'plural' : 'feminine';
    return null;
  }

  const itemKey = (german) => german.toLowerCase().split(/\s+/).filter(Boolean).join(' ');

  const DIRECTIONS = ['de2en', 'en2de'];
  const directionShort = (d) => (d === 'de2en' ? 'DE → EN' : 'EN → DE');
  const directionLabel = (d) => (d === 'de2en' ? 'German → English' : 'English → German');

  /** CardID.key: "<item>|de2en" or "<item>|tense:Präteritum" */
  const cardKey = (c) => (c.tense ? `${c.item}|tense:${c.tense}` : `${c.item}|${c.direction}`);
  const cardID = (item, direction, tense = null) => ({ item, direction, tense });

  function levelOf(chapter) {
    const t = trimWS(chapter).toUpperCase();
    for (const l of ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']) if (t.startsWith(l)) return l;
    return null;
  }
  function levels(lib) {
    const seen = [];
    for (const c of lib.chapters) { const l = levelOf(c); if (l && !seen.includes(l)) seen.push(l); }
    return seen;
  }

  /** Decks: { kind: 'all'|'chapter'|'level'|'type'|'chapterType', chapter?, level?, type?, title } */
  function deckID(d) {
    switch (d.kind) {
      case 'all': return 'all';
      case 'chapter': return `chapter:${d.chapter}`;
      case 'level': return `level:${d.level}`;
      case 'type': return `type:${d.type}`;
      default: return `chapter:${d.chapter}|type:${d.type}`;
    }
  }
  function deckContains(d, item) {
    switch (d.kind) {
      case 'all': return true;
      case 'chapter': return item.chapters.includes(d.chapter);
      case 'level': return item.chapters.some((c) => levelOf(c) === d.level);
      case 'type': return item.type === d.type;
      default: return item.type === d.type && item.chapters.includes(d.chapter);
    }
  }
  const deckFullTitle = (d) => (d.kind === 'chapterType' ? `${d.chapter} · ${d.title}` : d.title);

  // ───────────── FSRS.swift ─────────────

  const RATINGS = [1, 2, 3, 4];
  const RATING_LABEL = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };
  const DEFAULT_W = [
    0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666,
    0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
  ];
  /** Swift's .rounded(): half away from zero. */
  const round = (x) => (x < 0 ? -Math.round(-x) : Math.round(x));

  function newCard() {
    return { phase: 'new', stability: 0, difficulty: 0, due: DISTANT_PAST, lastReview: null, step: 0, reps: 0, lapses: 0, introduced: null };
  }

  class FSRS {
    constructor({ desiredRetention = 0.9, maximumInterval = 36500, learningSteps = [60, 600], relearningSteps = [600],
      enableFuzz = true, w = DEFAULT_W, random = Math.random } = {}) {
      Object.assign(this, { desiredRetention, maximumInterval, learningSteps, relearningSteps, enableFuzz, w, random });
    }
    get decay() { return -this.w[20]; }
    get factor() { return Math.pow(0.9, 1 / this.decay) - 1; }
    retrievability(days, s) { return s > 0 ? Math.pow(1 + this.factor * Math.max(days, 0) / s, this.decay) : 0; }
    intervalDays(s) {
      const raw = s / this.factor * (Math.pow(this.desiredRetention, 1 / this.decay) - 1);
      return Math.min(Math.max(round(raw), 1), this.maximumInterval);
    }
    initStability(g) { return Math.max(this.w[g - 1], 0.1); }
    initDifficulty(g) { return this.clampD(this.w[4] - Math.exp(this.w[5] * (g - 1)) + 1); }
    clampD(d) { return Math.min(Math.max(d, 1), 10); }
    nextDifficulty(d, g) {
      const w = this.w, delta = -w[6] * (g - 3);
      const damped = d + delta * (10 - d) / 9;
      return this.clampD(w[7] * this.initDifficulty(4) + (1 - w[7]) * damped);
    }
    recallStability(d, s, r, g) {
      const w = this.w, hard = g === 2 ? w[15] : 1, easy = g === 4 ? w[16] : 1;
      return s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp((1 - r) * w[10]) - 1) * hard * easy);
    }
    forgetStability(d, s, r) {
      const w = this.w;
      const f = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]);
      return Math.min(f, s / Math.exp(w[17] * w[18]));
    }
    shortTermStability(s, g) {
      const w = this.w;
      let inc = Math.exp(w[17] * (g - 3 + w[18])) * Math.pow(s, -w[19]);
      if (g >= 3) inc = Math.max(inc, 1);
      return s * inc;
    }

    /** The new state after answering `card` with rating g (1–4) at `now` (ms). */
    schedule(card, g, now = Date.now()) {
      const c = Object.assign(newCard(), card);
      const elapsedDays = c.lastReview != null ? (now - c.lastReview) / 86400000 : 0;
      c.reps += 1;
      if (c.phase === 'new') {
        c.introduced = now;
        c.stability = this.initStability(g);
        c.difficulty = this.initDifficulty(g);
        c.lastReview = now;
        this.stepLearning(c, g, this.learningSteps, now, true);
      } else if (c.phase === 'learning' || c.phase === 'relearning') {
        c.stability = this.shortTermStability(c.stability, g);
        c.difficulty = this.nextDifficulty(c.difficulty, g);
        c.lastReview = now;
        this.stepLearning(c, g, c.phase === 'learning' ? this.learningSteps : this.relearningSteps, now, false);
      } else {
        const r = this.retrievability(elapsedDays, c.stability);
        const oldS = c.stability, oldD = c.difficulty;
        c.difficulty = this.nextDifficulty(oldD, g);
        c.lastReview = now;
        if (g === 1) {
          c.lapses += 1;
          c.stability = this.forgetStability(oldD, oldS, r);
          if (this.relearningSteps.length) {
            c.phase = 'relearning'; c.step = 0; c.due = now + this.relearningSteps[0] * 1000;
          } else {
            c.due = now + this.intervalDays(c.stability) * 86400000;
          }
        } else {
          const st = (x) => (elapsedDays < 1 ? this.shortTermStability(oldS, x) : this.recallStability(oldD, oldS, r, x));
          c.stability = st(g);
          let hardI = this.intervalDays(st(2)), goodI = this.intervalDays(st(3)), easyI = this.intervalDays(st(4));
          hardI = Math.min(hardI, goodI);
          goodI = Math.max(goodI, hardI + 1);
          easyI = Math.max(easyI, goodI + 1);
          const days = { 2: hardI, 3: goodI, 4: easyI }[g];
          c.due = now + this.fuzz(days) * 86400000;
        }
      }
      return c;
    }

    stepLearning(c, g, steps, now, fromNew) {
      if (fromNew) { c.phase = 'learning'; c.step = 0; }
      const graduate = () => { c.phase = 'review'; c.step = 0; c.due = now + this.fuzz(this.intervalDays(c.stability)) * 86400000; };
      if (!steps.length) { graduate(); return; }
      if (g === 1) { c.step = 0; c.due = now + steps[0] * 1000; }
      else if (g === 2) {
        const cur = steps[Math.min(c.step, steps.length - 1)];
        const next = c.step + 1 < steps.length ? steps[c.step + 1] : cur * 1.5;
        c.due = now + (c.step === 0 ? (cur + next) / 2 : cur) * 1000;
      } else if (g === 3) {
        if (fromNew) {
          if (steps.length > 1) { c.step = 1; c.due = now + steps[1] * 1000; } else graduate();
        } else if (c.step + 1 < steps.length) { c.step += 1; c.due = now + steps[c.step] * 1000; }
        else graduate();
      } else graduate();
    }

    fuzz(days) {
      if (!this.enableFuzz || days < 2.5) return days;
      const delta = days < 7 ? 0.15 * days : days < 20 ? 0.1 * days : 0.05 * days;
      const lo = Math.max(2, round(days - delta)), hi = Math.min(this.maximumInterval, round(days + delta));
      const top = Math.max(lo, hi);
      return lo + Math.floor(this.random() * (top - lo + 1));
    }

    previewIntervals(card, now = Date.now()) {
      const s = new FSRS(Object.assign({}, this, { enableFuzz: false }));
      const out = {};
      for (const g of RATINGS) out[g] = FSRS.format((s.schedule(card, g, now).due - now) / 1000);
      return out;
    }

    static format(seconds) {
      const m = seconds / 60;
      if (m < 60) return `${Math.max(1, round(m))}m`;
      const h = m / 60;
      if (h < 24) return `${round(h)}h`;
      const d = h / 24;
      if (d < 30) return `${round(d)}d`;
      if (d < 365) return `${(d / 30).toFixed(1)}mo`;
      return `${(d / 365).toFixed(1)}y`;
    }
  }

  // ───────────── progress.json (Store.swift ProgressFile) ─────────────

  function cardFromJSON(o) {
    const c = newCard();
    if (!o || typeof o !== 'object') return c;
    for (const k of ['phase', 'stability', 'difficulty', 'step', 'reps', 'lapses']) if (o[k] != null) c[k] = o[k];
    c.due = parseDate(o.due) ?? DISTANT_PAST;
    c.lastReview = parseDate(o.lastReview);
    c.introduced = parseDate(o.introduced);
    return c;
  }
  function cardToJSON(c) {
    const o = { phase: c.phase, stability: c.stability, difficulty: c.difficulty, due: isoDate(c.due), step: c.step, reps: c.reps, lapses: c.lapses };
    if (c.lastReview != null) o.lastReview = isoDate(c.lastReview);
    if (c.introduced != null) o.introduced = isoDate(c.introduced);
    return o;
  }
  function progressFromJSON(o) {
    const p = { cards: {}, updatedAt: Date.now() };
    if (!o || typeof o !== 'object') return p;
    for (const [k, v] of Object.entries(o.cards || {})) p.cards[k] = cardFromJSON(v);
    p.updatedAt = parseDate(o.updatedAt) ?? p.updatedAt;
    return p;
  }
  function progressToJSON(p) {
    const cards = {};
    for (const [k, v] of Object.entries(p.cards)) cards[k] = cardToJSON(v);
    return { cards, updatedAt: isoDate(p.updatedAt) };
  }
  /** Card by card, the most recently reviewed version wins (ProgressFile.merge). */
  function mergeProgress(mine, other) {
    for (const [k, theirs] of Object.entries(other.cards)) {
      const m = mine.cards[k];
      if (!m) { mine.cards[k] = theirs; continue; }
      if ((theirs.lastReview ?? DISTANT_PAST) > (m.lastReview ?? DISTANT_PAST)) mine.cards[k] = theirs;
    }
    mine.updatedAt = Math.max(mine.updatedAt, other.updatedAt);
    return mine;
  }
  /** Does `mine` hold reviews that `other` hasn't seen? Files store whole seconds, so compare those. */
  function hasNews(mine, other) {
    const second = (c) => Math.floor((c.lastReview ?? DISTANT_PAST) / 1000);
    return Object.entries(mine.cards).some(([k, c]) => !other.cards[k] || second(c) > second(other.cards[k]));
  }
  /** A progress file from another device, or null if it isn't a complete one (the Mac decodes it as strictly). */
  function strictProgress(o) {
    const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    const isDate = (x) => typeof x === 'string' && parseDate(x) != null;
    const okCard = (c) => isObj(c) && ['new', 'learning', 'review', 'relearning'].includes(c.phase) && isDate(c.due)
      && ['stability', 'difficulty', 'step', 'reps', 'lapses'].every((k) => typeof c[k] === 'number')
      && ['lastReview', 'introduced'].every((k) => c[k] == null || isDate(c[k]));
    return isObj(o) && isObj(o.cards) && isDate(o.updatedAt) && Object.values(o.cards).every(okCard) ? progressFromJSON(o) : null;
  }

  // ───────────── SheetImporter.swift ─────────────

  const IGNORED_TABS = new Set(['start here', 'new chapter template']);

  function spreadsheetID(input) {
    const s = trim(input || '');
    const m = s.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
    if (m) return m[1];
    return /^[A-Za-z0-9_-]{25,}$/.test(s) ? s : null;
  }
  const sheetURL = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`;
  const exportURL = (id) => `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`;

  function standardKey(t) {
    // Before "example" and "english"/"translation", which it also matches.
    if ((t.includes('example') || t.includes('beispiel')) && (t.includes('english') || t.includes('translation'))) return 'exampleEnglish';
    if (t.startsWith('opposite') || t.includes('gegenteil')) return 'opposite';
    if (['similar', 'synonym', 'alternative'].some((x) => t.startsWith(x))) return 'similar';
    if (t.startsWith('german') || t === 'deutsch') return 'german';
    if (t.startsWith('english') || t.startsWith('translation')) return 'english';
    if (t.startsWith('type') || t.includes('word type')) return 'type';
    if (t.startsWith('plural') || t.includes('forms')) return 'forms';
    if (t.startsWith('example') || t.startsWith('beispiel')) return 'example';
    if (t.startsWith('note')) return 'notes';
    if (t.startsWith('bedeutung') || t.startsWith('meaning') || t.startsWith('definition')) return 'meaning';
    return null;
  }

  /** The tab layout from its header row: { kind: 'standard'|'wortbar', columns } or null. */
  function layout(header) {
    const h = header.map((x) => trim(x).toLowerCase());
    if (h.includes('search') && h.includes('translation') && h.includes('from')) {
      const m = {};
      h.forEach((t, i) => {
        const key = { search: 'search', from: 'from', translation: 'translation', german: 'german', article: 'article',
          'word type': 'type', type: 'type', grammar: 'grammar' }[t] || standardKey(t);
        if (key && m[key] == null) m[key] = i;
      });
      return { kind: 'wortbar', columns: m };
    }
    if (h[0] === 'german') {
      const m = {};
      h.forEach((t, i) => { const k = standardKey(t); if (k && m[k] == null) m[k] = i; });
      return { kind: 'standard', columns: m };
    }
    return null;
  }

  /** RelatedWord.parse, for opposites and similar words: "neu = new; jung = young" → [{ german, english }]; the English is '' when the sheet has only the German. */
  function parseRelated(cell) {
    return splitNE(cell || '', ';').map((part) => {
      const s = part.replace(/^=+/, ''), i = s.indexOf('=');   // Swift's split drops empty pieces
      return i < 0 ? { german: trimWS(s), english: '' } : { german: trimWS(s.slice(0, i)), english: trimWS(s.slice(i + 1)) };
    }).filter((o) => o.german);
  }

  function makeItem(fields) {
    return Object.assign({ id: itemKey(fields.german), forms: '', example: '', notes: '', meaning: null, exampleEnglish: null, opposite: null, similar: null, source: null, chapters: [] }, fields);
  }

  function itemFromRow(lay, row) {
    const cols = lay.columns;
    const v = (k) => { const i = cols[k]; return i == null || i >= row.length ? '' : trim(row[i] ?? ''); };
    if (lay.kind === 'standard') {
      const de = v('german'), en = v('english');
      if (!de || !en) return null;
      return makeItem({ german: de, english: en, type: wordType(v('type')), forms: v('forms'), example: v('example'),
        notes: v('notes'), meaning: v('meaning') || null, exampleEnglish: v('exampleEnglish') || null, opposite: v('opposite') || null, similar: v('similar') || null });
    }
    const from = v('from').toLowerCase();
    const fromGerman = from.startsWith('german') || from === 'de';
    const search = v('search'), translation = v('translation');
    let de = v('german') || (fromGerman ? search : translation);
    const en = v('english') || (fromGerman ? translation : search);
    if (!de || !en) return null;
    const rawType = v('type').toLowerCase(), grammar = v('grammar');
    const words = splitNE(de, ' ').length;
    const hasArticle = ['der ', 'die ', 'das '].some((a) => de.toLowerCase().startsWith(a));
    let type = rawType.includes(',') || rawType.includes('sentence') || rawType.includes('phrase') ? TYPE.phrase : wordType(rawType);
    if (words > (hasArticle ? 2 : 1) && type !== TYPE.verb) type = TYPE.phrase;
    let forms = v('forms');
    if (type === TYPE.noun) {
      const article = v('article').toLowerCase();
      if (!hasArticle && ['der', 'die', 'das'].includes(article)) de = article + ' ' + capitalizedFirst(de);
      const m = !forms && grammar.match(/\(pl\. ([^)]+)\)/);
      if (m) forms = m[0].split('(pl. ').join('').split(')').join('');
    }
    if (type === TYPE.verb && !forms) forms = verbFormsFromWortBar(grammar, de);
    return makeItem({ german: de, english: en, type, forms, example: v('example'), notes: v('notes') || grammar,
      meaning: v('meaning') || null, exampleEnglish: v('exampleEnglish') || null, opposite: v('opposite') || null, similar: v('similar') || null });
  }

  /** WortBar writes "laufen: lief, ist gelaufen"; the sheet wants "er-form · Präteritum · Perfekt". */
  function verbFormsFromWortBar(grammar, infinitive) {
    if (!/^([^:;–]+): ([^,;–]+), ([^;–]+)$/.test(grammar)) return '';
    const i = grammar.indexOf(':');
    const lemma = trimWS(grammar.slice(0, i));
    const rest = splitNE(grammar.slice(i + 1), ',').map(trimWS);
    if (rest.length !== 2 || lemma.toLowerCase() !== infinitive.toLowerCase()) return '';
    // Separable verbs: "zusammenhalten: hielt zusammen, …" -> "haltet zusammen", not "zusammenhaltet".
    const past = splitNE(rest[0], ' ');
    const particle = past.length > 1 && lemma.toLowerCase().startsWith(past[past.length - 1].toLowerCase()) ? past[past.length - 1] : null;
    let stem = particle ? dropFirstChars(lemma, chars(particle).length) : lemma;
    if (stem.endsWith('eln') || stem.endsWith('ern')) stem = stem.slice(0, -1);
    else if (stem.endsWith('en')) stem = stem.slice(0, -2);
    else if (stem.endsWith('n')) stem = stem.slice(0, -1);
    const er = stem.endsWith('t') || stem.endsWith('d') ? stem + 'et' : stem + 't';
    return `${er}${particle ? ' ' + particle : ''} · ${rest[0]} · ${rest[1]}`;
  }

  const isLookupTabName = (name) => { const n = name.toLowerCase(); return n.includes('look up') || n.includes('looked up') || n.includes('lookup'); };

  /** sheets: [{ name, hidden, rows }]; extra: [{ sheet, spreadsheetID }] from other spreadsheets (WortBar's lookups). */
  function libraryFrom(sheets, ssID = null, extra = [], now = Date.now()) {
    const lib = { items: [], chapters: [], syncedAt: now };
    const order = [], byKey = new Map();
    const all = sheets.map((s) => [s, ssID]).concat(extra.map((e) => [e.sheet, e.spreadsheetID]));
    for (const [sheet, sid] of all) {
      if (sheet.hidden) continue;
      const name = trimWS(sheet.name);
      if (name.startsWith('_') || IGNORED_TABS.has(name.toLowerCase())) continue;
      const header = sheet.rows[0];
      const lay = header && layout(header);
      if (!lay) continue;
      let count = 0;
      for (const row of sheet.rows.slice(1)) {
        const item = itemFromRow(lay, row || []);
        if (!item) continue;
        const e = byKey.get(item.id);
        if (e) {
          if (!e.chapters.includes(name)) e.chapters.push(name);
          if (!e.example) { e.example = item.example; e.exampleEnglish = item.exampleEnglish; }
          else if (e.exampleEnglish == null && e.example === item.example) e.exampleEnglish = item.exampleEnglish;
          if (!e.forms) e.forms = item.forms;
          if (e.meaning == null) e.meaning = item.meaning;
          if (e.opposite == null) e.opposite = item.opposite;
          if (e.similar == null) e.similar = item.similar;
        } else {
          item.chapters = [name];
          item.source = sid ? { spreadsheet: sid, tab: name } : null;
          byKey.set(item.id, item);
          order.push(item.id);
        }
        count++;
      }
      if (count > 0) lib.chapters.push(name);
    }
    lib.items = order.map((k) => byKey.get(k));
    return lib;
  }

  /** library.json in the Mac's format (VocabItem Codable: nil fields left out). */
  function libraryToJSON(lib) {
    return {
      items: lib.items.map((it) => {
        const o = { id: it.id, german: it.german, english: it.english, type: it.type, forms: it.forms, example: it.example, notes: it.notes };
        if (it.meaning != null) o.meaning = it.meaning;
        if (it.exampleEnglish != null) o.exampleEnglish = it.exampleEnglish;
        if (it.opposite != null) o.opposite = it.opposite;
        if (it.similar != null) o.similar = it.similar;
        if (it.source) o.source = { spreadsheet: it.source.spreadsheet, tab: it.source.tab };
        o.chapters = it.chapters;
        return o;
      }),
      chapters: lib.chapters,
      ...(lib.syncedAt != null ? { syncedAt: isoDate(lib.syncedAt) } : {}),
    };
  }
  function libraryFromJSON(o) {
    if (!o || !Array.isArray(o.items)) return { items: [], chapters: [], syncedAt: null };
    return {
      items: o.items.map((it) => makeItem({ id: it.id, german: it.german || '', english: it.english || '', type: wordType(it.type || ''),
        forms: it.forms || '', example: it.example || '', notes: it.notes || '', meaning: it.meaning ?? null, exampleEnglish: it.exampleEnglish ?? null, opposite: it.opposite ?? null, similar: it.similar ?? null,
        source: it.source || null, chapters: it.chapters || [] })),
      chapters: o.chapters || [],
      syncedAt: parseDate(o.syncedAt),
    };
  }

  // ───────────── SheetsAPI.swift ─────────────

  const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets/';
  const quoted = (tab) => "'" + tab.split("'").join("''") + "'";
  function column(i) {
    let n = i + 1, s = '';
    while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  /** addingPercentEncoding(withAllowedCharacters: .alphanumerics) */
  const pathEscaped = (s) => Array.from(new TextEncoder().encode(s)).map((b) =>
    (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) ? String.fromCharCode(b) : '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('');

  function fetchURL(id, tabs) {
    const q = [['includeGridData', 'true'], ['fields', 'sheets(properties(title,hidden),data(startRow,startColumn,rowData(values(formattedValue))))']]
      .concat((tabs || []).map((t) => ['ranges', quoted(t)]));
    return SHEETS + id + '?' + q.map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  }
  const tabsURL = (id) => SHEETS + id + '?fields=' + encodeURIComponent('sheets(properties(title,hidden))');
  const valuesURL = (id, tab) => SHEETS + id + '/values/' + pathEscaped(quoted(tab));
  const writeURL = (id) => SHEETS + id + '/values:batchUpdate';
  const writeBody = (cells) => JSON.stringify({ valueInputOption: 'RAW', data: cells.map((c) => ({ range: c.range, values: [[c.value]] })) });

  function parseSheets(json) {
    const root = typeof json === 'string' ? JSON.parse(json) : json;
    return (root.sheets || []).map((s) => {
      let rows = [];
      const g = s.data && s.data[0];
      if (g) {
        rows = Array.from({ length: g.startRow || 0 }, () => []);
        const pad = Array(g.startColumn || 0).fill('');
        for (const r of g.rowData || []) rows.push(pad.concat((r.values || []).map((c) => (c && c.formattedValue) ?? '')));
      }
      return { name: s.properties.title, hidden: !!s.properties.hidden, rows };
    });
  }

  class APIError extends Error {
    constructor(status, body, writing = false) {
      super('');
      this.status = status; this.body = body || ''; this.writing = writing;
      this.message = this.describe();
    }
    get needsEditPermission() {
      if (this.status !== 403) return false;
      const m = this.body.toLowerCase();
      return m.includes('insufficient') || m.includes('scope');
    }
    describe() {
      if (this.writing && this.needsEditPermission) {
        return 'Your Google sign-in only allows reading. Sign out and sign in again in Settings, and allow KarteiKarte to edit your spreadsheets.';
      }
      let msg = null;
      try { msg = JSON.parse(this.body).error.message || null; } catch (e) { msg = null; }
      const has = (x) => msg && msg.toLowerCase().includes(x);
      switch (this.status) {
        case 401: return 'Your Google sign-in has expired. Sign in again in Settings.';
        case 403:
          if (has('has not been used') || has('disabled')) return "The Google Sheets API isn't turned on for your Google Cloud project. Enable it, then sync again.";
          if (has('insufficient') || has('scope')) return "Google didn't give the app access to your spreadsheets. Sign out, sign in again, and tick the box that allows access to your Google Sheets.";
          if (has('permission')) return `Your Google account can't open this sheet. Sign in with the account that owns it. (Google: ${msg})`;
          return 'Google refused access (403)' + (msg ? ': ' + msg : '.');
        case 404: return "Google can't find that spreadsheet. Check the link in Settings.";
        case 0: return "Couldn't reach Google. Check your internet connection." + (this.body ? ` (${this.body})` : '');
        default: return `Google Sheets error ${this.status}` + (msg ? ': ' + msg : '.');
      }
    }
  }

  // ───────────── Verbs.swift ─────────────

  const TENSES = [
    ['Präsens', 'present'], ['Präteritum', 'simple past'], ['Perfekt', 'present perfect'], ['Plusquamperfekt', 'past perfect'],
    ['Futur I', 'future'], ['Futur II', 'future perfect'], ['Konjunktiv I', 'reported speech'], ['Konjunktiv II', 'subjunctive / would'],
    ['würde + Infinitiv', 'conditional'], ['Konjunktiv II Perfekt', 'would have'], ['Imperativ', 'commands'],
  ].map(([name, english]) => ({ name, english }));
  const tenseEnglish = (name) => (TENSES.find((t) => t.name === name) || {}).english || '';

  const PRONOUNS = ['ich', 'du', 'er/sie/es', 'wir', 'ihr', 'sie/Sie'];
  const REFLEXIVE = ['mich', 'dich', 'sich', 'uns', 'euch', 'sich'];
  const REFLEXIVE_DATIVE = ['mir', 'dir', 'sich', 'uns', 'euch', 'sich'];
  /** Verbs whose "sich" is dative: ich merke mir etwas. */
  const DATIVE_REFLEXIVES = new Set(['abgewöhnen', 'aneignen', 'angewöhnen', 'anhören', 'anschauen', 'ansehen', 'ausdenken', 'aussuchen',
    'besorgen', 'einbilden', 'einprägen', 'erhoffen', 'ersparen', 'gönnen', 'leisten', 'merken', 'sparen', 'überlegen', 'verschaffen',
    'vornehmen', 'wünschen', 'zulegen', 'zuziehen']);
  const PREPOSITIONS = new Set(['aus', 'in', 'zu', 'nach', 'über', 'für', 'auf', 'mit', 'um', 'von', 'an',
    'vor', 'bei', 'gegen', 'unter', 'zwischen', 'durch', 'ohne', 'bis', 'seit']);
  const OBJECT_WORDS = ['sich', 'es', 'jdn.', 'jdm.', 'etw.', 'etwas', 'jemanden', 'jemandem'];

  const IRREGULAR = {
    sein: { present: ['bin', 'bist', 'ist', 'sind', 'seid', 'sind'], k2: 'wäre', impDu: 'sei', subj1: ['sei', 'seiest', 'sei', 'seien', 'seiet', 'seien'] },
    haben: { present: ['habe', 'hast', 'hat', 'haben', 'habt', 'haben'], k2: 'hätte', impDu: 'hab' },
    werden: { present: ['werde', 'wirst', 'wird', 'werden', 'werdet', 'werden'], k2: 'würde', impDu: 'werde' },
    wissen: { present: ['weiß', 'weißt', 'weiß', 'wissen', 'wisst', 'wissen'], k2: 'wüsste', impDu: 'wisse' },
    tun: { present: ['tue', 'tust', 'tut', 'tun', 'tut', 'tun'], k2: 'täte', impDu: 'tu' },
    können: { present: ['kann', 'kannst', 'kann', 'können', 'könnt', 'können'], k2: 'könnte', impDu: '' },
    müssen: { present: ['muss', 'musst', 'muss', 'müssen', 'müsst', 'müssen'], k2: 'müsste', impDu: '' },
    dürfen: { present: ['darf', 'darfst', 'darf', 'dürfen', 'dürft', 'dürfen'], k2: 'dürfte', impDu: '' },
    sollen: { present: ['soll', 'sollst', 'soll', 'sollen', 'sollt', 'sollen'], k2: 'sollte', impDu: '' },
    wollen: { present: ['will', 'willst', 'will', 'wollen', 'wollt', 'wollen'], k2: 'wollte', impDu: '' },
    mögen: { present: ['mag', 'magst', 'mag', 'mögen', 'mögt', 'mögen'], k2: 'möchte', impDu: '' },
  };
  const irregular = (base) => (Object.prototype.hasOwnProperty.call(IRREGULAR, base) ? IRREGULAR[base] : null);

  const MIXED_K2 = {
    brachte: 'brächte', dachte: 'dächte', wusste: 'wüsste', hatte: 'hätte', konnte: 'könnte',
    durfte: 'dürfte', musste: 'müsste', mochte: 'möchte', kannte: 'kennte', nannte: 'nennte',
    rannte: 'rennte', brannte: 'brennte', sandte: 'sendete', wandte: 'wendete',
  };

  const dropFirstChars = (s, n) => chars(s).slice(n).join('');

  function looksLikeInfinitive(w) {
    const l = w.toLowerCase();
    const first = chars(w)[0], lfirst = chars(l)[0];
    if (!lfirst || !/\p{L}/u.test(lfirst)) return false;
    if (!((first && /\p{Lowercase}/u.test(first)) || w === w.toLowerCase())) return false;
    return l.endsWith('en') || l.endsWith('ern') || l.endsWith('eln') || l.endsWith('tun') || l === 'sein';
  }

  function stem(base) {
    if (base === 'sein') return 'sei';
    if (base === 'tun') return 'tu';
    if (base.endsWith('en')) return base.slice(0, -2);
    if (base.endsWith('n')) return base.slice(0, -1);
    return base;
  }

  function needsLinkingE(st) {
    const c = chars(st);
    if (c.length < 2) return false;
    const last = c[c.length - 1], prev = c[c.length - 2];
    if (!'mn'.includes(last)) return false;
    return !'aeiouäöülrhm'.includes(prev) && !(prev === 'n' && last === 'n');
  }

  function konjunktiv2(pret) {
    for (const [k, v] of Object.entries(MIXED_K2)) if (pret.endsWith(k)) return pret.slice(0, pret.length - k.length) + v;
    if (pret.endsWith('te') && pret !== 'wurde') return pret;
    let s = umlautLastVowel(pret);
    if (!s.endsWith('e')) s += 'e';
    return s;
  }

  function umlautLastVowel(w) {
    const c = chars(w);
    for (let i = c.length - 1; i >= 0; i--) {
      const ch = c[i];
      if ('aeiouäöü'.includes(ch)) {
        if (ch === 'u' && i > 0 && c[i - 1] === 'a') { c[i - 1] = 'ä'; break; }
        if (ch === 'e' || ch === 'i') break;
        if (ch === 'a') c[i] = 'ä'; else if (ch === 'o') c[i] = 'ö'; else if (ch === 'u') c[i] = 'ü';
        break;
      }
    }
    return c.join('');
  }

  function fillByRule(p) {
    const base = p.baseInfinitive, st = stem(base);
    const special = irregular(base);
    if (special) { p.presIch = special.present[0]; p.presDu = special.present[1]; p.k2Ich = special.k2; p.impDu = special.impDu; return; }
    p.presIch = base.endsWith('eln') ? st.slice(0, -2) + 'le' : st + 'e';
    const er = p.presEr;
    if (er.endsWith('t')) {
      const x = er.slice(0, -1);
      if (['s', 'ß', 'z', 'x'].some((s) => x.endsWith(s))) p.presDu = er;
      else if (st.endsWith('t') && !er.endsWith('et')) p.presDu = er + 'st';
      else p.presDu = x + 'st';
    } else p.presDu = er + 'st';
    p.k2Ich = konjunktiv2(p.pretIch);
    const erStem = er.endsWith('t') ? er.slice(0, -1) : er;
    if (erStem !== st && st.includes('e') && erStem.includes('i') && !erStem.includes('ä') && !erStem.includes('äu')) p.impDu = erStem;
    else if (st.endsWith('t') || st.endsWith('d') || needsLinkingE(st)) p.impDu = st + 'e';
    else if (base.endsWith('eln')) p.impDu = st.slice(0, -2) + 'le';
    else if (base.endsWith('ern')) p.impDu = st + 'e';
    else p.impDu = st;
  }

  /** Principal parts of a verb row (Conjugator.parts), or null. */
  function verbParts(item) {
    if (item.type !== TYPE.verb) return null;
    const nm = item.german.match(/\(.*?\)/);
    const note = nm ? nm[0] : null;
    const cleaned = item.german.replace(/\(.*?\)/g, ' ').split('…').join(' ');
    let tokens = cleaned.split(/[ /,]/).filter((t) => t.length > 0);
    const reflexive = tokens.includes('sich');
    tokens = tokens.filter((t) => !OBJECT_WORDS.includes(t));
    let vi = -1;
    for (let i = tokens.length - 1; i >= 0; i--) if (looksLikeInfinitive(tokens[i])) { vi = i; break; }
    if (vi < 0) return null;
    const verb = tokens[vi].toLowerCase();
    const trailing = tokens.slice(vi + 1).filter((t) => PREPOSITIONS.has(t.toLowerCase()));
    const complementWords = tokens.slice(0, vi).filter((t) => !PREPOSITIONS.has(t.toLowerCase()));
    const complement = complementWords.length ? complementWords.join(' ') : null;
    const prep = trailing.length ? [trailing.join(' ')].concat(note ? [note] : []).join(' ') : null;

    const f = item.forms.split('·').map(trimWS);
    if (f.length < 3) return null;
    const drop = new Set(['sich', 'es'].concat(trailing.map((t) => t.toLowerCase()), complementWords.map((t) => t.toLowerCase())));
    const words = (s) => splitNE(s, ' ').filter((x) => !drop.has(x.toLowerCase()));
    const er = words(f[0]), pret = words(f[1]), perf = words(f[2]);
    if (!er.length || !pret.length || perf.length < 2) return null;
    // The separable prefix stands last in either finite form: "hält zusammen", "hielt zusammen".
    const prefixIn = (w) => {
      if (w.length < 2) return null;
      const l = w[w.length - 1].toLowerCase();
      return verb.startsWith(l) && l !== verb ? l : null;
    };
    const particle = prefixIn(er) ?? prefixIn(pret);
    let erFinite = er[0];
    // An er-form written in one piece ("zusammenhaltet") loses the prefix, which the tables add back.
    if (particle && er.length === 1 && erFinite.toLowerCase().startsWith(particle)) erFinite = dropFirstChars(erFinite, chars(particle).length);
    const base = particle ? dropFirstChars(verb, chars(particle).length) : verb;
    const aux = ['ist', 'sind', 'bin'].includes(perf[0]) ? 'sein' : 'haben';
    const p = { infinitive: verb, baseInfinitive: base, particle, complement, reflexive, reflexiveDative: false, preposition: prep,
      presIch: '', presDu: '', presEr: erFinite, pretIch: pret[0], k2Ich: '', impDu: '',
      participle: perf[perf.length - 1], auxiliary: aux, fromWiktionary: false };
    // "sich vorstellen" is dative when it means "to imagine", accusative for "to introduce oneself".
    p.reflexiveDative = reflexive && (DATIVE_REFLEXIVES.has(verb) || (verb === 'vorstellen' && firstMeaning(item.english).includes('imagine')));
    fillByRule(p);
    return p;
  }

  const displayInfinitive = (p) => [p.reflexive ? 'sich' : null, p.complement, p.infinitive].filter((x) => x != null).join(' ');

  /** The heading with its preposition and case: "sprechen über (+ Akk.)". */
  const fullInfinitive = (p) => [displayInfinitive(p), p.preposition].filter((x) => x != null).join(' ');
  /** The preposition as it stands in a table row, with … for its object: "über …". */
  function prepositionSlot(p) {
    const words = splitNE((p.preposition || '').replace(/\(.*?\)/g, ''), ' ');
    return words.length ? words.join('/') + ' …' : null;
  }

  /** Apply de.wiktionary.org's "Deutsch Verb Übersicht" fields (Conjugator.refine). */
  function refine(p, w) {
    if (!w || !Object.keys(w).length) return p;
    const wikiParticiple = w['Partizip II'] != null ? trimWS(w['Partizip II'].split(',')[0]) : '';
    if (w['Präteritum_ich'] != null) {
      const past = splitNE(w['Präteritum_ich'].split(',')[0], ' ');
      if (past.length) {
        const last = past[past.length - 1];
        const wikiParticle = past.length > 1 && p.infinitive.startsWith(last) ? last : null;
        if (wikiParticle !== p.particle) {
          // Same spelling, different verb (über·legen / überlegen, um·gehen / umgehen): keep the sheet's forms.
          if (p.particle != null || !wikiParticle || wikiParticiple !== p.participle) return p;
          p.particle = wikiParticle;
          p.baseInfinitive = dropFirstChars(p.infinitive, chars(wikiParticle).length);
          fillByRule(p);
        }
      }
    }
    const finite = (key) => {
      if (w[key] == null) return null;
      let v = trimWS(w[key].split(',')[0]);
      if (!v || ['—', '–', '-'].includes(v)) return null;
      v = v.split('!').join('');
      const parts = splitNE(v, ' ').filter((x) => !['sich', 'dich', 'mich'].includes(x));
      if (p.particle && parts[parts.length - 1] === p.particle) parts.pop();
      return parts.length ? parts[0] : null;
    };
    if (!irregular(p.baseInfinitive)) {
      let v;
      if ((v = finite('Präsens_ich'))) p.presIch = v;
      if ((v = finite('Präsens_du'))) p.presDu = v;
      if ((v = finite('Präsens_er, sie, es'))) p.presEr = v;
      if ((v = finite('Präteritum_ich'))) p.pretIch = v;
      if ((v = finite('Konjunktiv II_ich'))) p.k2Ich = v;
      if ((v = finite('Imperativ Singular'))) p.impDu = v;
    }
    if (wikiParticiple) p.participle = wikiParticiple;
    p.fromWiktionary = true;
    return p;
  }

  const join = (parts) => parts.filter((x) => x != null && x !== '').join(' ');

  function pastForms(p) {
    if (p.endsWith('e')) return [p, p + 'st', p, p + 'n', p + 't', p + 'n'];
    const sibilant = ['s', 'ß', 'z', 'x'].some((s) => p.endsWith(s));
    const dental = p.endsWith('t') || p.endsWith('d');
    return [p, p + (sibilant || dental ? 'est' : 'st'), p, p + 'en', p + (dental ? 'et' : 't'), p + 'en'];
  }

  /**
   * Every tense table for a verb: [{ name, english, rows: [{ pronoun, form, english }] }] (Conjugator.tenses).
   * With the word's translation ("to talk about") each row also gets its English.
   */
  function tenses(p, translation = '') {
    const slot = prepositionSlot(p), refl = p.reflexiveDative ? REFLEXIVE_DATIVE : REFLEXIVE;
    const base = p.baseInfinitive, st = stem(base), special = irregular(base);
    const isModal = !!special && special.impDu === '';
    const needsE = st.endsWith('t') || st.endsWith('d') || needsLinkingE(st);
    const ihr = special ? special.present[4] : st + (needsE ? 'et' : 't');
    const wir = special ? special.present[3] : base;
    const present = [p.presIch, p.presDu, p.presEr, wir, ihr, wir];
    const preterite = pastForms(p.pretIch), subj2 = pastForms(p.k2Ich);
    const subj1 = (special && special.subj1) || ['e', 'est', 'e', 'en', 'et', 'en'].map((e) => st + e);
    const isSein = p.auxiliary === 'sein';
    const auxPres = isSein ? ['bin', 'bist', 'ist', 'sind', 'seid', 'sind'] : ['habe', 'hast', 'hat', 'haben', 'habt', 'haben'];
    const auxPast = isSein ? ['war', 'warst', 'war', 'waren', 'wart', 'waren'] : ['hatte', 'hattest', 'hatte', 'hatten', 'hattet', 'hatten'];
    const auxK2 = isSein ? ['wäre', 'wärst', 'wäre', 'wären', 'wärt', 'wären'] : ['hätte', 'hättest', 'hätte', 'hätten', 'hättet', 'hätten'];
    const werden = ['werde', 'wirst', 'wird', 'werden', 'werdet', 'werden'];
    const wuerde = ['würde', 'würdest', 'würde', 'würden', 'würdet', 'würden'];
    const simple = (finite) => finite.map((f, i) => ({ pronoun: PRONOUNS[i], form: join([f, p.reflexive ? refl[i] : null, slot, p.complement, p.particle]) }));
    const compound = (aux, tail) => aux.map((a, i) => ({ pronoun: PRONOUNS[i], form: join([a, p.reflexive ? refl[i] : null, slot, p.complement, tail]) }));
    const T = (name, rows) => ({ name, english: tenseEnglish(name), rows });
    const out = [
      T('Präsens', simple(present)),
      T('Präteritum', simple(preterite)),
      T('Perfekt', compound(auxPres, p.participle)),
      T('Plusquamperfekt', compound(auxPast, p.participle)),
      T('Futur I', compound(werden, p.infinitive)),
      T('Futur II', compound(werden, `${p.participle} ${p.auxiliary}`)),
      T('Konjunktiv I', simple(subj1)),
      T('Konjunktiv II', simple(subj2)),
      T('würde + Infinitiv', compound(wuerde, p.infinitive)),
      T('Konjunktiv II Perfekt', compound(auxK2, p.participle)),
    ];
    if (!isModal) {
      const sie = base === 'sein' ? 'seien' : base;
      const imp = (verb, subject, sich) => join([capitalizedFirst(verb), subject, p.reflexive ? sich : null, slot, p.complement, p.particle]) + '!';
      out.push(T('Imperativ', [
        { pronoun: 'du', form: imp(p.impDu, null, refl[1]) },
        { pronoun: 'ihr', form: imp(present[4], null, 'euch') },
        { pronoun: 'Sie', form: imp(sie, 'Sie', 'sich') },
      ]));
    }
    const en = EnglishVerb.from(translation, p.infinitive, slot != null);
    for (const t of out) t.rows.forEach((row, i) => { row.english = !en ? '' : t.name === 'Imperativ' ? en.command(i) : en.form(t.name, i); });
    return out;
  }

  // ───────────── EnglishVerbs.swift ("ich habe gesprochen" → "I have spoken") ─────────────

  const EN_SUBJECTS = ['I', 'you', 'he/she/it', 'we', 'you all', 'they/you'];
  const EN_REFLEXIVES = ['myself', 'yourself', 'him-/herself', 'ourselves', 'yourselves', 'themselves'];
  const EN_POSSESSIVES = ['my', 'your', 'his/her', 'our', 'your', 'their'];
  const LY_VERBS = new Set(['apply', 'rely', 'reply', 'supply', 'fly', 'multiply', 'imply', 'comply']);
  /** Longer verbs that double their last letter (British spelling, like the rest of the sheet). */
  const EN_DOUBLING = new Set(('admit cancel commit compel control counsel enrol equip format fulfil label level model occur omit patrol permit prefer program rebel refer regret signal submit transfer travel unplug').split(' '));
  const EN_IRREGULAR = new Map(`
    arise arose arisen|awake awoke awoken|bear bore borne|beat beat beaten|become became become|begin began begun|bend bent bent
    bet bet bet|bind bound bound|bite bit bitten|bleed bled bled|blow blew blown|break broke broken|breed bred bred|bring brought brought
    broadcast broadcast broadcast|build built built|burst burst burst|buy bought bought|catch caught caught|choose chose chosen
    cling clung clung|come came come|cost cost cost|creep crept crept|cut cut cut|deal dealt dealt|dig dug dug|do did done
    draw drew drawn|drink drank drunk|drive drove driven|eat ate eaten|fall fell fallen|feed fed fed|feel felt felt|fight fought fought
    find found found|flee fled fled|fly flew flown|forbid forbade forbidden|forecast forecast forecast|foresee foresaw foreseen
    forget forgot forgotten|forgive forgave forgiven|freeze froze frozen|get got got|give gave given|go went gone|grind ground ground
    grow grew grown|hang hung hung|have had had|hear heard heard|hide hid hidden|hit hit hit|hold held held|hurt hurt hurt|keep kept kept
    kneel knelt knelt|know knew known|lay laid laid|lead led led|leave left left|lend lent lent|let let let|lie lay lain|light lit lit
    lose lost lost|make made made|mean meant meant|meet met met|overcome overcame overcome|pay paid paid|prove proved proven|put put put
    quit quit quit|read read read|ride rode ridden|ring rang rung|rise rose risen|run ran run|say said said|see saw seen|seek sought sought
    sell sold sold|send sent sent|set set set|sew sewed sewn|shake shook shaken|shine shone shone|shoot shot shot|show showed shown
    shrink shrank shrunk|shut shut shut|sightsee sightsaw sightseen|sing sang sung|sink sank sunk|sit sat sat|sleep slept slept
    slide slid slid|speak spoke spoken|speed sped sped|spend spent spent|spin spun spun|split split split|spread spread spread
    spring sprang sprung|stand stood stood|steal stole stolen|stick stuck stuck|sting stung stung|stink stank stunk|strike struck struck
    strive strove striven|swear swore sworn|sweep swept swept|swell swelled swollen|swim swam swum|swing swung swung|take took taken
    teach taught taught|tear tore torn|tell told told|think thought thought|throw threw thrown|understand understood understood
    upset upset upset|wake woke woken|wear wore worn|weave wove woven|weep wept wept|win won won|wind wound wound|write wrote written
  `.split(/[|\n]/).map((e) => splitNE(e, ' ')).filter((w) => w.length === 3).map((w) => [w[0], { past: w[1], participle: w[2] }]));

  /** "to last, to take (time)" → "last"; "to have / show understanding" → "have understanding". */
  function firstMeaning(s) {
    const first = s.replace(/\([^)]*\)/g, ' ').split(/[,;]/).map(trimWS).find((x) => x) || '';
    const words = splitNE(first.replace(/\s*\/\s*\S+/g, ''), ' ');
    return (words.length && words[0].toLowerCase() === 'to' ? words.slice(1) : words).join(' ');
  }

  /** "carr" for "carry". */
  function consonantY(v) {
    const c = chars(v);
    return c.length > 1 && c[c.length - 1] === 'y' && !'aeiou'.includes(c[c.length - 2]) ? v.slice(0, -1) : null;
  }
  function regularPast(v) {
    if (v.endsWith('e')) return v + 'd';
    const y = consonantY(v);
    if (y != null) return y + 'ied';
    const short = /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(v);   // stop → stopped
    return short || EN_DOUBLING.has(v) ? v + v[v.length - 1] + 'ed' : v + 'ed';
  }

  /** English for every form in a verb table, from the word's first meaning ("to talk, to chat" → "to talk"). */
  class EnglishVerb {
    /** null when the translation has no usable verb. `slot` stands for the object after a German preposition. */
    static from(translation, german, slot = false) {
      const e = new EnglishVerb();
      e.german = german;
      let phrase = firstMeaning(translation);
      switch (german) {
        case 'können':
          phrase = 'be able to'; e.presentOverride = 'can'; e.pastOverride = 'could';
          e.conditionalOverride = 'could'; e.conditionalPastOverride = 'could have'; break;
        case 'müssen': phrase = 'have to'; break;
        case 'dürfen': phrase = 'be allowed to'; break;
        case 'sollen': phrase = 'be supposed to'; e.conditionalOverride = 'should'; e.conditionalPastOverride = 'should have'; break;
        case 'möchten': phrase = 'want'; e.presentOverride = 'would like'; e.conditionalOverride = 'would like'; break;
        default: break;
      }
      let words = splitNE(phrase, ' ');
      e.adverb = null;
      if (words[0] === 'no' && words.length > 2 && words[1] === 'longer') { e.adverb = 'no longer'; words = words.slice(2); }
      else if (words.length > 1 && words[0].endsWith('ly') && !LY_VERBS.has(words[0])) { e.adverb = words[0]; words = words.slice(1); }
      if (!words.length || !/^\p{L}/u.test(words[0])) return null;
      e.verb = words[0];
      words = words.slice(1);
      e.second = null;
      if (words.length > 1 && words[0] === 'and') { e.second = words[1]; words = words.slice(2); }
      e.rest = words.concat(slot ? ['…'] : []).join(' ');
      return e;
    }

    /** One row of a tense table; i counts ich, du, er/sie/es, wir, ihr, sie/Sie. */
    form(tense, i) {
      const s = EN_SUBJECTS[i];
      if (!s) return '';
      const have = i === 2 ? 'has' : 'have';
      const full = (v, o) => (o ? `${s} ${o}` : join([s, this.adverb, v, this.restFor(i)]));
      const compound = (aux, v) => join([s, aux, this.adverb, v, this.restFor(i)]);
      switch (tense) {
        case 'Präsens': return full(this.present(i), this.presentOverride);
        case 'Präteritum': return full(this.past(i), this.pastOverride);
        case 'Perfekt': return compound(have, this.participle);
        case 'Plusquamperfekt': return compound('had', this.participle);
        case 'Futur I': return compound('will', this.plain);
        case 'Futur II': return compound('will have', this.participle);
        case 'Konjunktiv I': return '(they say) ' + full(this.present(i), this.presentOverride);
        case 'Konjunktiv II': return this.conditionalOverride ? `${s} ${this.conditionalOverride}` : compound('would', this.plain);
        case 'würde + Infinitiv': return compound('would', this.plain);
        case 'Konjunktiv II Perfekt': return this.conditionalPastOverride ? `${s} ${this.conditionalPastOverride}` : compound('would have', this.participle);
        default: return '';
      }
    }
    /** "Remember!" / "Enjoy yourselves!" for the du, ihr and Sie commands. */
    command(i) { return capitalizedFirst(join([this.adverb, this.plain, this.restFor([1, 4, 1][Math.min(Math.max(i, 0), 2)])])) + '!'; }

    restFor(i) {
      return splitNE(this.rest, ' ').map((w) => (w === 'oneself' ? EN_REFLEXIVES[i] : w === "one's" ? EN_POSSESSIVES[i] : w)).join(' ');
    }
    both(f) { return [this.verb, this.second].filter((x) => x != null).map(f).join(' and '); }
    get plain() { return this.both((v) => v); }
    present(i) {
      return this.both((v) => {
        if (v === 'be') return ['am', 'are', 'is', 'are', 'are', 'are'][i];
        if (i !== 2) return v;
        if (v === 'have') return 'has';
        const y = consonantY(v);
        if (y != null) return y + 'ies';
        return ['s', 'x', 'z', 'ch', 'sh', 'o'].some((x) => v.endsWith(x)) ? v + 'es' : v + 's';
      });
    }
    past(i) { return this.both((v) => (v === 'be' ? (i === 0 || i === 2 ? 'was' : 'were') : (this.irregular(v) || { past: regularPast(v) }).past)); }
    get participle() { return this.both((v) => (v === 'be' ? 'been' : (this.irregular(v) || { participle: regularPast(v) }).participle)); }
    irregular(v) {
      if (v === 'lie' && this.german.endsWith('lügen')) return null;   // to tell a lie: lied
      if (EN_IRREGULAR.has(v)) return EN_IRREGULAR.get(v);
      if (v === 'relay') return null;
      for (const p of ['re', 'over', 'under', 'out', 'mis', 'un', 'with', 'up']) {
        const f = v.startsWith(p) && EN_IRREGULAR.get(v.slice(p.length));
        if (f) return { past: p + f.past, participle: p + f.participle };
      }
      return null;
    }
  }

  // Wiktionary (WiktionaryVerbs)
  /** Wikimedia rate-limits (429) requests whose User-Agent doesn't say where the client comes from. */
  const WIKTIONARY_UA = 'KarteiKarte/1.0 (https://github.com/thompsonbobxc/KarteiKarte)';
  const wiktionaryURL = (inf) => 'https://de.wiktionary.org/w/api.php?' + [['action', 'parse'], ['page', inf], ['prop', 'wikitext'],
    ['format', 'json'], ['formatversion', '2'], ['redirects', '1']].map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');

  function parseWiktionary(text) {
    const german = [];
    let inGerman = false;
    for (const line of text.split('\n')) {
      if (line.startsWith('==') && !line.startsWith('===')) inGerman = line.includes('{{Sprache|Deutsch}}');
      if (inGerman) german.push(line);
    }
    const section = german.join('\n');
    const at = section.indexOf('{{Deutsch Verb Übersicht');
    if (at < 0) return {};
    const params = {};
    for (const line of section.slice(at).split('\n').filter((l) => l.length > 0)) {
      if (line.startsWith('}}')) break;
      const eq = line.indexOf('=');
      if (!line.startsWith('|') || eq < 0) continue;
      const key = trimWS(line.slice(1, eq));
      const value = trimWS(line.slice(eq + 1).replace(/<[^>]+>/g, '').replace(/\{\{[^{}]*\}\}/g, '')
        .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1'));
      if (params[key] == null && value) params[key] = value;
    }
    return params['Präsens_ich'] == null ? {} : params;
  }

  // ───────────── Speech.swift (what is read aloud) ─────────────

  function speakable(s) {
    let t = s;
    for (const re of [/\(\+ ?(Akk|Dat|Gen)\.?\)/g, /\+ ?(Akk|Dat|Gen)\./g, /\((EG|OG|DG|EBK|MHD|KI|WG|CO2)\)/g]) t = t.replace(re, '');
    t = t.split(' / ').join(', ').split('/').join(', ').split('…').join('').split('jdn.').join('jemanden')
      .split('jdm.').join('jemandem').split('etw.').join('etwas');
    return trimWS(t);
  }

  // ───────────── ListenView.swift (ListenPlayer: a deck played like a podcast) ─────────────

  const LISTEN_MODES = [
    { id: 'deEn', label: 'German → English', direction: 'de2en' },
    { id: 'enDe', label: 'English → German', direction: 'en2de' },
  ];
  const LISTEN_ORDERS = [{ id: 'due', label: 'Due first' }, { id: 'list', label: 'List order' }, { id: 'shuffled', label: 'Shuffled' }];
  /** What skipping (the ⏭ button, the media key) says about the word. */
  const LISTEN_SKIPS = [
    { id: 'knew', label: 'I know it', rating: 3 },
    { id: 'missed', label: "I don't know it", rating: 1 },
    { id: 'nothing', label: 'Nothing', rating: null },
  ];
  /** The Mac's AVSpeech rate 0.45 × speed (capped at 0.65), as a Web Speech rate (1 = normal). */
  const listenSpeechRate = (speed) => Math.min(Math.max(0.9 * speed, 0.5), 1.3);

  /**
   * Plays a deck: German twice then English (or English, a pause, then German), word after word,
   * starting over with a fresh order at the end. Rating a word ("Know it", "Don't know", or a skip)
   * calls store.answer for the listening direction; words that just play through are not rated.
   *   io.speak(text, german, rate) → Promise that settles when the utterance ends or is stopped
   *   io.stopSpeech(), io.sleep(ms) → Promise, io.prefs { get(key), set(key, value) }, io.random()
   */
  class ListenPlayer {
    constructor(io, onChange = () => {}) {
      this.io = io; this.onChange = onChange;
      const p = io.prefs, get = (k, d, ok) => { const v = p.get(k); return v != null && ok(v) ? v : d; };
      const isNum = (v) => typeof v === 'number' && isFinite(v);
      this.mode = get('listenMode', 'deEn', (v) => LISTEN_MODES.some((m) => m.id === v));
      this.orderBy = get('listenOrder', 'due', (v) => LISTEN_ORDERS.some((m) => m.id === v));
      this.skipMeans = get('listenSkip', 'knew', (v) => LISTEN_SKIPS.some((m) => m.id === v));
      this.speed = get('listenSpeed', 1, isNum);
      this.gap = get('listenGap', 3, isNum);
      // German → English: the pause between the English and the next German word, and between the two German readings.
      this.nextGap = get('listenNextGap', this.gap / 2, isNum);
      this.repeatGap = get('listenRepeatGap', 1.2, isNum);
      this.keepScreenOn = get('listenScreenOn', false, (v) => typeof v === 'boolean');
      this.items = []; this.index = 0; this.playing = false;
      this.answerShown = false;     // the second language has been reached
      this.speakingGerman = null;   // which side is being spoken right now
      this.lastRated = null;
      this.store = null; this.deck = null;
      this.gen = 0;                 // bumped to cancel whatever is playing
    }

    get current() { return this.items[this.index] || null; }
    /** The pause that applies to the current direction; this is what the slider in Options changes. */
    get pauseKey() { return this.mode === 'deEn' ? 'nextGap' : 'gap'; }
    get pauseLength() { return this[this.pauseKey]; }
    get direction() { return LISTEN_MODES.find((m) => m.id === this.mode).direction; }
    changed() { this.onChange(this); }

    /** Changes an option and remembers it; direction and order rebuild the list. */
    setOption(key, value) {
      if (key === 'pauseLength') key = this.pauseKey;
      const pref = { mode: 'listenMode', orderBy: 'listenOrder', skipMeans: 'listenSkip', speed: 'listenSpeed', gap: 'listenGap', nextGap: 'listenNextGap', repeatGap: 'listenRepeatGap', keepScreenOn: 'listenScreenOn' }[key];
      if (!pref) return;
      const old = this[key];
      this[key] = value;
      this.io.prefs.set(pref, value);
      if ((key === 'mode' || key === 'orderBy') && old !== value) this.rebuild(); else this.changed();
    }

    // Opening and closing
    open(deck, store) { this.deck = deck; this.store = store; this.lastRated = null; this.rebuild(); }
    close() { this.pause(); this.deck = null; this.items = []; this.changed(); }

    ordered() {
      const { store, deck } = this;
      if (!store || !deck) return [];
      const all = store.items(deck);
      if (this.orderBy === 'list') return all.slice();   // rate() inserts words; the store keeps its own list
      if (this.orderBy === 'shuffled') {
        const a = all.slice();
        for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.io.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
        return a;
      }
      // Overdue words first, then new ones, then words that aren't due yet (soonest first).
      const now = store.now(), due = [], fresh = [], later = [];
      for (const item of all) {
        const s = store.state(cardID(item.id, this.direction));
        if (s.phase === 'new') fresh.push(item); else if (s.due <= now) due.push([item, s.due]); else later.push([item, s.due]);
      }
      const byDue = (a, b) => a[1] - b[1];
      return due.sort(byDue).map((x) => x[0]).concat(fresh, later.sort(byDue).map((x) => x[0]));
    }

    rebuild() {
      if (!this.deck) return;
      const was = this.playing;
      this.halt();
      this.items = this.ordered(); this.index = 0; this.answerShown = false;
      if (was) this.play(); else this.changed();
    }

    // Controls
    toggle() { if (this.playing) this.pause(); else this.play(); }

    play() {
      if (!this.current) return;
      this.halt();
      this.playing = true;
      this.changed();
      const my = this.gen;
      (async () => {
        while (my === this.gen && this.current) {
          await this.playWord(my);
          if (my !== this.gen) return;
          this.move(1);
        }
      })();
    }

    pause() { this.halt(); this.playing = false; this.changed(); }

    /** Skip to the next word, telling the spaced repetition what the skip means. */
    skip() { this.rate(LISTEN_SKIPS.find((s) => s.id === this.skipMeans).rating); }

    rate(rating) {
      const item = this.current;
      if (!item) return;
      const was = this.playing;
      this.halt();
      if (rating) {
        this.store.answer(cardID(item.id, this.direction), rating);
        this.lastRated = `${item.german}: ` + (rating === 1 ? 'marked as not known, coming up again soon' : 'marked as known');
        // A word you didn't know comes round again a few words later.
        if (rating === 1) this.items.splice(Math.min(this.index + 6, this.items.length), 0, item);
      } else this.lastRated = null;
      this.move(1);
      if (was) this.play();
    }

    /** Hear the word again; right at its start, go to the one before. */
    back() {
      const was = this.playing;
      this.halt();
      if (!this.answerShown) this.move(-1);
      this.answerShown = false;
      if (was) this.play(); else this.changed();
    }

    move(d) {
      this.answerShown = false;
      if (this.index + d >= this.items.length) { this.items = this.ordered(); this.index = 0; }   // start over with a fresh order
      else this.index = Math.max(0, this.index + d);
      this.changed();
    }

    halt() {
      this.gen++;
      this.io.stopSpeech();
      this.speakingGerman = null;
    }

    // Speaking
    async playWord(my) {
      const item = this.current;
      if (!item) return;
      this.answerShown = false;
      this.changed();
      const live = () => my === this.gen;
      const rest = async (s) => { if (live()) await this.io.sleep(s * 1000); };
      const say = async (text, german) => {
        if (!live()) return;
        this.speakingGerman = german; this.changed();
        // If the system never reports the end of a word, carry on instead of going quiet.
        await Promise.race([this.io.speak(speakable(text), german, listenSpeechRate(this.speed)), this.io.sleep(25000)]);
        if (live()) { this.speakingGerman = null; this.changed(); }
      };
      const answer = () => { if (!live()) return false; this.answerShown = true; this.changed(); return true; };
      await rest(0.15);
      if (this.mode === 'deEn') {
        await say(item.german, true); await rest(this.repeatGap);
        await say(item.german, true); await rest(0.8);
        if (!answer()) return;
        await say(item.english, false); await rest(this.pauseLength);
      } else {
        await say(item.english, false); await rest(this.gap);
        if (!answer()) return;
        await say(item.german, true); await rest(1.5);
      }
    }

    /** What the system media controls show (Mac: MPNowPlayingInfo). */
    nowPlaying() {
      const item = this.current;
      if (!item || !this.deck) return null;
      const de = this.mode === 'deEn';
      return { title: de ? item.german : item.english, artist: this.answerShown ? (de ? item.english : item.german) : '…', album: `KarteiKarte · ${this.deck.title}`, playing: this.playing };
    }
  }

  // ───────────── Store.swift ─────────────

  const MESSAGES = {
    badLink: "That doesn't look like a Google Sheets link.",
    notShared: 'Sign in with Google (Settings) to load your private sheet.',
    notFromSheet: "This word came from an imported file, so it can't be saved back. Sync with Google Sheets first.",
    notSignedIn: 'Sign in with Google in Settings to edit words.',
    sync: {
      noAccess: "KarteiKarte can't open the progress folder any more. Choose it again.",
      notDownloaded: "iCloud hasn't downloaded the shared progress yet. Check your internet connection and try again.",
      unreadable: "The shared progress file couldn't be read, so nothing was changed in it.",
      failed: "Couldn't save to the progress folder. KarteiKarte will try again.",
    },
    rowNotFound: (tab) => `Couldn't find this word in the \u201C${tab}\u201D tab any more. Sync and try again.`,
  };

  /**
   * The app's state. `io` connects it to the outside world:
   *   load(name) / save(name, obj)        JSON files in the app's data folder
   *   hasShared()                         is a progress sync folder set?
   *   readShared() → { state: 'ok'|'missing'|'noAccess'|'notDownloaded'|'unreadable', data, stamp }
   *   writeShared(obj, stamp) → 'ok'|'changed'|'failed'   ('changed': the file is no longer the one that was read)
   *   http(method, url, { headers, body }) → { status, text }
   *   token() → access token or null      (Google sign-in)
   *   settings: { get(key), set(key, value) }
   *   defaults: { sheetLink, lookupSheetLink }
   */
  class Store {
    constructor(io, now = () => Date.now()) {
      this.io = io; this.now = now;
      this.listeners = new Set();
      this.syncing = false; this.lastError = null; this.lastSyncMessage = null;
      const s = io.settings;
      const get = (k, d) => { const v = s.get(k); return v === undefined || v === null ? d : v; };
      this.settings = {
        sheetLink: get('sheetLink', (io.defaults && io.defaults.sheetLink) || ''),
        lookupSheetLink: get('lookupSheetLink', (io.defaults && io.defaults.lookupSheetLink) || ''),
        sessionSize: get('sessionSize', 20), retention: get('retention', 0.9),
        directions: get('directions', DIRECTIONS.slice()), autoSpeak: get('autoSpeak', false), fourButtons: get('fourButtons', true),
      };
      if (!Array.isArray(this.settings.directions) || !this.settings.directions.some((d) => DIRECTIONS.includes(d))) this.settings.directions = DIRECTIONS.slice();
      // Remember the links once, so builds without personal defaults (GitHub releases) keep them.
      for (const k of ['sheetLink', 'lookupSheetLink']) if (s.get(k) == null && this.settings[k]) s.set(k, this.settings[k]);
      this.library = libraryFromJSON(io.load('library.json'));
      this.wiktionary = io.load('wiktionary.json') || {};
      this.progress = progressFromJSON(io.load('progress.json'));
      this.partsCache = new Map();
      // The sidebar asks for every deck's words and counts on each redraw, so both are kept until something changes.
      this.itemsCache = new Map(); this.statsCache = new Map();
      this.progressSyncedAt = null; this.progressSyncError = null;
      this.random = io.random || Math.random;
      this.reindex();
    }

    on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    changed() { for (const fn of this.listeners) fn(); }
    set(key, value) { this.settings[key] = value; this.io.settings.set(key, value); this.statsCache.clear(); this.changed(); }
    get fsrs() { return new FSRS({ desiredRetention: this.settings.retention }); }
    reindex() { this.index = new Map(); for (const it of this.library.items) if (!this.index.has(it.id)) this.index.set(it.id, it); }
    item(id) { return this.index.get(id) || null; }

    // Decks
    decks() {
      const present = new Set(this.library.items.map((i) => i.type));
      return {
        overview: [{ kind: 'all', title: 'All words' }],
        levels: levels(this.library).map((l) => ({ kind: 'level', level: l, title: `All ${l}` })),
        chapters: this.library.chapters.map((c) => ({ kind: 'chapter', chapter: c, title: c })),
        types: WORD_TYPES.filter((t) => present.has(t.raw)).map((t) => ({ kind: 'type', type: t.raw, title: t.plural })),
      };
    }
    subdecks(chapter) {
      const present = new Set(this.items({ kind: 'chapter', chapter }).map((i) => i.type));
      return WORD_TYPES.filter((t) => present.has(t.raw)).map((t) => ({ kind: 'chapterType', chapter, type: t.raw, title: t.plural }));
    }
    allDecks() {
      const d = this.decks();
      return d.overview.concat(d.levels, d.chapters, d.types, ...d.chapters.map((c) => this.subdecks(c.chapter)));
    }
    items(deck) {
      const key = deckID(deck);
      if (!this.itemsCache.has(key)) this.itemsCache.set(key, this.library.items.filter((i) => deckContains(deck, i)));
      return this.itemsCache.get(key);
    }
    state(id) { return this.progress.cards[cardKey(id)] || newCard(); }

    cards(deck, tense = null) {
      if (tense) {
        return this.items(deck).filter((it) => it.type === TYPE.verb && (this.conjugation(it) || []).some((t) => t.name === tense))
          .map((it) => cardID(it.id, 'de2en', tense));
      }
      const dirs = DIRECTIONS.filter((d) => this.settings.directions.includes(d));
      return this.items(deck).flatMap((it) => dirs.map((d) => cardID(it.id, d)));
    }
    verbCount(deck) { return this.items(deck).filter((i) => i.type === TYPE.verb).length; }

    /** toReview: cards waiting for you, never tried or due again. */
    stats(deck, tense = null, now = this.now()) {
      const key = deckID(deck) + '|' + (tense || ''), kept = this.statsCache.get(key);
      // Cards come due as time passes, so counts are only good for a little while.
      if (kept && Math.abs(now - kept.at) < 15000) return kept.stats;
      const s = { due: 0, new: 0, learned: 0, total: 0, toReview: 0 };
      for (const id of this.cards(deck, tense)) {
        const st = this.state(id);
        s.total++;
        if (st.phase === 'new') s.new++; else { s.learned++; if (st.due <= now) s.due++; }
      }
      s.toReview = s.due + s.new;
      this.statsCache.set(key, { stats: s, at: now });
      return s;
    }

    /** Is any side of this word untried or due? */
    isToReview(item, now = this.now()) {
      return this.settings.directions.some((d) => { const st = this.state(cardID(item.id, d)); return st.phase === 'new' || st.due <= now; });
    }

    shuffled(list) {
      const a = list.slice();
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      return a;
    }

    /**
     * Cards for one study session, in random order: reviews that are due plus a random pick of cards never tried.
     * When a lot is due, a quarter of the session still goes to new cards. With nothing due and nothing new,
     * it picks learned cards to practise early. `excluding` is a Set or Map with card keys.
     */
    session(deck, { tense = null, size, excluding = new Set(), now = this.now() }) {
      const due = [], fresh = [], freshLater = [], ahead = [];
      for (const id of this.cards(deck, tense)) {
        if (excluding.has(cardKey(id))) continue;
        const st = this.state(id);
        if (st.phase !== 'new') {
          if (st.due <= now) due.push([id, st.due]); else ahead.push(id);
        } else if (!tense && id.direction === 'en2de' && this.settings.directions.includes('de2en')) {
          // English → German follows once German → English has been tried, and preferably not on the same day.
          const first = cardID(id.item, 'de2en'), other = this.state(first);
          if (other.phase === 'new' || excluding.has(cardKey(first))) continue;
          if (other.lastReview != null && now - other.lastReview < 12 * 3600000) freshLater.push(id); else fresh.push(id);
        } else fresh.push(id);
      }
      const untried = this.shuffled(fresh).concat(this.shuffled(freshLater));
      const forNew = due.length ? Math.min(untried.length, Math.floor(size / 4)) : size;
      const reviews = due.sort((a, b) => a[1] - b[1]).slice(0, size - Math.min(forNew, size)).map((x) => x[0]);
      const picked = reviews.concat(untried.slice(0, size - reviews.length));
      return picked.length ? this.shuffled(picked) : this.shuffled(ahead).slice(0, size);
    }

    /** Of these cards, the ones still in their learning steps, as [id, due], soonest first. */
    learning(ids) {
      return Array.from(ids, (id) => [id, this.state(id)]).filter(([, s]) => s.phase === 'learning' || s.phase === 'relearning')
        .map(([id, s]) => [id, s.due]).sort((a, b) => a[1] - b[1]);
    }

    // Verbs
    verbParts(item) {
      if (this.partsCache.has(item.id)) return this.partsCache.get(item.id);
      const p = verbParts(item);
      if (!p) return null;
      const w = this.wiktionary[p.infinitive];
      if (w) refine(p, w);
      this.partsCache.set(item.id, p);
      return p;
    }
    conjugation(item) { const p = this.verbParts(item); return p ? tenses(p, item.english) : null; }

    /** Retries up to twice after a 429 or 5xx, waiting for Retry-After (default 2 s, 1–30 s, times the attempt). */
    async fetchWiktionary(inf) {
      try {
        let r = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          r = await this.io.http('GET', wiktionaryURL(inf), { headers: { 'User-Agent': WIKTIONARY_UA } });
          if (r.status === 200) break;
          if (!(r.status === 429 || r.status >= 500) || attempt >= 2) return null;   // 0 = offline: try again later
          const wait = parseFloat(r.retryAfter);
          await (this.io.sleep || ((ms) => new Promise((res) => setTimeout(res, ms))))(Math.min(Math.max(isNaN(wait) ? 2 : wait, 1), 30) * (1 + attempt) * 1000);
        }
        let text = null;
        try { text = JSON.parse(r.text).parse.wikitext; } catch (e) { text = null; }
        return text == null ? {} : parseWiktionary(text);
      } catch (e) { return null; }
    }

    async enrichVerbs() {
      if (this.enriching) return;
      this.enriching = true;
      try {
        const missing = Array.from(new Set(this.library.items.filter((i) => i.type === TYPE.verb).map((i) => verbParts(i))
          .filter(Boolean).map((p) => p.infinitive))).filter((inf) => this.wiktionary[inf] == null);
        let i = 0, failedBatches = 0;
        while (i < missing.length) {
          const batch = missing.slice(i, i + 4);
          i += batch.length;
          const results = await Promise.all(batch.map(async (inf) => [inf, await this.fetchWiktionary(inf)]));
          for (const [inf, w] of results) if (w) this.wiktionary[inf] = w;
          // Three batches in a row with nothing back means offline or blocked: try again next sync.
          failedBatches = results.every((r) => r[1] == null) ? failedBatches + 1 : 0;
          if (failedBatches >= 3) break;
          if (i % 40 === 0 || i >= missing.length) { this.partsCache.clear(); this.io.save('wiktionary.json', this.wiktionary); this.changed(); }
        }
        this.partsCache.clear();
        this.io.save('wiktionary.json', this.wiktionary);
        this.changed();
      } finally { this.enriching = false; }
    }

    // Reviewing
    answer(id, rating, now = this.now()) {
      this.progress.cards[cardKey(id)] = this.fsrs.schedule(this.state(id), rating, now);
      this.progress.updatedAt = now;
      this.saveProgress();
      this.changed();
    }
    /** Both cards of one word (and its tense drills) back to new. */
    resetItem(item) { this.reset((k) => k.startsWith(item.id + '|')); }
    resetDeck(deck) { const keys = new Set(this.cards(deck).map(cardKey)); this.reset((k) => keys.has(k)); }
    /** A reset card is kept as "new, changed just now": deleting it would let the other device's copy bring it back. */
    reset(matches) {
      const now = this.now();
      for (const k of Object.keys(this.progress.cards)) if (matches(k)) this.progress.cards[k] = Object.assign(newCard(), { lastReview: now });
      this.progress.updatedAt = now;
      this.saveProgress(); this.changed();
    }

    // Google Sheets
    async apiGet(url, token) {
      const r = await this.io.http('GET', url, { headers: { Authorization: 'Bearer ' + token } });
      if (r.status !== 200) throw new APIError(r.status, r.text);
      return r.text;
    }

    async sync() {
      if (this.syncing) return;
      this.syncing = true; this.lastError = null; this.changed();
      let lookupError = null;
      try {
        const before = new Set(this.library.items.map((i) => i.id)), beforeChapters = new Set(this.library.chapters);
        let lib;
        const token = await this.io.token();
        if (token) {
          const id = spreadsheetID(this.settings.sheetLink);
          if (!id) throw new Error(MESSAGES.badLink);
          const main = parseSheets(await this.apiGet(fetchURL(id), token));
          let extra = [];
          const lid = spreadsheetID(this.settings.lookupSheetLink);
          if (lid) {
            try {
              const names = parseSheets(await this.apiGet(tabsURL(lid), token)).filter((t) => !t.hidden && isLookupTabName(t.name)).map((t) => t.name);
              if (names.length) {
                extra = parseSheets(await this.apiGet(fetchURL(lid, names), token)).filter((s) => isLookupTabName(s.name))
                  .map((s) => ({ sheet: s, spreadsheetID: lid }));
              }
            } catch (e) { lookupError = 'Looked-up words: ' + e.message; }
          }
          lib = libraryFrom(main, id, extra, this.now());
        } else {
          const id = spreadsheetID(this.settings.sheetLink);
          if (!id) throw new Error(MESSAGES.badLink);
          const r = await this.io.downloadXLSX(exportURL(id));   // { status, sheets } or throws
          if (r.status !== 200) throw new Error([401, 403, 404].includes(r.status) ? MESSAGES.notShared : `Google Sheets answered with error ${r.status}. Try again in a moment.`);
          if (!r.sheets) throw new Error(MESSAGES.notShared);
          lib = libraryFrom(r.sheets, null, [], this.now());
        }
        this.apply(lib);
        const added = lib.items.filter((i) => !before.has(i.id)).length;
        const newChapters = lib.chapters.filter((c) => !beforeChapters.has(c));
        let msg = `${lib.items.length} words in ${lib.chapters.length} decks.`;
        if (before.size) {
          if (added > 0) msg += ` ${added} new word${added === 1 ? '' : 's'}.`;
          if (newChapters.length) msg += ` New: ${newChapters.join(', ')}.`;
          if (added === 0 && !newChapters.length) msg += ' Everything up to date.';
        }
        if (lookupError) msg += ' ' + lookupError;
        this.lastSyncMessage = msg;
        this.syncProgress();
        this.enrichVerbs();
      } catch (e) {
        this.lastError = e.message || String(e);
      } finally {
        this.syncing = false; this.changed();
      }
    }

    /** Writes the changed fields to the word's row in its sheet, then updates the app (keeping review progress). */
    async update(old, neu) {
      const src = old.source;
      if (!src) throw new Error(MESSAGES.notFromSheet);
      const token = await this.io.token();
      if (!token) throw new Error(MESSAGES.notSignedIn);
      let rows = [];
      try { rows = JSON.parse(await this.apiGet(valuesURL(src.spreadsheet, src.tab), token)).values || []; }
      catch (e) { if (e instanceof APIError) throw e; rows = []; }
      const header = rows[0];
      const lay = header && layout(header);
      if (!lay) throw new Error(MESSAGES.rowNotFound(src.tab));
      let r = -1;
      for (let i = 1; i < rows.length; i++) { const it = itemFromRow(lay, rows[i] || []); if (it && it.id === old.id) { r = i; break; } }
      if (r < 0) throw new Error(MESSAGES.rowNotFound(src.tab));
      const cols = Object.assign({}, lay.columns);
      let nextCol = header.length;
      const cells = [];
      const tab = quoted(src.tab);
      const put = (key, value, oldValue, name) => {
        if (value === oldValue) return;
        if (cols[key] == null) {
          if (!value) return;
          cols[key] = nextCol;
          cells.push({ range: `${tab}!${column(nextCol)}1`, value: name });
          nextCol++;
        }
        cells.push({ range: `${tab}!${column(cols[key])}${r + 1}`, value });
      };
      if (lay.kind === 'standard') {
        put('german', neu.german, old.german, 'German');
        put('english', neu.english, old.english, 'English');
        put('type', neu.type, old.type, 'Type');
        put('forms', neu.forms, old.forms, 'Plural / Forms');
        put('notes', neu.notes, old.notes, 'Notes');
      } else {
        const fc = lay.columns.from;
        const fromGerman = fc == null ? true : (rows[r].length > fc && String(rows[r][fc]).toLowerCase().startsWith('german'));
        put('german', neu.german, old.german, 'German');
        if (lay.columns.english != null) put('english', neu.english, old.english, 'English');
        else put(fromGerman ? 'translation' : 'search', neu.english, old.english, 'Translation');
        put('type', neu.type.toLowerCase(), old.type.toLowerCase(), 'Word type');
        put('forms', neu.forms, old.forms, 'Forms');
        put('notes', neu.notes, old.notes, 'Notes');
      }
      put('example', neu.example, old.example, 'Example');
      put('exampleEnglish', neu.exampleEnglish || '', old.exampleEnglish || '', 'Example English');
      put('similar', neu.similar || '', old.similar || '', 'Similar');
      put('opposite', neu.opposite || '', old.opposite || '', 'Opposite');
      put('meaning', neu.meaning || '', old.meaning || '', 'Bedeutung');
      if (cells.length) {
        const w = await this.io.http('POST', writeURL(src.spreadsheet), {
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: writeBody(cells) });
        if (w.status !== 200) throw new APIError(w.status, w.text, true);
      }
      return this.replace(old, neu);
    }

    /** Swaps a word in the library; if its German text changed, its review progress moves with it. */
    replace(old, neu) {
      const item = Object.assign({}, neu, { id: itemKey(neu.german) });
      if (item.id !== old.id) {
        for (const [k, v] of Object.entries(this.progress.cards)) {
          if (!k.startsWith(old.id + '|')) continue;
          this.progress.cards[item.id + k.slice(old.id.length)] = v;
          delete this.progress.cards[k];
        }
        this.saveProgress();
      }
      const lib = Object.assign({}, this.library, { items: this.library.items.slice() });
      const i = lib.items.findIndex((x) => x.id === old.id);
      if (i >= 0) lib.items[i] = item;
      this.apply(lib);
      return item.id;
    }

    importSheets(sheets) {
      this.apply(libraryFrom(sheets, null, [], this.now()));
      this.lastSyncMessage = `Imported ${this.library.items.length} words in ${this.library.chapters.length} decks.`;
      this.changed();
    }

    apply(lib) {
      this.library = lib;
      this.partsCache.clear(); this.itemsCache.clear(); this.statsCache.clear();
      this.reindex();
      this.io.save('library.json', libraryToJSON(lib));
      this.changed();
    }

    // Progress shared through a folder (iCloud for Windows, OneDrive…)
    /** Exchange review progress with the shared folder now. One exchange at a time; never rejects. */
    syncProgress() {
      clearTimeout(this.sharedPush);
      this.exchanging = (this.exchanging || Promise.resolve()).then(() => this.syncOnce());
      return this.exchanging;
    }
    async syncOnce() {
      if (!this.hasFolder) return;
      let shared = null, error = null;
      try { shared = await this.exchange(); } catch (e) { error = e.message || String(e); }
      if (!this.hasFolder) return;   // turned off meanwhile
      if (shared) {
        if (hasNews(shared, this.progress)) { mergeProgress(this.progress, shared); this.saveLocally(); }   // answers given meanwhile are newer and win
        this.progressSyncedAt = this.now();
      }
      this.progressSyncError = error;
      this.changed();
    }
    get hasFolder() { return !!(this.io.hasShared && this.io.hasShared()); }

    /** Merges this device's progress with the folder's file, writes the result back if it adds anything, and returns it. */
    async exchange() {
      for (let attempt = 0; attempt < 4; attempt++) {
        const mine = { cards: Object.assign({}, this.progress.cards), updatedAt: this.progress.updatedAt };
        const r = await this.io.readShared();
        let adds = true;
        if (r.state === 'ok') {
          // Never overwrite a file that can't be read: it may hold the other device's reviews.
          const remote = strictProgress(r.data);
          if (!remote) throw new Error(MESSAGES.sync.unreadable);
          adds = hasNews(mine, remote);
          mergeProgress(mine, remote);
        } else if (r.state !== 'missing') throw new Error(MESSAGES.sync[r.state] || MESSAGES.sync.noAccess);
        if (!adds) return mine;
        const w = await this.io.writeShared(progressToJSON(mine), r.stamp ?? null);
        if (w === 'ok') return mine;
        if (w !== 'changed') break;   // 'changed': another device's version arrived while merging, so merge again
      }
      throw new Error(MESSAGES.sync.failed);
    }

    folderChanged() { clearTimeout(this.sharedPush); this.progressSyncedAt = null; this.progressSyncError = null; this.changed(); return this.syncProgress(); }

    /** Every answer is saved on this device straight away; the shared folder follows a few seconds later. */
    saveProgress() {
      this.saveLocally();
      if (!this.hasFolder) return;
      clearTimeout(this.sharedPush);
      this.sharedPush = setTimeout(() => this.syncProgress(), this.io.pushDelay ?? 4000);
    }
    saveLocally() { this.statsCache.clear(); this.io.save('progress.json', progressToJSON(this.progress)); }
  }

  return {
    TYPE, WORD_TYPES, typeInfo, wordType, gender, itemKey, DIRECTIONS, directionShort, directionLabel, cardKey, cardID,
    levelOf, levels, deckID, deckContains, deckFullTitle,
    FSRS, RATINGS, RATING_LABEL, newCard, DISTANT_PAST, isoDate, parseDate,
    cardFromJSON, cardToJSON, progressFromJSON, progressToJSON, mergeProgress, hasNews, strictProgress, parseRelated,
    spreadsheetID, sheetURL, exportURL, layout, itemFromRow, verbFormsFromWortBar, isLookupTabName, libraryFrom, libraryToJSON, libraryFromJSON,
    quoted, column, pathEscaped, fetchURL, tabsURL, valuesURL, writeURL, writeBody, parseSheets, APIError,
    TENSES, tenseEnglish, PRONOUNS, verbParts, refine, tenses, displayInfinitive, fullInfinitive, prepositionSlot, EnglishVerb, firstMeaning, WIKTIONARY_UA, wiktionaryURL, parseWiktionary,
    speakable, capitalizedFirst, Store, MESSAGES,
    LISTEN_MODES, LISTEN_ORDERS, LISTEN_SKIPS, listenSpeechRate, ListenPlayer,
  };
});
