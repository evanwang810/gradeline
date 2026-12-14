'use strict';
// Run with: node --test
// Uses a fake district server on this computer, so no real account is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp, createVault, dpapi, serviceUrlFor, districtBase, xmlEscape, xmlUnescape } = require('../server.js');

const DEMO_XML = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo-gradebook.xml'), 'utf8');
const DEMO_JSON = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'demo-gradebook.json'), 'utf8'));
const GOOD_PASSWORD = 'p<&>"\'w:ord é';
const JSON_PATH = '/api/v1/mobile/PXPWebServices';
const DISTRICT_LIST = '<DistrictLists><DistrictInfos>' +
  '<DistrictInfo DistrictID="1" Name="Bellevue School District" Address="Bellevue WA 98004" PvueURL="https://wa-bsd405-psv.edupoint.com/" />' +
  '<DistrictInfo DistrictID="2" Name="Lake Washington &amp; Friends" Address="Redmond WA 98052" PvueURL="https://wa-lwsd.edupoint.com" />' +
  '<DistrictInfo DistrictID="3" Name="Sketchy" Address="Nowhere" PvueURL="http://10.0.0.5/" />' +
  '<DistrictInfo DistrictID="4" Name="Bellevue again" Address="Bellevue WA 98004" PvueURL="https://wa-bsd405-psv.edupoint.com" />' +
  '</DistrictInfos></DistrictLists>';
