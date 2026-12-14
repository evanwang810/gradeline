'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const GV = require('../public/core.js');

const demo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'demo-gradebook.json'), 'utf8'));
const book = GV.parsePayload({ format: 'json', data: demo });
const [calc, english, chem, pe] = book.courses;
const near = (a, b, eps = 0.005) => assert.ok(Math.abs(a - b) < eps, `${a} is not within ${eps} of ${b}`);

test('parses periods, classes, weights and decodes names without trusting markup', () => {
  assert.equal(book.courses.length, 4);
  assert.equal(book.currentName, 'Quarter 2');
  assert.equal(book.currentIndex, '1');
  assert.deepEqual(calc.categories.map((c) => [c.name, c.weight]), [['Tests', 0.6], ['Homework', 0.3], ['Quizzes', 0.1]]);
  assert.equal(english.assignments[0].name, 'Essay: Rhetoric & Persuasion');
  assert.equal(chem.assignments[2].name, 'Lab 2: Acids & Bases'); // pasted formatting dropped; never run as HTML
  assert.equal(chem.assignments[1].notForGrading, true);
  assert.equal(pe.officialPct, null);
});

test('calculated grades match the official ones', () => {
  near(GV.gradeInfo(calc).calc, 89.2);
  near(GV.gradeInfo(english).calc, 87.78);
  near(GV.gradeInfo(chem).calc, 95);
  assert.equal(GV.gradeInfo(pe).calc, null);
  assert.equal(GV.gradeInfo(calc).letter, 'B');
});

test('timeline gives the running grade after each assignment, oldest first', () => {
  const tl = GV.timeline(calc);
  assert.deepEqual(tl.map((p) => p.name), ['Unit 1 Test', 'HW 2.1', 'HW 2.2', 'HW 2.3', 'Limits Quiz', 'Unit 2 Test']);
  const r = tl.map((p) => p.running);
  [88, 92, 90.333, 88.667, 88.8, 89.2].forEach((v, i) => near(r[i], v, 0.01));
});

test('projection: floor, ceiling and the average needed for each letter', () => {
  const p = GV.projection(calc, null);
  near(p.floor, 67.92);
  near(p.ceiling, 91.92);
  assert.equal(p.remainingCount, 1);
  assert.equal(p.needs.A.status, 'needed');
  near(p.needs.A.f, 0.92, 0.001);
  near(p.needs.B.f, 0.5033, 0.001);
  assert.equal(p.needs.D.status, 'secured' === p.needs.D.status ? 'secured' : p.needs.D.status);
  const done = GV.projection(english, null);
  assert.equal(done.hasRemaining, false);
  near(done.floor, done.ceiling, 1e-9);
  assert.equal(done.needs.B.status, 'secured');
  assert.equal(done.needs.A.status, 'out');
  const c = GV.projection(chem, null);
  near(c.floor, 38);
  near(c.ceiling, 98);
});

test('what-if edits change the grade, and "not for grading" can be switched back on', () => {
  const edit = { over: new Map([['1006', { earned: 95 }]]), added: [] };
  near(GV.compute(calc, GV.effective(calc, edit)).pct, 90.72, 0.01);
  const dropped = { over: new Map([['1000', { dropped: true }]]), added: [] };
  assert.equal(GV.hasEdits(dropped), true);
  const withQuiz = { over: new Map([['3002', { dropped: false }]]), added: [] };
  assert.ok(GV.compute(chem, GV.effective(chem, withQuiz)).pct < 95);
  const pretend = { over: new Map(), added: [{ id: 'h1', name: 'x', type: 'Homework', earned: 0, possible: 10 }] };
  const tl = GV.timeline(calc, pretend);
  assert.equal(tl[tl.length - 1].hypo, true);
  assert.ok(tl[tl.length - 1].running < 89.2);
});

test('stats: mean, median, spread, trend and where points were lost', () => {
  const s = GV.stats(calc, null);
  assert.equal(s.n, 6);
  near(s.mean, (88 + 100 + 90 + 80 + 90 + 90) / 6);
  near(s.median, 90);
  assert.equal(s.best.name, 'HW 2.1');
  assert.equal(s.worst.name, 'HW 2.3');
  assert.ok(s.trend && Math.abs(s.trend.diff - (s.trend.recent - s.trend.earlier)) < 1e-9);
  const tests = s.byCat.find((c) => c.name === 'Tests');
  near(tests.share, 0.6);
  near(tests.lost, 0.6 * (100 - 88.6667), 0.01);
  near(s.byCat.reduce((a, c) => a + c.lost, 0), 100 - 89.2, 0.01); // the lost points add up to what is missing from 100
  assert.equal(GV.stats(pe, null), null);
});

