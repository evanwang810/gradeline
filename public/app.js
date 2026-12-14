/* Gradeline: the page. Talks to one data source (see API below), keeps everything in memory,
   and redraws instantly. Grade math lives in core.js, charts in charts.js. */
(() => {
  'use strict';
  const GV = window.GV;
  const { h, fmtNum, fmtDate, num, letterClass } = GV;
  const $ = (id) => document.getElementById(id);
  // Replace an element's children; skips empty values and flattens lists.
  const setKids = (el, ...kids) => el['replace' + 'Children'](...kids.flat(3).filter((x) => x !== null && x !== undefined && x !== false));
  const t0 = performance.now();

  // Where grades come from: the same address that served this page. That is either the small
  // program on this computer (server.js) or the hosted Worker (hosted/); both answer the same /api.
  const API = '';
  const hosted = () => !!st.srv && st.srv.edition === 'hosted';
  const curRev = () => (st.srv && st.srv.cur ? st.srv.cur.rev : -1);
  const TOKEN = (document.querySelector('meta[name="app-token"]') || {}).content || '';

  // ---------- preferences (kept in this browser) ----------
  const PREFS_KEY = 'gradeline.prefs';
  const DEFAULT_CUTOFFS = Object.freeze({ A: 90, B: 80, C: 70, D: 60 });
  const BONUS_CHOICES = [0, 0.5, 1];
  function validCutoffs(c) {
    return !!c && ['A', 'B', 'C', 'D'].every((L) => Number.isFinite(c[L]) && c[L] > 0 && c[L] <= 100) && c.A > c.B && c.B > c.C && c.C > c.D;
  }
  // Settings from storage or from a backup, with anything unknown or out of range put back to its default.
  // Glass (with real refraction where the browser can do it) on computers with the muscle for it; Flat elsewhere.
  const VERSION = '0.3';
  const REPO = 'https://github.com/evanwang810/gradeline';
  // The small GitHub mark, drawn here (the page allows no outside images).
  const githubMark = () => {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'gh-mark');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z');
    svg.append(path);
    return svg;
  };
  const DEFAULT_LOOK = (navigator.hardwareConcurrency || 4) >= 6 ? 'glass' : 'flat';
  // Backgrounds to pick from (drawn in CSS), besides a picture of your own.
  const WALLS = [['none', 'Plain'], ['aurora', 'Aurora'], ['ember', 'Ember'], ['ocean', 'Ocean'], ['dusk', 'Dusk'], ['grid', 'Grid']];
  const WALL_KEY = 'gradeline.wall'; // your own picture, shrunk, kept in this browser only
  function cleanPrefs(saved) {
    const p = { name: '', share: null, onboarded: false, bonusAP: 1, bonusHonors: 0.5, showWeighted: true, motion: 'full', theme: 'dark', look: DEFAULT_LOOK, wall: 'none', wallDim: 40, hide: false, ...saved };
    if (!['dark', 'light', 'system'].includes(p.theme)) p.theme = 'dark';
    if (!['flat', 'glass', 'fast'].includes(p.look)) p.look = 'flat';
    if (!WALLS.some(([id]) => id === p.wall) && p.wall !== 'custom') p.wall = 'none';
    p.hide = !!p.hide;
    p.wallDim = Number.isFinite(p.wallDim) ? Math.max(0, Math.min(80, Math.round(p.wallDim))) : 40;
    if (!['full', 'reduced', 'off'].includes(p.motion)) p.motion = 'full';
    if (!BONUS_CHOICES.includes(p.bonusAP)) p.bonusAP = 1;
    if (!BONUS_CHOICES.includes(p.bonusHonors)) p.bonusHonors = 0.5;
    p.name = String(p.name || '').slice(0, 40);
    p.cutoffs = validCutoffs(saved.cutoffs) ? { ...saved.cutoffs } : { ...DEFAULT_CUTOFFS };
    p.showWeighted = p.showWeighted !== false;
    p.showRecorded = saved.showRecorded === true;
    // Class levels the student set by hand: { [class title]: 'regular' | 'honors' | 'ap' | 'skip' }.
    p.levels = {};
    if (saved.levels && typeof saved.levels === 'object') {
      for (const [title, level] of Object.entries(saved.levels)) if (GV.LEVELS.includes(level)) p.levels[title] = level;
    }
    return p;
  }
  const prefs = (() => {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(PREFS_KEY) || localStorage.getItem('tally.prefs') || '{}') || {}; } catch { /* defaults */ }
    return cleanPrefs(saved);
  })();
  // Whether this browser had settings of its own when the page opened (it may have cleared its storage).
  const hadPrefs = (() => { try { return localStorage.getItem(PREFS_KEY) !== null; } catch { return false; } })();
  const savePrefs = () => {
    prefs.savedAt = Date.now();
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* optional */ }
    keepPush({ prefs });
  };
  // The settings a backup carries. Not the class-averages answer: that is asked again on each site.
  const BACKUP_PREFS = ['name', 'theme', 'look', 'motion', 'bonusAP', 'bonusHonors', 'showWeighted', 'showRecorded', 'cutoffs', 'levels', 'wall', 'wallDim', 'hide'];
  // One object for the whole session; Settings changes it in place, so every view sees the new scale.
  const CUT = prefs.cutoffs;
  const systemCalm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const calm = () => systemCalm || prefs.motion !== 'full' || (prefs.look === 'fast' && !$('app').hidden);
  const lightQuery = matchMedia('(prefers-color-scheme: light)');
  function applyLook() {
    const root = document.documentElement;
    const landing = $('app').hidden; // the landing page always wears the Glass style, whatever you picked
    const classic = !landing && !!prefs.classic && !!window.GVClassic; // classic mode: a full reskin, light only
    const fast = !landing && prefs.look === 'fast';
    root.dataset.theme = classic ? 'light' : prefs.theme === 'system' ? (lightQuery.matches ? 'light' : 'dark') : prefs.theme;
    root.dataset.look = classic ? 'classic' : landing ? 'glass' : prefs.look;
    root.dataset.motion = systemCalm || fast ? 'off' : prefs.motion; // Performance: nothing moves
    root.dataset.hide = prefs.hide && !landing ? 'on' : 'off'; // grades blurred until you point at them
    const eye = $('hide-btn');
    if (eye) { eye.setAttribute('aria-pressed', String(!!prefs.hide)); eye.title = prefs.hide ? 'Show grades' : 'Hide grades'; eye.setAttribute('aria-label', eye.title); }
    // The background behind everything: one of the presets, or your own picture.
    let picture = '';
    if (prefs.wall === 'custom') { try { picture = localStorage.getItem(WALL_KEY) || ''; } catch { picture = ''; } }
    root.dataset.wall = classic || fast || landing || (prefs.wall === 'custom' && !picture) ? 'none' : prefs.wall;
    root.style.setProperty('--wall-dim', String(prefs.wallDim / 100));
    const wall = $('wall');
    if (wall) wall.style.backgroundImage = picture && !classic && !landing ? `url("${picture}")` : '';
    const homeLink = $('nav-home');
    if (homeLink && homeLink.lastChild) homeLink.lastChild.textContent = classic ? 'Grade Book' : 'Overview';
    if (window.GVGlass) window.GVGlass.sync();
  }
  applyLook();
  lightQuery.addEventListener('change', applyLook);

  // ---------- state: all in memory, so moving around never waits on the network ----------
  const st = {
    srv: null, demo: false,
    book: null, bookKey: 'cur', curBook: null,
    diff: {}, changed: new Map(), fetchedAt: 0,
    edits: new Map(),   // class key -> { over: Map(id -> {earned?, possible?, ts?, dev?, dropped?}), added: [] }
    hyp: new Set(),     // class keys with hypothetical mode on
    selCat: new Map(),  // class key -> category being looked at
    periods: new Map(), index: [],
    pendingRender: false, loadingPeriod: null, checking: false, failures: 0, first: true, layoutText: '',
    classic: null,      // classic mode, while it is open: { close, redraw }
  };

  // ---------- formatting ----------
  const pct1 = (p) => (p === null || p === undefined ? '—' : `${p.toFixed(1)}%`);
  const pct2 = (p) => (p === null || p === undefined ? '—' : `${p.toFixed(2)}%`);
  const signedPct = (d, digits = 2) => `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(digits)}%`;
  const k = (i) => `k${i % 8}`;
  const barV = (p) => (p === null || p === undefined ? 0 : Math.max(0, Math.min(1, p / 100)));
  const sentence = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s);
  // "AP Calculus AB (MA501)" -> "AP Calculus AB"; the code goes in the details line instead.
  const titleOf = (c) => c.title.replace(/\s*\((?=[^)]*\d)[A-Za-z0-9.\- ]{3,14}\)\s*$/, '') || c.title;
  const codeOf = (c) => { const m = /\(((?=[^)]*\d)[A-Za-z0-9.\- ]{3,14})\)\s*$/.exec(c.title); return m ? m[1] : ''; };
  const deltaEl = (d) => (d === null || d === undefined || Math.abs(d) < 0.005 ? null : h('span', { class: `delta ${d > 0 ? 'up' : 'down'}` }, signedPct(d)));
  const dateInput = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const HELP_HINT = 'Open Settings and choose "Something look wrong?" under Help.';

  // ---------- talking to the data source ----------
  async function api(path, body = {}, opts = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-App-Token': TOKEN },
        body: JSON.stringify(body),
        cache: 'no-store',
        keepalive: opts.keepalive === true,
      });
    } catch {
      const err = new Error(hosted() ? 'Could not reach Gradeline. Check your internet connection.'
        : 'Gradeline is not running on this computer. Start it again and reload this page.');
      err.offline = true;
      throw err;
    }
    let data = null;
    try { data = await res.json(); } catch { /* handled below */ }
    // The sign-in ended (signed out on another device, or it expired): back to the sign-in page.
    if (res.status === 401 && data && data.phase === 'signedout') applyServer({ ...data, error: null });
    if (res.status === 403) {
      // The program was restarted, so this page's key is stale. Reload once to get the new one.
      let last = 0;
      try { last = Number(sessionStorage.getItem('reloadAt') || 0); } catch { /* optional */ }
      if (Date.now() - last > 10000) {
        try { sessionStorage.setItem('reloadAt', String(Date.now())); } catch { /* optional */ }
        location.reload();
      }
      throw new Error('This page is out of date. Reload it.');
    }
    if (!res.ok || !data) throw Object.assign(new Error((data && data.error) || `Request failed (${res.status}).`), { status: res.status });
    return data;
  }

  const safeParse = (payload) => { try { return GV.parsePayload(payload); } catch { return null; } };

  // ---------- kept in this browser ----------
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch { /* optional */ } },
  };
  const acctOf = (srv) => (srv && srv.account ? `${srv.account.host}|${srv.account.user}`.toLowerCase() : null);

  // ---------- a second copy of the history and settings ----------
  // Browsers sometimes clear their storage. On the edition that runs on your own computer, the history
  // and settings are also kept next to the saved login, encrypted, and come back from there.
  // On the website they stay in this browser unless you turn on "Sync across devices" in Settings: then
  // the server keeps a sealed copy, and any device you sign in on gets it.
  const keepState = { timer: 0, queue: {}, srv: null, on: false, seen: null };
  const keeps = (srv) => !!srv && (srv.edition === 'local' || keepState.on);
  function keepPush(part) {
    const srv = st.srv || keepState.srv;
    if (!keeps(srv) || st.demo) return;
    if ('history' in part) {
      keepState.queue.account = part.account;
      keepState.queue.history = part.history;
      if (part.history === null) keepState.queue.replace = true; // deleted on purpose: don't merge it back
    }
    if ('prefs' in part) keepState.queue.prefs = part.prefs;
    clearTimeout(keepState.timer);
    keepState.timer = setTimeout(() => {
      const body = keepState.queue;
      keepState.queue = {};
      api('/api/keep', body).catch(() => {});
    }, 600);
  }
  function adoptKeep(kept, srv) {
    if (!kept || !srv) return;
    if (srv.edition !== 'local') {
      if (!kept.sync) return;
      keepState.on = true;
    }
    keepState.seen = kept;
    keepState.srv = srv;
    // Settings: the copy on disk wins if this browser had none of its own, or an older one.
    if (kept.prefs && typeof kept.prefs === 'object' && (!hadPrefs || (kept.prefsAt || 0) > (prefs.savedAt || 0))) {
      const next = cleanPrefs({ ...kept.prefs });
      Object.assign(CUT, next.cutoffs);
      Object.assign(prefs, next, { cutoffs: CUT });
      try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* optional */ }
      applyLook();
    } else if (hadPrefs) {
      keepPush({ prefs });
    }
    // History: both copies, merged, then the result is kept in both places.
    const acct = acctOf(srv);
    if (!acct) return;
    const key = `gradeline.history.${acct}`;
    const mine = store.get(key);
    const merged = kept.history ? GV.mergeHistory(mine, GV.cleanHistory(kept.history)).history : mine;
    if (!merged) return;
    store.set(key, merged);
    // Sent back only when this browser knew something the other copy did not.
    const same = kept.history && kept.history.events.length === merged.events.length && (kept.history.snapAt || 0) >= (merged.snapAt || 0);
    if (!same && (!kept.history || (mine && mine.events && mine.events.length))) keepPush({ account: acct, history: merged });
  }
  const deviceMode = () => !!st.srv && st.srv.mode === 'device';

  // "Only on this device" (hosted): the server keeps no grades, so this browser keeps the last ones,
  // which also makes opening the page instant. "Seen" (for the new-grade markers) lives here too.
  function withDeviceCache(srv) {
    const acct = acctOf(srv);
    if (!acct) return srv;
    const key = `gradeline.device.${acct}`;
    const cache = store.get(key) || {};
    if (srv.cur && srv.cur.payload) {
      const same = cache.payload && JSON.stringify(cache.payload) === JSON.stringify(srv.cur.payload);
      const next = { payload: srv.cur.payload, rev: same ? cache.rev : srv.cur.rev, at: srv.cur.fetchedAt, seen: cache.seen || srv.cur.payload };
      if (!store.set(key, next)) store.set(key, { ...next, seen: null }); // too big for this browser: skip "seen"
      return { ...srv, cur: { rev: next.rev, fetchedAt: next.at, payload: same && st.book ? undefined : next.payload }, seen: same && st.book ? undefined : next.seen };
    }
    if (cache.payload) return { ...srv, cur: { rev: cache.rev, fetchedAt: cache.at, payload: st.book ? undefined : cache.payload }, seen: st.book ? undefined : cache.seen };
    return srv;
  }
  function markSeenOnDevice() {
    const key = `gradeline.device.${acctOf(st.srv)}`;
    const cache = store.get(key);
    if (cache && cache.payload) store.set(key, { ...cache, seen: cache.payload });
  }

  // ---------- grade history: kept by this browser (and synced only if you turn that on) ----------
  // Every time Gradeline sees your grades, it compares them with what it saw last time and writes
  // down what was posted, changed or taken down, and when. "Check for me" adds what the server
  // noticed while you were away, with the exact time.
  const historyKey = () => `gradeline.history.${acctOf(st.srv)}`;
  const loadHistory = () => (acctOf(st.srv) ? store.get(historyKey()) : null) || { since: null, snapAt: null, snap: null, events: [] };
  function noteHistory(book, at, fromServer) {
    if (st.demo || !acctOf(st.srv)) return;
    const hist = loadHistory();
    const fresh = (e) => !hist.snapAt || e.at > hist.snapAt;
    const known = new Set(hist.events.filter(fresh).map((e) => `${e.course}|${e.id}|${e.to}`));
    const before = hist.events.length;
    const isNew = !hist.since;
    const add = (e) => {
      const k2 = `${e.course}|${e.id}|${e.to}`;
      if (!known.has(k2)) { known.add(k2); hist.events.push(e); }
    };
    for (const e of fromServer || []) if (e && e.course && e.at > (hist.snapAt || 0)) add(e);
    for (const e of GV.changesSince(hist.snap, book)) add({ ...e, at });
    hist.events.sort((x, y) => x.at - y.at);
    if (hist.events.length > 5000) hist.events = hist.events.slice(-5000);
    hist.since = hist.since || at;
    hist.snap = GV.snapshot(book);
    hist.snapAt = at;
    store.set(historyKey(), hist);
    // The website's synced copy only hears about real changes; this computer's own copy hears every time.
    if (!hosted() || isNew || hist.events.length !== before) keepPush({ account: acctOf(st.srv), history: hist });
  }

  function applyServer(srv) {
    // The website says whether sync is on, and hands over the synced copy when it has one.
    if (srv.edition === 'hosted' && typeof srv.sync === 'boolean') {
      keepState.on = srv.sync;
      if (srv.keep && srv.keep !== keepState.seen && !st.demo) adoptKeep(srv.keep, srv);
    }
    if (srv.phase === 'ready' && srv.mode === 'device') srv = withDeviceCache(srv);
    const prevSrv = st.srv;
    st.srv = srv.cur && !srv.cur.payload && prevSrv && prevSrv.cur ? { ...srv, cur: { ...srv.cur, payload: prevSrv.cur.payload }, seen: prevSrv.seen } : srv;
    if (st.demo) return;
    if (srv.phase !== 'ready') {
      if (srv.phase === 'signedout' && $('signin').hidden) {
        resetLocal();
        showSignin();
      }
      return;
    }
    showApp();
    st.fetchedAt = srv.cur ? srv.cur.fetchedAt : 0;
    if (srv.cur && srv.cur.payload) {
      try {
        const book = GV.parsePayload(srv.cur.payload);
        noteHistory(book, srv.cur.fetchedAt || Date.now(), srv.events);
        setBook(book, srv.seen ? safeParse(srv.seen) : null);
      } catch (err) {
        st.layoutText = GV.layoutText(srv.cur.payload);
        updateSync();
        setNotice(`${err.message} ${HELP_HINT}`);
        return;
      }
    }
    if (!st.book) {
      setKids($('view'), h('div', { class: 'first-load' }, h('span', { class: 'pulse-dot' }),
        srv.error ? srv.error.message : 'Getting your grades from your district…'));
    }
    updateSync();
    updateNotice();
    if (!prefs.onboarded && st.book) startOnboarding();
    else if (prefs.classic && st.book && !window.GVClassic) setClassic(true); // classic mode stays on until you leave it
  }

  function setBook(book, seenBook) {
    const prev = st.curBook;
    st.changed = new Map();
    if (prev && prev.currentName === book.currentName) {
      const before = new Map(prev.courses.map((c) => [c.key, GV.gradeInfo(c).pct]));
      for (const c of book.courses) {
        const to = GV.gradeInfo(c).pct;
        const from = before.get(c.key);
        if (from !== undefined && from !== null && to !== null && Math.abs(from - to) > 0.004) st.changed.set(c.key, { from, to });
      }
    }
    st.curBook = book;
    st.diff = seenBook && seenBook.currentName === book.currentName ? GV.diffBooks(seenBook, book) : {};
    if (st.bookKey === 'cur') {
      st.book = book;
      st.index = GV.buildIndex(book);
    }
    render({ keepScroll: !st.first });
  }

  // One request stays open; the server answers it the moment anything changes.
  // It rests while the tab is hidden and picks up whatever it missed when the tab comes back.
  const whenVisible = () => new Promise((resolve) => {
    if (document.visibilityState === 'visible') return resolve();
    const on = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', on);
      resolve();
    };
    document.addEventListener('visibilitychange', on);
  });
  async function waitLoop() {
    for (;;) {
      await whenVisible();
      if (deviceMode() || st.demo) {
        // Device-only: nothing on the server to wait for; check on the same schedule while the page is open.
        if (deviceMode() && Date.now() - st.fetchedAt > (st.srv.everyMin || 15) * 60000) await refreshNow();
        await new Promise((r) => setTimeout(r, 30000));
        continue;
      }
      try {
        const srv = await api('/api/wait', { version: st.srv ? st.srv.version : 0, rev: curRev() });
        st.failures = 0;
        applyServer(srv);
      } catch (err) {
        st.failures += 1;
        if (err.offline && st.failures >= 2) setNotice(err.message);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  // ---------- chrome ----------
  function updateSync() {
    const btn = $('sync');
    const srv = st.srv || {};
    const busy = !!srv.refreshing || st.checking;
    btn.classList.toggle('busy', busy || !!st.loadingPeriod);
    btn.classList.toggle('bad', !!srv.error && !busy);
    btn.disabled = st.demo;
    let text;
    if (st.demo) text = 'Demo data';
    else if (st.loadingPeriod) text = `Getting ${st.loadingPeriod}…`;
    else if (busy) text = st.fetchedAt ? 'Checking…' : 'Getting your grades…';
    else if (srv.error) text = 'Could not check just now';
    else if (!st.fetchedAt) text = 'Not loaded yet';
    else text = `Updated ${GV.relTime(st.fetchedAt)}`;
    $('sync-text').textContent = text;
    const every = srv.everyMin || 15;
    btn.title = st.demo ? 'Sample grades, not yours'
      : !hosted() ? `Checks every ${every} minutes. Click to check now.`
      : srv.background ? `Checks every ${every} minutes, even with this page closed. Click to check now.`
      : `Checks every ${every} minutes while this page is open. Click to check now.`;
  }
  function setNotice(text) {
    $('notice').textContent = text || '';
    $('notice').hidden = !text;
  }
  function updateNotice() {
    const srv = st.srv || {};
    if (st.demo) return setNotice('');
    if (srv.error && srv.error.auth) return setNotice(`Your district did not accept the saved login (${srv.error.message}). Sign out in Settings and sign in again.`);
    if (srv.error) return setNotice(`${srv.error.message} Showing your grades from ${st.fetchedAt ? GV.relTime(st.fetchedAt) : 'earlier'}.`);
    if (st.book && st.book.unread) return setNotice(`Some scores could not be read from the way your district sends them. ${HELP_HINT}`);
    return setNotice('');
  }
  function updateMe() {
    const acct = st.srv && st.srv.account;
    const name = prefs.name || (st.demo ? 'Demo' : acct ? acct.user : '');
    $('me-name').textContent = name || 'You';
    $('me-sub').textContent = st.demo ? 'Sample grades' : acct ? acct.host : '';
    $('me-avatar').textContent = (name || '?').trim().charAt(0).toUpperCase();
    $('me-where').textContent = st.demo ? 'You are looking at sample grades.'
      : acct ? `${acct.user} at ${acct.host}` : '';
    $('me-signout').textContent = st.demo ? 'Leave demo' : 'Sign out';
  }

  // The account button at the bottom of the sidebar opens a small menu with Sign out.
  function closeMe() {
    $('me-menu').hidden = true;
    $('me').setAttribute('aria-expanded', 'false');
  }
  $('me').addEventListener('click', () => {
    const open = $('me-menu').hidden;
    $('me-menu').hidden = !open;
    $('me').setAttribute('aria-expanded', String(open));
    if (open) $('me-signout').focus();
  });
  $('me-signout').addEventListener('click', () => { closeMe(); signOut(); });
  addEventListener('pointerdown', (ev) => { if (!$('me-menu').hidden && !ev.target.closest('.me-wrap')) closeMe(); });
  $('me-menu').addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { closeMe(); $('me').focus(); } });
  function showApp() {
    const fromSignin = !$('signin').hidden;
    $('signin').hidden = true;
    $('app').hidden = false;
    applyLook();
    // Coming from the sign-in page, the grades fade in; on a normal open they are simply there.
    if (fromSignin && !calm()) {
      $('app').classList.remove('enter');
      void $('app').offsetWidth;
      $('app').classList.add('enter');
    }
    updateMe();
  }
  function showSignin() {
    $('app').hidden = true;
    $('signin').hidden = false;
    applyLook();
    const can = !st.srv || st.srv.canRemember;
    $('remember').disabled = !can;
    if (hosted()) {
      for (const el of $('signin').querySelectorAll('[data-hosted]')) el.textContent = el.dataset.hosted;
      $('remember-row').hidden = true;
    } else if (!can) {
      $('remember').checked = false;
      $('remember-note').textContent = 'Only available on Windows.';
    }
    for (const el of $('signin').querySelectorAll('[data-hosted-only]')) el.hidden = !hosted();
    loadDistrict();
    // Straight to the first empty box, but not on phones, where that would throw up the keyboard over the page.
    if (matchMedia('(pointer: fine)').matches) {
      (!picked && !$('district').value ? $('district') : !$('username').value ? $('username') : $('password')).focus({ preventScroll: true });
    }
  }

  function renderSidebar() {
    const b = st.book;
    const r = parseRoute();
    $('nav-home').classList.toggle('on', r.name === 'home');
    $('nav-settings').classList.toggle('on', r.name === 'settings');
    $('tab-home').classList.toggle('on', r.name === 'home');
    $('tab-classes').classList.toggle('on', r.name === 'class');
    $('tab-settings').classList.toggle('on', r.name === 'settings');
    if (!b) { setKids($('side-classes')); return; }
    setKids($('side-classes'), b.courses.map((c, ci) => {
      const info = GV.gradeInfo(c, CUT);
      return h('a', { class: `sc ${k(ci)} ${letterClass(info.letter)}` + (r.name === 'class' && r.ci === ci ? ' on' : ''), href: `#/c/${ci}`, title: c.title },
        h('span', { class: 'sc-dot' }), h('span', { class: 'sc-name' }, titleOf(c)), h('span', { class: 'sc-pct' }, info.pct === null ? '—' : info.pct.toFixed(1)));
    }));
  }

  // Count a number to its new value. Only used when a grade really changed.
  function tween(el, from, to, fmt) {
    if (calm() || document.hidden) { el.textContent = fmt(to); return; }
    el.textContent = fmt(from);
    const start = performance.now();
    let done = false;
    const step = (now) => {
      if (done) return;
      const t = Math.min(1, (now - start) / 900);
      el.textContent = fmt(from + (to - from) * (1 - (1 - t) ** 4));
      if (t < 1 && (el.isConnected || now - start < 100)) requestAnimationFrame(step); else done = true;
    };
    requestAnimationFrame(step);
    // If the window is not drawing frames (covered, minimized), still land on the right number.
    setTimeout(() => { if (!done) { done = true; el.textContent = fmt(to); } }, 1000);
  }
  // A number that remembers what it last showed: when it changes, it glides to the new value
  // instead of jumping. The first time it appears it is simply there, so opening the page stays instant.
  const lastShown = new Map();
  function glide(key, value, fmt, cls) {
    const el = h('span', { class: cls }, fmt(value));
    const from = lastShown.get(key);
    if (value === null || value === undefined) return el;
    lastShown.set(key, value);
    if (from !== undefined && from !== null && Math.abs(from - value) > 1e-6) tween(el, from, value, fmt);
    return el;
  }

  const tip = $('tip');
  function showTip(evt, ...kids) {
    setKids(tip, kids);
    tip.hidden = false;
    const w = tip.offsetWidth;
    const ht = tip.offsetHeight;
    tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, evt.clientX + 16))}px`;
    tip.style.top = `${Math.max(8, evt.clientY - ht - 14)}px`;
  }
  const hideTip = () => { tip.hidden = true; };

  // ---------- routing ----------
  function parseRoute() {
    if (location.hash === '#/settings') return { name: 'settings' };
    if (location.hash === '#/arcade') return { name: 'arcade' };
    const m = /^#\/c\/(\d+)(?:\/a\/(.+))?$/.exec(location.hash);
    if (m) {
      let focus = null;
      try { focus = m[2] ? decodeURIComponent(m[2]) : null; } catch { /* ignore */ }
      return { name: 'class', ci: Number(m[1]), focus };
    }
    return { name: 'home' };
  }
  const go = (hash) => { if (location.hash === hash) render({ force: true, transition: true }); else location.hash = hash; };

  let disposeView = null;
  let renderTurn = 0;
  function render(opts = {}) {
    if (!st.book || $('app').hidden) return;
    const view = $('view');
    // Never pull an input out from under someone who is typing; redraw when they leave it.
    const active = document.activeElement;
    if (!opts.force && active && view.contains(active) && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)) {
      st.pendingRender = true;
      return;
    }
    st.pendingRender = false;
    const route = parseRoute();
    const classic = !!prefs.classic && window.GVClassic;
    const built = route.name === 'settings' ? viewSettings()
      : route.name === 'arcade' ? viewArcade()
      : route.name === 'class' && st.book.courses[route.ci] ? (classic ? classic.course(classicApp(), route.ci, route.focus) : viewClass(route.ci, route.focus))
      : classic ? classic.home(classicApp()) : viewHome();
    const keep = opts.keepScroll ? scrollY : 0;
    if (disposeView) disposeView();
    disposeView = built.dispose || null;
    hideTip();
    view.className = st.first || opts.transition ? 'animate' : '';
    // A page that fades in is swapped a moment later. If something newer was drawn in the meantime,
    // the late one must not land on top of it.
    const turn = ++renderTurn;
    const swapIn = () => {
      if (turn !== renderTurn) return;
      setKids(view, built.el);
      if (built.mounted) built.mounted();
      scrollTo(0, keep);
    };
    // Moving between pages: the old one fades into the new one (where the browser can do that).
    // Everything after this line only reads the route, never the page, so it is safe either way.
    if (opts.transition && !st.first && document.startViewTransition && !calm() && document.visibilityState === 'visible') {
      // The fade is a nicety, never a wait: if the browser has not swapped the page within a moment
      // (a window that is not being drawn, say), it is swapped anyway.
      let done = false;
      const once = () => { if (!done) { done = true; swapIn(); } };
      try {
        const vt = document.startViewTransition(once);
        for (const step of [vt.ready, vt.finished, vt.updateCallbackDone]) if (step) step.catch(() => {});
      } catch { once(); }
      setTimeout(once, 180);
    } else swapIn();
    renderSidebar();
    const here = route.name === 'class' ? st.book.courses[route.ci] : null;
    setKids($('crumb'), here
      ? [h('a', { href: '#/' }, classic ? 'Grade Book' : 'Overview'), h('span', { class: 'crumb-sep', 'aria-hidden': 'true' }, '/'), h('b', null, titleOf(here))]
      : h('b', null, route.name === 'settings' ? 'Settings' : route.name === 'arcade' ? 'Arcade' : classic ? 'Grade Book' : 'Overview'));
    if (window.GVGlass) window.GVGlass.sync();
    if (st.first) {
      st.first = false;
      performance.mark('grades-shown');
      window.__gradelineFirstPaintMs = Math.round(performance.now() - t0);
    }
    st.changed = new Map();
    document.title = route.name === 'settings' ? 'Settings · Gradeline'
      : route.name === 'class' && st.book.courses[route.ci] ? `${titleOf(st.book.courses[route.ci])} · Gradeline` : 'Gradeline';
  }

  // ---------- home ----------
  function periodSelect() {
    const b = st.curBook;
    if (!b || b.periods.length < 2 || st.demo) return null;
    const value = st.bookKey === 'cur' ? b.currentIndex : st.bookKey;
    return h('select', { class: 'fld period', 'aria-label': 'Reporting period', onchange: (ev) => changePeriod(ev.target), onpointerenter: prefetchPeriods, onfocus: prefetchPeriods },
      b.periods.map((p) => h('option', { value: p.index, selected: p.index === value }, p.name)));
  }

  // Reaching for the period picker is a good sign another period is wanted: fetch them now, one at a
  // time, so the switch itself is instant.
  let prefetching = false;
  async function prefetchPeriods() {
    const b = st.curBook;
    if (prefetching || !b || st.demo) return;
    prefetching = true;
    try {
      for (const per of b.periods) {
        if (per.index === b.currentIndex || st.periods.has(per.index)) continue;
        const got = await api('/api/period', { period: Number(per.index) });
        st.periods.set(per.index, GV.parsePayload(got.payload));
      }
    } catch { /* it will be fetched when picked */ } finally { prefetching = false; }
  }

  function viewHome() {
    const b = st.book;
    const isCur = st.bookKey === 'cur';
    const feed = GV.recent(b);
    const isNew = (r) => { const d = isCur && st.diff[r.course.key]; return !!d && (d.newIds.has(r.a.id) || d.updated.has(r.a.id)); };
    const newCount = feed.filter(isNew).length;
    let i = 0;
    const nx = () => ({ '--i': String(Math.min(i++, 16)) });
    const hr = new Date().getHours();
    const greet = `${hr < 5 ? 'Up late' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'}${prefs.name ? `, ${prefs.name}` : ''}`;

    const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    const head = h('header', { class: 'page-head reveal', style: nx() },
      h('div', null,
        h('p', { class: 'home-date' }, today),
        h('h1', null, greet),
        h('p', { class: 'sub' }, st.demo ? 'Demo data, not your real grades'
          : newCount ? h('span', { class: 'new-line' }, h('span', { class: 'pulse-dot' }), `${newCount} new grade${newCount === 1 ? '' : 's'} since you last looked`)
            : `${b.currentName || 'This period'} · nothing new since you last looked`)),
      periodSelect());

    const g = GV.gpa(b.courses, CUT, false, undefined, prefs.levels);
    const gw = prefs.showWeighted ? GV.gpa(b.courses, CUT, true, { ap: prefs.bonusAP, honors: prefs.bonusHonors }, prefs.levels) : null;
    const infos = b.courses.map((c) => GV.gradeInfo(c, CUT)).filter((x) => x.pct !== null);
    const avg = infos.length ? infos.reduce((t, x) => t + x.pct, 0) / infos.length : null;
    const two = (v) => (v === null || v === undefined ? '—' : v.toFixed(2));
    const avgLetter = avg === null ? null : GV.letterFor(avg, CUT);
    const tally = ['A', 'B', 'C', 'D', 'F'].map((L) => [L, infos.filter((x) => (x.letter || '')[0] === L).length]).filter(([, n]) => n).map(([L, n]) => `${n} ${L}`).join(' · ');
    const kpi = (label, value, sub) => h('div', { class: 'kpi' }, h('span', { class: 'label' }, label), h('b', { class: 'kpi-v' }, value), h('small', null, sub));
    const kpis = h('section', { class: `kpis reveal ${avgLetter ? letterClass(avgLetter) : ''}`, style: nx() },
      h('div', { class: 'kpi kpi-main' },
        h('span', { class: 'label' }, 'Average'),
        h('div', { class: 'kpi-big' }, glide('avg', avg, pct1, 'kpi-pct'), avgLetter ? h('span', { class: `hero-letter ${letterClass(avgLetter)}` }, avgLetter) : null),
        h('small', null, infos.length ? `${tally || 'No letters yet'} across ${infos.length} class${infos.length === 1 ? '' : 'es'}` : 'No grades yet')),
      kpi('GPA', glide('gpa', g ? g.value : null, two), g ? `Unweighted · ${g.n} classes` : 'No grades yet'),
      prefs.showWeighted ? kpi('Weighted GPA', glide('wgpa', gw ? gw.value : null, two), `AP +${prefs.bonusAP} · Honors +${prefs.bonusHonors}`) : null,
      kpi('New grades', String(newCount), newCount ? 'since you last looked' : 'nothing new'));

    const trend = homeTrend(nx);
    const classes = h('section', { class: 'home-main' },
      h('section', { class: 'card gb reveal', style: nx() },
        h('div', { class: 'gb-head' },
          h('span', { class: 'gb-h1' }, h('h2', { class: 'label' }, 'Classes'), h('span', { class: 'count' }, String(b.courses.length))),
          h('span', { class: 'label gb-col' }, 'Trend'), h('span', { class: 'label gb-col gb-right' }, 'Grade'), h('span'), h('span')),
        b.courses.length ? h('div', { class: 'gb-rows' }, b.courses.map((course, ci) => classRow(course, ci, isCur, nx)))
          : h('p', { class: 'empty' }, 'No classes in this reporting period.')),
      trend.el);

    const recent = h('section', { class: 'card reveal', style: nx() },
      h('div', { class: 'card-head' }, h('h2', { class: 'label' }, 'Recently graded'), newCount ? h('span', { class: 'tag new' }, `${newCount} new`) : null),
      feed.length ? h('div', { class: 'rlist scroll', tabindex: '0', 'aria-label': 'Recently graded' }, feed.map((r) => recentItem(r, isNew(r)))) : h('p', { class: 'empty' }, 'Nothing graded yet.'));

    const coming = GV.upcoming(b).slice(0, 6);
    const upcoming = coming.length ? h('section', { class: 'card reveal', style: nx() },
      h('div', { class: 'card-head' }, h('h2', { class: 'label' }, 'Not graded yet')),
      h('div', { class: 'rlist' }, coming.map((u) => {
        const ci = b.courses.indexOf(u.course);
        return h('a', { class: `ritem ${k(ci)}`, href: `#/c/${ci}/a/${encodeURIComponent(u.a.id)}` },
          h('span', { class: 'ri-main' }, h('span', { class: 'ri-name' }, u.a.name),
            h('span', { class: 'ri-meta' }, h('i'), [titleOf(u.course), fmtDate(u.a.ts)].filter(Boolean).join(' · '))),
          h('span', { class: 'ri-right' }, h('span', { class: 'ri-imp' }, `${fmtNum(u.a.possible)} pts`)));
      }))) : null;

    return {
      name: 'home',
      el: h('div', { class: 'home' }, head, kpis, h('div', { class: 'home-grid' }, classes, h('aside', { class: 'home-side' }, recent, upcoming))),
      mounted: trend.mounted,
      dispose: trend.dispose,
    };
  }

  // One class, one row: its trend, its grade, and where that grade sits inside its letter.
  const anLetter = (L) => (/^[AF]/.test(L) ? `an ${L}` : `a ${L}`);
  function classRow(course, ci, isCur, nx) {
    const info = GV.gradeInfo(course, CUT);
    const tl = GV.timeline(course, null);
    const d = isCur ? st.diff[course.key] : null;
    const fresh = d ? [...d.newIds, ...d.updated].filter((id) => { const a = course.assignments.find((x) => x.id === id); return a && a.earned !== null; }).length : 0;
    const ch = st.changed.get(course.key);
    const pctEl = h('span', { class: 'gb-pct' }, pct1(info.pct));
    if (ch) tween(pctEl, ch.from, ch.to, pct1);
    const m = GV.margins(info.pct, CUT);
    const todo = course.assignments.filter((a) => a.earned === null && a.possible > 0).length;
    const meta = [course.period && `Period ${course.period}`, course.teacher].filter(Boolean).join(' · ');
    return h('a', { class: `gb-row reveal ${k(ci)} ${letterClass(info.letter)}` + (ch ? ' flash' : ''), href: `#/c/${ci}`, style: nx() },
      h('span', { class: 'gb-name' },
        h('i', { class: 'cr-dot', 'aria-hidden': 'true' }),
        h('span', { class: 'gb-title' }, h('b', null, titleOf(course)), fresh ? h('span', { class: 'tag new' }, `${fresh} new`) : null),
        h('small', null, meta || ' ')),
      h('span', { class: 'gb-spark' }, tl.length > 1 ? GV.sparkline(tl.map((pt) => pt.running)) : null),
      h('span', { class: 'gb-grade', title: m && m.up ? `${m.up.gap.toFixed(2)}% below ${anLetter(m.up.letter)}` : '' }, d && d.delta ? deltaEl(d.delta) : null, pctEl, h('b', { class: 'gb-letter' }, info.pct === null ? '—' : info.letter)),
      h('span', { class: 'gb-todo' }, todo ? `${todo} to grade` : ''),
      h('span', { class: 'gb-go', 'aria-hidden': 'true' }, '›'));
  }

  function recentItem(r, isNew) {
    const dlt = r.impact && r.impact.delta;
    return h('a', { class: `ritem ${k(r.ci)}` + (isNew ? ' is-new' : ''), href: `#/c/${r.ci}/a/${encodeURIComponent(r.a.id)}` },
      h('span', { class: 'ri-main' },
        h('span', { class: 'ri-name' }, r.a.name),
        h('span', { class: 'ri-meta' }, h('i'), [titleOf(r.course), fmtDate(r.a.ts), r.a.notForGrading && 'not counted'].filter(Boolean).join(' · '))),
      h('span', { class: 'ri-right' },
        dlt !== null && dlt !== undefined && Math.abs(dlt) >= 0.005 ? h('span', { class: `ri-imp ${dlt > 0 ? 'up' : 'down'}`, title: 'How much this moved your class grade' }, signedPct(dlt)) : null,
        h('b', { class: `ri-pct ${letterClass(GV.letterFor(r.pct, CUT))}` }, r.pct === null ? 'Extra' : `${+r.pct.toFixed(1)}%`)));
  }

  // Every class on one small chart.
  function homeTrend(nx) {
    const b = st.book;
    const series = b.courses
      .map((c, ci) => ({ ci, name: titleOf(c), points: GV.timeline(c, null).filter((p) => Number.isFinite(p.ts)) }))
      .filter((sr) => sr.points.length > 0);
    if (!series.length) return { el: null };
    const box = h('div', { class: 'mini-chart' });
    let focusCi = null;
    let animate = true;
    let ro = null;
    const draw = () => {
      setKids(box, GV.multiLine({
        series, cutoffs: CUT, width: box.clientWidth || 600, height: 150, animate, focus: focusCi,
        onHover: (evt, p) => showTip(evt, h('b', null, p.sr.name), h('div', { class: 't-sub' }, p.name), h('div', { class: 't-sub' }, `Grade after: ${pct2(p.y)}`)),
        onLeave: hideTip,
        onPick: (ci) => go(`#/c/${ci}`),
      }));
      animate = false;
    };
    const legend = h('div', { class: 'mini-legend' }, series.map((sr) => h('button', {
      type: 'button', class: `k${sr.ci % 8}`,
      onpointerenter: () => { focusCi = sr.ci; draw(); },
      onpointerleave: () => { focusCi = null; draw(); },
      onfocus: () => { focusCi = sr.ci; draw(); },
      onblur: () => { focusCi = null; draw(); },
      onclick: () => go(`#/c/${sr.ci}`),
    }, h('i'), sr.name)));
    const el = h('section', { class: 'card trend-card reveal', style: nx() },
      h('div', { class: 'card-head' }, h('h2', { class: 'label' }, 'Grades over time'), h('span', { class: 'muted small' }, 'Hover a class to pick it out')),
      box, legend);
    return {
      el,
      mounted() {
        draw();
        let lastW = box.clientWidth;
        ro = new ResizeObserver(() => {
          if (Math.abs(box.clientWidth - lastW) < 2) return;
          lastW = box.clientWidth;
          draw();
        });
        ro.observe(box);
      },
      dispose() { if (ro) ro.disconnect(); },
    };
  }

  // ---------- one class ----------
  function viewClass(ci, focusId) {
    const course = st.book.courses[ci];
    const info = GV.gradeInfo(course, CUT);
    const typeNames = [...new Set([...course.categories.map((c) => c.name), ...course.assignments.map((a) => a.type)])].filter(Boolean);
    const colorOf = (name) => { const i = typeNames.indexOf(name); return (i < 0 ? typeNames.length : i) % 8; };
    const hypOn = () => st.hyp.has(course.key);
    const editsNow = () => st.edits.get(course.key) || null;
    const edit = () => (hypOn() ? editsNow() : null);
    const editsOf = () => {
      let e = st.edits.get(course.key);
      if (!e) { e = { over: new Map(), added: [] }; st.edits.set(course.key, e); }
      return e;
    };
    const d = st.bookKey === 'cur' ? st.diff[course.key] : null;
    const impact = GV.impacts(course);
    const graded = course.assignments.filter((a) => a.earned !== null).length;
    let animateChart = true;
    let observer = null;
    let i = 0;
    const nx = () => ({ '--i': String(Math.min(i++, 12)) });

    const gradeBlock = h('div', { class: 'big-grade' });
    const chartBox = h('div', { class: 'chart-box' });
    const recBox = h('div', { class: 'rec-detail', hidden: true });
    const recToggle = st.demo ? null : h('label', { class: 'check small', title: 'Your grade as Gradeline saw it change, from this browser\'s history' },
      h('input', { type: 'checkbox', checked: prefs.showRecorded, onchange: (ev) => { prefs.showRecorded = ev.target.checked; savePrefs(); recBox.hidden = true; drawChart(); } }),
      h('span', { class: 'box', 'aria-hidden': 'true' }), h('span', null, 'Recorded grades'));
    const chartKey = h('div', { class: 'chart-key' });
    const listBox = h('div', { class: 'alist' });
    const chipsBox = h('div', { class: 'chips' });
    const listCount = h('span', { class: 'count' });
    const donutBox = h('div');
    const hiddenBtn = h('button', { type: 'button', class: 'btn ghost small', hidden: true, onclick: () => restoreHidden() });
    const clearBtn = h('button', { type: 'button', class: 'btn ghost small', hidden: true, onclick: () => { st.edits.delete(course.key); buildList(true); refresh(); } }, 'Clear changes');
    const addBtn = h('button', { type: 'button', class: 'btn hypo-btn small', onclick: () => newHypo() }, '+ Add assignment');
    const hint = h('span', { class: 'hint' });
    const swInput = h('input', { type: 'checkbox', role: 'switch', checked: hypOn(), onchange: (ev) => setHyp(ev.target.checked) });
    const switchEl = h('label', { class: 'switch' }, swInput, h('span', { class: 'track' }, h('span', { class: 'knob' })), h('span', null, 'Hypothetical mode'));

    function setHyp(on) {
      if (on) st.hyp.add(course.key); else st.hyp.delete(course.key);
      buildList(true);
      refresh();
    }

    let hypShown = false;
    function refresh() {
      const on = hypOn();
      const e = edit();
      const changed = on && GV.hasEdits(e);
      const actual = GV.compute(course, GV.effective(course, null));
      const cur = GV.compute(course, GV.effective(course, e));
      const fc = on ? GV.forecast(course, e, GV.expectations(course, e), { cutoffs: CUT, rangesOnly: true }) : null;
      // With what-if scores, the big number itself becomes the hypothetical grade (in blue) and glides
      // as you type; the real grade moves to the line under it. The district's percentage can differ a hair
      // from Gradeline's own math, so hypotheticals are applied as a change to the district's number.
      const showHyp = changed && cur.pct !== null;
      const appear = showHyp && !hypShown;
      hypShown = showHyp;
      const shift = info.pct !== null && actual.pct !== null ? info.pct - actual.pct : 0;
      const big = showHyp ? cur.pct + shift : info.pct;
      const letter = showHyp ? GV.letterFor(big, CUT) : info.letter;

      setKids(gradeBlock,
        h('div', { class: 'bg-main' + (showHyp ? ' hyp' : '') + (appear ? ' enter' : '') },
          big === null ? h('span', { class: 'bg-pct' }, '—') : glide(`big:${course.key}`, big, pct2, 'bg-pct'),
          big === null ? null : h('span', { class: `bg-letter ${letterClass(letter)}` }, letter),
          showHyp ? h('span', { class: 'bg-tag' }, 'Hypothetical') : null),
        showHyp
          ? h('div', { class: 'bg-sub' },
            `Real grade ${pct2(info.pct ?? actual.pct)}`,
            actual.pct !== null ? deltaEl(cur.pct - actual.pct) : null,
            fc ? h('span', { class: 'bg-range', title: 'Where it lands 8 times out of 10, given your ± ranges' }, `Likely ${(fc.p10 + shift).toFixed(1)}–${(fc.p90 + shift).toFixed(1)}%`) : null)
          : h('div', { class: 'bg-sub' }, `${graded} of ${course.assignments.length} graded`));

      const hiddenN = e ? [...e.over.values()].filter((o) => o.dropped === true).length : 0;
      hiddenBtn.hidden = !on || !hiddenN;
      hiddenBtn.textContent = `${hiddenN} hidden · Show`;
      clearBtn.hidden = !changed;
      hint.textContent = on ? 'Edit anything. Drag ⠿ to move, swipe aside to remove, ± for a range.' : 'Try scores without changing your real grades.';

      drawChart(fc);
      renderDonut(cur);
      if (tgForm.childNodes.length) { if (tgForm.contains(document.activeElement)) paintTarget(); else buildTarget(); }
      if (on) updateImpacts();
    }

    // ----- chart -----
    function drawChart(fc) {
      const on = hypOn();
      const e = edit();
      if (fc === undefined) fc = on ? GV.forecast(course, e, GV.expectations(course, e), { cutoffs: CUT, rangesOnly: true }) : null;
      const actualTl = GV.timeline(course, null);
      const band = fc ? fc.band : [];
      let hypoTl = on && GV.hasEdits(e) ? GV.timeline(course, e) : null;
      // Once a range starts, the shaded band takes over from the hypothetical line.
      if (hypoTl && band.length && Number.isFinite(band[0].ts)) hypoTl = hypoTl.filter((p) => !Number.isFinite(p.ts) || p.ts < band[0].ts);
      if (hypoTl && !hypoTl.length) hypoTl = null;
      // The grade as recorded: what this browser's history saw, as steps.
      const hist = prefs.showRecorded && !st.demo ? loadHistory() : null;
      const rec = hist && hist.since ? GV.recordedSteps(course, hist.events, hist.since) : null;
      if (!actualTl.length && !band.length && !hypoTl && !rec) {
        setKids(chartBox, h('p', { class: 'empty' }, 'Nothing graded yet, so there is nothing to chart.'));
        setKids(chartKey);
        return;
      }
      setKids(chartBox, GV.lineChart({
        actual: actualTl, hypo: hypoTl, band, recorded: rec, cutoffs: CUT, width: chartBox.clientWidth || 700, animate: animateChart,
        onHover: (evt, p) => {
          if (p.s === 'r') {
            showTip(evt, h('b', null, p.first ? 'When your history starts' : `Update · ${whenText(p.ts)}`),
              p.first ? h('div', { class: 't-sub' }, whenText(p.ts)) : null,
              h('div', { class: 't-r' }, `Grade: ${pct2(p.y)}`, p.prevY !== null ? ` (${signedPct(p.y - p.prevY)})` : ''),
              p.changes ? h('div', { class: 't-sub' }, p.changes.slice(0, 3).map((c) => h('div', null, `${c.name}: `, changeWords(c)))) : null,
              h('div', { class: 't-sub' }, 'Click to see every grade then'));
          } else if (p.s === 'b') {
            showTip(evt, h('b', null, p.name), h('div', { class: 't-h' }, 'Range'),
              h('div', { class: 't-sub' }, `Grade after: likely ${p.p10.toFixed(1)}–${p.p90.toFixed(1)}%`));
          } else {
            showTip(evt, h('b', null, p.name),
              h('div', { class: p.s === 'h' ? 't-h' : 't-sub' }, `${p.s === 'h' && p.hypo ? 'Hypothetical · ' : ''}${fmtNum(p.earned)}/${fmtNum(p.possible)}${p.pct !== null ? ` · ${p.pct.toFixed(1)}%` : ''}`),
              h('div', { class: 't-sub' }, `Grade after: ${pct2(p.y)}`, p.prevY !== null ? ` (${signedPct(p.y - p.prevY)})` : ''));
          }
        },
        onLeave: hideTip,
        onPick: (p) => (p.s === 'r' ? showRecorded(p) : focusRow(p.id)),
      }));
      setKids(chartKey,
        rec ? h('span', null, h('i', { class: 'r' }), 'Recorded') : null,
        hypoTl || band.length ? h('span', null, h('i'), 'Actual') : null,
        hypoTl ? h('span', null, h('i', { class: 'h' }), 'Hypothetical') : null,
        band.length ? h('span', null, h('i', { class: 'b' }), 'Likely range') : null);
      animateChart = false;
    }

    // A recorded update, opened up: the grade then, what changed, and every score as it stood.
    function showRecorded(p) {
      const then = GV.effective(course, { over: p.over || new Map(), added: [] })
        .filter((a) => a.earned !== null && a.possible !== null)
        .sort((a, b) => (b.ts === Infinity ? 0 : b.ts ?? 0) - (a.ts === Infinity ? 0 : a.ts ?? 0));
      const hit = new Set((p.changes || []).map((c) => c.id));
      setKids(recBox,
        h('div', { class: 'rec-head' },
          h('b', null, p.first ? `When your history starts · ${whenText(p.ts)}` : `As of ${whenText(p.ts)}`),
          h('span', { class: 'rec-pct' }, pct2(p.y)),
          h('button', { type: 'button', class: 'rec-x', 'aria-label': 'Close', onclick: () => { recBox.hidden = true; } }, '×')),
        p.changes && p.changes.length ? h('div', { class: 'rec-changes' }, p.changes.map((c) => h('div', null, h('span', null, `${c.name}: `), changeWords(c)))) : null,
        h('div', { class: 'rec-list' }, then.length ? then.map((a) => h('div', { class: 'rec-row' + (hit.has(String(a.id)) ? ' hit' : '') },
          h('span', null, a.name), h('b', null, `${fmtNum(a.earned)}/${fmtNum(a.possible)}`))) : h('p', { class: 'muted small' }, 'Nothing was graded yet.')));
      recBox.hidden = false;
      recBox.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
    }

    // What each assignment does to your grade: the grade with it, minus the grade without it.
    function updateImpacts() {
      const els = listBox.querySelectorAll('.e-impact');
      if (!els.length) return;
      const list = GV.effective(course, edit());
      const base = GV.compute(course, list).pct;
      els.forEach((el) => {
        const id = el.getAttribute('data-for');
        const item = list.find((x) => String(x.id) === id);
        const without = GV.compute(course, list.filter((x) => String(x.id) !== id)).pct;
        const dlt = item && item.earned !== null && base !== null && without !== null ? base - without : null;
        el.textContent = dlt === null || Math.abs(dlt) < 0.005 ? '' : signedPct(dlt);
        el.className = 'e-impact ' + (dlt > 0 ? 'up' : 'down');
      });
    }

    let liveQueued = false;
    function live() {
      if (liveQueued) return;
      liveQueued = true;
      // Next frame while you type; the timer is a fallback for when the window is not drawing frames.
      const run = () => { if (!liveQueued) return; liveQueued = false; refresh(); };
      requestAnimationFrame(run);
      setTimeout(run, 60);
    }

    // ----- add a hypothetical assignment: sensible defaults, ready to type over -----
    // ----- add an assignment: on top, a day after the newest one, scored at your current grade -----
    function newHypo() {
      if (!hypOn()) { swInput.checked = true; setHyp(true); }
      const e0 = editsOf();
      const type = (GV.remaining(course, e0)[0] || {}).type || typeNames[0] || 'Other';
      const taken = new Set(e0.added.map((x) => x.name));
      let n = e0.added.length + 1;
      while (taken.has(`Assignment ${n}`)) n++;
      const list = GV.effective(course, e0);
      const dated = list.map((x) => x.ts).filter(Number.isFinite);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const pct = GV.compute(course, list).pct;
      const item = {
        id: `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        name: `Assignment ${n}`, type, ts: dated.length ? addDays(Math.max(...dated), 1) : today.getTime(), possible: 10,
        // Scored at your current grade, so adding it changes nothing until you change the score.
        earned: pct === null ? 9 : Math.round(pct) / 10, dev: 0,
      };
      e0.added.push(item);
      st.selCat.set(course.key, null);
      buildList(false, item.id);
      refresh();
      const row = rowsNow().find((r) => r.dataset.id === item.id);
      if (row) {
        row.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
        const input = row.querySelector('.in-name');
        if (input) { input.focus({ preventScroll: true }); input.select(); }
      }
    }

    // ----- categories -----
    function renderDonut(cur) {
      const sel = st.selCat.get(course.key) || null;
      const cats = cur.cats.filter((c) => (cur.weighted ? c.weight > 0 : c.possible > 0));
      const slices = cats.map((c) => ({ name: c.name, color: colorOf(c.name), share: cur.weighted ? c.weight : c.possible, pct: c.possible > 0 ? (100 * c.earned) / c.possible : null }));
      const total = slices.reduce((t, x) => t + x.share, 0) || 1;
      const pick = (name) => {
        st.selCat.set(course.key, sel === name ? null : name);
        renderDonut(GV.compute(course, GV.effective(course, edit())));
        buildList(true);
      };
      const selSlice = slices.find((x) => x.name === sel);
      const center = selSlice
        ? { big: selSlice.pct === null ? '—' : `${selSlice.pct.toFixed(1)}%`, small: sel.length > 14 ? sel.slice(0, 13) + '…' : sel }
        : { big: cur.pct === null ? '—' : `${cur.pct.toFixed(1)}%`, small: hypOn() && GV.hasEdits(edit()) ? 'hypothetical' : 'overall' };
      let detail = null;
      if (sel) {
        const items = GV.effective(course, edit()).filter((a) => a.type === sel && a.possible !== null && a.possible > 0);
        const catPossible = items.reduce((t, a) => t + a.possible, 0) || 1;
        const share = selSlice ? selSlice.share / total : 0;
        detail = h('div', { class: 'contribs' }, items.sort((a, b) => b.possible - a.possible).map((a) => h('button', { type: 'button', class: `contrib k${colorOf(sel)}`, onclick: () => focusRow(a.id) },
          h('span', { class: 'contrib-top' }, h('span', null, a.name), h('span', null, `${((100 * a.possible * share) / catPossible).toFixed(1)}%`)),
          h('span', { class: 'bar' }, h('i', { style: { '--v': String(a.earned === null ? 0 : Math.max(0, Math.min(1, a.earned / a.possible))) } })))));
      }
      setKids(donutBox,
        slices.length ? h('div', { class: 'donut-top' },
          GV.donut({ slices, size: 132, selected: sel, onSelect: pick, center }),
          h('div', { class: 'legend' }, slices.map((x) => h('button', { type: 'button', class: `legend-row k${x.color}` + (sel === x.name ? ' sel' : ''), 'aria-pressed': String(sel === x.name), onclick: () => pick(x.name) },
            h('i'), h('span', { class: 'legend-name' }, x.name), h('span', { class: 'legend-w' }, `${((100 * x.share) / total).toFixed(0)}%`),
            h('span', { class: 'legend-pct' }, x.pct === null ? '—' : `${x.pct.toFixed(1)}%`)))))
          : h('p', { class: 'empty' }, 'No categories with grades yet.'),
        detail,
        h('p', { class: 'cat-note' }, cur.weighted ? 'Slice size is how much each category counts. Click one to see what is in it.' : 'This class counts total points, so slice size is how many points each category holds.'));
    }

    // ----- what a row currently says: added rows hold their own values, real ones go through overrides -----
    const DAY_MS = 86400000;
    const addDays = (ts, days) => { const t = new Date(ts); t.setDate(t.getDate() + days); t.setHours(0, 0, 0, 0); return t.getTime(); };
    const findAdded = (id) => { const e = editsNow(); return e ? e.added.find((x) => x.id === id) || null : null; };
    const findReal = (id) => course.assignments.find((x) => String(x.id) === String(id)) || null;
    function valOf(id, field) {
      const added = findAdded(id);
      if (added) return added[field];
      const a = findReal(id);
      if (!a) return null;
      const o = editsNow() && editsNow().over.get(a.id);
      return o && field in o ? o[field] : a[field];
    }
    const tsOf = (id) => { const t = valOf(id, 'ts'); return Number.isFinite(t) ? t : null; };
    const newestFirst = (x, y) => (y.ts ?? -Infinity) - (x.ts ?? -Infinity) || x.idx - y.idx;
    function setField(id, field, value) {
      const added = findAdded(id);
      if (added) { added[field] = value; return; }
      const a = findReal(id);
      if (!a) return;
      const ed = editsOf();
      const cur = { ...(ed.over.get(a.id) || {}) };
      const same = field === 'dev' ? !value : value === a[field];
      if (same) delete cur[field]; else cur[field] = value;
      if (Object.keys(cur).length) ed.over.set(a.id, cur); else ed.over.delete(a.id);
      if (!GV.hasEdits(ed)) st.edits.delete(course.key);
    }
    const rowsNow = () => [...listBox.querySelectorAll('.arow')];

    // ----- assignments -----
    function buildList(animate, enterId) {
      const sel = st.selCat.get(course.key) || null;
      const on = hypOn();
      const e = editsNow();
      const pickCat = (t) => { st.selCat.set(course.key, t); renderDonut(GV.compute(course, GV.effective(course, edit()))); buildList(true); };
      setKids(chipsBox,
        h('button', { type: 'button', class: 'chip' + (sel ? '' : ' on'), onclick: () => pickCat(null) }, 'All'),
        typeNames.map((t) => h('button', { type: 'button', class: `chip k${colorOf(t)}` + (sel === t ? ' on' : ''), onclick: () => pickCat(sel === t ? null : t) }, h('i'), t)));
      const rows = [];
      if (on) {
        // One list, newest first. Added and real assignments are the same kind of row.
        const items = [];
        if (e) for (const a of e.added) items.push({ a, isHypo: true });
        for (const a of course.assignments) {
          const o = e && e.over.get(a.id);
          if (!(o && o.dropped === true)) items.push({ a, isHypo: false });
        }
        items.forEach((x, idx) => { x.idx = idx; x.ts = tsOf(String(x.a.id)); });
        items.sort(newestFirst);
        for (const x of items) if (!sel || valOf(String(x.a.id), 'type') === sel) rows.push(editRow(x.a, x.isHypo, x.a.id === enterId));
      } else {
        for (const a of course.assignments) if (!sel || a.type === sel) rows.push(realRow(a));
      }
      rows.forEach((r, n) => r.style.setProperty('--i', String(n)));
      listCount.textContent = String(rows.length);
      listBox.classList.toggle('editing', on);
      listBox.classList.toggle('swap', !!animate && !calm());
      setKids(listBox, rows.length ? rows : h('p', { class: 'empty' }, sel ? `Nothing in ${sel} yet.` : 'No assignments yet.'));
      if (animate) setTimeout(() => listBox.classList.remove('swap'), 900);
    }

    // Actual grades: a plain, read-only row.
    function realRow(a) {
      const pct = a.earned !== null && a.possible > 0 ? (100 * a.earned) / a.possible : null;
      const isNew = !!d && (d.newIds.has(a.id) || d.updated.has(a.id)) && a.earned !== null;
      const imp = impact.get(a.id);
      return h('div', { class: `arow k${colorOf(a.type)} ${letterClass(GV.letterFor(pct, CUT))}` + (isNew ? ' is-new' : ''), 'data-id': a.id },
        h('div', { class: 'a-left' },
          h('div', { class: 'a-name' }, a.name),
          h('div', { class: 'a-tags' },
            isNew ? h('span', { class: 'tag new' }, 'New') : null,
            h('span', { class: 'tag cat' }, a.type || 'Other'),
            a.ts ? h('span', { class: 'tag' }, fmtDate(a.ts)) : null,
            a.earned === null ? h('span', { class: 'tag dim' }, sentence(a.scoreText) || 'Not graded') : null,
            a.notForGrading ? h('span', { class: 'tag dim' }, 'Not counted') : null,
            a.notes && !a.notForGrading ? h('span', { class: 'tag dim', title: a.notes }, a.notes.length > 40 ? a.notes.slice(0, 39) + '…' : a.notes) : null)),
        h('div', { class: 'a-right' },
          h('div', { class: 'a-nums' },
            imp && imp.delta !== null && Math.abs(imp.delta) >= 0.005 ? h('span', { class: `delta ${imp.delta > 0 ? 'up' : 'down'}`, title: 'How much this moved your grade' }, signedPct(imp.delta)) : null,
            h('span', { class: 'a-pts' }, a.earned === null ? `—/${fmtNum(a.possible)}` : `${fmtNum(a.earned)}/${fmtNum(a.possible)}`),
            h('span', { class: 'a-pct' }, pct === null ? '' : `${+pct.toFixed(1)}%`)),
          h('span', { class: 'bar' }, h('i', { style: { '--v': String(barV(pct)) } }))));
    }

    // Hypothetical mode: every assignment, real or added, is the same editable row. Name, category, date,
    // score and "out of" can all be changed; ± turns the score into a range (a faint bell curve shows
    // behind the row). Drag the handle to move it (its date follows), or drag or swipe it aside to remove it.
    function editRow(a, isHypo, entering) {
      const id = String(a.id);
      const get = () => ({
        name: valOf(id, 'name'), type: valOf(id, 'type'), ts: valOf(id, 'ts'),
        earned: valOf(id, 'earned'), possible: valOf(id, 'possible'), dev: valOf(id, 'dev') || 0,
      });
      const put = (field, value) => setField(id, field, value);
      const v0 = get();
      const label = v0.name || 'this assignment';
      const row = h('div', { class: `arow erow k${colorOf(v0.type)}` + (entering ? ' entering' : ''), 'data-id': id });
      const pctEl = h('span', { class: 'a-pct' });
      const impactEl = h('span', { class: 'e-impact', 'data-for': id, title: 'How much this one moves your grade' });
      const curve = h('div', { class: 'row-curve', 'aria-hidden': 'true' });
      const barFill = h('i');
      const field = (cls, aria, value, placeholder, onNum) => h('input', {
        type: 'number', step: 'any', min: '0', inputmode: 'decimal', class: `fld num ${cls}`, value: fmtNum(value), placeholder, 'aria-label': aria,
        oninput: (ev) => onNum(num(ev.target.value)),
      });
      function paint() {
        const v = get();
        const pc = v.earned !== null && v.possible > 0 ? (100 * v.earned) / v.possible : null;
        const swing = pc !== null && v.dev > 0 ? (100 * v.dev) / v.possible : 0;
        pctEl.textContent = pc === null ? '—' : `${+pc.toFixed(1)}%`;
        barFill.style.setProperty('--v', String(barV(pc)));
        for (const c of [...row.classList]) if (/^(k\d|L-\w)$/.test(c)) row.classList.remove(c);
        row.classList.add(`k${colorOf(v.type)}`, letterClass(GV.letterFor(pc, CUT)));
        setKids(curve, swing > 0 ? bellCurve(pc, swing / 2) : null);
      }
      const after = () => { paint(); live(); };

      const devIn = field('dev', `How many points ${label} could swing either way`, v0.dev || null, '0', (n) => { put('dev', n === null ? 0 : Math.max(0, n)); after(); });
      const devBox = h('span', { class: 'e-dev', hidden: !(v0.dev > 0) }, devIn);
      const pm = h('button', { type: 'button', class: 'pm', 'aria-pressed': String(v0.dev > 0), title: 'Use a range instead of one exact score', 'aria-label': `Use a range for ${label}`, onclick: () => {
        const on = pm.getAttribute('aria-pressed') !== 'true';
        pm.setAttribute('aria-pressed', String(on));
        devBox.hidden = !on;
        if (on) {
          const start = Math.max(0.5, Math.round(get().possible * 0.05 * 2) / 2);
          put('dev', start);
          devIn.value = fmtNum(start);
          devIn.focus();
          devIn.select();
        } else {
          put('dev', 0);
          devIn.value = '';
        }
        after();
      } }, '±');
      const grip = h('button', { type: 'button', class: 'grip', title: 'Drag to move · drag to the side to remove',
        'aria-label': `Move ${label} with the up and down arrow keys`,
        onpointerdown: (ev) => dragRow(row, grip, ev),
        onkeydown: (ev) => { if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') { ev.preventDefault(); nudge(row, ev.key === 'ArrowUp' ? -1 : 1); } } },
      gripIcon());

      row.append(
        curve,
        grip,
        h('div', { class: 'a-left' },
          h('input', { type: 'text', class: 'in-name', value: v0.name, placeholder: 'Assignment name', maxLength: 60, 'aria-label': 'Assignment name',
            oninput: (ev) => { put('name', ev.target.value); },
            onblur: (ev) => { if (!ev.target.value.trim()) { const back = isHypo ? 'Assignment' : a.name; put('name', back); ev.target.value = back; } } }),
          h('div', { class: 'a-tags' },
            h('select', { class: 'in-tag', 'aria-label': `Category of ${label}`, onchange: (ev) => { put('type', ev.target.value); after(); } },
              (typeNames.length ? typeNames : ['Other']).map((t) => h('option', { value: t, selected: t === v0.type }, t))),
            h('input', { type: 'date', class: 'in-tag', value: v0.ts ? dateInput(v0.ts) : '', 'aria-label': `Date of ${label}`,
              onchange: (ev) => { put('ts', GV.parseDate(ev.target.value)); after(); resort(); } }),
            !isHypo && a.earned === null && v0.earned === null ? h('span', { class: 'tag dim' }, sentence(a.scoreText) || 'Not graded') : null)),
        h('div', { class: 'e-right' },
          h('div', { class: 'e-score' },
            field('', `Score for ${label}`, v0.earned, '—', (n) => { put('earned', n === null ? null : Math.max(0, n)); after(); }),
            h('span', { class: 'e-sep' }, '/'),
            field('', `Points possible for ${label}`, v0.possible, '—', (n) => { if (n === null || n <= 0) return; put('possible', n); after(); }),
            pm, devBox,
            h('span', { class: 'e-out' }, pctEl, impactEl)),
          h('span', { class: 'bar' }, barFill)),
        h('button', { type: 'button', class: 'x', 'aria-label': `Remove ${label}`, title: 'Remove (or swipe it aside)', onclick: () => removeRow(row) }, '×'));
      row.addEventListener('pointerdown', (ev) => swipeRow(row, ev));
      paint();
      return row;
    }

    function gripIcon() {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 10 16');
      svg.setAttribute('aria-hidden', 'true');
      for (const [cx, cy] of [[2.5, 3], [7.5, 3], [2.5, 8], [7.5, 8], [2.5, 13], [7.5, 13]]) {
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', cx); c.setAttribute('cy', cy); c.setAttribute('r', '1.5');
        svg.append(c);
      }
      return svg;
    }

    // ----- moving and removing rows -----
    // Rows slide from where they were to where they are now.
    function slide(rows, before) {
      if (calm()) return;
      for (const r of rows) {
        const dy = before.get(r) - r.getBoundingClientRect().top;
        if (Math.abs(dy) > 1) r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: 420, easing: 'cubic-bezier(.22,.8,.26,1)' });
      }
    }
    // A row's date follows its place: one day after the assignment below it (never later than the one above).
    function placeAt(row, order) {
      const i = order.indexOf(row);
      const ta = order[i - 1] ? tsOf(order[i - 1].dataset.id) : null;
      const tb = order[i + 1] ? tsOf(order[i + 1].dataset.id) : null;
      let ts = tb !== null ? addDays(tb, 1) : ta !== null ? addDays(ta, -1) : tsOf(row.dataset.id);
      if (ts !== null && ta !== null && ts > ta) ts = ta;
      setField(row.dataset.id, 'ts', ts);
      const dateEl = row.querySelector('input[type=date]');
      if (dateEl) dateEl.value = ts === null ? '' : dateInput(ts);
    }
    function moveTo(row, rows, to) {
      const before = new Map(rows.map((r) => [r, r.getBoundingClientRect().top]));
      rows.forEach((r) => { r.style.transition = 'none'; r.style.transform = ''; });
      const order = rows.filter((r) => r !== row);
      order.splice(to, 0, row);
      for (const r of order) listBox.append(r);
      placeAt(row, order);
      refresh();
      slide(rows, before);
      setTimeout(() => rows.forEach((r) => { r.style.transition = ''; }), 40);
    }
    // Keeps the list in date order, newest first, sliding rows to their new places.
    function resort() {
      const rows = rowsNow();
      const keyed = rows.map((r, idx) => ({ r, idx, ts: tsOf(r.dataset.id) }));
      keyed.sort(newestFirst);
      if (keyed.every((x, i) => x.idx === i)) return;
      const before = new Map(rows.map((r) => [r, r.getBoundingClientRect().top]));
      const focused = document.activeElement;
      for (const x of keyed) listBox.append(x.r);
      if (focused && focused.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
      slide(rows, before);
    }
    function nudge(row, dir) {
      const rows = rowsNow();
      const to = rows.indexOf(row) + dir;
      if (to < 0 || to >= rows.length) return;
      moveTo(row, rows, to);
      row.querySelector('.grip').focus({ preventScroll: true });
    }
    // Drag by the handle: up and down to move, far to either side to remove.
    function dragRow(row, grip, ev) {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const rows = rowsNow();
      const from = rows.indexOf(row);
      if (from < 0) return;
      const rects = rows.map((r) => r.getBoundingClientRect());
      const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].bottom) : 6;
      const step = rects[from].height + gap;
      const far = Math.max(120, rects[from].width * 0.3);
      const x0 = ev.clientX;
      const y0 = ev.clientY;
      let to = from;
      let dx = 0;
      let off = false;
      for (const r of rows) r.style.animation = 'none';
      listBox.classList.add('sorting');
      row.classList.add('dragging');
      try { grip.setPointerCapture(ev.pointerId); } catch { /* still works without */ }
      const move = (e) => {
        dx = e.clientX - x0;
        const dy = e.clientY - y0;
        off = Math.abs(dx) > far;
        row.classList.toggle('will-remove', off);
        row.style.transform = `translate(${dx}px, ${dy}px)`;
        const mid = rects[from].top + rects[from].height / 2 + dy;
        to = rows.reduce((n, r, j) => n + (j !== from && rects[j].top + rects[j].height / 2 < mid ? 1 : 0), 0);
        rows.forEach((r, j) => {
          if (j === from) return;
          const shift = off ? 0 : from < to && j > from && j <= to ? -step : from > to && j >= to && j < from ? step : 0;
          r.style.transform = shift ? `translateY(${shift}px)` : '';
        });
      };
      const end = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', end);
        grip.removeEventListener('pointercancel', end);
        listBox.classList.remove('sorting');
        row.classList.remove('dragging', 'will-remove');
        if (off) {
          rows.forEach((r) => { if (r !== row) r.style.transform = ''; });
          flyOut(row, dx);
        } else if (to !== from) {
          moveTo(row, rows, to);
        } else {
          const before = new Map(rows.map((r) => [r, r.getBoundingClientRect().top]));
          rows.forEach((r) => { r.style.transition = 'none'; r.style.transform = ''; });
          slide(rows, before);
          setTimeout(() => rows.forEach((r) => { r.style.transition = ''; }), 40);
        }
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    }
    // Swipe a row sideways (finger or mouse) to remove it. Up-and-down is left alone, so the page still scrolls.
    function swipeRow(row, ev) {
      if (ev.button !== 0 || ev.target.closest('input, select, button, textarea, label')) return;
      const x0 = ev.clientX;
      const y0 = ev.clientY;
      const pid = ev.pointerId;
      const width = row.offsetWidth;
      const far = Math.max(120, width * 0.3);
      let axis = null;
      let dx = 0;
      const move = (e) => {
        dx = e.clientX - x0;
        const dy = e.clientY - y0;
        if (!axis) {
          if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.3) {
            axis = 'x';
            try { row.setPointerCapture(pid); } catch { /* still works without */ }
            row.style.animation = 'none';
            row.classList.add('swiping');
          } else if (Math.abs(dy) > 10) { stop(); return; } else return;
        }
        row.style.transform = `translateX(${dx}px)`;
        row.style.opacity = String(1 - Math.min(0.5, Math.abs(dx) / width));
        row.classList.toggle('will-remove', Math.abs(dx) > far);
      };
      const up = () => {
        stop();
        if (axis !== 'x') return;
        row.classList.remove('swiping');
        if (Math.abs(dx) > far) { flyOut(row, dx); return; }
        row.classList.remove('will-remove');
        row.style.transform = '';
        row.style.opacity = '';
      };
      const stop = () => {
        row.removeEventListener('pointermove', move);
        row.removeEventListener('pointerup', up);
        row.removeEventListener('pointercancel', up);
      };
      row.addEventListener('pointermove', move);
      row.addEventListener('pointerup', up);
      row.addEventListener('pointercancel', up);
    }
    function flyOut(row, dx) {
      if (calm()) { removeRow(row); return; }
      row.style.transition = 'transform .22s ease-in, opacity .22s ease-in';
      row.style.transform = `translateX(${(dx < 0 ? -1 : 1) * (row.offsetWidth + 40)}px)`;
      row.style.opacity = '0';
      setTimeout(() => { row.style.transition = ''; removeRow(row); }, 230);
    }
    function removeRow(row) {
      const id = row.dataset.id;
      const ed = editsOf();
      if (findAdded(id)) ed.added = ed.added.filter((x) => x.id !== id);
      else {
        const a = findReal(id);
        if (a) ed.over.set(a.id, { ...(ed.over.get(a.id) || {}), dropped: true });
      }
      refresh();
      collapseOut(row, () => { row.remove(); listCount.textContent = String(rowsNow().length); });
    }

    function restoreHidden() {
      const e = editsNow();
      if (!e) return;
      for (const [id, o] of [...e.over]) {
        if (!('dropped' in o)) continue;
        const rest = { ...o };
        delete rest.dropped;
        if (Object.keys(rest).length) e.over.set(id, rest); else e.over.delete(id);
      }
      if (!GV.hasEdits(e)) st.edits.delete(course.key);
      buildList(true);
      refresh();
    }

    function focusRow(id) {
      const find = () => [...listBox.children].find((r) => r.dataset && r.dataset.id === String(id));
      let row = find();
      if (!row && st.selCat.get(course.key)) {
        st.selCat.set(course.key, null);
        renderDonut(GV.compute(course, GV.effective(course, edit())));
        buildList(false);
        row = find();
      }
      if (!row) return;
      row.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
      row.classList.remove('pulse');
      void row.offsetWidth;
      row.classList.add('pulse');
    }

    // ----- what do I need? A target, one assignment, and the exact score that gets there -----
    st.target = st.target || new Map();
    const tg = st.target.get(course.key) || { goal: 'next', custom: 90, on: '', pts: 100, type: typeNames[0] || 'Other', weight: 20 };
    st.target.set(course.key, tg);
    const tgForm = h('div', { class: 'tg-form' });
    const tgOut = h('div', { class: 'tg-out', 'aria-live': 'polite' });
    const tgState = () => {
      const e = edit();
      const actual = GV.compute(course, GV.effective(course, null)).pct;
      const cur = GV.compute(course, GV.effective(course, e)).pct;
      const shift = info.pct !== null && actual !== null ? info.pct - actual : 0;
      const open = [
        ...course.assignments.filter((a) => a.earned === null && a.possible > 0 && !a.notForGrading).map((a) => [String(a.id), a.name]),
        ...((e && e.added) || []).filter((a) => a.possible > 0).map((a) => [String(a.id), `${a.name} (added)`]),
      ];
      return { e, shift, shown: cur === null ? info.pct : cur + shift, open };
    };
    function buildTarget() {
      const { shown, open } = tgState();
      if (tg.goal === 'next') { const m = GV.margins(shown, CUT); tg.goal = m && m.up ? m.up.letter : 'A'; }
      if (!['new', 'final'].includes(tg.on) && !open.some(([id]) => id === tg.on)) tg.on = open.length ? open[0][0] : 'new';
      const pick = (value, options, set, label) => {
        const sel = h('select', { class: 'fld tg-sel', 'aria-label': label, onchange: () => { set(sel.value); buildTarget(); } }, options.map(([v, t]) => h('option', { value: v }, t)));
        sel.value = value;
        return sel;
      };
      const numIn = (value, set, label, max) => {
        const el = h('input', { type: 'number', class: 'fld num', min: '0', max: String(max), step: 'any', inputmode: 'decimal', value: String(value), 'aria-label': label,
          oninput: () => { const v = num(el.value); if (v !== null && v > 0 && v <= max) { set(v); paintTarget(); } } });
        return el;
      };
      setKids(tgForm,
        h('div', { class: 'tg-row' }, h('span', null, 'To finish with'),
          pick(tg.goal, [...['A', 'B', 'C', 'D'].map((L) => [L, `${anLetter(L)} (${fmtNum(CUT[L])}%)`]), ['custom', 'a percent of my own…']], (v) => { tg.goal = v; }, 'Target grade'),
          tg.goal === 'custom' ? [numIn(tg.custom, (v) => { tg.custom = v; }, 'Target percent', 150), h('span', null, '%')] : null),
        h('div', { class: 'tg-row' }, h('span', null, 'I need, on'),
          pick(tg.on, [...open, ['new', 'an assignment not posted yet…'], ['final', 'a final worth a share of the grade…']], (v) => { tg.on = v; }, 'Which assignment')),
        tg.on === 'new' ? h('div', { class: 'tg-row' }, h('span', null, 'worth'), numIn(tg.pts, (v) => { tg.pts = v; }, 'Points possible', 100000), h('span', null, 'points of'),
          pick(tg.type, typeNames.map((t) => [t, t]), (v) => { tg.type = v; }, 'Category')) : null,
        tg.on === 'final' ? h('div', { class: 'tg-row' }, h('span', null, 'worth'), numIn(tg.weight, (v) => { tg.weight = v; }, 'Share of the grade', 100), h('span', null, '% of the whole grade')) : null);
      paintTarget();
    }
    function paintTarget() {
      const { e, shift, shown } = tgState();
      const goalPct = tg.goal === 'custom' ? tg.custom : CUT[tg.goal];
      const goalName = tg.goal === 'custom' ? `${fmtNum(tg.custom)}%` : anLetter(tg.goal);
      const isFinal = tg.on === 'final';
      const r = isFinal ? GV.finalNeeded(shown, tg.weight, goalPct) : GV.needed(course, e, tg.on === 'new' ? { type: tg.type, possible: tg.pts } : tg.on, goalPct - shift);
      const say = (big, cls, ...lines) => setKids(tgOut, h('b', { class: `tg-big ${cls}` }, big), lines.map((l) => (l ? h('p', null, l) : null)));
      if (!r) return say('—', '', isFinal ? 'There is no grade yet to work from.' : 'Pick an assignment with points to see what you need.');
      if (!isFinal && !r.counts) return say('—', '', 'That category does not count toward this grade, so no score there changes it.');
      const zero = isFinal ? r.zero : r.zero + shift;
      const full = isFinal ? r.full : r.full + shift;
      if (r.already) return say('Any score', 'ok', `Even a zero leaves you at ${zero.toFixed(1)}%, still ${goalName}.`);
      if (!r.reachable) {
        const best = GV.letterFor(full, CUT);
        return say('Out of reach', 'no', `A perfect score gets you to ${full.toFixed(1)}%${best ? `, ${anLetter(best)}` : ''}.`, isFinal ? null : 'Other assignments could still close the gap.');
      }
      const needPts = Math.ceil(r.need * 100 - 1e-6) / 100;
      const tryIt = () => {
        if (!hypOn()) { swInput.checked = true; setHyp(true); }
        if (tg.on === 'new') {
          const e0 = editsOf();
          const days = GV.effective(course, e0).map((x) => x.ts).filter(Number.isFinite);
          const item = { id: `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: 'Target assignment', type: tg.type, ts: days.length ? addDays(Math.max(...days), 1) : Date.now(), possible: tg.pts, earned: needPts, dev: 0 };
          e0.added.push(item);
          tg.on = item.id;
          buildList(false, item.id);
        } else {
          setField(tg.on, 'earned', needPts);
          buildList(true);
        }
        refresh();
        buildTarget();
      };
      setKids(tgOut,
        h('b', { class: 'tg-big' }, isFinal ? `${needPts.toFixed(1)}%` : [fmtNum(needPts), h('small', null, ` / ${fmtNum(r.possible)}`)]),
        h('p', null, isFinal ? `on the final finishes the class with ${goalName}.` : `That is ${((100 * needPts) / r.possible).toFixed(1)}%, and it finishes the class with ${goalName}.`),
        isFinal ? null : h('p', { class: 'tg-fine' }, `Each point there moves your grade ${r.perPoint.toFixed(2)}%.`),
        isFinal ? null : h('button', { type: 'button', class: 'btn hypo-btn small', title: 'Puts this score in as a what-if, so the chart and the rest follow', onclick: tryIt }, 'Try it as a what-if'));
    }
    const targetCard = h('section', { class: 'card target-card reveal' },
      h('div', { class: 'card-head' }, h('h2', { class: 'label' }, 'What do I need?')), tgForm, tgOut);

    const meta = [course.period && `Period ${course.period}`, course.room && `Room ${course.room}`, course.teacher, codeOf(course), st.book.currentName].filter(Boolean).join(' · ');
    const el = h('div', { class: 'class-page' },
      h('div', { class: 'class-head reveal', style: nx() },
        h('div', { class: 'class-title' },
          h('a', { class: 'back', href: '#/' }, '← All classes'),
          h('h1', null, titleOf(course)),
          h('p', { class: 'sub' }, meta)),
        gradeBlock),
      h('div', { class: 'class-grid' },
        h('div', { class: 'col-main' },
          h('section', { class: 'card chart-card reveal', style: nx() }, h('div', { class: 'card-head' }, h('h2', { class: 'label' }, 'Your grade over time'), recToggle), chartBox, chartKey, recBox),
          h('section', { class: 'card list-card reveal', style: nx() },
            h('div', { class: 'toolbar' }, switchEl, hint, h('div', { class: 'end' }, hiddenBtn, clearBtn, addBtn)),
            h('div', { class: 'list-head' }, h('h2', { class: 'label' }, 'Assignments'), listCount, chipsBox),
            listBox)),
        h('aside', { class: 'col-side' },
          targetCard,
          h('section', { class: 'card donut-card reveal', style: nx() }, h('div', { class: 'card-head' }, h('h2', { class: 'label' }, 'Categories')), donutBox),
          historyCard(course, ci, nx))));

    return {
      name: 'class',
      el,
      mounted() {
        buildList(false);
        refresh();
        buildTarget();
        let lastW = chartBox.clientWidth;
        observer = new ResizeObserver(() => {
          if (Math.abs(chartBox.clientWidth - lastW) < 2) return;
          lastW = chartBox.clientWidth;
          drawChart();
        });
        observer.observe(chartBox);
        if (focusId) setTimeout(() => focusRow(focusId), calm() ? 0 : 350);
      },
      dispose() { if (observer) observer.disconnect(); },
    };
  }

  // A faint bell curve drawn behind a row: left edge is 0%, right edge is 100%.
  function bellCurve(meanPct, sdPct) {
    const W = 400;
    const H = 40;
    const sd = Math.max(2.5, sdPct);
    let dPath = `M0 ${H}`;
    for (let p = 0; p <= 100; p += 0.5) {
      dPath += ` L${((p / 100) * W).toFixed(1)} ${(H - (H - 4) * Math.exp(-0.5 * ((p - meanPct) / sd) ** 2)).toFixed(1)}`;
    }
    return GV.s('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' }, GV.s('path', { d: `${dPath} L${W} ${H} Z` }));
  }

  // Shrink a row away, then remove it.
  function collapseOut(el, done) {
    if (calm()) { done(); return; }
    el.style.height = `${el.offsetHeight}px`;
    void el.offsetHeight;
    el.classList.add('leaving');
    let finished = false;
    const end = () => { if (!finished) { finished = true; done(); } };
    el.addEventListener('transitionend', (e) => { if (e.propertyName === 'height') end(); });
    setTimeout(end, 500);
  }

  // ---------- settings: the one place for every option ----------
  function viewSettings() {
    let i = 0;
    const nx = () => ({ '--i': String(Math.min(i++, 12)) });
    const savedEl = h('span', { class: 'saved', 'aria-live': 'polite' });
    const flash = () => {
      savedEl.textContent = 'Saved';
      savedEl.classList.remove('show');
      void savedEl.offsetWidth;
      savedEl.classList.add('show');
    };
    const card = (title, desc, ...rows) => h('section', { class: 'card set-card reveal', style: nx() },
      h('div', { class: 'set-head' }, h('h2', null, title), desc ? h('p', { class: 'sub' }, desc) : null),
      h('div', { class: 'set-rows' }, rows));
    const row = (label, help, ...control) => h('div', { class: 'set-row' },
      h('div', { class: 'set-label' }, h('b', null, label), help ? h('small', null, help) : null),
      h('div', { class: 'set-control' }, control));
    // Segmented choice. The highlight slides to the picked option rather than blinking across.
    const watchers = [];
    const seg = (label, options, value, onPick) => {
      const pill = h('i', { class: 'seg-pill', 'aria-hidden': 'true' });
      const place = (instant) => {
        const on = btns.find((b) => b.getAttribute('aria-pressed') === 'true');
        if (!on || !on.offsetWidth) return;
        if (instant) pill.style.transition = 'none';
        pill.style.width = `${on.offsetWidth}px`;
        pill.style.transform = `translateX(${on.offsetLeft}px)`;
        if (instant) { void pill.offsetWidth; pill.style.transition = ''; }
        box.classList.add('pilled');
      };
      const btns = options.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: () => {
        btns.forEach((btn, j) => btn.setAttribute('aria-pressed', String(options[j][0] === v)));
        place(false);
        onPick(v);
      } }, text));
      const box = h('div', { class: 'seg', role: 'group', 'aria-label': label }, pill, btns);
      // Placed once it is on the page, and again whenever its size changes (narrow window, font load).
      setTimeout(() => place(true), 0);
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => place(true));
        ro.observe(box);
        watchers.push(ro);
      }
      return box;
    };
    const toggle = (label, checked, onChange) => h('label', { class: 'switch bare' },
      h('input', { type: 'checkbox', role: 'switch', checked, 'aria-label': label, onchange: (e) => onChange(e.target.checked) }),
      h('span', { class: 'track' }, h('span', { class: 'knob' })));

    const nameIn = h('input', { type: 'text', class: 'fld', value: prefs.name, maxLength: 40, placeholder: 'Your first name', 'aria-label': 'Your name',
      oninput: (e) => { prefs.name = e.target.value.trim().slice(0, 40); savePrefs(); updateMe(); flash(); } });

    const scaleErr = h('p', { class: 'error' });
    const preview = h('div', { class: 'scale-preview' });
    const paintPreview = () => setKids(preview, [['F', 0, CUT.D], ['D', CUT.D, CUT.C], ['C', CUT.C, CUT.B], ['B', CUT.B, CUT.A], ['A', CUT.A, 100]].map(([L, x, y]) =>
      h('span', { class: `L-${L}`, style: { flexGrow: String(Math.max(4, y - x)) } }, h('b', null, L), L === 'A' ? `${x}+` : L === 'F' ? `<${y}` : `${x}–${y}`)));
    const cutIns = {};
    const setScale = () => {
      const next = {};
      for (const L of ['A', 'B', 'C', 'D']) next[L] = num(cutIns[L].value);
      if (!validCutoffs(next)) {
        scaleErr.textContent = 'Each letter needs a lower cutoff than the one above it, like 90, 80, 70, 60.';
        return;
      }
      scaleErr.textContent = '';
      Object.assign(CUT, next);
      savePrefs();
      paintPreview();
      renderSidebar();
      flash();
    };
    const cutRow = h('div', { class: 'cut-inputs' }, ['A', 'B', 'C', 'D'].map((L) => h('label', { class: `cut-in L-${L}` },
      h('b', null, L),
      cutIns[L] = h('input', { type: 'number', class: 'fld num', min: '1', max: '100', step: 'any', value: String(CUT[L]), 'aria-label': `Lowest percent for ${L}`, oninput: setScale }),
      h('span', null, '%'))));
    const resetScale = h('button', { type: 'button', class: 'btn ghost small', onclick: () => {
      for (const L of ['A', 'B', 'C', 'D']) cutIns[L].value = String(DEFAULT_CUTOFFS[L]);
      setScale();
    } }, 'Reset to 90 / 80 / 70 / 60');
    paintPreview();

    // Each class's level for GPA: the guess from its name until the student picks something else.
    const levelRows = !st.book ? null : [
      h('div', { class: 'set-divider label' }, 'Your classes'),
      st.book.courses.map((c) => {
        const guess = GV.levelOf(c.title);
        const note = h('span');
        const paint = () => { note.textContent = prefs.levels[c.title] ? 'Set by you' : 'Guessed from the class name'; };
        paint();
        return row(titleOf(c), note, seg(`Level of ${titleOf(c)}`,
          [['regular', 'Regular'], ['honors', 'Honors'], ['ap', 'AP / IB'], ['skip', 'Not counted']],
          prefs.levels[c.title] || guess, (v) => {
            if (v === guess) delete prefs.levels[c.title]; else prefs.levels[c.title] = v;
            savePrefs();
            paint();
            flash();
          }));
      }),
    ];

    const srv = st.srv || {};
    const isHosted = hosted() && !st.demo;
    const onServer = isHosted && srv.mode === 'server';
    const every = srv.everyMin || 15;
    const dataErr = h('p', { class: 'error' });
    // Two clicks for anything that deletes, so it cannot happen by accident.
    const twoStep = (label, armedLabel, run, cls = 'btn danger') => {
      const b = h('button', { type: 'button', class: cls, onclick: async () => {
        if (!b.classList.contains('armed')) {
          b.classList.add('armed');
          b.textContent = armedLabel;
          setTimeout(() => { if (b.isConnected && !b.disabled) { b.classList.remove('armed'); b.textContent = label; } }, 4000);
          return;
        }
        b.disabled = true;
        dataErr.textContent = '';
        try { await run(); } catch (err) { b.disabled = false; b.classList.remove('armed'); b.textContent = label; dataErr.textContent = err.message; }
      } }, label);
      return b;
    };
    const moveTo = async (mode) => {
      applyServer(await api('/api/mode', { mode }));
      render({ force: true, keepScroll: true });
    };

    // Where your data lives, in plain words, with the way to change it right there.
    const checked = st.fetchedAt ? ` Last checked ${GV.relTime(st.fetchedAt)}.` : '';
    let whereRow;
    if (st.demo) {
      whereRow = row('Where your data lives', 'Sample grades: nothing is stored anywhere.');
    } else if (!isHosted) {
      whereRow = row('Where your data lives', `On this computer only. Your login is locked to your Windows account, and Gradeline checks every ${every} minutes while it is running.${checked}`);
    } else if (onServer) {
      whereRow = row('Check for me is on', srv.error && srv.error.auth
        ? 'Stopped: your district refused the saved login. Sign out and sign in again to start it again.'
        : `Your login and latest grades are kept on Gradeline's server, encrypted, and checked every ${every} minutes, even with this page closed.${checked}`,
      twoStep('Keep it on this device only', 'Click again: delete it from the server', () => moveTo('device'), 'btn ghost'));
    } else {
      const terms = serverTerms();
      const confirm = h('button', { type: 'button', class: 'btn primary small', onclick: async () => {
        dataErr.textContent = '';
        if (!terms.ok()) { dataErr.textContent = 'Tick "I understand" first.'; return; }
        confirm.disabled = true;
        try { await moveTo('server'); } catch (err) { confirm.disabled = false; dataErr.textContent = err.message; }
      } }, 'Turn on Check for me');
      const panel = h('div', { class: 'terms-wrap', hidden: true }, terms.el, h('div', { class: 'row-end' }, confirm));
      const up = h('button', { type: 'button', class: 'btn ghost', onclick: () => {
        panel.hidden = !panel.hidden;
        up.textContent = panel.hidden ? 'Check for me instead' : 'Cancel';
        dataErr.textContent = '';
      } }, 'Check for me instead');
      whereRow = [row('Only on this device', `Gradeline's server keeps nothing. Your login is kept in this browser, sealed, and your grades are checked every ${every} minutes while Gradeline is open. Notifications need "Check for me".${checked}`, up), panel];
    }

    // The grade history: this browser's own record.
    const histNote = h('span');
    const paintHist = () => {
      const hist = loadHistory();
      const n = hist.events.length;
      histNote.textContent = st.demo ? 'Not kept for sample grades.'
        : `${n} change${n === 1 ? '' : 's'} recorded${hist.since ? ` since ${fmtDate(hist.since)}` : ''}. ${isHosted
          ? keepState.on ? 'Kept in this browser, and synced to your other devices through Gradeline\'s server.' : 'Kept in this browser only; Gradeline\'s server does not have it.'
          : srv.account && srv.account.remembered
            ? 'Kept on this computer: in this browser, and next to your saved login, so clearing the browser loses nothing.'
            : 'Kept in this browser. Sign in with "Stay signed in" to also keep a copy on this computer.'}`;
    };
    paintHist();
    const histRow = row('Grade history', histNote, st.demo ? null : [
      h('button', { type: 'button', class: 'btn ghost', title: 'Download the history as a spreadsheet', onclick: downloadHistory }, 'Spreadsheet'),
      twoStep('Delete', 'Click again to delete', async () => {
        store.del(historyKey());
        keepPush({ account: acctOf(st.srv), history: null });
        if (st.curBook) noteHistory(st.curBook, Date.now()); // starts over from today
        paintHist();
        flash();
      }, 'btn ghost'),
    ]);

    // Sync across devices (the website only): off unless you turn it on.
    const syncRow = !isHosted || st.demo ? null : row('Sync across devices', keepState.on
      ? 'On. Your grade history and settings are kept on Gradeline\'s server, encrypted, and any device you sign in on gets them. Turning this off deletes the server\'s copy.'
      : 'Off. Your grade history and settings stay in this browser. Turn it on to keep an encrypted copy on Gradeline\'s server, so any device you sign in on gets them.',
      toggle('Sync across devices', keepState.on, async (on) => {
        dataErr.textContent = '';
        try {
          const kept = await api('/api/keep', { sync: on });
          keepState.on = !!kept.sync;
          if (keepState.on) {
            adoptKeep(kept, st.srv); // anything another device already synced comes in first
            keepPush({ prefs });
            keepPush({ account: acctOf(st.srv), history: loadHistory() });
          }
          flash();
        } catch (err) {
          dataErr.textContent = err.message;
        }
        render({ force: true, keepScroll: true });
      }));

    // Backup: carry the history and settings to another Gradeline address (or back here after a reset).
    const backupHelp = 'Your grade history, your grades as last seen and your settings, in one file. Upload it on another Gradeline address to bring them along. It has your grades in it, so keep it private.';
    const backupNote = h('span', null, st.backupNote || backupHelp);
    st.backupNote = null;
    const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => {
      const f = fileIn.files && fileIn.files[0];
      fileIn.value = '';
      if (!f) return;
      dataErr.textContent = '';
      try {
        const added = await uploadBackup(f);
        st.backupNote = added
          ? `Added ${added} change${added === 1 ? '' : 's'} from the backup, and its settings.`
          : 'Nothing new in that backup\'s history. Its settings are in place.';
        render({ force: true, keepScroll: true });
      } catch (err) {
        backupNote.textContent = backupHelp;
        dataErr.textContent = err.message;
      }
    } });
    const backupRow = st.demo ? null : row('Backup', backupNote,
      h('button', { type: 'button', class: 'btn ghost', onclick: downloadBackup }, 'Download'),
      h('button', { type: 'button', class: 'btn ghost', onclick: () => fileIn.click() }, 'Upload'),
      fileIn);

    // The background: a few to pick from, or a picture of your own (shrunk, and kept in this browser only).
    const wallErr = h('p', { class: 'error' });
    const pickWall = (id) => { prefs.wall = id; savePrefs(); applyLook(); render({ force: true, keepScroll: true }); };
    const wallFile = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      const f = wallFile.files && wallFile.files[0];
      wallFile.value = '';
      if (!f) return;
      wallErr.textContent = '';
      try { await setWallImage(f); pickWall('custom'); } catch (err) { wallErr.textContent = err.message; }
    } });
    const wallRow = row('Background', 'What sits behind everything. The Glass style shows it off best.',
      h('div', { class: 'wall-picks' },
        WALLS.map(([id, name]) => h('button', { type: 'button', class: 'wall-swatch', 'data-wall': id, 'aria-pressed': String(prefs.wall === id), title: name, 'aria-label': `${name} background`, onclick: () => pickWall(id) })),
        h('button', { type: 'button', class: 'btn ghost small' + (prefs.wall === 'custom' ? ' on' : ''), onclick: () => wallFile.click() }, prefs.wall === 'custom' ? 'Change picture' : 'Your picture…'),
        wallFile),
      wallErr);
    const dimRow = prefs.wall === 'none' ? null : row('Dim the background', 'So your grades stay easy to read.',
      h('input', { type: 'range', class: 'range', min: '0', max: '80', step: '5', value: String(prefs.wallDim), 'aria-label': 'Dim the background',
        oninput: (ev) => { prefs.wallDim = Number(ev.target.value); applyLook(); }, onchange: () => { savePrefs(); flash(); } }));

    const acct = srv.account;
    const accountHelp = st.demo ? 'You are looking at sample grades.'
      : `${acct ? `${acct.user} at ${acct.host}. ` : ''}${!isHosted
        ? acct && acct.remembered ? 'Your login is saved on this computer, locked to your Windows account.' : 'Your login is kept only while Gradeline is running.'
        : onServer ? 'Signing out of your last device deletes everything stored on the server.'
        : 'Signing out removes your login and saved grades from this browser. Your grade history stays until you delete it.'}`;
    const el = h('div', { class: 'settings' },
      h('header', { class: 'page-head reveal', style: nx() },
        h('div', null, h('h1', null, 'Settings'), h('p', { class: 'sub' }, 'Changes save as you make them.')),
        savedEl),
      card('Profile', null,
        row('Your name', 'Used for the greeting.', nameIn)),
      card('Appearance', null,
        row('Theme', null, seg('Theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'Auto']], prefs.theme, (v) => { prefs.theme = v; savePrefs(); applyLook(); flash(); })),
        row('Style', 'Glass is clear, frosted panels. Flat is solid and plain. Performance drops every effect and animation, for speed.', seg('Style', [['glass', 'Glass'], ['flat', 'Flat'], ['fast', 'Performance']], prefs.look, (v) => { prefs.look = v; savePrefs(); applyLook(); flash(); render({ force: true, keepScroll: true }); })),
        (() => {
          const fast = prefs.look === 'fast';
          const pick = seg('Animations', [['full', 'Smooth'], ['reduced', 'Minimal'], ['off', 'Off']], fast ? 'off' : prefs.motion, (v) => { prefs.motion = v; savePrefs(); applyLook(); flash(); });
          if (fast) for (const b of pick.querySelectorAll('button')) b.disabled = true;
          return row('Animations', fast ? 'Always off in the Performance style.' : null, pick);
        })(),
        row('Hide grades', 'Blurs every grade until you point at it, for when someone can see your screen. The eye in the top bar does the same.',
          toggle('Hide grades', !!prefs.hide, (v) => { prefs.hide = v; savePrefs(); applyLook(); flash(); })),
        wallRow, dimRow,
        // Only once someone has found them.
        prefs.classicFound ? row('Classic mode', 'The old gradebook look across the whole app, Settings included.',
          seg('Classic mode', [[false, 'Off'], [true, 'On']], !!prefs.classic, (v) => setClassic(v))) : null,
        prefs.funFound ? row('Arcade', 'Three games of questionable quality.',
          h('button', { type: 'button', class: 'btn ghost', onclick: () => go('#/arcade') }, 'Play')) : null),
      card('Grading scale', 'The lowest percent for each letter, used for charts and forecasts. Classes where your district gives its own letter keep that letter.',
        h('div', { class: 'scale-box' }, cutRow, preview, scaleErr, h('div', { class: 'row-end' }, resetScale))),
      card('GPA', 'Weighted GPA adds a bonus for harder classes. Each class\'s level is guessed from its name; fix any that are wrong under Your classes.',
        row('Show weighted GPA', null,
          toggle('Show weighted GPA', prefs.showWeighted, (on) => { prefs.showWeighted = on; savePrefs(); flash(); })),
        row('AP, IB and dual enrollment', 'Bonus per class',
          seg('AP bonus', [[0, '+0'], [0.5, '+0.5'], [1, '+1.0']], prefs.bonusAP, (v) => { prefs.bonusAP = v; savePrefs(); flash(); })),
        row('Honors', 'Bonus per class',
          seg('Honors bonus', [[0, '+0'], [0.5, '+0.5'], [1, '+1.0']], prefs.bonusHonors, (v) => { prefs.bonusHonors = v; savePrefs(); flash(); })),
        levelRows),
      card('Your data', null,
        whereRow,
        histRow,
        syncRow,
        backupRow,
        onServer ? row('Delete from the server', 'Removes your login, grades, notification settings and any synced history from the server right now, and signs out every device.',
          twoStep('Delete my data', 'Click again to delete', () => deleteData())) : null,
        dataErr),
      onServer && srv.push ? notificationsCard(card, row, toggle, flash) : null,
      card('Account', null,
        row('Class averages', 'Not running yet. If it ever does, your scores would be stored on the server without your name, and only averages of 10+ classmates are shown. You will be asked to confirm first.',
          toggle('Share my scores for class averages when it is ready', prefs.share === true, (on) => { prefs.share = on; savePrefs(); flash(); })),
        row(st.demo ? 'Demo data' : 'Signed in', accountHelp,
          h('button', { type: 'button', class: 'btn ghost', onclick: () => signOut() }, st.demo ? 'Leave demo' : 'Sign out'))),
      card('Help', null,
        row('Something look wrong?', 'Shows the layout of what your district sent, with no grades in it, so it can be fixed.',
          h('button', { type: 'button', class: 'btn ghost', onclick: () => openDiag() }, 'Open'))),
      h('p', { class: 'site-foot' },
        h('a', { class: 'gh-link', href: REPO, target: '_blank', rel: 'noopener noreferrer' }, githubMark(), h('span', null, 'Source on GitHub')),
        h('span', null, `Gradeline v${VERSION}`)));
    return { name: 'settings', el, dispose: () => watchers.forEach((ro) => ro.disconnect()) };
  }

  // ---------- notifications (hosted edition) ----------
  // The browser makes a private address for this device; the server encrypts each message to it,
  // and sw.js shows it. Nothing here asks for permission until the switch is turned on.
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const appleMobile = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const keyBytes = (b64u) => Uint8Array.from(atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4)), (c) => c.charCodeAt(0));
  async function currentSub() {
    if (!pushSupported()) return null;
    const reg = await navigator.serviceWorker.getRegistration('/');
    return reg ? reg.pushManager.getSubscription() : null;
  }
  async function enablePush() {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      throw new Error(perm === 'denied' ? 'Notifications are blocked for this site. Allow them in your browser\'s site settings, then try again.' : 'Notifications were not turned on.');
    }
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    const key = keyBytes(st.srv.push.key);
    let sub = await reg.pushManager.getSubscription();
    // One made for a different server key would never receive anything: start over.
    const had = sub && sub.options && sub.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
    if (sub && (!had || had.length !== key.length || had.some((b, i) => b !== key[i]))) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await api('/api/push/subscribe', { subscription: sub.toJSON() });
  }
  async function disablePush() {
    const sub = await currentSub();
    if (!sub) return;
    try { await api('/api/push/unsubscribe', { endpoint: sub.endpoint }); } finally { await sub.unsubscribe().catch(() => {}); }
  }

  function notificationsCard(card, row, toggle, flash) {
    const srv = st.srv;
    const status = h('span', null, 'Checking this browser…');
    const err = h('p', { class: 'error' });
    const sw = h('input', { type: 'checkbox', role: 'switch', disabled: true, 'aria-label': 'Notifications on this device', onchange: async () => {
      const on = sw.checked;
      sw.disabled = true;
      err.textContent = '';
      try {
        if (on) await enablePush(); else await disablePush();
        flash();
      } catch (x) {
        err.textContent = x.message;
      }
      paint();
    } });
    const test = h('button', { type: 'button', class: 'btn ghost small', hidden: true, onclick: async () => {
      err.textContent = '';
      test.disabled = true;
      try {
        await api('/api/push/test', {});
        test.textContent = 'Sent';
        setTimeout(() => { test.textContent = 'Send a test'; }, 2000);
      } catch (x) {
        err.textContent = x.message;
      }
      test.disabled = false;
    } }, 'Send a test');
    async function paint() {
      let sub = null;
      try { sub = await currentSub(); } catch { /* treated as off */ }
      const supported = pushSupported();
      const blocked = supported && Notification.permission === 'denied';
      status.textContent = !supported ? (appleMobile() && !installed()
        ? 'On iPhone and iPad: tap Share, then Add to Home Screen, and open Gradeline from there.'
        : 'This browser cannot show notifications.')
        : blocked ? 'Blocked for this site. Allow notifications in your browser\'s site settings, then come back.'
        : sub ? 'On. A notification arrives when a grade posts.'
        : srv.background ? 'Off on this device.'
        : 'Needs "Check while I\'m away", under Updates.';
      sw.checked = !!sub;
      sw.disabled = !supported || blocked || (!sub && !srv.background);
      test.hidden = !sub;
    }
    paint();
    return card('Notifications', null,
      row('On this device', status, test, h('label', { class: 'switch bare' }, sw, h('span', { class: 'track' }, h('span', { class: 'knob' })))),
      row('Show scores', 'Puts the score in the notification. Anyone who can see your lock screen can read it.',
        toggle('Show scores in notifications', !!srv.push.score, async (on) => {
          err.textContent = '';
          try { applyServer(await api('/api/settings', { notifyScore: on, rev: curRev() })); flash(); } catch (x) { err.textContent = x.message; }
        })),
      err);
  }

  // ---------- search ----------
  const pal = $('palette');
  const q = $('q');
  const results = $('results');
  let hits = [];
  let hitAt = 0;
  function openPalette() {
    if (!st.book || $('app').hidden) return;
    closeNav();
    pal.hidden = false;
    q.value = '';
    showHits();
    q.focus();
  }
  function closePalette() { pal.hidden = true; }
  function showHits() {
    const text = q.value.trim();
    hits = [...secretHits(text), ...(text ? GV.search(st.index, text, 10) : st.index.filter((x) => x.kind === 'class'))];
    hitAt = 0;
    drawHits();
  }
  function highlight(textValue, query) {
    const qq = query.trim().toLowerCase();
    const at = qq ? textValue.toLowerCase().indexOf(qq) : -1;
    if (at < 0) return textValue;
    return [textValue.slice(0, at), h('mark', null, textValue.slice(at, at + qq.length)), textValue.slice(at + qq.length)];
  }
  function drawHits() {
    if (!hits.length) { setKids(results, h('div', { class: 'no-hit' }, 'Nothing matches.')); return; }
    const out = [];
    let lastKind = null;
    hits.forEach((item, n) => {
      if (item.kind !== lastKind) {
        out.push(h('div', { class: 'pal-group label' }, item.kind === 'secret' ? 'You found something' : item.kind === 'class' ? 'Classes' : 'Assignments'));
        lastKind = item.kind;
      }
      if (item.kind === 'secret') {
        out.push(h('div', { class: 'hit secret' + (n === hitAt ? ' on' : ''), role: 'option', id: `hit-${n}`, 'aria-selected': String(n === hitAt),
          onpointerdown: (ev) => { ev.preventDefault(); openHit(n); }, onpointermove: () => { if (hitAt !== n) { hitAt = n; drawHits(); } } },
          h('i'), h('span', { class: 'hit-main' }, h('span', { class: 'hit-name' }, item.text), h('span', { class: 'hit-meta' }, item.sub)), h('span', { class: 'hit-right' }, '↵')));
        return;
      }
      const a = item.a;
      const info = item.kind === 'class' ? GV.gradeInfo(item.course, CUT) : null;
      const apct = a && a.earned !== null && a.possible > 0 ? (100 * a.earned) / a.possible : null;
      out.push(h('div', {
        class: `hit k${item.ci % 8} ${letterClass(info ? info.letter : GV.letterFor(apct, CUT))}` + (n === hitAt ? ' on' : ''), role: 'option', id: `hit-${n}`, 'aria-selected': String(n === hitAt),
        onpointerdown: (ev) => { ev.preventDefault(); openHit(n); },
        onpointermove: () => { if (hitAt !== n) { hitAt = n; drawHits(); } },
      },
        h('i'),
        h('span', { class: 'hit-main' },
          h('span', { class: 'hit-name' }, highlight(item.kind === 'class' ? titleOf(item.course) : item.text, q.value)),
          h('span', { class: 'hit-meta' }, item.kind === 'class'
            ? [item.course.period && `Period ${item.course.period}`, item.course.teacher].filter(Boolean).join(' · ')
            : [titleOf(item.course), fmtDate(a.ts), a.type].filter(Boolean).join(' · '))),
        h('span', { class: 'hit-right' }, item.kind === 'class' ? pct1(info.pct) : a.earned === null ? 'Not graded' : `${fmtNum(a.earned)}/${fmtNum(a.possible)}`)));
    });
    setKids(results, out);
    q.setAttribute('aria-activedescendant', `hit-${hitAt}`);
    const on = results.querySelector('.hit.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function openHit(n) {
    const item = hits[n];
    if (!item) return;
    closePalette();
    if (item.kind === 'secret') { item.run(); return; }
    go(item.kind === 'class' ? `#/c/${item.ci}` : `#/c/${item.ci}/a/${encodeURIComponent(item.a.id)}`);
  }
  q.addEventListener('input', showHits);
  q.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (hits.length) { hitAt = (hitAt + (ev.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; drawHits(); }
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      openHit(hitAt);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      closePalette();
    } else if (ev.key === 'Tab' && hits.length && q.value.trim()) {
      ev.preventDefault(); // Tab completes the name
      q.value = hits[hitAt].kind === 'class' ? titleOf(hits[hitAt].course) : hits[hitAt].text;
      showHits();
    }
  });
  pal.addEventListener('pointerdown', (ev) => { if (ev.target === pal) closePalette(); });
  $('jump').addEventListener('click', openPalette);
  $('jump-m').addEventListener('click', openPalette);
  $('hide-btn').addEventListener('click', () => {
    prefs.hide = !prefs.hide;
    savePrefs();
    applyLook();
    if (location.hash === '#/settings') render({ force: true, keepScroll: true });
  });

  // ---------- what "Check for me" stores, said before anyone turns it on ----------
  // Used in onboarding and in Settings, so the words are always the same.
  function serverTerms() {
    const box = h('input', { type: 'checkbox', class: 'terms-ok' });
    const el = h('div', { class: 'terms' },
      h('b', null, 'What "Check for me" keeps on Gradeline\'s server'),
      h('ul', null,
        h('li', null, 'Your StudentVUE username and password, encrypted, so it can sign in while Gradeline is closed.'),
        h('li', null, 'Your latest grades, encrypted, to notice what changed and notify you.'),
        h('li', null, 'Changes it noticed while you were away, for up to 60 days, so your devices can add them to your history.')),
      h('p', null, 'Whoever runs this Gradeline server is trusted with this, as with any site that keeps a login. Delete it any time in Settings; it is also deleted on its own after 60 days without opening Gradeline.'),
      h('label', { class: 'check' }, box, h('span', { class: 'box', 'aria-hidden': 'true' }), h('span', null, h('b', null, 'I understand'))));
    return { el, box, ok: () => box.checked };
  }

  // ---------- onboarding ----------
  function startOnboarding() {
    if (document.querySelector('.onboard') || st.demo) return;
    const ov = h('div', { class: 'onboard', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Welcome to Gradeline' });
    document.body.append(ov);
    const nameIn = h('input', { type: 'text', class: 'fld big', placeholder: 'Your first name', maxLength: 40, value: prefs.name, autocomplete: 'given-name', 'aria-label': 'Your name' });
    let share = prefs.share;
    let where = (st.srv && st.srv.mode) || 'device';
    const terms = serverTerms();
    const err = h('p', { class: 'error' });
    let step = 0;
    const finish = () => {
      prefs.name = nameIn.value.trim().slice(0, 40);
      prefs.share = share;
      prefs.onboarded = true;
      savePrefs();
      updateMe();
      ov.classList.add('closing');
      setTimeout(() => ov.remove(), calm() ? 0 : 450);
      render({ force: true, transition: true });
    };
    const point = (n, strong, rest) => h('div', { class: 'ob-point' }, h('span', null, n), h('div', null, h('b', null, strong), ' ', rest));
    // A set of choices where one is picked; `pick` runs with the value.
    const choice = (options, current, pick) => {
      const btns = options.map(([value, title, small]) => h('button', { type: 'button', class: 'ob-opt', 'aria-pressed': String(current === value), onclick: () => {
        btns.forEach((b, j) => b.setAttribute('aria-pressed', String(options[j][0] === value)));
        pick(value);
      } }, h('span', { class: 'radio' }), h('span', null, h('b', null, title), h('small', null, small))));
      return h('div', { class: 'ob-choice' }, btns);
    };
    const actions = (back, primaryLabel, primary) => h('div', { class: 'ob-actions' },
      back ? h('button', { type: 'button', class: 'btn ghost', onclick: back }, 'Back') : h('span'),
      h('button', { type: 'button', class: 'btn primary', onclick: primary }, primaryLabel));

    const nameStep = () => [
      h('p', { class: 'ob-kicker' }, 'Welcome to Gradeline'),
      h('h1', null, 'What should we call you?'),
      h('p', { class: 'sub' }, 'Optional. It stays in this browser.'),
      nameIn,
      h('div', { class: 'ob-actions' },
        h('button', { type: 'button', class: 'btn ghost', onclick: () => { nameIn.value = ''; go(1); } }, 'Skip'),
        h('button', { type: 'button', class: 'btn primary', onclick: () => go(1) }, 'Continue')),
    ];

    // The look: tried on behind this card as you pick, and kept when you finish.
    const lookStep = () => [
      h('p', { class: 'ob-kicker' }, 'Your style'),
      h('h1', null, 'How should it look?'),
      h('p', { class: 'sub' }, 'Pick one to try it. You can change it any time in Settings.'),
      choice([
        ['glass', 'Glass', 'Clear, frosted panels. The full look.'],
        ['flat', 'Flat', 'Solid and plain. Easy on older computers.'],
        ['fast', 'Performance', 'No effects or animation at all. Built for speed.'],
      ], prefs.look, (v) => { prefs.look = v; applyLook(); render({ force: true }); }),
      actions(() => go(-1), 'Continue', () => go(1)),
    ];

    // Hosted only: where the data lives. Sign-in always starts with "Only on this device"; this is
    // where "Check for me" is first offered, with the same "I understand" as in Settings.
    const dataStep = () => {
      const termsWrap = h('div', { class: 'terms-wrap', hidden: where !== 'server' || st.srv.mode === 'server' }, terms.el);
      return [
        h('p', { class: 'ob-kicker' }, 'Your data'),
        h('h1', null, 'Where should your data live?'),
        h('p', { class: 'sub' }, 'Your grade history always stays on this device. This is about your login and latest grades.'),
        choice([
          ['device', 'Only on this device', 'Gradeline\'s server keeps nothing. Your grades update while Gradeline is open.'],
          ['server', 'Check for me, even when it\'s closed', 'Kept on the server, encrypted, so it can check every 15 minutes and notify you.'],
        ], where, (v) => { where = v; err.textContent = ''; termsWrap.hidden = v !== 'server' || st.srv.mode === 'server'; }),
        termsWrap,
        err,
        actions(() => go(-1), 'Continue', async () => {
          err.textContent = '';
          if (where !== st.srv.mode) {
            if (where === 'server' && !terms.ok()) { err.textContent = 'Tick "I understand" to use Check for me, or pick Only on this device.'; return; }
            try { applyServer(await api('/api/mode', { mode: where })); } catch (x) { err.textContent = x.message; return; }
          }
          go(1);
        }),
      ];
    };

    const averagesStep = () => [
      h('p', { class: 'ob-kicker' }, 'Optional'),
      h('h1', null, 'Class averages'),
      h('p', { class: 'sub' }, 'Gradeline could one day show how your class did on each assignment. That only works if students share their scores, so here is exactly what it would mean.'),
      h('div', { class: 'ob-points' },
        point('10+', 'Only with 10 or more students', 'from the same class and teacher. Fewer than that and nothing is shown, because a small average can give away one person\'s score.'),
        point('!', 'This would store your scores on the server.', 'Without your name, and only ever shown as an average of 10+ people. It is the one feature that keeps grade records anywhere but your device.'),
        point('—', 'Not running yet.', 'Nothing is shared today. This only saves your answer for later, and you can change it any time in Settings.')),
      choice([
        [true, 'Count me in when it is ready', 'You will be asked to confirm before anything is sent.'],
        [false, 'No thanks', 'Your scores are never counted in an average.'],
      ], share, (v) => { share = v; }),
      actions(() => go(-1), 'Continue', () => go(1)),
    ];

    const doneStep = () => [
      h('p', { class: 'ob-kicker' }, 'All set'),
      h('h1', null, nameIn.value.trim() ? `You're in, ${nameIn.value.trim()}.` : "You're in."),
      h('div', { class: 'ob-points' },
        point('1', 'New grades show up first,', 'with how much each one moved your class grade.'),
        point('2', 'Turn on Hypothetical mode', 'inside any class to try scores, set ranges like 92 ± 5, or add work that is coming up.'),
        point('3', 'Every change is kept', 'in each class\'s History, on this device.')),
      actions(() => go(-1), 'Open my grades', finish),
    ];

    const steps = [nameStep, lookStep, hosted() ? dataStep : null, averagesStep, doneStep].filter(Boolean);
    function go(dir) { show(Math.max(0, Math.min(steps.length - 1, step + dir)), dir); }
    function show(n, dir) {
      step = n;
      const card = h('div', { class: 'ob-card' + (dir < 0 ? ' back' : '') }, steps[n]());
      setKids(ov, h('div', { class: 'ob' }, h('div', { class: 'ob-dots', 'aria-hidden': 'true' }, steps.map((_, j) => h('i', { class: j === n ? 'on' : '' }))), card));
      if (n === 0) setTimeout(() => nameIn.focus(), 50);
      else card.querySelector('.primary').focus();
    }
    ov.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') finish();
      else if (ev.key === 'Enter' && step === 0 && ev.target === nameIn) go(1);
    });
    show(0, 1);
  }

  // ---------- reporting period ----------
  async function changePeriod(sel) {
    const value = sel.value;
    const cur = st.curBook;
    const show = (book, key) => {
      st.book = book;
      st.bookKey = key;
      st.index = GV.buildIndex(book);
      updateNotice();
      if (location.hash && location.hash !== '#/') location.hash = '#/'; else render({ force: true, transition: true });
    };
    if (cur && value === cur.currentIndex) return show(cur, 'cur');
    if (st.periods.has(value)) return show(st.periods.get(value), value);
    st.loadingPeriod = sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : 'that period';
    updateSync();
    try {
      const got = await api('/api/period', { period: Number(value) });
      const book = GV.parsePayload(got.payload);
      st.periods.set(value, book);
      if (sel.isConnected && sel.value === value) show(book, value);
    } catch (err) {
      setNotice(err.message);
      render({ force: true, keepScroll: true });
    } finally {
      st.loadingPeriod = null;
      updateSync();
    }
  }

  // ---------- account actions ----------
  function resetLocal() {
    st.book = null; st.curBook = null; st.bookKey = 'cur'; st.diff = {}; st.index = [];
    st.edits.clear(); st.hyp.clear(); st.selCat.clear(); st.periods.clear();
    st.first = true; st.fetchedAt = 0;
    setKids($('view'));
    setKids($('side-classes'));
    setNotice('');
    document.title = 'Gradeline';
    if (location.hash && location.hash !== '#/') history.replaceState(null, '', '#/');
  }

  async function signOut() {
    closeNav();
    if (st.demo) {
      st.demo = false;
      resetLocal();
      if (st.srv && st.srv.phase === 'ready' && st.srv.cur && st.srv.cur.payload) applyServer(st.srv); else showSignin();
      return;
    }
    // Device-only: the saved grades go with the login. (The history stays until deleted in Settings.)
    if (deviceMode()) store.del(`gradeline.device.${acctOf(st.srv)}`);
    resetLocal();
    showSignin();
    // This device stops getting notifications for this account.
    let endpoint;
    try {
      const sub = await currentSub();
      if (sub) { endpoint = sub.endpoint; await sub.unsubscribe(); }
    } catch { /* nothing to undo */ }
    try { st.srv = await api('/api/signout', endpoint ? { endpoint } : {}); } catch (err) { $('signin-error').textContent = err.message; }
  }

  const whenText = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const changeWords = (e) => (e.kind === 'posted' ? ['posted ', h('b', null, e.to)]
    : e.kind === 'changed' ? [h('s', null, e.from), ' → ', h('b', null, e.to)]
      : e.kind === 'cleared' ? `score cleared (was ${e.from})` : `taken down (was ${e.from})`);

  // A class's history: every score this browser saw posted, changed or taken down, newest first.
  function historyCard(course, ci, nx) {
    const hist = loadHistory();
    const mine = hist.events.filter((e) => e.course === course.key).reverse();
    const when = whenText;
    const what = changeWords;
    const body = h('div', { class: 'hist' });
    let all = false;
    const draw = () => setKids(body, mine.length
      ? [
        (all ? mine : mine.slice(0, 4)).map((e) => h('a', { class: `hist-item ${e.kind}`, href: e.kind === 'removed' ? null : `#/c/${ci}/a/${encodeURIComponent(e.id)}` },
          h('span', { class: 'hist-when' }, when(e.at)),
          h('span', { class: 'hist-what' }, h('span', { class: 'hist-name' }, e.name), h('span', { class: 'hist-change' }, what(e))))),
        mine.length > 4 && !all ? h('button', { type: 'button', class: 'btn ghost small wide', onclick: () => { all = true; draw(); } }, `Show all ${mine.length}`) : null,
      ]
      : h('p', { class: 'hist-empty' }, st.demo ? 'History is kept for your real grades, not sample ones.'
        : `Nothing has changed here since ${hist.since ? fmtDate(hist.since) : 'today'}. When a grade is posted or changed, it shows up here with the time Gradeline noticed it.`));
    draw();
    return h('section', { class: 'card hist-card reveal', style: nx() }, h('div', { class: 'card-head' }, h('h2', { class: 'label' }, 'History')), body);
  }

  function saveFile(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const today = () => new Date().toISOString().slice(0, 10);

  // The grade history as a spreadsheet file, so it can be kept anywhere.
  function downloadHistory() {
    const hist = loadHistory();
    // Quotes everything, and keeps a name like "=1+1" from being read as a formula.
    const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
    const lines = [['When', 'Class', 'Assignment', 'What happened', 'Before', 'After'].map(cell).join(',')];
    for (const e of hist.events) lines.push([new Date(e.at).toLocaleString(), titleOf(e), e.name, e.kind, e.from, e.to].map(cell).join(','));
    saveFile(new Blob([lines.join('\r\n')], { type: 'text/csv' }), `gradeline-history-${today()}.csv`);
  }

  // A backup: the history (with the grades as last seen) and the settings, to upload on another address.
  function downloadBackup() {
    const acct = acctOf(st.srv);
    if (!acct) return;
    const keep = {};
    for (const k of BACKUP_PREFS) keep[k] = prefs[k];
    const file = GV.makeBackup(acct, loadHistory(), keep, Date.now());
    saveFile(new Blob([JSON.stringify(file)], { type: 'application/json' }), `gradeline-backup-${today()}.json`);
  }
  async function uploadBackup(file) {
    if (file.size > 20 * 1024 * 1024) throw new Error('That file is too big to be a Gradeline backup.');
    const backup = GV.readBackup(await file.text());
    const acct = acctOf(st.srv);
    if (backup.account !== acct) {
      const [host, user] = backup.account.split('|');
      throw new Error(`That backup is for ${user} at ${host}. Sign in with that account to upload it.`);
    }
    const { history, added } = GV.mergeHistory(loadHistory(), backup.history);
    if (!store.set(historyKey(), history)) throw new Error('This browser has no room left for the history.');
    keepPush({ account: acct, history });
    if (st.curBook) noteHistory(st.curBook, Date.now()); // anything that changed since the backup was made
    // Settings: the backup's win, except values that are out of range (cleanPrefs puts those back).
    const pick = {};
    for (const k of BACKUP_PREFS) if (k in backup.prefs) pick[k] = backup.prefs[k];
    if (!validCutoffs(pick.cutoffs)) delete pick.cutoffs;
    const levels = pick.levels && typeof pick.levels === 'object' ? pick.levels : {};
    const next = cleanPrefs({ ...prefs, ...pick, levels: { ...prefs.levels, ...levels } });
    Object.assign(CUT, next.cutoffs);
    Object.assign(prefs, next, { cutoffs: CUT });
    savePrefs();
    applyLook();
    return added;
  }

  // Hosted only: everything stored for this account goes, on every device.
  async function deleteData() {
    try { const sub = await currentSub(); if (sub) await sub.unsubscribe(); } catch { /* nothing to undo */ }
    const srv = await api('/api/delete', {});
    closeNav();
    resetLocal();
    st.srv = srv;
    showSignin();
    $('signin-note').textContent = 'Your login, grades and notification settings were deleted from Gradeline.';
  }

  function openDiag() {
    $('layout').value = (st.book && st.book.layout) || st.layoutText || 'No data loaded yet.';
    $('diag').showModal();
  }
  $('diag-close').addEventListener('click', () => $('diag').close());
  $('diag-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('layout').value); $('diag-copy').textContent = 'Copied'; } catch { $('layout').select(); }
    setTimeout(() => { $('diag-copy').textContent = 'Copy'; }, 1500);
  });

  // ---------- sign-in: finding the district ----------
  // Type a town or ZIP code and pick from the list, or paste the address of the district's StudentVUE page.
  // StudentVUE's finder only takes ZIP codes, so a town is turned into one of its ZIP codes first (towns.json).
  const dIn = $('district');
  const dList = $('district-list');
  const DISTRICT_HINT = 'Type your town or ZIP code to find your district.';
  let towns = null;         // the town list, fetched the first time a name is typed
  let townsLoading = null;
  function loadTowns() {
    if (towns) return Promise.resolve(towns);
    if (!townsLoading) {
      townsLoading = fetch('/towns.json').then((r) => r.json()).then((raw) => (towns = GV.townIndex(raw)))
        .catch(() => { townsLoading = null; return null; });
    }
    return townsLoading;
  }
  let picked = null;        // { name, place, url } chosen from the list (or remembered from last time)
  let found = [];
  let foundAt = 0;
  let lookupSeq = 0;
  let lookupTimer = 0;
  const hostOf = (u) => { try { return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).host; } catch { return u; } };
  function setHint(text, tone = '') {
    $('district-hint').textContent = text;
    $('district-hint').className = `hint ${tone}`;
  }
  function loadDistrict() {
    if (picked || dIn.value) return;
    try {
      const raw = localStorage.getItem('district');
      if (!raw) return;
      const saved = raw.startsWith('{') ? JSON.parse(raw) : { name: raw, place: '', url: raw }; // older versions kept just the address
      if (saved && typeof saved.url === 'string' && typeof saved.name === 'string') choose(saved, true);
    } catch { /* optional */ }
  }
  function closeList() {
    dList.hidden = true;
    dIn.setAttribute('aria-expanded', 'false');
    dIn.removeAttribute('aria-activedescendant');
  }
  function choose(d, quiet) {
    if (d.kind === 'town') {
      // A town: show its districts next.
      dIn.value = `${d.town}, ${d.st}`;
      found = [];
      closeList();
      lookup(d.zip, `${d.town}, ${d.st}`);
      return;
    }
    picked = d;
    dIn.value = d.name;
    found = [];
    closeList();
    dIn.classList.remove('bad');
    setHint([d.place, hostOf(d.url)].filter(Boolean).join(' · '), 'ok');
    if (!quiet) (!$('username').value ? $('username') : $('password')).focus();
  }
  function drawList() {
    setKids(dList, found.map((d, i) => h('div', {
      class: 'opt' + (i === foundAt ? ' on' : ''), role: 'option', id: `dopt-${i}`, 'aria-selected': String(i === foundAt),
      onpointerdown: (e) => { e.preventDefault(); choose(found[i]); },
      onpointermove: () => { if (foundAt !== i) { foundAt = i; drawList(); } },
    }, d.kind === 'town'
      ? [h('b', null, `${d.town}, ${d.st}`), h('small', null, 'Town · show its districts')]
      : [h('b', null, d.name), h('small', null, [d.place, hostOf(d.url)].filter(Boolean).join(' · '))])));
    const open = found.length > 0 && document.activeElement === dIn;
    dList.hidden = !open;
    dIn.setAttribute('aria-expanded', String(open));
    if (open) {
      dIn.setAttribute('aria-activedescendant', `dopt-${foundAt}`);
      const on = dList.querySelector('.on');
      if (on) on.scrollIntoView({ block: 'nearest' });
    }
  }
  async function lookup(zip, label = zip) {
    const seq = ++lookupSeq;
    $('district-spin').hidden = false;
    setHint(`Looking for districts near ${label}…`);
    try {
      const got = await api('/api/districts', { zip });
      if (seq !== lookupSeq) return;
      found = got.districts;
      foundAt = 0;
      if (!found.length) setHint(`No StudentVUE districts found near ${label}. Try a nearby town, or paste your district's StudentVUE address.`, 'warn');
      else if (found.length === 1) setHint('Found it. Press Enter or click to pick it.');
      else setHint(`${found.length} districts near ${label}. Pick yours.`);
      drawList();
    } catch (err) {
      if (seq === lookupSeq) setHint(err.message, 'warn');
    } finally {
      if (seq === lookupSeq) $('district-spin').hidden = true;
    }
  }
  dIn.addEventListener('input', () => {
    picked = null;
    dIn.classList.remove('bad');
    clearTimeout(lookupTimer);
    const v = dIn.value.trim();
    if (/^\d{5}$/.test(v)) {
      lookupTimer = setTimeout(() => lookup(v), 120);
      return;
    }
    lookupSeq++;
    found = [];
    closeList();
    $('district-spin').hidden = true;
    if (/^\d{1,4}$/.test(v)) setHint('Keep going: all 5 digits of your ZIP code.');
    else if (v.length === 1 && !/[./:]/.test(v)) setHint('Keep typing your town…');
    else if (v && !/[./:]/.test(v)) {
      const seq = lookupSeq;
      lookupTimer = setTimeout(async () => {
        const idx = await loadTowns();
        if (seq !== lookupSeq || dIn.value.trim() !== v) return;
        if (!idx) { setHint('Town search did not load. Type your ZIP code instead.', 'warn'); return; }
        found = GV.townSearch(idx, v).map((t) => ({ kind: 'town', ...t }));
        foundAt = 0;
        setHint(found.length ? 'Pick your town to see its districts.' : 'No town by that name. Try your ZIP code, or paste your StudentVUE address.', found.length ? '' : 'warn');
        drawList();
      }, 80);
    }
    else if (v) setHint(`Signs in at ${hostOf(v)}.`, 'ok');
    else setHint(DISTRICT_HINT);
  });
  dIn.addEventListener('keydown', (e) => {
    if (dList.hidden || !found.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      foundAt = (foundAt + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length;
      drawList();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      if (e.key === 'Enter') e.preventDefault();
      choose(found[foundAt], e.key === 'Tab');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeList();
    }
  });
  dIn.addEventListener('focus', () => { if (picked) dIn.select(); else if (found.length) drawList(); });
  dIn.addEventListener('blur', () => closeList());

  // ---------- landing page: section buttons, sample grades, features that slide in when seen ----------
  for (const b of document.querySelectorAll('[data-jump]')) {
    b.addEventListener('click', () => {
      const toForm = b.dataset.jump === 'signin-form';
      $(b.dataset.jump).scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: toForm ? 'center' : 'start' });
      if (toForm) setTimeout(() => (!picked && !dIn.value ? dIn : !$('username').value ? $('username') : pw).focus({ preventScroll: true }), calm() ? 0 : 500);
    });
  }
  for (const b of document.querySelectorAll('[data-demo]')) b.addEventListener('click', () => $('demo-btn').click());
  {
    const parts = document.querySelectorAll('#signin [data-reveal]');
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
      }, { rootMargin: '0px 0px -10% 0px' });
      parts.forEach((f) => io.observe(f));
    } else parts.forEach((f) => f.classList.add('in'));
  }

  // "Built to be fast": the small window replays a page load. Its stamp is this page's real time, when
  // that is known and worth showing.
  {
    const stamp = () => {
      const nav = performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
      const ms = nav ? Math.round(nav.domContentLoadedEventEnd) : 0;
      if ($('sp-ms') && ms > 0 && ms < 2000) $('sp-ms').textContent = `This page was ready in ${ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`}`;
    };
    if (document.readyState === 'complete') stamp(); else addEventListener('load', stamp);
  }

  // ---------- landing page: the recordings loop, and only play while on screen ----------
  // Checked by hand on scroll rather than left to an observer, so it also works in windows that are
  // only partly drawn. A video that is a quarter visible plays; one that is not, rests.
  {
    const vids = [...document.querySelectorAll('#signin .ld-video')];
    let queued = false;
    const sweep = () => {
      queued = false;
      const shown = !$('signin').hidden;
      for (const v of vids) {
        const r = v.getBoundingClientRect();
        const seen = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
        const on = shown && r.height > 0 && seen / r.height >= 0.25 && document.visibilityState === 'visible';
        if (on && v.paused) { v.preload = 'auto'; const pr = v.play(); if (pr) pr.catch(() => {}); } else if (!on && !v.paused) v.pause();
      }
    };
    const later = () => { if (!queued) { queued = true; setTimeout(sweep, 120); } };
    addEventListener('scroll', later, { passive: true });
    addEventListener('resize', later);
    document.addEventListener('visibilitychange', later);
    setTimeout(sweep, 400);
  }

  // ---------- landing page: the what-if demo ----------
  // A sample class (tests 60%, homework 30%, quizzes 10%) and one test still to come. The math is the
  // same weighted average Gradeline uses; nothing here is sent anywhere.
  {
    const score = $('wi-score');
    const SAMPLE = { tests: [221, 250], hw: [28, 30], quiz: [16.5, 20], next: 100 };
    const gradeWith = (s) => 100 * (0.6 * (SAMPLE.tests[0] + s) / (SAMPLE.tests[1] + SAMPLE.next)
      + 0.3 * SAMPLE.hw[0] / SAMPLE.hw[1] + 0.1 * SAMPLE.quiz[0] / SAMPLE.quiz[1]);
    const now = 100 * (0.6 * SAMPLE.tests[0] / SAMPLE.tests[1] + 0.3 * SAMPLE.hw[0] / SAMPLE.hw[1] + 0.1 * SAMPLE.quiz[0] / SAMPLE.quiz[1]);
    const letter = (p) => GV.letterFor(p, GV.DEFAULT_CUTOFFS);
    const needFor = (target) => { for (let s = 0; s <= SAMPLE.next; s++) if (gradeWith(s) >= target) return s; return null; };
    const NEED_A = needFor(90);
    const NEED_B = needFor(80);
    const at = (p) => `${Math.max(0, Math.min(100, ((p - 75) / 20) * 100)).toFixed(2)}%`;
    const one = (p) => `${p.toFixed(1)}%`;
    const gauge = $('wi-gauge');
    const big = $('wi-grade');
    let pm = 0;
    let shown = null;
    let raf = 0;
    // The big number glides to its new value (and simply jumps when motion is off or frames aren't drawn).
    const glideTo = (target) => {
      cancelAnimationFrame(raf);
      const from = shown === null ? target : shown;
      shown = target;
      if (calm() || document.hidden || from === target) { big.textContent = one(target); return; }
      const t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / 280);
        big.textContent = one(from + (target - from) * (1 - (1 - k) ** 3));
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      setTimeout(() => { if (shown === target) big.textContent = one(target); }, 340);
    };
    const paint = () => {
      const s = Number(score.value);
      const lo = Math.max(0, s - pm);
      const hi = Math.min(SAMPLE.next, s + pm);
      const g = gradeWith(s);
      const gLo = gradeWith(lo);
      const gHi = gradeWith(hi);
      const L = letter(g);
      $('wi-score-out').textContent = String(s);
      $('wi-pm-out').textContent = pm ? `± ${pm}` : '';
      score.style.setProperty('--fill', `${((s - Number(score.min)) / (Number(score.max) - Number(score.min))) * 100}%`);
      score.setAttribute('aria-valuetext', pm ? `${s} plus or minus ${pm} out of 100` : `${s} out of 100`);
      glideTo(g);
      $('wi-letter').textContent = L;
      $('wi-letter').className = `wi-letter ${letterClass(L)}`;
      $('wi-result').className = `wi-right ${letterClass(L)}`;
      const diff = g - now;
      const move = Math.abs(diff) < 0.05 ? 'No change from now.' : `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(diff).toFixed(1)} from now.`;
      setKids($('wi-sub'), pm
        ? [`Anywhere from ${lo} to ${hi} puts you at `, h('b', null, `${one(gLo)} – ${one(gHi)}`), '.']
        : move);
      gauge.style.setProperty('--at', at(g));
      gauge.style.setProperty('--lo', at(gLo));
      gauge.style.setProperty('--hi', at(gHi));
      gauge.style.setProperty('--band', pm ? '1' : '0');
      let need;
      if (letter(gLo) === 'A') need = ['That\'s an A', pm ? ' even at the low end.' : '.', NEED_A !== null ? ` Anything ${NEED_A} or up keeps it.` : ''];
      else if (letter(gHi) === 'A') need = ['It could go either way: ', h('b', null, `${NEED_A} or better`), ' gets the A.'];
      else if (NEED_A === null) need = ['An A is out of reach on this test alone.'];
      else if (g < 80 && NEED_B !== null) need = ['That drops you below a B. ', h('b', null, `${NEED_B} or better`), ' keeps it.'];
      else need = ['You\'d need ', h('b', null, `${NEED_A} or better`), ' for an A.'];
      setKids($('wi-need'), need);
    };
    $('wi-now').textContent = one(now);
    gauge.style.setProperty('--now', at(now));
    score.addEventListener('input', paint);
    for (const b of document.querySelectorAll('.wi-pm button')) {
      b.addEventListener('click', () => {
        pm = Number(b.dataset.pm);
        for (const x of document.querySelectorAll('.wi-pm button')) x.setAttribute('aria-pressed', String(x === b));
        paint();
      });
    }
    paint();
  }

  // ---------- sign-in: the rest of the form ----------
  const pw = $('password');
  $('pw-toggle').addEventListener('click', () => {
    const show = pw.type === 'password';
    pw.type = show ? 'text' : 'password';
    $('pw-toggle').textContent = show ? 'Hide' : 'Show';
    $('pw-toggle').setAttribute('aria-pressed', String(show));
    $('pw-toggle').setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    pw.focus();
  });
  const capsCheck = (e) => { $('caps').hidden = !(e.getModifierState && e.getModifierState('CapsLock')); };
  pw.addEventListener('keydown', capsCheck);
  pw.addEventListener('keyup', capsCheck);
  pw.addEventListener('blur', () => { $('caps').hidden = true; });
  for (const el of [$('username'), pw]) {
    el.addEventListener('input', () => { el.classList.remove('bad'); el.removeAttribute('aria-invalid'); });
  }

  let signingIn = false;
  function signinBusy(on, label) {
    const btn = $('signin-btn');
    btn.disabled = on;
    btn.classList.toggle('busy', on);
    $('signin-label').textContent = label || 'Sign in';
  }
  function fieldError(el, message) {
    $('signin-error').textContent = message;
    if (!el) return;
    el.classList.add('bad');
    el.setAttribute('aria-invalid', 'true');
    el.focus();
    if (el === pw) pw.select();
  }

  $('signin-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (signingIn) return;
    const typed = dIn.value.trim();
    const district = picked ? picked.url : typed;
    const username = $('username').value.trim();
    $('signin-error').textContent = '';
    $('signin-note').textContent = '';
    if (!district) return fieldError(dIn, 'Find your district first: type your ZIP code.');
    if (/^\d{1,5}$/.test(district)) return fieldError(dIn, found.length ? 'Pick your district from the list.' : 'Type all 5 digits of your ZIP code, then pick your district.');
    if (!picked && !/[./:]/.test(district)) return fieldError(dIn, found.length ? 'Pick your town, then your district, from the list.' : 'Type your town or ZIP code and pick your district, or paste your StudentVUE address.');
    if (!username) return fieldError($('username'), 'Enter your StudentVUE username.');
    if (!pw.value) return fieldError(pw, 'Enter your password.');

    signingIn = true;
    signinBusy(true, 'Signing in…');
    // District servers can be slow; say so instead of leaving a silent spinner.
    const slow = setTimeout(() => { if (signingIn) $('signin-label').textContent = 'Waiting for your district…'; }, 2500);
    try {
      const srv = await api('/api/signin', { district, username, password: pw.value, remember: $('remember').checked, mode: 'device' });
      // Everyone starts with "Only on this device"; "Check for me" is offered right after, in the welcome steps.
      try { localStorage.setItem('district', JSON.stringify(picked || { name: typed, place: '', url: typed })); } catch { /* optional */ }
      pw.value = '';
      if (pw.type !== 'password') $('pw-toggle').click();
      st.demo = false;
      resetLocal();
      if (srv.keep) adoptKeep(srv.keep, srv);
      applyServer(srv);
    } catch (err) {
      // Point at the box that needs fixing.
      const where = err.status === 401 ? pw
        : err.status === 429 || err.offline ? null
        : /district|address|server|redirect|certificate|https/i.test(err.message) ? dIn : null;
      fieldError(where, err.message);
    } finally {
      clearTimeout(slow);
      signingIn = false;
      signinBusy(false);
    }
  });

  $('demo-btn').addEventListener('click', async () => {
    try {
      const data = await (await fetch('/demo-gradebook.json', { cache: 'no-store' })).json();
      // Pretend two things were graded since the last visit, so the "new" markers show.
      const older = JSON.parse(JSON.stringify(data));
      const m0 = older.traditionalGradebook.courses[0].marks[0];
      m0.assignments = m0.assignments.filter((a) => a.gradebookID !== '1005');
      m0.calculatedScoreRaw = '88.8';
      const m2 = older.traditionalGradebook.courses[2].marks[0];
      m2.assignments.find((a) => a.gradebookID === '3001').points = '20.0000 Points Possible';
      st.demo = true;
      resetLocal();
      st.fetchedAt = Date.now();
      showApp();
      setBook(GV.parsePayload({ format: 'json', data }), GV.parsePayload({ format: 'json', data: older }));
      updateSync();
    } catch (err) {
      $('signin-error').textContent = err.message || 'Could not load the demo.';
    }
  });

  // ---------- events ----------
  function closeNav() {
    $('side').classList.remove('open');
    $('scrim').hidden = true;
  }
  $('nav-open').addEventListener('click', () => { $('side').classList.add('open'); $('scrim').hidden = false; });
  // Phones: the tab bar along the bottom. Classes opens the class list; Search opens search.
  $('tab-classes').addEventListener('click', () => { $('side').classList.add('open'); $('scrim').hidden = false; });
  $('tab-search').addEventListener('click', () => openPalette());
  $('scrim').addEventListener('click', closeNav);
  // ---------- easter eggs ----------
  // Their files load only when one is found.
  const lazy = (files) => {
    let loading = null;
    return () => (loading = loading || new Promise((ok, fail) => {
      for (const f of files) {
        if (f.endsWith('.css')) document.head.append(h('link', { rel: 'stylesheet', href: f }));
        else document.head.append(h('script', { src: f, onload: ok, onerror: fail }));
      }
    }).catch((err) => { loading = null; throw err; }));
  };
  const loadClassic = lazy(['/classic.css', '/classic.js']);
  const loadFun = lazy(['/fun.css', '/fun.js']);

  // Classic mode: tap the logo 7 times, or type the old cheat code. The whole app turns into an old
  // school gradebook (classic.js draws the overview and class pages; classic.css restyles everything
  // else, Settings included), and it stays that way until it is switched off.
  function setClassic(on) {
    if (!on) {
      prefs.classic = false;
      savePrefs();
      applyLook();
      render({ force: true });
      return;
    }
    loadClassic().then(() => {
      prefs.classic = true;
      prefs.classicFound = true;
      savePrefs();
      applyLook();
      closeNav();
      render({ force: true });
    }).catch(() => {});
  }
  // What classic mode may use: the same state and actions as the normal look.
  const classicApp = () => ({
    book: () => st.book,
    cutoffs: CUT,
    name: prefs.name,
    demo: st.demo,
    edits: st.edits,
    hyp: st.hyp,
    diffOf: (course) => (st.bookKey === 'cur' ? st.diff[course.key] || null : null),
    historyOf: (course) => (st.demo ? [] : loadHistory().events.filter((e) => e.course === course.key).reverse()),
    periods: () => {
      const b = st.curBook;
      if (!b || b.periods.length < 2 || st.demo) return null;
      return { list: b.periods, value: st.bookKey === 'cur' ? b.currentIndex : st.bookKey };
    },
    setPeriod: (value, label) => changePeriod({ value, selectedOptions: [{ textContent: label }], isConnected: true }),
    gpa: () => {
      const g = GV.gpa(st.book.courses, CUT, false, undefined, prefs.levels);
      const gw = prefs.showWeighted ? GV.gpa(st.book.courses, CUT, true, { ap: prefs.bonusAP, honors: prefs.bonusHonors }, prefs.levels) : null;
      return g ? { g: g.value.toFixed(2), gw: gw ? gw.value.toFixed(2) : null } : null;
    },
    changed: () => render({ force: true, keepScroll: true }),
    go,
    leave: () => setClassic(false),
  });
  let logoTaps = [];
  document.addEventListener('click', (ev) => {
    if (!ev.target.closest || !ev.target.closest('#app .brand')) return;
    const t = Date.now();
    logoTaps = logoTaps.filter((x) => t - x < 4000).concat(t);
    if (logoTaps.length >= 7) { logoTaps = []; setClassic(!prefs.classic); }
  });
  const CHEAT = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
  let cheatAt = 0;
  addEventListener('keydown', (ev) => {
    if (/^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '')) { cheatAt = 0; return; }
    const key = ev.key && ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
    cheatAt = key === CHEAT[cheatAt] ? cheatAt + 1 : key === CHEAT[0] ? 1 : 0;
    if (cheatAt === CHEAT.length) { cheatAt = 0; if (st.book && !$('app').hidden) setClassic(!prefs.classic); }
  });

  // The silly drawer (fun.js): an arcade, wobbly mode and chaos mode. Found by searching for them.
  const withFun = (then) => loadFun().then(() => {
    if (!prefs.funFound) { prefs.funFound = true; savePrefs(); }
    then(window.GVFun);
  }).catch(() => {});
  function viewArcade() {
    if (window.GVFun) return window.GVFun.arcade({});
    withFun(() => render({ force: true }));
    return { name: 'arcade', el: h('div', { class: 'first-load' }, h('span', { class: 'pulse-dot' }), 'Blowing on the cartridge…') };
  }
  const TOO_CALM = 'Your device asks for less motion, so that one stays off.';
  function secretHits(text) {
    const t = text.trim().toLowerCase();
    if (t.length < 4 || !st.book) return [];
    const said = (words) => words.some((w) => w.startsWith(t) || t.startsWith(w));
    const out = [];
    const add = (title, sub, run) => out.push({ kind: 'secret', ci: 0, text: title, sub, run });
    if (said(['games', 'arcade', 'snake', 'unblocked', 'hoops', 'basket'])) add('Arcade', 'Three games of questionable quality', () => go('#/arcade'));
    if (said(['wobbly', 'wobble', 'drunk', 'dizzy'])) add('Wobbly mode', 'Everything sways. Esc stops it.', () => withFun((F) => { if (F.chaos.start('wobble') === 'reduced') setNotice(TOO_CALM); }));
    if (said(['chaos', 'party', 'rave', 'disco', 'epilepsy', 'flash'])) add('Chaos mode', 'Loud colors and wobble. It asks first.', () => withFun((F) => F.chaos.ask(() => setNotice(TOO_CALM))));
    if (said(['classic', 'retro', 'studentvue'])) add(prefs.classic ? 'Leave classic mode' : 'Classic mode', 'The old gradebook look, everywhere', () => setClassic(!prefs.classic));
    return out;
  }

  // Your own background: shrunk to screen size and kept as a picture in this browser. Never uploaded.
  async function setWallImage(file) {
    if (!/^image\//.test(file.type)) throw new Error('Pick a picture file.');
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { throw new Error('That picture could not be opened.'); }
    const scale = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
    const canvas = h('canvas', { width: String(Math.round(bmp.width * scale)), height: String(Math.round(bmp.height * scale)) });
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    let quality = 0.86;
    let url = canvas.toDataURL('image/jpeg', quality);
    while (url.length > 1600000 && quality > 0.4) { quality -= 0.12; url = canvas.toDataURL('image/jpeg', quality); }
    try { localStorage.setItem(WALL_KEY, url); } catch { throw new Error('That picture is too big to keep in this browser. Try a smaller one.'); }
  }

  addEventListener('hashchange', () => { closeNav(); render({ force: true, transition: true }); });
  addEventListener('focusout', () => { if (st.pendingRender) setTimeout(() => { if (st.pendingRender) render({ keepScroll: true }); }, 0); });
  addEventListener('keydown', (ev) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '');
    if (document.querySelector('.onboard') || $('diag').open) return;
    if (((ev.key === '/' && !typing) || (ev.key.toLowerCase() === 'k' && (ev.ctrlKey || ev.metaKey))) && !$('app').hidden) {
      ev.preventDefault();
      openPalette();
    } else if (ev.key === 'Escape' && !pal.hidden) {
      closePalette();
    } else if (ev.key === 'Escape' && !typing && parseRoute().name !== 'home') {
      go('#/');
    }
  });
  setInterval(updateSync, 20000);

  // Asking for the latest grades. The sync button shows "Checking…" for as long as the district takes.
  async function withChecking(work) {
    if (st.checking) return;
    st.checking = true;
    updateSync();
    try { applyServer(await work()); } catch (err) { if (!err.offline) setNotice(err.message); } finally { st.checking = false; updateSync(); updateNotice(); }
  }
  // "Check now": device-only asks the district straight away; otherwise the server does.
  const refreshNow = () => withChecking(() => api('/api/refresh', { rev: curRev() }));
  // Opening or coming back to the page: the latest, re-checking the district if it has been over a minute.
  function catchUp() {
    if (st.demo || !st.srv || st.srv.phase !== 'ready') return Promise.resolve();
    if (deviceMode()) return Date.now() - st.fetchedAt > 60000 ? refreshNow() : Promise.resolve();
    return withChecking(() => api('/api/state', { rev: curRev() }));
  }

  // Put away: note what has been seen, so "new" means new since last time. Back again: catch up.
  document.addEventListener('visibilitychange', () => {
    if (st.demo || !st.srv || st.srv.phase !== 'ready') return;
    if (document.visibilityState === 'hidden') {
      if (deviceMode()) markSeenOnDevice(); else api('/api/seen', {}, { keepalive: true }).catch(() => {});
    } else catchUp();
  });
  // Back online after losing the connection: catch up now instead of on the next retry.
  addEventListener('online', () => { catchUp(); });

  // A tapped notification, while Gradeline is already open: go to what it was about.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (ev) => {
      const d = ev.data;
      if (!d || d.type !== 'open' || typeof d.url !== 'string') return;
      const u = new URL(d.url, location.origin);
      if (u.origin === location.origin) go(u.hash || '#/');
    });
  }

  $('sync').addEventListener('click', () => { if (!st.demo) refreshNow(); });

  // ---------- start: the grades arrived inside the page (or this browser kept them), so draw them right now ----------
  let boot = null;
  try { boot = JSON.parse($('boot').textContent); } catch { /* ask the server instead */ }
  if (boot && boot.keep) adoptKeep(boot.keep, boot);
  if (boot && boot.phase) applyServer(boot); else showSignin();
  (st.srv && st.srv.phase === 'ready' ? catchUp() : api('/api/state', { rev: curRev() }).then(applyServer).catch(() => {})).finally(waitLoop);
})();