const soapReply = (inner) => '<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>' +
  '<ProcessWebServiceRequestResponse xmlns="http://edupoint.com/webservices/"><ProcessWebServiceRequestResult>' +
  inner.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</ProcessWebServiceRequestResult></ProcessWebServiceRequestResponse></soap:Body></soap:Envelope>';

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}
function request(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

// ----- the fake district -----
//   new     - has the new JSON interface
//   legacy  - only the old SOAP interface (new one answers 404 with a web page)
//   blocked - old interface refuses with the "deprecated" message, new one works
//   down    - answers with a server error page
let mode = 'new';
let grades = DEMO_JSON;
let delayMs = 0;
let calls = [];
let liveToken = null;
let liveRefresh = null;
let refreshWorks = false; // whether the fake district honors refresh tokens
let tokenCount = 0;
let hiccups = 0; // the next this-many requests get "busy, try again"
let upstream;
let upstreamPort;

function fakeDistrict(req, res) {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => setTimeout(() => {
    const body = Buffer.concat(chunks).toString('utf8');
    calls.push({ url: req.url, headers: req.headers, body });
    const json = (status, obj) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (hiccups > 0) {
      hiccups--;
      res.writeHead(503, { 'Content-Type': 'text/html' });
      return res.end('<html>busy</html>');
    }
    if (mode === 'down') {
      res.writeHead(503, { 'Content-Type': 'text/html' });
      return res.end('<html>maintenance</html>');
    }
    if (req.url === '/Service/HDInfoCommunication.asmx') {
      if (mode === 'down') { res.writeHead(503); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
      return res.end(soapReply(body.includes('MatchToDistrictZipCode&gt;98004&lt;') ? DISTRICT_LIST : '<DistrictLists><DistrictInfos /></DistrictLists>'));
    }
    if (req.url.startsWith(JSON_PATH)) {
      if (mode === 'legacy') {
        res.writeHead(404, { 'Content-Type': 'text/html' });
        return res.end('<html><body>Not Found</body></html>');
      }
      const auth = req.headers.authorization || '';
      if (req.url === `${JSON_PATH}/AttemptLogin`) {
        const given = Buffer.from(auth.replace(/^Basic /, ''), 'base64').toString('utf8');
        if (given !== `demo:${GOOD_PASSWORD}`) {
          return json(200, { error: { code: '500', message: 'Invalid user id or password\nline two', stackTrace: 'secret internals' }, data: null });
        }
        liveToken = `tok-${++tokenCount}`;
        liveRefresh = `ref-${tokenCount}`;
        return json(200, { access_token: liveToken, refresh_token: liveRefresh, token_type: null, expires_in: null, scope: null });
      }
      if (req.url === `${JSON_PATH}/RefreshToken`) {
        if (!refreshWorks || auth !== `Bearer ${liveRefresh}`) return json(200, { error: { code: '500', message: 'Invalid token' }, data: null });
        liveToken = `tok-${++tokenCount}`;
        liveRefresh = `ref-${tokenCount}`;
        return json(200, { access_token: liveToken, refresh_token: liveRefresh, token_type: null, expires_in: null, scope: null });
      }
      if (req.url === `${JSON_PATH}/Gradebook`) {
        if (auth !== `Bearer ${liveToken}`) return json(401, {});
        return json(200, { error: null, data: grades });
      }
      return json(404, {});
    }
    const field = (name) => xmlUnescape((new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(body) || [])[1] || '');
    let inner;
    if (mode === 'blocked') {
      inner = '<RT_ERROR ERROR_MESSAGE="This app is deprecated. To continue, please download StudentVUE (New). Error code: D5518-00."></RT_ERROR>';
    } else if (field('userID') === 'demo' && field('password') === GOOD_PASSWORD) {
      inner = DEMO_XML;
    } else {
      inner = '<RT_ERROR ERROR_MESSAGE="Invalid user id or password"><STACK_TRACE>secret internals</STACK_TRACE></RT_ERROR>';
    }
    res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' });
    res.end('<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>' +
      '<ProcessWebServiceRequestResponse xmlns="http://edupoint.com/webservices/"><ProcessWebServiceRequestResult>' +
      xmlEscape(inner) + '</ProcessWebServiceRequestResult></ProcessWebServiceRequestResponse></soap:Body></soap:Envelope>');
  }, delayMs));
}

// ----- one viewer per test, each with its own storage folder -----
const xor = (b) => Buffer.from(b.map((x) => x ^ 0x5a)); // stands in for Windows key protection
const opened = [];
async function start(dir, extra = {}) {
  dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'gradeline-test-'));
  const vault = createVault({ dir, protect: async (b) => xor(b), unprotect: async (b) => xor(b) });
  const app = createApp({ allowInsecureUpstream: true, vault, waitMs: 400, districtLookupUrl: `http://127.0.0.1:${upstreamPort}/Service/HDInfoCommunication.asmx`, ...extra });
  const port = await listen(app.server);
  await app.ready;
  const v = {
    app, port, dir, vault,
    post: (p, body = {}, headers = {}) => request(port, {
      method: 'POST', path: p,
      headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json', 'X-App-Token': app.token, ...headers },
      body: JSON.stringify(body),
    }),
    json: async (p, body) => JSON.parse((await v.post(p, body)).text),
    signin: (over = {}) => v.post('/api/signin', { district: district(), username: 'demo', password: GOOD_PASSWORD, remember: false, ...over }),
    settled: async () => { // wait for background work to finish
      for (let i = 0; i < 200; i++) {
        const s = await v.json('/api/state', { rev: -2 });
        await vault.idle();
        if (!s.refreshing) return s;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error('never settled');
    },
    stop: () => new Promise((r) => { app.server.closeAllConnections(); app.server.close(r); }),
  };
  opened.push(v);
  return v;
}
const district = () => `http://127.0.0.1:${upstreamPort}/PXP2_Login_Student.aspx?x=1`;
const urls = () => calls.map((c) => c.url.replace(JSON_PATH, ''));
const withChange = () => {
  const g = JSON.parse(JSON.stringify(DEMO_JSON));
  g.traditionalGradebook.courses[0].marks[0].calculatedScoreRaw = '91';
  return g;
};

test.before(async () => {
  upstream = http.createServer(fakeDistrict);
  upstreamPort = await listen(upstream);
});
test.after(() => upstream.close());
test.beforeEach(() => {
  refreshWorks = false;
  hiccups = 0;
  mode = 'new';
  grades = DEMO_JSON;
  delayMs = 0;
  calls = [];
});
test.afterEach(async () => {
  for (const v of opened.splice(0)) {
    await v.stop();
    fs.rmSync(v.dir, { recursive: true, force: true });
  }
});

test('page: token, strict headers, and the state rides inside the HTML', async () => {
  const v = await start();
  const res = await request(v.port);
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(`content="${v.app.token}"`));
  assert.match(res.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['x-frame-options'], 'DENY');
  const boot = JSON.parse(/<script id="boot" type="application\/json">([\s\S]*?)<\/script>/.exec(res.text)[1]);
  assert.equal(boot.phase, 'signedout');
  assert.equal(boot.cur, null);

  await v.signin();
  const after = await request(v.port);
  const boot2 = JSON.parse(/<script id="boot" type="application\/json">([\s\S]*?)<\/script>/.exec(after.text)[1]);
  assert.equal(boot2.cur.payload.data.traditionalGradebook.courses[0].title, 'AP Calculus AB (MA501)');
  assert.ok(!/<script id="boot"[^>]*>[^]*<img/.test(after.text), 'markup inside grade data must be escaped');
});