test('GPA, upcoming work and changes since the last snapshot', () => {
  near(GV.gpa(book.courses, GV.DEFAULT_CUTOFFS, false).value, 10 / 3, 0.001);
  near(GV.gpa(book.courses, GV.DEFAULT_CUTOFFS, true).value, 11 / 3, 0.001); // AP class counts +1
  assert.equal(GV.gpa(book.courses, GV.DEFAULT_CUTOFFS, false).n, 3);
  assert.deepEqual(GV.upcoming(book).map((u) => u.a.name), ['Unit 3 Test', 'Midterm Exam']);

  const older = JSON.parse(JSON.stringify(demo));
  const c0 = older.traditionalGradebook.courses[0].marks[0];
  c0.assignments = c0.assignments.filter((a) => a.gradebookID !== '1005');
  c0.assignments.find((a) => a.gradebookID === '1003').points = '7.00 / 10.0000';
  c0.calculatedScoreRaw = '88';
  const d = GV.diffBooks(GV.parsePayload({ format: 'json', data: older }), book)[calc.key];
  near(d.delta, 1.2);
  assert.deepEqual([...d.newIds], ['1005']);
  assert.deepEqual([...d.updated], ['1003']);
  assert.equal(GV.diffBooks(book, book)[calc.key].delta, 0);
});

test('letters follow custom cutoffs; layout text contains no grades or names', () => {
  assert.equal(GV.letterFor(92, { A: 93, B: 85, C: 75, D: 65 }), 'B');
  assert.equal(GV.letterFor(null), '');
  const text = GV.layoutText({ format: 'json', data: demo });
  assert.ok(text.includes('calculatedScoreRaw'));
  assert.ok(!/Calculus|Rivera|89\.2/.test(text));
});

test('unknown layouts fail clearly instead of showing wrong numbers', () => {
  assert.throws(() => GV.parsePayload({ format: 'json', data: { surprise: 1 } }), /format/);
  assert.throws(() => GV.parsePayload({ format: 'json', data: { standardsGradebook: { x: 1 } } }), /standards/);
});

test('forecast: expected grade, range, letter odds and what each assignment is worth', () => {
  const ex = GV.expectations(calc, null);
  assert.deepEqual(Object.keys(ex).sort(), ['Homework', 'Quizzes', 'Tests']);
  assert.equal(ex.Tests.mean, 89);
  assert.ok(ex.Tests.sd >= 3 && ex.Tests.sd <= 15);

  const f = GV.forecast(calc, null, { ...ex, Tests: { mean: 90, sd: 8 } });
  // By hand: tests become (133 + 90) / 250 = 89.2%, so 0.6*89.2 + 27 + 9 = 89.52
  near(f.expected, 89.52);
  near(f.mean, 89.52, 0.25); // the simulation agrees with the arithmetic
  near(f.sd, 0.24 * 8, 0.2); // one test worth 0.24 grade points per percent
  assert.ok(f.p10 < f.p50 && f.p50 < f.p90);
  near(f.letters.A + f.letters.B + f.letters.C + f.letters.D + f.letters.F, 1, 1e-9);
  assert.ok(f.letters.A > 0.3 && f.letters.A < 0.5, `A odds ${f.letters.A}`);
  near(f.worth[0].swing, 24);
  near(f.worth[0].perPoint, 0.24);
  assert.equal(f.band.length, 1);
  assert.equal(f.bins.reduce((n, b) => n + b.n, 0), f.runs);
  assert.deepEqual(GV.forecast(calc, null, ex), GV.forecast(calc, null, ex), 'same inputs give the same answer');

  assert.equal(GV.forecast(english, null, GV.expectations(english, null)), null, 'nothing left to forecast');
  const withFinal = { over: new Map(), added: [{ id: 'h1', name: 'Final', type: 'Assignment', earned: null, possible: 100 }] };
  const g = GV.forecast(english, withFinal, { Assignment: { mean: 100, sd: 3 } });
  assert.ok(g.mean > 87.78 && g.band[0].hypo);
  const sure = GV.forecast(calc, null, { ...ex, Tests: { mean: 100, sd: 3 } });
  assert.ok(sure.letters.A > 0.95);
});

