'use strict';
/*
 * Gradeline: a fast, private grade viewer for StudentVUE (Edupoint Synergy).
 *
 * This file is the local edition of the backend. A hosted edition would serve
 * the same /api endpoints (see README.md), so the page in public/ works with either.
 *
 * This is a small program that runs only on this computer (127.0.0.1). It is
 * needed because a web page is not allowed to talk to the district directly.
 * It talks to your district's StudentVUE server over HTTPS and to nothing else.
 *
 * To make the page feel instant it keeps the latest grades in memory, checks
 * for new ones in the background, and (only if you choose "stay signed in")
 * keeps your login and the last grades in a file encrypted with a key that
 * Windows protects for your user account.
 *
 * It speaks the interface the "StudentVUE (New)" app uses and falls back to the
 * older one for districts that have not upgraded. Both are unofficial (not
 * published by Edupoint), so a district can change or block them at any time.
 * This app does not try to get around such blocks.
 */
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const GV = require('./public/core.js');

const PUBLIC_DIR = path.join(__dirname, 'public');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/core.js': ['core.js', 'text/javascript; charset=utf-8'],
  '/charts.js': ['charts.js', 'text/javascript; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/classic.js': ['classic.js', 'text/javascript; charset=utf-8'],
  '/glass.js': ['glass.js', 'text/javascript; charset=utf-8'],
  '/fun.js': ['fun.js', 'text/javascript; charset=utf-8'],
  '/fun.css': ['fun.css', 'text/css; charset=utf-8'],
  // The landing page's videos (recorded from the app by tools/record.mjs) and their poster frames.
  ...Object.fromEntries(['overview', 'whatif', 'search', 'mobile'].flatMap((n) => [
    [`/media/${n}.mp4`, [`media/${n}.mp4`, 'video/mp4']],
    [`/media/${n}.jpg`, [`media/${n}.jpg`, 'image/jpeg']],
  ])),
  '/classic.css': ['classic.css', 'text/css; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/towns.json': ['towns.json', 'application/json; charset=utf-8'],
  '/favicon-32.png': ['favicon-32.png', 'image/png'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/icon-maskable-512.png': ['icon-maskable-512.png', 'image/png'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
  '/og.png': ['og.png', 'image/png'],
  '/badge-96.png': ['badge-96.png', 'image/png'],
  '/demo-gradebook.json': ['demo-gradebook.json', 'application/json; charset=utf-8'],
  '/demo-gradebook.xml': ['demo-gradebook.xml', 'application/xml; charset=utf-8'],
};

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
    "img-src 'self' data:; media-src 'self'; manifest-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

// Talking to the district lives in lib/studentvue.js, shared with the hosted edition.
const {
  AppError, xmlEscape, xmlUnescape, districtBase, serviceUrlFor, cleanCredential, buildEnvelope, fetchPayload, stableJson, findDistricts,
} = require('./lib/studentvue.js');

const MAX_BODY_BYTES = 64 * 1024;
const KEEP_MAX_BYTES = 8 * 1024 * 1024; // a whole grade history fits easily
const REFRESH_MS = 15 * 60 * 1000;   // background check while the program is running
const STALE_MS = 60 * 1000;          // opening the page re-checks if the data is older than this
const PERIOD_STALE_MS = 10 * 60 * 1000;
const WAIT_MS = 25 * 1000;
const EVERY_CHOICES = [5, 10, 15, 30, 60]; // minutes between background checks

// ---------- encrypted storage ----------
// Windows keeps a secret for each user account (DPAPI). We ask it to lock and
// unlock one random key; everything on disk is encrypted with that key. The
// data goes through stdin, never the command line, so other programs cannot see it.
function dpapi(mode, buf) {
  return new Promise((resolve, reject) => {
    const script =
      "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;" +
      '$b=[Convert]::FromBase64String([Console]::In.ReadLine());' +
      `$o=[Security.Cryptography.ProtectedData]::${mode === 'Protect' ? 'Protect' : 'Unprotect'}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);` +
      '[Console]::Out.Write([Convert]::ToBase64String($o))';
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', script],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 && out ? resolve(Buffer.from(out.trim(), 'base64')) : reject(new Error('Windows could not protect the key.'))));
    child.stdin.end(buf.toString('base64') + '\n');
  });
}

// The saved login lives in %LOCALAPPDATA%\Gradeline. Earlier versions used a folder called Tally;
// move it over once so nobody gets signed out by the rename.
function defaultVaultDir() {
  const base = process.env.LOCALAPPDATA || os.homedir();
  const dir = path.join(base, 'Gradeline');
  const old = path.join(base, 'Tally');
  try {
    if (!fs.existsSync(dir) && fs.existsSync(path.join(old, 'vault.json'))) fs.renameSync(old, dir);
  } catch { /* fall back to a fresh folder */ }
  return dir;
}

function createVault(opts = {}) {
  const available = opts.protect ? true : process.platform === 'win32';
  const protect = opts.protect || ((b) => dpapi('Protect', b));
  const unprotect = opts.unprotect || ((b) => dpapi('Unprotect', b));
  const dir = opts.dir || defaultVaultDir();
  const file = path.join(dir, 'vault.json');
  let key = null;
  let doc = { v: 1 };
  let queue = Promise.resolve();

  function seal(value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  }
  function open(box) {
    try {
      const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
      d.setAuthTag(Buffer.from(box.tag, 'base64'));
      return JSON.parse(Buffer.concat([d.update(Buffer.from(box.data, 'base64')), d.final()]).toString('utf8'));
    } catch { return null; }
  }

  async function load() {
    if (!available) return {};
    let raw;
    try { raw = JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return {}; }
    try {
      const k = await unprotect(Buffer.from(String(raw.key), 'base64'));
      if (k.length !== 32) throw new Error('bad key');
      key = k;
    } catch { return {}; }
    doc = raw;
    return { session: raw.session ? open(raw.session) : null, cache: raw.cache ? open(raw.cache) : null, keep: raw.keep ? open(raw.keep) : null };
  }

  // parts: { session?: value|null, cache?: value|null }
  function save(parts) {
    if (!available) return queue;
    queue = queue.then(async () => {
      if (!key) {
        key = crypto.randomBytes(32);
        doc = { v: 1, key: (await protect(key)).toString('base64') };
      }
      for (const [name, value] of Object.entries(parts)) {
        if (value === null) delete doc[name]; else doc[name] = seal(value);
      }
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(file + '.tmp', JSON.stringify(doc), { mode: 0o600 });
      await fsp.rename(file + '.tmp', file);
    }).catch(() => {});
    return queue;
  }

  function clear() {
    queue = queue.then(async () => {
      key = null;
      doc = { v: 1 };
      await fsp.rm(file, { force: true });
    }).catch(() => {});
    return queue;
  }

  return { available, load, save, clear, file, idle: () => queue };
}

// Safe to put inside a <script type="application/json"> block.
const HTML_UNSAFE = new RegExp('[<>&\u2028\u2029]', 'g');
const jsonForHtml = (v) => JSON.stringify(v).replace(HTML_UNSAFE, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const hashOf = (payload) => crypto.createHash('sha1').update(stableJson(payload)).digest('base64');
const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });

function createApp(options = {}) {
  const allowInsecureUpstream = options.allowInsecureUpstream === true; // tests only
  const vault = options.vault || createVault();
  let refreshMs = options.refreshMs || REFRESH_MS;
  const waitMs = options.waitMs || WAIT_MS;
  // The page gets this token; other websites cannot read it, so they cannot call the API.
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenBuf = Buffer.from(token);

  // ----- state: everything the page needs, kept ready in memory -----
  let phase = 'starting';      // starting | signedout | ready
  let session = null;          // { base, userID, password, access, mode, remember }
  const books = new Map();     // 'cur' or a period number -> { payload, hash, fetchedAt, rev }
  let seen = null;             // the grades as they were when the page was last closed
  let lastError = null;
  let version = 1;
  let revCounter = 0;
  const inflight = new Map();
  const waiters = new Set();
  const districtCache = new Map(); // ZIP -> { at, list }: district lists barely ever change
  // Grade history and settings, kept next to the saved login so a browser that clears its storage
  // (or a different browser) loses nothing. Written to disk only while a login is saved there too.
  let keep = { prefs: null, prefsAt: 0, history: Object.create(null) };
  const keepHasData = () => keep.prefs !== null || Object.keys(keep.history).length > 0;
  let keepSaved = false; // a copy is on disk already, so changes (and deletions) must reach it too
  const keepOnDisk = () => {
    if (session && session.remember) { vault.save({ keep }); keepSaved = true; return; }
    if (!keepSaved) return;
    if (keepHasData()) vault.save({ keep });
    else { vault.clear(); keepSaved = false; }
  };
  const keepFor = (acct) => ({ prefs: keep.prefs, prefsAt: keep.prefsAt, history: acct ? keep.history[acct] || null : null });
  const acctOf = (sess) => (sess ? `${new URL(sess.base).host}|${sess.userID}`.toLowerCase() : null);

  function bump() {
    version++;
    for (const wake of [...waiters]) wake();
  }

  function view(haveRev) {
    const cur = books.get('cur');
    const fresh = cur && haveRev !== cur.rev;
    return {
      version,
      phase,
      edition: 'local',
      canRemember: vault.available,
      everyMin: Math.round(refreshMs / 60000),
      account: session ? { user: session.userID, host: new URL(session.base).host, remembered: session.remember } : null,
      cur: cur ? { rev: cur.rev, fetchedAt: cur.fetchedAt, payload: fresh ? cur.payload : undefined } : null,
      seen: fresh ? seen : undefined,
      refreshing: inflight.has('cur'),
      error: lastError,
    };
  }

  function persist(sess, parts) {
    if (!sess.remember) return;
    const out = {};
    if (parts.session) out.session = { base: sess.base, userID: sess.userID, password: sess.password, access: sess.access, refresh: sess.refresh || null, mode: sess.mode, everyMin: Math.round(refreshMs / 60000) };
    if (parts.cache) {
      const saved = {};
      for (const [k, b] of books) saved[k] = { payload: b.payload, fetchedAt: b.fetchedAt };
      out.cache = { books: saved, seen };
    }
    vault.save(out);
  }

  function store(key, payload) {
    const hash = hashOf(payload);
    const old = books.get(key);
    const changed = !old || old.hash !== hash;
    books.set(key, {
      payload: changed ? payload : old.payload,
      hash,
      fetchedAt: Date.now(),
      rev: changed ? ++revCounter : old.rev,
    });
    return changed;
  }

  // One check with the district per period at a time, however many callers ask.
  function refresh(key) {
    if (!session) return Promise.resolve();
    if (inflight.has(key)) return inflight.get(key);
    const sess = session;
    const tokenBefore = sess.access;
    const run = (async () => {
      try {
        const payload = await fetchPayload(sess, key === 'cur' ? null : Number(key));
        if (session !== sess) return; // signed out while we were asking
        store(key, payload);
        if (key === 'cur') {
          lastError = null;
          if (seen === null) seen = payload;
        }
        persist(sess, { cache: true, session: sess.access !== tokenBefore });
      } catch (err) {
        if (session !== sess) return;
        const known = err instanceof AppError;
        if (key === 'cur') {
          lastError = { message: known ? err.message : 'Could not check for new grades.', auth: known && err.status === 401, at: Date.now() };
        } else {
          throw known ? err : new AppError(502, 'Could not load that reporting period.');
        }
      }
    })();
    const tracked = run.finally(() => {
      inflight.delete(key);
      bump();
    });
    tracked.catch(() => {});
    inflight.set(key, tracked);
    bump();
    return tracked;
  }

  // Start-up: unlock saved data, show it at once, and go get fresh grades.
  const ready = (async () => {
    const saved = await vault.load();
    if (saved.keep && typeof saved.keep === 'object') {
      const history = Object.create(null);
      for (const [acct, h] of Object.entries(saved.keep.history || {})) history[acct] = GV.cleanHistory(h);
      keep = { prefs: saved.keep.prefs && typeof saved.keep.prefs === 'object' ? saved.keep.prefs : null, prefsAt: Number(saved.keep.prefsAt) || 0, history };
      keepSaved = true;
    }
    if (saved.session && saved.session.base && saved.session.userID && saved.session.password) {
      session = { ...saved.session, remember: true };
      if (!options.refreshMs && EVERY_CHOICES.includes(saved.session.everyMin)) {
        refreshMs = saved.session.everyMin * 60000;
        startTimer();
      }
      const cache = saved.cache || {};
      for (const [k, b] of Object.entries(cache.books || {})) {
        if (b && b.payload) books.set(k, { payload: b.payload, hash: hashOf(b.payload), fetchedAt: b.fetchedAt || 0, rev: ++revCounter });
      }
      seen = cache.seen || null;
      phase = 'ready';
      refresh('cur');
    } else {
      phase = 'signedout';
    }
    bump();
  })().catch(() => {
    phase = 'signedout';
    bump();
  });

  let timer = null;
  function startTimer() {
    if (timer) clearInterval(timer);
    timer = setInterval(() => { if (session) refresh('cur'); }, refreshMs);
    if (timer.unref) timer.unref();
  }
  startTimer();

  function send(res, status, type, body) {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  }
  const sendJson = (res, status, obj) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(obj));

  function readJson(req, limit = MAX_BODY_BYTES) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) {
          chunks.length = 0; // stop keeping it; the rest is read and thrown away
          reject(new AppError(413, 'Request too large.'));
        } else chunks.push(c);
      });
      req.on('error', () => reject(new AppError(400, 'Bad request.')));
      req.on('end', () => {
        try {
          const obj = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('not an object');
          resolve(obj);
        } catch { reject(new AppError(400, 'Bad request.')); }
      });
    });
  }

  function periodKey(value) {
    const p = Number(value);
    if (!Number.isInteger(p) || p < 0 || p > 50) throw new AppError(400, 'Bad reporting period.');
    return String(p);
  }

  const api = {
    // The current state, straight from memory. Opening the page also triggers a re-check if the data is stale.
    async '/api/state'(body) {
      await ready;
      const cur = books.get('cur');
      if (session && !inflight.has('cur') && (!cur || Date.now() - cur.fetchedAt > STALE_MS)) refresh('cur');
      return view(body.rev);
    },

    // Held open until something changes, so the page updates the moment new grades arrive.
    async '/api/wait'(body, req) {
      await ready;
      if (Number(body.version) === version) {
        await new Promise((resolve) => {
          const done = () => {
            clearTimeout(t);
            waiters.delete(done);
            resolve();
          };
          const t = setTimeout(done, waitMs);
          waiters.add(done);
          req.on('close', done);
        });
      }
      return view(body.rev);
    },

    // Districts near a ZIP code, for the sign-in page. Works before signing in.
    async '/api/districts'(body) {
      const zip = String(body.zip || '').trim();
      if (!/^\d{5}$/.test(zip)) throw new AppError(400, 'Enter a 5-digit ZIP code.');
      const hit = districtCache.get(zip);
      if (hit && Date.now() - hit.at < 24 * 3600 * 1000) return { districts: hit.list };
      const list = await findDistricts(zip, options.districtLookupUrl);
      if (districtCache.size > 500) districtCache.clear();
      districtCache.set(zip, { at: Date.now(), list });
      return { districts: list };
    },

    async '/api/signin'(body) {
      await ready;
      const base = districtBase(body.district, allowInsecureUpstream);
      const userID = cleanCredential(body.username, 'username', 128);
      if (userID.includes(':')) throw new AppError(400, 'That username is not valid.');
      const password = cleanCredential(body.password, 'password', 256);
      const sess = { base, userID, password, access: null, mode: null, remember: body.remember === true && vault.available };
      const payload = await fetchPayload(sess, null); // throws if the district refuses the login
      session = sess;
      books.clear();
      store('cur', payload);
      seen = payload;
      lastError = null;
      phase = 'ready';
      if (sess.remember) {
        persist(sess, { session: true, cache: true });
        if (keepHasData()) { vault.save({ keep }); keepSaved = true; }
      } else {
        vault.clear(); // "don't keep me signed in" means nothing of this person stays on disk
        keepSaved = false;
      }
      bump();
      return { ...view(-1), keep: keepFor(acctOf(sess)) };
    },

    // The page's history and settings (this edition only: the hosted server never keeps history).
    // Send { account } to read; add { history } (or null to delete it) and/or { prefs } to save.
    async '/api/keep'(body) {
      await ready;
      const acct = typeof body.account === 'string' && body.account.includes('|') ? body.account.toLowerCase().slice(0, 300) : null;
      let changed = false;
      if (body.prefs !== undefined) {
        const ok = body.prefs === null || (typeof body.prefs === 'object' && !Array.isArray(body.prefs) && JSON.stringify(body.prefs).length < 50000);
        if (!ok) throw new AppError(400, 'Bad request.');
        keep.prefs = body.prefs;
        keep.prefsAt = Date.now();
        changed = true;
      }
      if (acct && body.history !== undefined) {
        if (body.history === null) delete keep.history[acct];
        else if (acct in keep.history || Object.keys(keep.history).length < 20) keep.history[acct] = GV.cleanHistory(body.history);
        changed = true;
      }
      if (changed) keepOnDisk();
      return keepFor(acct);
    },

    async '/api/refresh'(body) {
      await ready;
      if (!session) throw new AppError(401, 'Sign in first.');
      refresh('cur');
      return view(body.rev);
    },

    // Another reporting period: from memory when we have it, otherwise fetched once and kept.
    async '/api/period'(body) {
      await ready;
      if (!session) throw new AppError(401, 'Sign in first.');
      const key = periodKey(body.period);
      const have = books.get(key);
      if (have && body.fresh !== true) {
        if (Date.now() - have.fetchedAt > PERIOD_STALE_MS) refresh(key).catch(() => {});
        return { payload: have.payload, fetchedAt: have.fetchedAt };
      }
      await refresh(key);
      const got = books.get(key);
      if (!got) throw new AppError(502, 'Could not load that reporting period.');
      return { payload: got.payload, fetchedAt: got.fetchedAt };
    },

    // The page says "the user has now seen these grades" when it is closed or hidden.
    async '/api/seen'() {
      await ready;
      const cur = books.get('cur');
      if (session && cur) {
        seen = cur.payload;
        persist(session, { cache: true });
      }
      return { ok: true };
    },

    // How often to check in the background. Only a few sensible choices, so the district is never hammered.
    async '/api/settings'(body) {
      await ready;
      const minutes = body.everyMin;
      if (typeof minutes !== 'number' || !EVERY_CHOICES.includes(minutes)) throw new AppError(400, 'Pick 5, 10, 15, 30 or 60 minutes.');
      refreshMs = minutes * 60000;
      startTimer();
      if (session) persist(session, { session: true });
      bump();
      return view(body.rev);
    },

    async '/api/signout'() {
      await ready;
      session = null;
      books.clear();
      seen = null;
      lastError = null;
      phase = 'signedout';
      // The login and grades go; history and settings stay until deleted, as they do in the browser.
      if (keepHasData()) vault.save({ session: null, cache: null }); else vault.clear();
      bump();
      return view(-1);
    },
  };

  const server = http.createServer(async (req, res) => {
    try {
      const port = server.address().port;
      const host = req.headers.host;
      // Only answer when addressed as this computer (blocks DNS-rebinding tricks).
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, 'text/plain', 'Forbidden');
      const pathname = (req.url || '/').split('?')[0];

      if (req.method === 'GET') {
        const entry = Object.prototype.hasOwnProperty.call(STATIC, pathname) ? STATIC[pathname] : null;
        if (!entry) return send(res, 404, 'text/plain', 'Not found');
        const file = path.join(PUBLIC_DIR, entry[0]);
        let body = pathname === '/' ? fs.readFileSync(file, 'utf8') : fs.readFileSync(file);
        // Videos: browsers (Safari above all) ask for them in pieces, and won't play one served whole.
        if (entry[1].startsWith('video/')) {
          const size = body.length;
          const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
          if (m && (m[1] !== '' || m[2] !== '')) {
            const start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
            const end = m[1] !== '' && m[2] !== '' ? Math.min(Number(m[2]), size - 1) : size - 1;
            if (start > end || start >= size) {
              res.writeHead(416, { ...SECURITY_HEADERS, 'Content-Range': `bytes */${size}` });
              return res.end();
            }
            res.writeHead(206, { ...SECURITY_HEADERS, 'Content-Type': entry[1], 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
            return res.end(body.subarray(start, end + 1));
          }
          res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': entry[1], 'Accept-Ranges': 'bytes', 'Content-Length': size });
          return res.end(body);
        }
        if (pathname === '/') {
          // The grades ride along inside the page itself, so the first paint already has them.
          await Promise.race([ready, sleep(1500)]);
          body = body.replace('__APP_TOKEN__', token).replace('__BOOT__', () => jsonForHtml({ ...view(-1), keep: keepFor(acctOf(session)) }))
            .replace(/__ORIGIN__/g, `http://${/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(req.headers.host || '') ? req.headers.host : '127.0.0.1'}`);
        }
        return send(res, 200, entry[1], body);
      }

      if (req.method === 'POST' && Object.prototype.hasOwnProperty.call(api, pathname)) {
        const origin = req.headers.origin;
        if (origin && origin !== `http://${host}`) throw new AppError(403, 'Forbidden');
        const site = req.headers['sec-fetch-site'];
        if (site && site !== 'same-origin') throw new AppError(403, 'Forbidden');
        const given = Buffer.from(String(req.headers['x-app-token'] || ''));
        if (given.length !== tokenBuf.length || !crypto.timingSafeEqual(given, tokenBuf)) {
          throw new AppError(403, 'This page is out of date. Reload it.');
        }
        if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new AppError(415, 'Bad request.');
        const body = await readJson(req, pathname === '/api/keep' ? KEEP_MAX_BYTES : MAX_BODY_BYTES);
        return sendJson(res, 200, await api[pathname](body, req));
      }

      return send(res, req.method === 'GET' || req.method === 'POST' ? 404 : 405, 'text/plain', 'Not found');
    } catch (err) {
      // Never log request bodies or upstream errors: they could contain credentials.
      if (res.headersSent) return res.end();
      if (err instanceof AppError) return sendJson(res, err.status, { error: err.message });
      return sendJson(res, 500, { error: 'Something went wrong inside the grade viewer.' });
    }
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 30000;
  server.on('close', () => {
    clearInterval(timer);
    for (const wake of [...waiters]) wake();
  });

  return { server, token, ready, vault };
}

function openBrowser(url) {
  const done = () => {};
  if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', url], done);
  else if (process.platform === 'darwin') execFile('open', [url], done);
  else execFile('xdg-open', [url], done);
}

function main() {
  const { server } = createApp();
  const first = Number(process.env.PORT) || 4780;
  let port = first;
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && port < first + 10) {
      port += 1;
      server.listen(port, '127.0.0.1');
    } else {
      console.error('Could not start: ' + err.message);
      process.exit(1);
    }
  });
  server.on('listening', () => {
    const url = `http://127.0.0.1:${port}/`;
    console.log(`Grades are at ${url}`);
    console.log('Only this computer can open that page. Keep this window open to keep grades up to date; close it to stop.');
    if (!process.argv.includes('--no-open')) openBrowser(url);
  });
  server.listen(port, '127.0.0.1');
}

if (require.main === module) main();

module.exports = { createApp, createVault, dpapi, districtBase, serviceUrlFor, buildEnvelope, xmlEscape, xmlUnescape };