test('does not serve files outside the allow-list', async () => {
  const v = await start();
  for (const p of ['/server.js', '/../server.js', '/%2e%2e/server.js', '/public/app.js', '/test/server.test.js', '/vault.json']) {
    assert.equal((await request(v.port, { path: p })).status, 404, p);
  }
});

test('sign-in: password travels in the header only, then grades are fetched', async () => {
  const v = await start();
  const res = await v.signin();
  assert.equal(res.status, 200);
  const state = JSON.parse(res.text);
  assert.equal(state.phase, 'ready');
  assert.deepEqual(state.account, { user: 'demo', host: `127.0.0.1:${upstreamPort}`, remembered: false });
  assert.equal(state.cur.payload.format, 'json');
  assert.deepEqual(urls(), ['/AttemptLogin', '/Gradebook']);
  const [login, book] = calls;
  assert.equal(login.headers['user-agent'], 'ksoap');
  assert.equal(login.headers.appnameosandversion, 'StudentVUE|Android|1.9.16');
  assert.equal(login.headers.edupointkeyversion, undefined);
  assert.deepEqual(JSON.parse(JSON.parse(login.body).arguments.request), { userID: null, password: null, userType: 'Student' });
  assert.ok(!login.body.includes('demo'), 'credentials must not be in the body');
  assert.deepEqual(JSON.parse(JSON.parse(book.body).arguments.request),
    { reportPeriod: '', concurrentSchOrgYearGU: '', childIntID: 0, languageCode: 'en' });
  assert.ok(!res.text.includes(GOOD_PASSWORD) && !res.text.includes(liveToken), 'the page never gets the password or token back');
});

test('state comes from memory; refreshes reuse the token and are coalesced', async () => {
  const v = await start();
  const first = JSON.parse((await v.signin()).text);
  calls = [];
  const again = await v.json('/api/state', { rev: first.cur.rev });
  assert.equal(again.cur.payload, undefined, 'unchanged grades are not re-sent');
  assert.equal(calls.length, 0, 'opening the page does not hit the district when data is fresh');

  delayMs = 40;
  const [a, b] = await Promise.all([v.json('/api/refresh', {}), v.json('/api/refresh', {})]);
  assert.ok(a.refreshing && b.refreshing);
  const done = await v.settled();
  assert.deepEqual(urls(), ['/Gradebook'], 'two refresh requests, one district request, no new login');
  assert.equal(done.cur.rev, first.cur.rev, 'identical data keeps the same revision');
  assert.ok(done.cur.fetchedAt >= first.cur.fetchedAt);
});

test('long-poll wakes the page when new grades arrive, and "seen" tracks the last look', async () => {
  const v = await start();
  const first = JSON.parse((await v.signin()).text);
  const t0 = Date.now();
  const idle = await v.json('/api/wait', { version: first.version, rev: first.cur.rev });
  assert.ok(Date.now() - t0 >= 350, 'with nothing new the wait is held open');
  assert.equal(idle.cur.payload, undefined);

  grades = withChange();
  delayMs = 30;
  const waiting = v.json('/api/wait', { version: idle.version, rev: idle.cur.rev });
  await v.post('/api/refresh', {});
  let got = await waiting; // woken by the refresh starting
  while (got.refreshing) got = await v.json('/api/wait', { version: got.version, rev: first.cur.rev });
  assert.notEqual(got.cur.rev, first.cur.rev);
  assert.equal(got.cur.payload.data.traditionalGradebook.courses[0].marks[0].calculatedScoreRaw, '91');
  assert.equal(got.seen.data.traditionalGradebook.courses[0].marks[0].calculatedScoreRaw, '89.2', 'baseline is what was last seen');

  await v.post('/api/seen', {});
  const later = await v.json('/api/state', { rev: -2 });
  assert.equal(later.seen.data.traditionalGradebook.courses[0].marks[0].calculatedScoreRaw, '91');
});