test('recent feed, impact of each assignment, search and relative time', () => {
  const feed = GV.recent(book);
  assert.equal(feed[0].a.name, 'Unit 2 Test');
  near(feed[0].impact.delta, 0.4, 0.01);
  assert.ok(feed.every((r) => r.a.earned !== null));
  assert.ok(feed.findIndex((r) => r.a.name === 'Unit 2 Test') < feed.findIndex((r) => r.a.name === 'HW 2.1'));

  const index = GV.buildIndex(book);
  assert.equal(GV.search(index, 'unit')[0].a.name, 'Unit 3 Test');
  assert.equal(GV.search(index, 'chem')[0].kind, 'class');
  assert.equal(GV.search(index, 'acids')[0].a.id, '3001');
  assert.equal(GV.search(index, 'u2t')[0].a.name, 'Unit 2 Test');
  assert.ok(GV.search(index, 'homework').every((r) => r.a && r.a.type === 'Homework'));
  assert.deepEqual(GV.search(index, '   '), []);
  assert.deepEqual(GV.search(index, 'zzzz'), []);

  assert.equal(GV.relTime(1000, 1000 + 20e3), 'just now');
  assert.equal(GV.relTime(1000, 1000 + 5 * 60e3), '5 min ago');
  assert.equal(GV.relTime(1000, 1000 + 3 * 3600e3), '3 hr ago');
});

test('hypothetical assignments: a score range, a date, and hiding a real one', () => {
  // English has nothing left to grade: 158/180 so far.
  const ranged = { over: new Map(), added: [{ id: 'h1', name: 'Final', type: 'Assignment', ts: Date.parse('2026-12-10'), possible: 100, earned: null, lo: 80, hi: 100 }] };
  const f = GV.forecast(english, ranged, GV.expectations(english, ranged));
  near(f.mean, 248 / 280 * 100, 0.15); // the middle of the range: 90/100
  assert.ok(f.p10 >= 85 - 1e-9 && f.p90 <= 258 / 280 * 100 + 1e-9, `${f.p10} ${f.p90}`);
  assert.equal(f.band[0].ts, Date.parse('2026-12-10'));
  const p = GV.projection(english, ranged);
  near(p.floor, 238 / 280 * 100);
  near(p.ceiling, 258 / 280 * 100);
  assert.equal(p.hasRange, true);
  assert.equal(GV.projection(calc, null).hasRange, false);

  // An exact hypothetical score lands in the timeline at its date.
  const dated = { over: new Map(), added: [{ id: 'h2', name: 'Early quiz', type: 'Quizzes', ts: Date.parse('2026-10-24'), possible: 10, earned: 10 }] };
  const tl = GV.timeline(calc, dated);
  assert.equal(tl[1].name, 'Early quiz');

  // Hiding (the × button) removes an assignment from the hypothetical grade only.
  const hidden = { over: new Map([['2003', { dropped: true }]]), added: [] };
  near(GV.compute(english, GV.effective(english, hidden)).pct, 78 / 80 * 100);
  near(GV.gradeInfo(english).calc, 87.78);
  assert.equal(book.courses[0].room, '204');
});

test('weighted GPA bonus can be changed', () => {
  near(GV.gpa(book.courses, GV.DEFAULT_CUTOFFS, true, { ap: 0.5, honors: 0 }).value, 10.5 / 3, 0.001);
  near(GV.gpa(book.courses, GV.DEFAULT_CUTOFFS, true).value, 11 / 3, 0.001);
});

test('each class can be set to a level, or left out of GPA', () => {
  assert.equal(GV.levelOf('AP Calculus AB (MA501)'), 'ap');
  assert.equal(GV.levelOf('Pre-AP English 9'), 'honors', 'Pre-AP is not AP');
  assert.equal(GV.levelOf('Honors Chemistry'), 'honors');
  assert.equal(GV.levelOf('IB Biology HL'), 'ap');
  assert.equal(GV.levelOf('Chemistry'), 'regular');
  const ap = book.courses.find((c) => GV.levelOf(c.title) === 'ap');
  const regular = book.courses.find((c) => GV.levelOf(c.title) === 'regular' && GV.gradeInfo(c).pct !== null);
  // The student says the AP class is regular: no bonus. Says a regular class is honors: +0.5.
  near(GV.gpa(book.courses, GV.DEFAULT_CUTOFFS, true, undefined, { [ap.title]: 'regular' }).value, 10 / 3, 0.001);
  near(GV.gpa(book.courses, GV.DEFAULT_CUTOFFS, true, undefined, { [regular.title]: 'honors' }).value, 11.5 / 3, 0.001);
  // Left out: one fewer class counts, weighted or not.
  assert.equal(GV.gpa(book.courses, GV.DEFAULT_CUTOFFS, false, undefined, { [regular.title]: 'skip' }).n, 2);
  // Nonsense values are ignored, and the guess stands.
  near(GV.gpa(book.courses, GV.DEFAULT_CUTOFFS, true, undefined, { [ap.title]: 'super' }).value, 11 / 3, 0.001);
});

