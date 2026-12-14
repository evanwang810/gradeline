'use strict';
/*
 * For trying the whole app without a real account:
 *
 *   node tools/dev-fake.js
 *
 * starts a pretend district on this computer plus a copy of Gradeline wired to it
 * (http://127.0.0.1:4791). Sign in with district address http://127.0.0.1:4790,
 * username "demo", password "demo-pass". Nothing here touches the real saved login.
 *
 *   http://127.0.0.1:4790/__bump      posts a new grade, as a teacher would
 *   http://127.0.0.1:4790/__slow?ms=  makes the pretend district answer slowly
 */
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp, createVault } = require('../server.js');

const DISTRICT_PORT = 4790;
const APP_PORT = 4791;
const USER = 'demo';
const PASS = 'demo-pass';
const JSON_PATH = '/api/v1/mobile/PXPWebServices';

const grades = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'demo-gradebook.json'), 'utf8'));
let slowMs = 150;
let bumps = 0;
let token = null;

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (status, obj) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (url.pathname === '/__slow') {
    slowMs = Math.max(0, Math.min(10000, Number(url.searchParams.get('ms')) || 0));
    return send(200, { slowMs });
  }
  if (url.pathname === '/__bump') {
    bumps += 1;
    const mark = grades.traditionalGradebook.courses[0].marks[0];
    const pending = mark.assignments.find((a) => a.gradebookID === '1006');
    if (bumps === 1 && pending) {
      pending.score = '93 out of 100.0000';
      pending.points = '93.00 / 100.0000';
      mark.calculatedScoreRaw = '90.24';
      mark.calculatedScoreString = 'A';
    } else {
      mark.assignments.unshift({ gradebookID: String(5000 + bumps), measure: `Pop quiz ${bumps}`, type: 'Quizzes', date: '11/10/2026', dueDate: '11/10/2026',
        score: '7 out of 10.0000', scoreType: 'Raw Score', points: '7.00 / 10.0000', notes: '' });
    }
    return send(200, { bumps });
  }
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => setTimeout(() => {
    const auth = req.headers.authorization || '';
    if (req.url === `${JSON_PATH}/AttemptLogin`) {
      const given = Buffer.from(auth.replace(/^Basic /, ''), 'base64').toString('utf8');
      if (given !== `${USER}:${PASS}`) return send(200, { error: { code: '500', message: 'Invalid user id or password', stackTrace: null }, data: null });
      token = `fake-${Date.now()}`;
      return send(200, { access_token: token, refresh_token: 'r', token_type: null, expires_in: null, scope: null });
    }
    if (req.url === `${JSON_PATH}/Gradebook`) {
      if (!token || auth !== `Bearer ${token}`) return send(401, {});
      return send(200, { error: null, data: grades });
    }
    return send(404, {});
  }, slowMs));
}).listen(DISTRICT_PORT, '127.0.0.1');

const dir = process.env.GRADELINE_FAKE_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'gradeline-fake-'));
const flip = (b) => Buffer.from(b.map((x) => x ^ 0x5a)); // stand-in for Windows key protection
const vault = createVault({ dir, protect: async (b) => flip(b), unprotect: async (b) => flip(b) });
const { server } = createApp({ allowInsecureUpstream: true, vault, refreshMs: Number(process.env.TALLY_FAKE_REFRESH_MS) || 15 * 60 * 1000 });
server.listen(APP_PORT, '127.0.0.1', () => {
  console.log(`Pretend district: http://127.0.0.1:${DISTRICT_PORT}  (username ${USER}, password ${PASS})`);
  console.log(`Gradeline wired to it: http://127.0.0.1:${APP_PORT}/`);
  console.log(`Saved data for this pretend copy lives in ${dir}`);
});