test('an expired token is refreshed, or the saved password signs in again', async () => {
  const v = await start();
  await v.signin();
  // The district honors refresh tokens: no new sign-in needed.
  refreshWorks = true;
  liveToken = 'rotated-by-district';
  calls = [];
  await v.post('/api/refresh', {});
  let s = await v.settled();
  assert.equal(s.error, null);
  assert.deepEqual(urls(), ['/Gradebook', '/RefreshToken', '/Gradebook']);
  // It does not: fall back to signing in with the password.
  refreshWorks = false;
  liveToken = 'rotated-again';
  calls = [];
  await v.post('/api/refresh', {});
  s = await v.settled();
  assert.equal(s.error, null);
  assert.deepEqual(urls(), ['/Gradebook', '/RefreshToken', '/AttemptLogin', '/Gradebook']);
});

test('wrong password: clean error, no session, no fallback', async () => {
  const v = await start();
  const res = await v.signin({ password: 'nope' });
  assert.equal(res.status, 401);
  assert.deepEqual(JSON.parse(res.text), { error: 'Invalid user id or password' });
  assert.equal(calls.length, 1);
  assert.equal((await v.json('/api/state', {})).phase, 'signedout');
  assert.equal((await v.post('/api/refresh', {})).status, 401);
});

test('district blocking the old interface is served through the new one; old one still works where needed', async () => {
  mode = 'blocked';
  const v = await start();
  assert.equal((await v.signin()).status, 200);
  assert.ok(calls.every((c) => c.url.startsWith(JSON_PATH)));

  mode = 'legacy';
  const w = await start();
  const state = JSON.parse((await w.signin()).text);
  assert.equal(state.cur.payload.format, 'xml');
  assert.ok(state.cur.payload.xml.startsWith('<Gradebook'));
  const soap = calls[calls.length - 1];
  assert.equal(soap.url, '/Service/PXPCommunication.asmx');
  assert.equal(soap.headers.soapaction, 'http://edupoint.com/webservices/ProcessWebServiceRequest');
  calls = [];
  const p = await w.post('/api/period', { period: 1 });
  assert.equal(p.status, 200);
  assert.ok(calls[0].body.includes('&lt;ReportPeriod&gt;1&lt;/ReportPeriod&gt;'));
  assert.equal(calls.length, 1, 'no second probe of the new interface once we know it is absent');
});

test('other reporting periods are fetched once and then served from memory', async () => {
  const v = await start();
  await v.signin();
  calls = [];
  const a = await v.json('/api/period', { period: 0 });
  assert.equal(JSON.parse(JSON.parse(calls[0].body).arguments.request).reportPeriod, '0');
  const b = await v.json('/api/period', { period: 0 });
  assert.equal(calls.length, 1);
  assert.deepEqual(a.payload, b.payload);
  assert.equal((await v.post('/api/period', { period: '1"}' })).status, 400);
});

test('a district outage keeps the last grades on screen and reports the problem quietly', async () => {
  const v = await start();
  const first = JSON.parse((await v.signin()).text);
  mode = 'down';
  await v.post('/api/refresh', {});
  const s = await v.settled();
  assert.equal(s.phase, 'ready');
  assert.equal(s.cur.rev, first.cur.rev);
  assert.ok(s.cur.payload, 'grades are still served');
  assert.match(s.error.message, /having trouble|could not read|Could not/);
  mode = 'new';
  await v.post('/api/refresh', {});
  assert.equal((await v.settled()).error, null);
});

test('stay signed in: encrypted on disk, instant after restart, token reused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gradeline-test-'));
  const v = await start(dir);
  await v.signin({ remember: true });
  await v.vault.idle();
  const onDisk = fs.readFileSync(v.vault.file, 'utf8');
  for (const secret of [GOOD_PASSWORD, 'p<&>', 'demo', 'Calculus', 'Rivera', liveToken, String(upstreamPort)]) {
    assert.ok(!onDisk.includes(secret), `"${secret}" must not be readable in the file`);
  }
  await v.stop();
  opened.splice(opened.indexOf(v), 1);

  calls = [];
  delayMs = 60;
  grades = withChange();
  const w = await start(dir);
  const page = await request(w.port);
  const boot = JSON.parse(/<script id="boot" type="application\/json">([\s\S]*?)<\/script>/.exec(page.text)[1]);
  assert.equal(boot.phase, 'ready');
  assert.equal(boot.account.remembered, true);
  assert.equal(boot.cur.payload.data.traditionalGradebook.courses[0].marks[0].calculatedScoreRaw, '89.2', 'last grades are shown before the district answers');
  assert.equal(boot.refreshing, true, 'and a fresh check is already under way');
  const s = await w.settled();
  assert.equal(s.cur.payload.data.traditionalGradebook.courses[0].marks[0].calculatedScoreRaw, '91');
  assert.deepEqual(urls(), ['/Gradebook'], 'saved token: one request, no new login');

  await w.post('/api/signout', {});
  await w.vault.idle();
  assert.equal(fs.existsSync(w.vault.file), false, 'sign out deletes the saved login and grades');
  assert.equal((await w.json('/api/state', {})).phase, 'signedout');
});