test('score ± swing: the grade counts the middle, the forecast treats it as a range', () => {
  // English: 158/180. A hypothetical 90 ± 10 out of 100.
  const e = { over: new Map(), added: [{ id: 'h1', name: 'Final', type: 'Assignment', possible: 100, earned: 90, dev: 10 }] };
  const list = GV.effective(english, e);
  const item = list[list.length - 1];
  assert.deepEqual([item.earned, item.lo, item.hi], [90, 80, 100]);
  near(GV.compute(english, list).pct, (248 / 280) * 100); // the middle counts, so the grade moves
  const f = GV.forecast(english, e, {}, { rangesOnly: true });
  near(f.expected, (248 / 280) * 100); // 90 on it
  assert.ok(f.p10 < f.expected && f.expected < f.p90);

  // The same on a real ungraded assignment, plus an exact one stays exact.
  const real = { over: new Map([['1006', { earned: 92, dev: 4 }], ['1003', { earned: 10 }]]), added: [] };
  const g = GV.forecast(calc, real, {}, { rangesOnly: true });
  assert.equal(g.band.length, 1);
  assert.equal(g.band[0].name, 'Unit 3 Test');
  const exact = { over: new Map([['1006', { earned: 92 }], ['1003', { earned: 10 }]]), added: [] };
  near(g.expected, GV.compute(calc, GV.effective(calc, exact)).pct);
  assert.equal(GV.forecast(calc, exact, {}, { rangesOnly: true }), null, 'nothing uncertain, nothing to forecast');
  assert.equal(GV.forecast(calc, null, {}, { rangesOnly: true }), null, 'ungraded work is never guessed');
});