test('history and settings are kept next to a saved login: encrypted, back after a restart, kept after sign-out', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gradeline-test-'));
  const v = await start(dir);
  await v.signin({ remember: true });
  const account = `127.0.0.1:${upstreamPort}|demo`;
  const history = {
    since: 1000, snapAt: 2000,
    snap: { courses: { c1: { title: 'Calculus', items: { 7: ['Unit 2 Test', 45, 50] } } } },
    events: [{ course: 'c1', title: 'Calculus', id: '7', name: 'Unit 2 Test', from: null, to: '45/50', kind: 'posted', at: 1500 }],
  };
  const r = await v.json('/api/keep', { account, history, prefs: { name: 'Sam', theme: 'light' } });
  assert.equal(r.history.events.length, 1);
  assert.equal(r.prefs.name, 'Sam');
  await v.vault.idle();
  const onDisk = fs.readFileSync(v.vault.file, 'utf8');
  for (const secret of ['Sam', 'Unit 2 Test', '45/50', 'Calculus']) assert.ok(!onDisk.includes(secret), `"${secret}" must not be readable in the file`);
  await v.stop();
  opened.splice(opened.indexOf(v), 1);

  // A browser that cleared its storage gets everything back with the page itself.
  const w = await start(dir);
  const page = await request(w.port);
  const boot = JSON.parse(/<script id="boot" type="application\/json">([\s\S]*?)<\/script>/.exec(page.text)[1]);
  assert.equal(boot.keep.prefs.name, 'Sam');
  assert.equal(boot.keep.history.events[0].to, '45/50');

  // Signing out removes the login but not the history; deleting the history (and settings) removes the file.
  await w.post('/api/signout', {});
  await w.vault.idle();
  assert.ok(fs.existsSync(w.vault.file), 'history outlives sign-out');
  await w.stop();
  opened.splice(opened.indexOf(w), 1);
  const x = await start(dir);
  assert.equal((await x.json('/api/state', {})).phase, 'signedout', 'the login itself is gone');
  assert.equal((await x.json('/api/keep', { account })).history.events.length, 1);
  await x.json('/api/keep', { account, history: null, prefs: null });
  await x.vault.idle();
  assert.equal(fs.existsSync(x.vault.file), false, 'nothing left, nothing on disk');

  // A history that isn't history is cleaned up, not stored as sent.
  const junk = await x.json('/api/keep', { account, history: { events: [{ nope: 1 }, 'x'], snap: { courses: { __proto__: 1 } } } });
  assert.deepEqual(junk.history.events, []);
});

test('without "stay signed in" nothing is written to disk', async () => {
  const v = await start();
  await v.signin({ remember: false });
  await v.post('/api/refresh', {});
  await v.settled();
  await v.post('/api/seen', {});
  await v.vault.idle();
  assert.deepEqual(fs.readdirSync(v.dir), []);
});

test('a damaged or foreign vault file is ignored instead of trusted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gradeline-test-'));
  fs.writeFileSync(path.join(dir, 'vault.json'), JSON.stringify({ v: 1, key: 'AAAA', session: { iv: 'x', tag: 'y', data: 'z' } }));
  const v = await start(dir);
  assert.equal((await v.json('/api/state', {})).phase, 'signedout');
});

test('background checks run on a timer while signed in', async () => {
  const v = await start(null, { refreshMs: 60 });
  await v.signin();
  calls = [];
  await new Promise((r) => setTimeout(r, 220));
  assert.ok(urls().filter((u) => u === '/Gradebook').length >= 2);
  assert.ok(!urls().includes('/AttemptLogin'));
});

test('every API call is refused without the token, from other sites, or by another host name', async () => {
  const v = await start();
  await v.signin();
  calls = [];
  for (const p of ['/api/state', '/api/wait', '/api/signin', '/api/refresh', '/api/period', '/api/seen', '/api/settings', '/api/signout']) {
    assert.equal((await v.post(p, {}, { 'X-App-Token': '' })).status, 403, p);
    assert.equal((await v.post(p, {}, { 'X-App-Token': 'x'.repeat(v.app.token.length) })).status, 403, p);
    assert.equal((await v.post(p, {}, { Origin: 'https://evil.example' })).status, 403, p);
    assert.equal((await v.post(p, {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403, p);
    assert.equal((await v.post(p, {}, { Host: `evil.example:${v.port}` })).status, 403, p);
    assert.equal((await v.post(p, {}, { 'Content-Type': 'text/plain' })).status, 415, p);
  }
  assert.equal((await request(v.port, { headers: { Host: 'evil.example' } })).status, 403);
  assert.equal(calls.length, 0, 'nothing reached the district');
  assert.equal((await v.json('/api/state', {})).phase, 'ready', 'and nobody was signed out');
});

test('rejects control characters, colons in usernames and oversized input', async () => {
  const v = await start();
  assert.equal((await v.signin({ username: 'de\nmo' })).status, 400);
  assert.equal((await v.signin({ username: 'de:mo' })).status, 400);
  assert.equal((await v.signin({ password: 'x'.repeat(300) })).status, 400);
  assert.equal((await v.signin({ password: 'x'.repeat(70000) })).status, 413);
  assert.equal(calls.length, 0);
});

test('real mode only allows public https district addresses', () => {
  const ok = (input, expected) => assert.equal(districtBase(input, false), expected);
  ok('my-district.edupoint.com', 'https://my-district.edupoint.com');
  ok('https://my-district.edupoint.com/PXP2_Login_Student.aspx?regenerateSessionId=True', 'https://my-district.edupoint.com');
  ok('https://synergy.example.org/PXP/', 'https://synergy.example.org/PXP');
  ok('https://synergy.example.org/PXP/Service/PXPCommunication.asmx', 'https://synergy.example.org/PXP');
  ok('https://my-district.edupoint.com/api/v1/mobile/PXPWebServices/Gradebook', 'https://my-district.edupoint.com');
  assert.equal(serviceUrlFor('my-district.edupoint.com', false), 'https://my-district.edupoint.com/Service/PXPCommunication.asmx');
  ok('http://my-district.edupoint.com/PXP2_Login.aspx', 'https://my-district.edupoint.com'); // upgraded, never sent in the clear
  for (const bad of ['http://my-district.edupoint.com:8080', 'https://127.0.0.1', 'https://[::1]', 'https://localhost', 'https://router.lan',
    'https://intranet', 'https://user:pw@my-district.edupoint.com', 'ftp://my-district.edupoint.com', '', 'https://']) {
    assert.throws(() => districtBase(bad, false), undefined, bad);
  }
});

test('entity decoding is single-pass', () => {
  assert.equal(xmlUnescape('&amp;lt;b&amp;gt; &lt;a x=&quot;1&quot;&gt; &#65;&#x42;'), '&lt;b&gt; <a x="1"> AB');
  assert.equal(xmlUnescape(xmlEscape(GOOD_PASSWORD)), GOOD_PASSWORD);
});

test('Windows key protection round-trips and does not return the key itself', { skip: process.platform !== 'win32' }, async () => {
  const key = Buffer.from('0123456789abcdef0123456789abcdef');
  const t0 = Date.now();
  const locked = await dpapi('Protect', key);
  assert.ok(locked.length > key.length && !locked.includes(key));
  assert.deepEqual(await dpapi('Unprotect', locked), key);
  console.log(`    (lock + unlock took ${Date.now() - t0} ms)`);
});

test('settings: background check interval only takes sensible values and survives a restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gradeline-test-'));
  const v = await start(dir);
  await v.signin({ remember: true });
  for (const bad of [1, 0, -5, 15.5, '15', null, 1e9]) {
    assert.equal((await v.post('/api/settings', { everyMin: bad })).status, 400, String(bad));
  }
  const s = await v.json('/api/settings', { everyMin: 30 });
  assert.equal(s.everyMin, 30);
  await v.vault.idle();
  await v.stop();
  opened.splice(opened.indexOf(v), 1);
  const w = await start(dir);
  assert.equal((await w.json('/api/state', {})).everyMin, 30);
});