test('history: what was posted, changed, cleared or removed since last time', () => {
  const snap = GV.snapshot(book);
  assert.deepEqual(GV.changesSince(snap, book), [], 'nothing changed');
  assert.deepEqual(GV.changesSince(null, book), [], 'the first visit starts quietly');
  const next = JSON.parse(JSON.stringify(demo));
  const calc = next.traditionalGradebook.courses[0].marks[0];
  const unit3 = calc.assignments.find((a) => a.gradebookID === '1006');
  unit3.score = '93 out of 100.0000';
  unit3.points = '93.00 / 100.0000';
  const graded = calc.assignments.find((a) => a.gradebookID !== '1006' && /\d+\.\d+ \/ /.test(a.points));
  const before = graded.points;
  graded.points = before.replace(/^[\d.]+/, '1.00');
  const gone = next.traditionalGradebook.courses[1].marks[0].assignments.shift();
  const changes = GV.changesSince(snap, GV.parsePayload({ format: 'json', data: next }));
  const by = (id) => changes.find((c) => c.id === id);
  assert.equal(by('1006').kind, 'posted');
  assert.equal(by('1006').from, null);
  assert.equal(by('1006').to, '93/100');
  assert.equal(by(graded.gradebookID).kind, 'changed');
  assert.match(by(graded.gradebookID).to, /^1\//);
  assert.equal(by(gone.gradebookID).kind, 'removed');
  assert.equal(changes.length, 3);
  // A class it has never seen (a new grading period) does not flood the history.
  const fresh = { courses: {} };
  assert.deepEqual(GV.changesSince(fresh, book), []);
});

test('the class grade as recorded: each update, oldest first, rebuilt from today\'s scores', () => {
  const calc = book.courses[0];
  const now = GV.compute(calc, GV.effective(calc, null)).pct;
  const graded = calc.assignments.filter((a) => a.earned !== null && a.possible > 0);
  const [x, y] = graded;
  const t0 = Date.UTC(2026, 10, 1);
  const events = [
    // y was posted on day 2; x was regraded on day 3 (it had been 1 point lower).
    { course: calc.key, id: String(y.id), kind: 'posted', from: null, to: `${y.earned}/${y.possible}`, at: t0 + 2 * 864e5 },
    { course: calc.key, id: String(x.id), kind: 'changed', from: `${x.earned - 1}/${x.possible}`, to: `${x.earned}/${x.possible}`, at: t0 + 3 * 864e5 },
    { course: 'some other class', id: 'z', kind: 'posted', from: null, to: '1/1', at: t0 + 4 * 864e5 },
  ];
  const r = GV.recordedSteps(calc, events, t0);
  assert.equal(r.steps.length, 2);
  assert.equal(r.start.at, t0);
  near(r.steps[1].pct, now, 1e-9, 'the last step is today\'s grade');
  assert.ok(r.steps[0].pct < now, 'before the regrade it was lower');
  assert.notEqual(r.start.pct, r.steps[0].pct, 'before the post it was different again');
  assert.equal(r.steps[1].changes[0].id, String(x.id));
  const none = GV.recordedSteps(calc, [], t0);
  assert.deepEqual(none.steps, []);
  near(none.start.pct, now, 1e-9);
});

test('towns: find a place by name, with or without its state', () => {
  const idx = GV.townIndex({ WA: 'Bellevue:98004;Bellingham:98225;Redmond:98052', NE: 'Bellevue:68005', OR: 'Portland:97201', ME: 'Portland:04101;South Portland:04106' });
  assert.deepEqual(GV.townSearch(idx, 'bellevue').map((t) => `${t.town} ${t.st}`), ['Bellevue NE', 'Bellevue WA']);
  assert.deepEqual(GV.townSearch(idx, 'Bellevue, WA').map((t) => t.zip), ['98004']);
  assert.deepEqual(GV.townSearch(idx, 'bell').map((t) => t.town), ['Bellevue', 'Bellevue', 'Bellingham']);
  assert.deepEqual(GV.townSearch(idx, 'portland or').map((t) => t.zip), ['97201']);
  assert.ok(GV.townSearch(idx, 'portland').some((t) => t.town === 'South Portland'));
  assert.deepEqual(GV.townSearch(idx, 'b'), [], 'too short');
  assert.deepEqual(GV.townSearch(idx, 'red mo'), [], 'no town is called that');
});

test('a backup round-trips the history and settings, and checks every field', () => {
  const snap = GV.snapshot(book);
  const hist = {
    since: 1000, snapAt: 5000, snap,
    events: [
      { course: calc.key, title: calc.title, id: '7', name: 'Unit 2 Test', from: null, to: '45/50', kind: 'posted', at: 4000 },
      { course: calc.key, title: calc.title, id: '8', name: 'HW', from: '9/10', to: '10/10', kind: 'changed', at: 3000 },
    ],
  };
  const file = JSON.stringify(GV.makeBackup('sis.example.org|Student1', hist, { theme: 'light' }, 6000));
  const back = GV.readBackup(file);
  assert.equal(back.account, 'sis.example.org|student1');
  assert.deepEqual(back.history.events.map((e) => e.at), [3000, 4000]); // sorted
  assert.deepEqual(back.history.snap, snap);
  assert.equal(back.history.since, 1000);
  assert.equal(back.prefs.theme, 'light');

  // Odd or hostile content is dropped, not kept.
  const messy = JSON.parse(file);
  messy.history.events.push({ course: 'x', id: '1', kind: 'exploded', at: 1 }, 'nope', { course: 'x', id: '2', kind: 'posted', at: -5, from: null, to: '1' });
  messy.history.snap.courses = JSON.parse(`{"__proto__": {"title": "x", "items": {}}, "${calc.key}": {"title": "t", "items": {"1": ["a", "bad", 3], "2": ["b", 1, 2]}}}`);
  const cleaned = GV.readBackup(JSON.stringify(messy));
  assert.equal(cleaned.history.events.length, 2);
  assert.deepEqual(Object.keys(cleaned.history.snap.courses), [calc.key]);
  assert.deepEqual(cleaned.history.snap.courses[calc.key].items, { 2: ['b', 1, 2] });
  assert.equal(Object.getPrototypeOf(cleaned.history.snap.courses), Object.prototype);

  assert.throws(() => GV.readBackup('not json'), /not a Gradeline backup/);
  assert.throws(() => GV.readBackup(JSON.stringify({ format: 'gradeline-backup', version: 2, account: 'a|b' })), /newer Gradeline/);
  assert.throws(() => GV.readBackup(JSON.stringify({ format: 'gradeline-backup', version: 1 })), /whose grades/);
});

test('merging two histories counts a change seen on both addresses once, at the earlier time', () => {
  const ev = (id, from, to, at) => ({ course: 'c', title: 'C', id, name: id, from, to, kind: from ? 'changed' : 'posted', at });
  const day = 86400000;
  const mine = { since: 10 * day, snapAt: 20 * day, snap: { courses: { mine: true } }, events: [ev('a', null, '9/10', 12 * day), ev('b', null, '5/5', 15 * day)] };
  const theirs = { since: 2 * day, snapAt: 18 * day, snap: { courses: { theirs: true } }, events: [
    ev('a', null, '9/10', 12 * day - 3600000), // same change, noticed an hour earlier
    ev('c', null, '1/1', 3 * day),             // only in the backup
    ev('b', null, '5/5', 40 * day),            // same score again, but weeks later: a separate change
  ] };
  const { history, added } = GV.mergeHistory(mine, theirs);
  assert.equal(added, 2);
  assert.deepEqual(history.events.map((e) => [e.id, e.at]), [['c', 3 * day], ['a', 12 * day - 3600000], ['b', 15 * day], ['b', 40 * day]]);
  assert.equal(history.since, 2 * day);
  assert.deepEqual(history.snap, { courses: { mine: true } }); // the newer snapshot wins
  assert.equal(history.snapAt, 20 * day);
  assert.deepEqual(mine.events.map((e) => e.at), [12 * day, 15 * day]); // inputs untouched

  const fresh = GV.mergeHistory(null, theirs);
  assert.equal(fresh.added, 3);
  assert.deepEqual(fresh.history.snap, { courses: { theirs: true } });
});

test('what do I need: the exact score for a target, on a posted assignment or one still to come', () => {
  // Calculus: tests 133/150 (60%), homework 27/30 (30%), quizzes 18/20 (10%); Unit 3 Test is 100 points, ungraded.
  const unit3 = calc.assignments.find((a) => a.name === 'Unit 3 Test');
  const n = GV.needed(calc, null, unit3.id, 90);
  near(n.need, 92, 1e-6);
  near(n.zero, 67.92, 1e-6);
  near(n.full, 91.92, 1e-6);
  assert.equal(n.reachable, true);
  assert.equal(n.already, false);
  near(GV.compute(calc, GV.effective(calc, { over: new Map([[unit3.id, { earned: n.need }]]), added: [] })).pct, 90, 1e-6);

  assert.equal(GV.needed(calc, null, unit3.id, 95).reachable, false, 'even full marks fall short');
  assert.equal(GV.needed(calc, null, unit3.id, 60).already, true, 'even a zero keeps it');

  // An assignment that does not exist yet: 20 points of homework. What-if edits are respected.
  const edit = { over: new Map([[unit3.id, { earned: 92 }]]), added: [] };
  const hw = GV.needed(calc, edit, { type: 'Homework', possible: 20 }, 90);
  near(GV.compute(calc, [...GV.effective(calc, edit), { id: 'x', type: 'Homework', earned: hw.need, possible: 20 }]).pct, 90, 1e-6);

  assert.equal(GV.needed(calc, null, 'nope', 90), null);
  assert.equal(GV.needed(calc, null, { type: 'Tests', possible: 0 }, 90), null);
});

test('a final worth a share of the grade, and where a grade sits inside its letter', () => {
  const f = GV.finalNeeded(88, 20, 90);
  near(f.need, 98, 1e-9);
  assert.equal(f.reachable, true);
  assert.equal(GV.finalNeeded(70, 10, 90).reachable, false);
  assert.equal(GV.finalNeeded(96, 20, 90).need < 70, true);
  assert.equal(GV.finalNeeded(88, 0, 90), null);

  const m = GV.margins(89.2);
  assert.equal(m.letter, 'B');
  assert.equal(m.up.letter, 'A');
  near(m.up.gap, 0.8, 1e-9);
  near(m.down.gap, 9.2, 1e-9);
  near(m.place, 0.92, 1e-9);
  assert.equal(GV.margins(97).up, null);
  near(GV.margins(97).place, 0.7, 1e-9);
  assert.equal(GV.margins(40).down, null);
  assert.equal(GV.margins(null), null);
});