test('app icon and manifest are served, and the security policy allows the manifest', async () => {
  const v = await start();
  const icon = await request(v.port, { path: '/icon.svg' });
  assert.equal(icon.status, 200);
  assert.match(icon.headers['content-type'], /image\/svg\+xml/);
  const man = await request(v.port, { path: '/manifest.webmanifest' });
  assert.equal(man.status, 200);
  assert.equal(JSON.parse(man.text).name, 'Gradeline');
  assert.match((await request(v.port)).headers['content-security-policy'], /manifest-src 'self'/);
  // Phone icons are images: they must arrive byte for byte.
  for (const name of JSON.parse(man.text).icons.map((i) => i.src).filter((s) => s.endsWith('.png')).concat('/apple-touch-icon.png', '/badge-96.png')) {
    const res = await fetch(`http://127.0.0.1:${v.port}${name}`);
    assert.equal(res.status, 200, name);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(fs.readFileSync(path.join(__dirname, '..', 'public', name.slice(1)))), name);
  }
  assert.equal((await request(v.port, { path: '/sw.js' })).status, 200);
});

test('districts can be found by ZIP code, before signing in', async () => {
  const v = await start();
  calls = [];
  const found = await v.json('/api/districts', { zip: '98004' });
  assert.deepEqual(found.districts, [
    { name: 'Bellevue School District', place: 'Bellevue WA 98004', url: 'https://wa-bsd405-psv.edupoint.com' },
    { name: 'Lake Washington & Friends', place: 'Redmond WA 98052', url: 'https://wa-lwsd.edupoint.com' },
  ], 'decoded, https only, no duplicates');
  const sent = calls[0].body;
  assert.match(sent, /GetMatchingDistrictList/);
  assert.ok(!sent.includes(GOOD_PASSWORD), 'no student login is involved');
  // Asked again: answered from memory.
  await v.json('/api/districts', { zip: '98004' });
  assert.equal(calls.length, 1);
  assert.deepEqual((await v.json('/api/districts', { zip: '00000' })).districts, []);
  assert.equal((await v.post('/api/districts', { zip: '9800' })).status, 400);
  assert.equal((await v.post('/api/districts', { zip: '98004; DROP' })).status, 400);
  mode = 'down';
  const down = await v.post('/api/districts', { zip: '98005' });
  assert.equal(down.status, 502);
  assert.match(JSON.parse(down.text).error, /District search is not available/);
});

test('a district hiccup is retried quietly, and never mistaken for "this district is on the old interface"', async () => {
  // Busy once while signing in: tried again, and the sign-in goes through on the new interface.
  hiccups = 1;
  const v = await start();
  assert.equal((await v.signin()).status, 200);
  assert.ok(calls.every((c) => c.url.startsWith(JSON_PATH)), 'the old interface was never tried');

  // Busy twice during a check: both are retried, and the student never sees an error.
  calls = [];
  hiccups = 2;
  await v.post('/api/refresh', {});
  const s1 = await v.settled();
  assert.equal(s1.error, null);
  assert.deepEqual(urls(), ['/Gradebook', '/Gradebook', '/Gradebook']);

  // Down for good while signing in: an honest "having trouble", not a switch to the old interface.
  mode = 'down';
  calls = [];
  const w = await start();
  const r = await w.signin();
  assert.equal(r.status, 502);
  assert.match(JSON.parse(r.text).error, /having trouble/);
  assert.ok(calls.every((c) => c.url.startsWith(JSON_PATH)));
});

test('a token that is about to run out is swapped before it is used', () => {
  const { expiresSoon } = require('../lib/studentvue.js');
  const token = (exp) => `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.y`;
  const nowS = Math.floor(Date.now() / 1000);
  assert.equal(expiresSoon(token(nowS + 3600)), false);
  assert.equal(expiresSoon(token(nowS + 20)), true);
  assert.equal(expiresSoon(token(nowS - 5)), true);
  assert.equal(expiresSoon('not-a-jwt'), false, 'tokens that say nothing are simply used');
});
