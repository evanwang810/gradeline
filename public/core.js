/* Grade data, math and analysis. Pure functions: no page access, so they are unit-tested in Node. */
(function (root) {
  'use strict';
  const GV = (root.GV = root.GV || {});

  const DEFAULT_CUTOFFS = Object.freeze({ A: 90, B: 80, C: 70, D: 60 });
  const POINTS = { A: 4, B: 3, C: 2, D: 1, F: 0 };

  // ---------- small helpers ----------
  const str = (v) => (v === null || v === undefined ? '' : String(v));
  function num(s) {
    const n = parseFloat(String(s ?? '').replace(/,/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const fmtPct = (p) => (p === null || p === undefined ? '—' : p.toFixed(2) + '%');
  const fmtNum = (n) => (n === null || n === undefined ? '' : String(+n.toFixed(3)));
  const fmtDate = (ts) =>
    ts === null || ts === undefined || !Number.isFinite(ts)
      ? ''
      : new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  function parseDate(s) {
    const t = str(s).trim();
    if (!t) return null;
    let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t);
    if (m) return new Date(+m[3], +m[1] - 1, +m[2]).getTime();
    m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
    const d = Date.parse(t);
    return Number.isFinite(d) ? d : null;
  }

  function letterFor(p, cut = DEFAULT_CUTOFFS) {
    if (p === null || p === undefined) return '';
    return p >= cut.A ? 'A' : p >= cut.B ? 'B' : p >= cut.C ? 'C' : p >= cut.D ? 'D' : 'F';
  }

  // Synergy often double-encodes names ("Acids &amp; Bases"); decode entities as plain text.
  function decodeEntities(s) {
    return str(s).replace(/&(amp|lt|gt|quot|apos|#39|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
      e = e.toLowerCase();
      if (e === 'amp') return '&';
      if (e === 'lt') return '<';
      if (e === 'gt') return '>';
      if (e === 'quot') return '"';
      if (e === 'apos') return "'";
      const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return m; }
    });
  }

  // ---------- parsing ----------
  // Districts answer in one of two formats (new app: JSON, old app: XML). Both are first
  // turned into the same plain "raw" shape, then into the model the page uses.
  function pointsFrom(a) {
    if (typeof a.points === 'number') return { earned: a.points, possible: num(a.pointPossible) };
    let m = /^\s*(-?[\d.,]+)\s*\/\s*(-?[\d.,]+)/.exec(str(a.points));
    if (m) return { earned: num(m[1]), possible: num(m[2]) };
    m = /^\s*([\d.,]+)\s*Points? Possible/i.exec(str(a.points));
    if (m) return { earned: null, possible: num(m[1]) };
    m = /(-?[\d.,]+)\s*out of\s*([\d.,]+)/i.exec(str(a.score));
    if (m) return { earned: num(m[1]), possible: num(m[2]) };
    return { earned: num(a.point), possible: num(a.pointPossible) };
  }

  function rawFromXml(xml) {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const rootEl = doc.documentElement;
    if (doc.querySelector('parsererror') || !rootEl || rootEl.nodeName !== 'Gradebook') {
      throw new Error('The district sent grades in a format this app does not understand.');
    }
    const at = (el, n) => el.getAttribute(n);
    const cur = doc.querySelector('Gradebook > ReportingPeriod');
    const layout = {};
    for (const el of doc.querySelectorAll('*')) {
      const attrs = (layout[el.nodeName] = layout[el.nodeName] || {});
      for (const a of el.attributes) attrs[a.name] = 'string';
    }
    return {
      layout,
      periods: [...doc.querySelectorAll('ReportingPeriods > ReportPeriod')].map((p) => ({ index: at(p, 'Index'), name: at(p, 'GradePeriod') })),
      currentName: cur ? at(cur, 'GradePeriod') : '',
      courses: [...doc.querySelectorAll('Courses > Course')].map((c) => ({
        period: at(c, 'Period'),
        title: at(c, 'Title'),
        staff: at(c, 'Staff'),
        room: at(c, 'Room'),
        marks: [...c.querySelectorAll('Marks > Mark')].map((m) => ({
          name: at(m, 'MarkName'),
          letter: at(m, 'CalculatedScoreString'),
          raw: at(m, 'CalculatedScoreRaw'),
          cats: [...m.querySelectorAll('GradeCalculationSummary > AssignmentGradeCalc')].map((g) => ({ type: at(g, 'Type'), weight: at(g, 'Weight') })),
          assignments: [...m.querySelectorAll('Assignments > Assignment')].map((a) => ({
            id: at(a, 'GradebookID'), measure: at(a, 'Measure'), type: at(a, 'Type'), date: at(a, 'DueDate') || at(a, 'Date'),
            score: at(a, 'Score'), points: at(a, 'Points'), point: at(a, 'Point'), pointPossible: at(a, 'PointPossible'), notes: at(a, 'Notes'),
          })),
        })),
      })),
    };
  }

  // Field lookup that ignores upper/lower case, because the exact spelling varies.
  function pick(obj, ...names) {
    if (!obj || typeof obj !== 'object') return undefined;
    const keys = Object.keys(obj);
    for (const n of names) {
      const k = keys.find((key) => key.toLowerCase() === n.toLowerCase());
      if (k !== undefined && obj[k] !== null && obj[k] !== undefined) return obj[k];
    }
    return undefined;
  }
  // A list may arrive as an array, or as an object wrapping one array.
  function listOf(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') return Object.values(v).find(Array.isArray) || [];
    return [];
  }

  // Field names and value types only: safe to share, contains no grades or names.
  function layoutOf(v, depth = 0) {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) {
      let merged;
      for (const item of v.slice(0, 40)) merged = mergeLayout(merged, layoutOf(item, depth + 1));
      return [merged === undefined ? 'empty' : merged];
    }
    if (typeof v === 'object') {
      if (depth > 10) return 'object';
      const o = {};
      for (const k of Object.keys(v)) o[k] = layoutOf(v[k], depth + 1);
      return o;
    }
    return typeof v;
  }
  function mergeLayout(a, b) {
    if (a === undefined || a === 'null' || a === 'empty') return b;
    if (b === 'null' || b === 'empty') return a;
    if (Array.isArray(a) && Array.isArray(b)) return [mergeLayout(a[0], b[0])];
    if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const o = { ...a };
      for (const k of Object.keys(b)) o[k] = k in a ? mergeLayout(a[k], b[k]) : b[k];
      return o;
    }
    return a;
  }
  const layoutText = (payload) => JSON.stringify(payload.format === 'json' ? layoutOf(payload.data) : 'xml', null, 1);

  function rawFromJson(data) {
    let gb = pick(data, 'traditionalGradebook');
    if (!gb && pick(data, 'courses')) gb = data;
    if (!gb) {
      throw new Error(pick(data, 'standardsGradebook')
        ? 'Your school uses a standards-based gradebook, which this app cannot read yet.'
        : 'The district sent grades in a format this app does not understand.');
    }
    return {
      layout: layoutOf(data),
      periods: listOf(pick(gb, 'reportingPeriods')).map((p) => ({ index: pick(p, 'index'), name: pick(p, 'gradePeriod') })),
      currentName: pick(pick(gb, 'reportingPeriod'), 'gradePeriod'),
      courses: listOf(pick(gb, 'courses')).map((c) => ({
        period: pick(c, 'period'),
        title: pick(c, 'title', 'courseName'),
        staff: pick(c, 'staff'),
        room: pick(c, 'room', 'roomName'),
        marks: listOf(pick(c, 'marks')).map((m) => ({
          name: pick(m, 'markName'),
          letter: pick(m, 'calculatedScoreString'),
          raw: pick(m, 'calculatedScoreRaw'),
          cats: listOf(pick(m, 'gradeCalculationSummary')).map((g) => ({ type: pick(g, 'type'), weight: pick(g, 'weight') })),
          assignments: listOf(pick(m, 'assignments')).map((a) => ({
            id: pick(a, 'gradebookID'), measure: pick(a, 'measure', 'title', 'name'), type: pick(a, 'type', 'assignmentType'),
            date: pick(a, 'dueDate', 'date'), score: pick(a, 'score'), points: pick(a, 'points', 'pointsEarned', 'earned'),
            point: pick(a, 'point'),
            pointPossible: pick(a, 'pointPossible', 'pointsPossible', 'possible', 'scoreMaxValue'), notes: pick(a, 'notes'),
          })),
        })),
      })),
    };
  }

  function buildBook(raw) {
    const currentName = str(raw.currentName);
    const courses = raw.courses.map((c, ci) => {
      const mark = c.marks.find((m) => str(m.name) === currentName) || c.marks[0] || null;
      let categories = [];
      const assignments = [];
      let officialLetter = '';
      let officialPct = null;
      if (mark) {
        officialLetter = str(mark.letter).trim();
        officialPct = num(mark.raw);
        categories = mark.cats
          .filter((g) => str(g.type) && str(g.type).toUpperCase() !== 'TOTAL')
          .map((g) => ({ name: str(g.type), weight: num(g.weight) || 0 }));
        // Weights may arrive as "60%", 60 or 0.6; keep them as fractions.
        if (categories.reduce((sum, g) => sum + g.weight, 0) > 1.5) for (const g of categories) g.weight /= 100;
        mark.assignments.forEach((a, ai) => {
          const pts = pointsFrom(a);
          const notes = decodeEntities(a.notes);
          assignments.push({
            id: str(a.id) || `a${ai}`,
            // Some teachers paste formatted text; the tags are dropped (it is always shown as plain text anyway).
            name: decodeEntities(a.measure).replace(/<\/?[a-z][^>]*>/gi, '').replace(/\s+/g, ' ').trim() || '(unnamed)',
            type: str(a.type) || 'Other',
            date: str(a.date),
            ts: parseDate(a.date),
            scoreText: str(a.score),
            notes,
            earned: pts.earned,
            possible: pts.possible,
            notForGrading: /not for grading/i.test(notes),
            order: ai,
          });
        });
      }
      const graded = assignments.some((a) => a.earned !== null);
      if (/^n\/?a$/i.test(officialLetter) || (!graded && !officialPct)) officialPct = null;
      return {
        key: `${currentName}|${str(c.period) || ci}|${str(c.title)}`,
        period: str(c.period),
        title: decodeEntities(c.title) || '(untitled class)',
        teacher: decodeEntities(c.staff),
        room: decodeEntities(c.room),
        officialLetter,
        officialPct,
        categories,
        assignments,
      };
    });
    const periods = raw.periods.map((p) => ({ index: str(p.index), name: str(p.name) }));
    const cur = periods.find((p) => p.name === currentName);
    return {
      periods,
      currentName,
      currentIndex: cur ? cur.index : null,
      courses,
      layout: JSON.stringify(raw.layout, null, 1),
      // True when a class lists assignments but none of their scores could be understood.
      unread: courses.some((c) => c.assignments.length > 0 && c.assignments.every((a) => a.earned === null && a.possible === null)),
    };
  }

  function parsePayload(payload) {
    return buildBook(payload.format === 'json' ? rawFromJson(payload.data) : rawFromXml(payload.xml));
  }

  // ---------- grade math ----------
  // `edit` is the what-if state for a class: { over: Map(id -> {earned?, possible?, dropped?}), added: [] }
  const isRange = (a) => a.lo !== null && a.lo !== undefined && a.hi !== null && a.hi !== undefined;

  function hasEdits(edit) {
    return !!edit && (edit.over.size > 0 || edit.added.length > 0);
  }

  // "92 ± 5": the grade counts the middle (92); the forecast treats it as uncertain between 87 and 97.
  function withSwing(item, dev) {
    if (dev > 0 && item.earned !== null && item.possible > 0) {
      item.lo = Math.max(0, item.earned - dev);
      item.hi = item.earned + dev;
    } else if (isRange(item) && item.earned === null) {
      item.earned = (item.lo + item.hi) / 2;
    }
    return item;
  }

  function effective(course, edit) {
    const out = [];
    for (const a of course.assignments) {
      const o = edit && edit.over.get(a.id);
      const dropped = o && 'dropped' in o ? o.dropped : a.notForGrading;
      if (dropped) continue;
      out.push(withSwing({
        id: a.id, name: o && 'name' in o ? o.name : a.name, type: o && 'type' in o ? o.type : a.type, ts: o && 'ts' in o ? o.ts : a.ts, order: a.order,
        earned: o && 'earned' in o ? o.earned : a.earned,
        possible: o && 'possible' in o ? o.possible : a.possible,
      }, o ? o.dev : 0));
    }
    if (edit) for (const a of edit.added) out.push(withSwing({ ...a, ts: a.ts ?? Infinity, order: -1, hypo: true }, a.dev));
    return out;
  }

  function compute(course, list) {
    const by = new Map(course.categories.map((c) => [c.name, { name: c.name, weight: c.weight, earned: 0, possible: 0, count: 0 }]));
    let te = 0;
    let tp = 0;
    for (const a of list) {
      if (a.earned === null || a.possible === null) continue;
      te += a.earned;
      tp += a.possible;
      let c = by.get(a.type);
      if (!c) {
        c = { name: a.type || 'Other', weight: 0, earned: 0, possible: 0, count: 0 };
        by.set(a.type, c);
      }
      c.earned += a.earned;
      c.possible += a.possible;
      c.count += 1;
    }
    const cats = [...by.values()];
    const weighted = course.categories.some((c) => c.weight > 0);
    let pct = null;
    if (weighted) {
      // Categories with nothing graded yet are left out and the rest re-scaled, like Synergy does.
      let ws = 0;
      let acc = 0;
      for (const c of cats) {
        if (c.weight > 0 && c.possible > 0) {
          ws += c.weight;
          acc += (c.weight * c.earned) / c.possible;
        }
      }
      if (ws > 0) pct = (100 * acc) / ws;
    } else if (tp > 0) {
      pct = (100 * te) / tp;
    }
    return { pct, cats, weighted };
  }

  // Official grade when the district gave one, otherwise our own calculation.
  function gradeInfo(course, cutoffs = DEFAULT_CUTOFFS) {
    const calc = compute(course, effective(course, null)).pct;
    const has = course.officialPct !== null;
    const pct = has ? course.officialPct : calc;
    const letter = has && course.officialLetter ? course.officialLetter : letterFor(pct, cutoffs);
    return { pct, calc, letter };
  }

  // Grade after each graded assignment, oldest first.
  function timeline(course, edit) {
    const items = effective(course, edit).filter((a) => a.earned !== null && a.possible !== null);
    const allDated = items.every((a) => a.ts !== null);
    items.sort(allDated
      ? (a, b) => (a.ts === b.ts ? b.order - a.order : a.ts < b.ts ? -1 : 1)
      : (a, b) => b.order - a.order); // lists are newest-first, so reverse
    const out = [];
    for (let k = 0; k < items.length; k++) {
      const running = compute(course, items.slice(0, k + 1)).pct;
      if (running === null) continue;
      const a = items[k];
      out.push({
        i: out.length, id: a.id, name: a.name, type: a.type, ts: a.ts === Infinity ? null : a.ts,
        earned: a.earned, possible: a.possible,
        pct: a.possible > 0 ? (100 * a.earned) / a.possible : null,
        running, hypo: !!a.hypo,
      });
    }
    return out;
  }

  // Where the final grade can land, and what average is needed on the remaining work for each letter.
  function projection(course, edit, cutoffs = DEFAULT_CUTOFFS, opts = {}) {
    const list = effective(course, edit);
    const rem = list.filter((a) => (a.earned === null || isRange(a)) && a.possible !== null && a.possible > 0 && (!opts.rangesOnly || isRange(a)));
    const done = list.filter((a) => a.earned !== null && a.possible !== null && !isRange(a));
    const now = compute(course, done).pct;
    const at = (f) => compute(course, [...done, ...rem.map((a) => ({ ...a, earned: isRange(a) ? a.lo + (a.hi - a.lo) * f : a.possible * f }))]).pct;
    const floor = rem.length ? at(0) : now;
    const ceiling = rem.length ? at(1) : now;
    const needs = {};
    for (const L of ['A', 'B', 'C', 'D']) {
      const T = cutoffs[L];
      if (floor === null || ceiling === null) needs[L] = { status: 'none' };
      else if (floor >= T) needs[L] = { status: 'secured' };
      else if (ceiling < T) needs[L] = { status: 'out' };
      else needs[L] = { status: 'needed', f: ceiling - floor < 1e-9 ? 1 : (T - floor) / (ceiling - floor) };
    }
    return {
      now, floor, ceiling, needs,
      hasRemaining: rem.length > 0,
      remainingCount: rem.length,
      remainingPoints: rem.reduce((s, a) => s + a.possible, 0),
      hasRange: rem.some(isRange),
    };
  }

  // Averages, spread, trend and where points were lost.
  function stats(course, edit) {
    const tl = timeline(course, edit).filter((p) => p.pct !== null);
    const pcts = tl.map((p) => p.pct);
    const n = pcts.length;
    if (!n) return null;
    const mean = avg(pcts);
    const sorted = [...pcts].sort((a, b) => a - b);
    const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    const stdev = Math.sqrt(avg(pcts.map((x) => (x - mean) ** 2)));
    const best = tl.reduce((a, b) => (b.pct > a.pct ? b : a));
    const worst = tl.reduce((a, b) => (b.pct < a.pct ? b : a));
    let trend = null;
    if (n >= 4) {
      const k = Math.min(5, Math.floor(n / 2));
      const recent = avg(pcts.slice(-k));
      const earlier = avg(pcts.slice(0, -k));
      trend = { recent, earlier, diff: recent - earlier, k };
    }
    const calc = compute(course, effective(course, edit));
    const included = calc.cats.filter((c) => c.possible > 0);
    const wsum = calc.weighted ? included.reduce((s, c) => s + (c.weight > 0 ? c.weight : 0), 0) : 0;
    const totalPossible = included.reduce((s, c) => s + c.possible, 0);
    const byCat = included.map((c) => {
      const pct = (100 * c.earned) / c.possible;
      const share = calc.weighted ? (c.weight > 0 && wsum > 0 ? c.weight / wsum : 0) : c.possible / totalPossible;
      return { name: c.name, weight: c.weight, earned: c.earned, possible: c.possible, pct, share, lost: share * Math.max(0, 100 - pct) };
    });
    return { n, mean, median, stdev, best, worst, trend, byCat, pcts, weighted: calc.weighted };
  }

  // A class's level for weighted GPA, guessed from its name. The student can set it in Settings.
  const LEVELS = ['regular', 'honors', 'ap', 'skip']; // skip = not counted in GPA (pass/fail, TA, ...)
  function levelOf(title) {
    const t = str(title);
    if (/\bpre-?ap\b/i.test(t)) return 'honors'; // before the AP check: "Pre-AP" is not AP
    if (/\b(AP|IB|DE)\b|advanced placement|international baccalaureate|dual[- ]enroll/i.test(t)) return 'ap';
    if (/\bhonou?rs?\b/i.test(t)) return 'honors';
    return 'regular';
  }
  function weightBonus(title, bonus = { ap: 1, honors: 0.5 }, level = levelOf(title)) {
    return level === 'ap' ? bonus.ap : level === 'honors' ? bonus.honors : 0;
  }
  // `levels`: the student's own choices, { [class title]: one of LEVELS }. Anything not set is guessed.
  function gpa(courses, cutoffs, weighted, bonus, levels) {
    let sum = 0;
    let n = 0;
    for (const c of courses) {
      const level = levels && LEVELS.includes(levels[c.title]) ? levels[c.title] : levelOf(c.title);
      if (level === 'skip') continue;
      const { pct, letter } = gradeInfo(c, cutoffs);
      if (pct === null) continue;
      const base = /^[ABCDF]/i.test(letter) ? letter[0].toUpperCase() : letterFor(pct, cutoffs);
      let pts = POINTS[base] ?? 0;
      if (weighted && pts > 0) pts += weightBonus(c.title, bonus || undefined, level);
      sum += pts;
      n++;
    }
    return n ? { value: sum / n, n } : null;
  }

  // What changed between two snapshots of the same period.
  function diffBooks(prev, cur) {
    const out = {};
    const pmap = new Map(prev.courses.map((c) => [c.key, c]));
    for (const c of cur.courses) {
      const p = pmap.get(c.key);
      if (!p) continue;
      const a = gradeInfo(c).pct;
      const b = gradeInfo(p).pct;
      const before = new Map(p.assignments.map((x) => [x.id, x]));
      const newIds = new Set();
      const updated = new Set();
      for (const x of c.assignments) {
        const y = before.get(x.id);
        if (!y) newIds.add(x.id);
        else if (y.earned !== x.earned || y.possible !== x.possible) updated.add(x.id);
      }
      const delta = a !== null && b !== null ? a - b : null;
      out[c.key] = { delta: delta !== null && Math.abs(delta) < 0.005 ? 0 : delta, newIds, updated };
    }
    return out;
  }

  // ---------- history ----------
  // A small record of every score, kept between visits so that changes can be written down:
  // { courses: { [class key]: { title, items: { [assignment id]: [name, earned, possible] } } } }
  function snapshot(book) {
    const courses = {};
    for (const c of book.courses) {
      const items = {};
      for (const a of c.assignments) items[String(a.id)] = [a.name, a.earned, a.possible];
      courses[c.key] = { title: c.title, items };
    }
    return { courses };
  }
  const scoreText = (e, p) => (e === null || e === undefined ? null : p ? `${fmtNum(e)}/${fmtNum(p)}` : fmtNum(e));
  // What was posted, changed, cleared or taken down since a snapshot. A class the snapshot never
  // saw (a new class, a new grading period) starts quietly instead of flooding the history with "posted".
  function changesSince(snap, book) {
    const out = [];
    if (!snap || !snap.courses) return out;
    for (const c of book.courses) {
      const old = snap.courses[c.key];
      if (!old) continue;
      const here = new Set();
      for (const a of c.assignments) {
        const id = String(a.id);
        here.add(id);
        const prev = old.items[id];
        const to = scoreText(a.earned, a.possible);
        const from = prev ? scoreText(prev[1], prev[2]) : null;
        if (from === to) continue;
        out.push({ course: c.key, title: c.title, id, name: a.name, from, to,
          kind: from === null ? 'posted' : to === null ? 'cleared' : 'changed' });
      }
      for (const [id, prev] of Object.entries(old.items)) {
        if (!here.has(id) && prev[1] !== null) out.push({ course: c.key, title: c.title, id, name: prev[0], from: scoreText(prev[1], prev[2]), to: null, kind: 'removed' });
      }
    }
    return out;
  }

  // Everything not graded yet, soonest first.
  function upcoming(book) {
    const out = [];
    for (const c of book.courses) {
      for (const a of c.assignments) {
        if (a.earned === null && a.possible !== null && a.possible > 0 && !a.notForGrading) out.push({ course: c, a });
      }
    }
    out.sort((x, y) => (x.a.ts === null) - (y.a.ts === null) || (x.a.ts ?? 0) - (y.a.ts ?? 0));
    return out;
  }

  // ---------- forecast ----------
  // "If the rest of my work goes about like this, where do I land?"
  // Each ungraded assignment gets a score drawn around what you expect for its category.
  // A shared good-week/bad-week factor ties the draws together, as in real life.
  const LINK = 0.5;
  const OWN = Math.sqrt(1 - LINK * LINK);
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function remaining(course, edit) {
    return effective(course, edit)
      .filter((a) => (a.earned === null || isRange(a)) && a.possible !== null && a.possible > 0)
      .sort((a, b) => {
        const ta = a.ts ?? Infinity;
        const tb = b.ts ?? Infinity;
        if (ta !== tb) return ta < tb ? -1 : 1;
        return b.order - a.order;
      });
  }

  // Starting guesses: how you have done so far in each category, and how much you vary.
  function expectations(course, edit) {
    const tl = timeline(course, edit).filter((p) => p.pct !== null && !p.hypo);
    const all = tl.map((p) => Math.min(p.pct, 100));
    const sdOf = (xs) => {
      if (xs.length < 3) return null;
      const m = avg(xs);
      return Math.sqrt(avg(xs.map((x) => (x - m) ** 2)));
    };
    const overallMean = all.length ? avg(all) : 85;
    const overallSd = clamp(sdOf(all) ?? 8, 3, 15);
    const calc = compute(course, effective(course, edit));
    const names = new Set([...course.categories.map((c) => c.name), ...course.assignments.map((a) => a.type), ...(edit ? edit.added.map((a) => a.type) : [])]);
    const out = {};
    for (const name of names) {
      const cat = calc.cats.find((c) => c.name === name);
      const xs = tl.filter((p) => p.type === name).map((p) => Math.min(p.pct, 100));
      const mean = cat && cat.possible > 0 ? Math.min(100, (100 * cat.earned) / cat.possible) : overallMean;
      out[name] = { mean: Math.round(mean), sd: Math.round(clamp(sdOf(xs) ?? overallSd, 3, 15)) };
    }
    return out;
  }

  function forecast(course, edit, expect, opts = {}) {
    const cut = opts.cutoffs || DEFAULT_CUTOFFS;
    const runs = opts.runs || 4000;
    const rem = remaining(course, edit).filter((a) => !opts.rangesOnly || isRange(a));
    if (!rem.length) return null;
    const done = effective(course, edit).filter((a) => a.earned !== null && a.possible !== null && !isRange(a));

    // Per-category running totals, so each simulated semester is a handful of additions.
    const names = [...new Set([...course.categories.map((c) => c.name), ...done.map((a) => a.type), ...rem.map((a) => a.type)])];
    const idx = new Map(names.map((n, i) => [n, i]));
    const w = names.map((n) => (course.categories.find((c) => c.name === n) || { weight: 0 }).weight);
    const weighted = course.categories.some((c) => c.weight > 0);
    const baseE = new Float64Array(names.length);
    const baseP = new Float64Array(names.length);
    for (const a of done) {
      baseE[idx.get(a.type)] += a.earned;
      baseP[idx.get(a.type)] += a.possible;
    }
    const gradeOf = (E, P) => {
      if (weighted) {
        let ws = 0;
        let acc = 0;
        for (let i = 0; i < w.length; i++) {
          if (w[i] > 0 && P[i] > 0) {
            ws += w[i];
            acc += (w[i] * E[i]) / P[i];
          }
        }
        return ws > 0 ? (100 * acc) / ws : 0;
      }
      let e = 0;
      let p = 0;
      for (let i = 0; i < P.length; i++) {
        e += E[i];
        p += P[i];
      }
      return p > 0 ? (100 * e) / p : 0;
    };
    const ex = rem.map((a) => (isRange(a) && a.possible > 0
      ? { mean: (50 * (a.lo + a.hi)) / a.possible, sd: Math.max(0.25, (25 * (a.hi - a.lo)) / a.possible) }
      : expect[a.type] || { mean: 85, sd: 8 }));
    const ci = rem.map((a) => idx.get(a.type));

    const rand = mulberry32(opts.seed ?? 20261111); // fixed seed: same inputs, same answer
    const gauss = () => {
      let u = 0;
      while (!u) u = rand();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
    };
    const finals = new Float64Array(runs);
    const steps = rem.map(() => new Float64Array(runs));
    const E = new Float64Array(names.length);
    const P = new Float64Array(names.length);
    for (let r = 0; r < runs; r++) {
      E.set(baseE);
      P.set(baseP);
      const z = gauss();
      for (let k = 0; k < rem.length; k++) {
        const pct = ex[k].range ? ex[k].lo + (ex[k].hi - ex[k].lo) * rand() : clamp(ex[k].mean + ex[k].sd * (LINK * z + OWN * gauss()), 0, 100);
        E[ci[k]] += (rem[k].possible * pct) / 100;
        P[ci[k]] += rem[k].possible;
        steps[k][r] = gradeOf(E, P);
      }
      finals[r] = steps[rem.length - 1][r];
    }
    const q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(p * (arr.length - 1)))];
    const sorted = Float64Array.from(finals).sort();
    const mean = avg(Array.from(finals));
    const sd = Math.sqrt(avg(Array.from(finals, (x) => (x - mean) ** 2)));

    const letters = { A: 0, B: 0, C: 0, D: 0, F: 0 };
    for (const v of finals) letters[letterFor(v, cut)] += 1 / runs;

    const lo = Math.floor(sorted[0]);
    const hi = Math.max(lo + 1, Math.ceil(sorted[sorted.length - 1]));
    const nb = Math.min(32, Math.max(8, (hi - lo) * 2));
    const size = (hi - lo) / nb;
    const bins = Array.from({ length: nb }, (_, i) => ({ lo: lo + i * size, hi: lo + (i + 1) * size, n: 0 }));
    for (const v of finals) bins[Math.min(nb - 1, Math.floor((v - lo) / size))].n += 1;

    // What one assignment is worth, holding the others at what you expect.
    const atExpected = (skip, pctForSkip) => {
      E.set(baseE);
      P.set(baseP);
      for (let k = 0; k < rem.length; k++) {
        const pct = k === skip ? pctForSkip : ex[k].mean;
        E[ci[k]] += (rem[k].possible * pct) / 100;
        P[ci[k]] += rem[k].possible;
      }
      return gradeOf(E, P);
    };
    const worth = rem.map((a, k) => {
      const swing = atExpected(k, 100) - atExpected(k, 0);
      return { id: a.id, name: a.name, type: a.type, possible: a.possible, swing, perPoint: swing / a.possible, hypo: !!a.hypo };
    });

    return {
      mean, sd, p10: q(sorted, 0.1), p50: q(sorted, 0.5), p90: q(sorted, 0.9),
      letters, bins, worth, runs,
      expected: atExpected(-1, 0),
      band: rem.map((a, k) => {
        const s = Float64Array.from(steps[k]).sort();
        return { id: a.id, name: a.name, type: a.type, ts: a.ts === Infinity ? null : a.ts, possible: a.possible, p10: q(s, 0.1), p50: q(s, 0.5), p90: q(s, 0.9), hypo: !!a.hypo };
      }),
    };
  }

  // ---------- feed, search, time ----------
  // How much each graded assignment moved its class grade when it went in.
  function impacts(course) {
    const tl = timeline(course, null);
    const out = new Map();
    tl.forEach((p, i) => out.set(p.id, { running: p.running, delta: i ? p.running - tl[i - 1].running : null }));
    return out;
  }

  // Newest graded work across every class.
  function recent(book) {
    const out = [];
    book.courses.forEach((course, ci) => {
      const imp = impacts(course);
      for (const a of course.assignments) {
        if (a.earned === null || a.possible === null) continue;
        out.push({ course, ci, a, pct: a.possible > 0 ? (100 * a.earned) / a.possible : null, impact: imp.get(a.id) || null });
      }
    });
    out.sort((x, y) => {
      const tx = x.a.ts ?? -Infinity;
      const ty = y.a.ts ?? -Infinity;
      if (tx !== ty) return ty > tx ? 1 : -1;
      return x.ci - y.ci || x.a.order - y.a.order;
    });
    return out;
  }

  function buildIndex(book) {
    const items = [];
    book.courses.forEach((course, ci) => {
      items.push({ kind: 'class', ci, course, text: course.title, lower: course.title.toLowerCase(), ts: Infinity });
      for (const a of course.assignments) {
        items.push({ kind: 'assignment', ci, course, a, text: a.name, lower: a.name.toLowerCase(), ts: a.ts ?? 0 });
      }
    });
    return items;
  }

  function matchScore(lower, q) {
    if (lower === q) return 120;
    if (lower.startsWith(q)) return 100;
    const at = lower.indexOf(q);
    if (at > 0) return /[\s\-_:.,/(#]/.test(lower[at - 1]) ? 85 : 60;
    if (q.length < 2) return 0;
    const initials = lower.split(/[^a-z0-9]+/).filter(Boolean).map((w) => (/^d/.test(w) ? w : w[0])).join('');
    return initials.startsWith(q) ? 40 : 0;
  }
  function search(index, query, limit = 8) {
    const q = str(query).trim().toLowerCase();
    if (!q) return [];
    const hits = [];
    for (const item of index) {
      let score = matchScore(item.lower, q);
      if (!score && item.kind === 'assignment' && item.a.type.toLowerCase().startsWith(q)) score = 20;
      if (score) hits.push({ item, score: score + (item.kind === 'class' ? 5 : 0) });
    }
    hits.sort((a, b) => b.score - a.score || b.item.ts - a.item.ts);
    return hits.slice(0, limit).map((h) => h.item);
  }

  // ---------- the class grade as it was recorded ----------
  // Starts from today's scores and undoes the history one update at a time, so each point is the
  // class grade right after an update Gradeline saw. Returns { start, steps: [{ at, pct, changes }] },
  // oldest first; start is the grade before the first recorded change.
  const parseScore = (s) => {
    const m = /^(-?[\d.]+)(?:\/([\d.]+))?$/.exec(str(s));
    return m ? { earned: Number(m[1]), possible: m[2] === undefined ? null : Number(m[2]) } : null;
  };
  function recordedSteps(course, events, since) {
    const mine = (events || []).filter((e) => e.course === course.key).sort((a, b) => b.at - a.at);
    const over = new Map();
    const pctNow = () => compute(course, effective(course, { over, added: [] })).pct;
    const groups = [];
    for (const e of mine) {
      const last = groups[groups.length - 1];
      if (last && last.at === e.at) last.changes.push(e); else groups.push({ at: e.at, changes: [e] });
    }
    const steps = [];
    for (const g of groups) {
      steps.push({ at: g.at, pct: pctNow(), changes: g.changes, over: new Map(over) }); // over: the scores right after this update
      for (const e of g.changes) {
        if (e.kind === 'removed') continue; // no longer in the gradebook; its category is unknown
        const before = e.from === null ? { earned: null, possible: null } : parseScore(e.from);
        if (!before) continue;
        const o = { ...(over.get(e.id) || {}), earned: before.earned };
        if (before.possible !== null) o.possible = before.possible;
        over.set(e.id, o);
      }
    }
    return { start: { at: since ?? (groups.length ? groups[groups.length - 1].at : null), pct: pctNow(), over: new Map(over) }, steps: steps.reverse() };
  }

  // ---------- towns, for finding a district by name ----------
  // towns.json is { "WA": "Bellevue:98004;Redmond:98052;..." }, one ZIP per town.
  function townIndex(raw) {
    const out = [];
    for (const [st, list] of Object.entries(raw || {})) {
      for (const item of String(list).split(';')) {
        const i = item.lastIndexOf(':');
        if (i > 0) out.push({ town: item.slice(0, i), st, zip: item.slice(i + 1), lower: item.slice(0, i).toLowerCase() });
      }
    }
    return out;
  }
  // "bellevue", "bellevue wa", "Bellevue, WA". Exact names first, then names that start with it.
  function townSearch(index, query, limit = 8) {
    let q = str(query).trim().toLowerCase().replace(/\s+/g, ' ');
    let st = null;
    const m = /^(.*?)[,\s]+([a-z]{2})$/.exec(q);
    if (m && m[1].length >= 2 && index.some((t) => t.st === m[2].toUpperCase())) {
      q = m[1].trim();
      st = m[2].toUpperCase();
    }
    if (q.length < 2) return [];
    const hits = [];
    for (const t of index) {
      if (st && t.st !== st) continue;
      const score = t.lower === q ? 3 : t.lower.startsWith(q) ? 2 : t.lower.includes(` ${q}`) ? 1 : 0;
      if (score) hits.push({ t, score });
    }
    hits.sort((a, b) => b.score - a.score || a.t.lower.length - b.t.lower.length || a.t.lower.localeCompare(b.t.lower) || a.t.st.localeCompare(b.t.st));
    return hits.slice(0, limit).map((h) => h.t);
  }

  function relTime(then, now = Date.now()) {
    const s = Math.max(0, (now - then) / 1000);
    if (s < 45) return 'just now';
    if (s < 90) return '1 min ago';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 7200) return '1 hr ago';
    if (s < 86400) return `${Math.round(s / 3600)} hr ago`;
    return new Date(then).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  // ---------- what do I need? ----------
  // The score needed on one assignment for the class to reach a target, with everything else as it
  // stands. `item` is the id of an assignment in the class, or { type, possible, name? } for one that
  // is not posted yet. A class grade is a straight line in any one score, so the grade at zero and at
  // full marks give the exact answer, with no trial and error.
  function needed(course, edit, item, targetPct) {
    if (!Number.isFinite(targetPct)) return null;
    const list = effective(course, edit).map((a) => ({ ...a }));
    let it = item && typeof item === 'object' ? null : list.find((a) => String(a.id) === String(item));
    if (!it) {
      if (!item || typeof item !== 'object' || !(item.possible > 0)) return null;
      it = { id: '__new', name: item.name || 'New assignment', type: item.type || 'Other', ts: Infinity, order: -1, earned: null, possible: item.possible, hypo: true };
      list.push(it);
    }
    if (!(it.possible > 0)) return null;
    const at = (x) => { it.earned = x; return compute(course, list).pct; };
    const zero = at(0);
    const full = at(it.possible);
    if (zero === null || full === null) return null;
    const perPoint = (full - zero) / it.possible; // how much one point moves the class grade
    const base = { id: it.id, name: it.name, type: it.type, possible: it.possible, zero, full, perPoint };
    if (perPoint < 1e-9) return { ...base, need: null, pct: null, already: zero >= targetPct, reachable: zero >= targetPct, counts: false };
    const need = (targetPct - zero) / perPoint;
    return { ...base, need, pct: (100 * need) / it.possible, already: need <= 1e-9, reachable: need <= it.possible + 1e-9, counts: true };
  }

  // A final worth a fixed share of the whole grade (many schools: semester = 80% coursework + 20% final).
  function finalNeeded(currentPct, weightPct, targetPct) {
    if (![currentPct, weightPct, targetPct].every(Number.isFinite) || weightPct <= 0 || weightPct > 100) return null;
    const w = weightPct / 100;
    const need = (targetPct - currentPct * (1 - w)) / w;
    return { need, zero: currentPct * (1 - w), full: currentPct * (1 - w) + 100 * w, already: need <= 0, reachable: need <= 100 + 1e-9 };
  }

  // Where a grade sits inside its letter: how far to the next letter up, and how much room below.
  function margins(pct, cut = DEFAULT_CUTOFFS) {
    if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
    const steps = [['A', cut.A], ['B', cut.B], ['C', cut.C], ['D', cut.D]];
    const up = [...steps].reverse().find(([, v]) => v > pct) || null;
    const down = steps.find(([, v]) => v <= pct) || null;
    const floor = down ? down[1] : 0;
    const ceil = up ? up[1] : 100;
    return {
      letter: letterFor(pct, cut),
      up: up ? { letter: up[0], at: up[1], gap: up[1] - pct } : null,
      down: down ? { letter: down[0], at: down[1], gap: pct - down[1] } : null,
      // 0 at the bottom of this letter's band, 1 at the top
      place: ceil > floor ? Math.max(0, Math.min(1, (pct - floor) / (ceil - floor))) : 1,
    };
  }

  // ---------- backups: what this browser keeps, in one file ----------
  // A backup holds one account's grade history (which includes the grades as last seen) and the
  // settings, so they can be uploaded on another Gradeline address. Nothing in the file is trusted:
  // every field is checked, and anything odd is dropped rather than kept.
  const BACKUP_FORMAT = 'gradeline-backup';
  const HISTORY_LIMIT = 5000;
  const SAME_CHANGE_MS = 7 * 86400000;
  const EVENT_KINDS = ['posted', 'changed', 'cleared', 'removed'];
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);
  const when = (v) => (Number.isFinite(v) && v > 0 && v < 8.64e15 ? v : null);
  const safeKey = (k) => k !== '__proto__';

  function makeBackup(account, history, prefs, at) {
    return { format: BACKUP_FORMAT, version: 1, exportedAt: at, account, history, prefs };
  }

  function cleanEvent(e) {
    if (!isObj(e)) return null;
    const at = when(e.at);
    const course = text(e.course, 200);
    const id = text(e.id, 200);
    const score = (v) => (v === null ? null : text(v, 40) ?? undefined);
    const from = score(e.from);
    const to = score(e.to);
    if (at === null || !course || id === null || !EVENT_KINDS.includes(e.kind) || from === undefined || to === undefined) return null;
    return { course, title: text(e.title, 200) || '', id, name: text(e.name, 300) || '', from, to, kind: e.kind, at };
  }

  function cleanSnap(s) {
    if (!isObj(s) || !isObj(s.courses)) return null;
    const score = (v) => v === null || Number.isFinite(v);
    const courses = {};
    for (const [key, c] of Object.entries(s.courses).slice(0, 200)) {
      if (!safeKey(key) || !isObj(c) || !isObj(c.items)) continue;
      const items = {};
      for (const [id, v] of Object.entries(c.items).slice(0, 5000)) {
        if (!safeKey(id) || !Array.isArray(v) || v.length !== 3 || typeof v[0] !== 'string' || !score(v[1]) || !score(v[2])) continue;
        items[id.slice(0, 200)] = [v[0].slice(0, 300), v[1], v[2]];
      }
      courses[key.slice(0, 200)] = { title: text(c.title, 200) || '', items };
    }
    return { courses };
  }

  // One account's history, with every field checked (from a backup file, or the copy kept on disk).
  function cleanHistory(h) {
    if (!isObj(h)) h = {};
    const events = (Array.isArray(h.events) ? h.events : []).map(cleanEvent).filter(Boolean)
      .sort((a, b) => a.at - b.at).slice(-HISTORY_LIMIT);
    const snap = cleanSnap(h.snap);
    const snapAt = snap ? when(h.snapAt) : null;
    return { since: when(h.since), snapAt, snap: snapAt ? snap : null, events };
  }

  function readBackup(raw) {
    let file;
    try { file = JSON.parse(raw); } catch { file = null; }
    if (!isObj(file) || file.format !== BACKUP_FORMAT) throw new Error('That file is not a Gradeline backup.');
    if (file.version !== 1) throw new Error('That backup is from a newer Gradeline. Update this one first.');
    const account = text(file.account, 300);
    if (!account || !account.includes('|')) throw new Error('That backup does not say whose grades it holds.');
    return {
      account: account.toLowerCase(),
      exportedAt: when(file.exportedAt),
      history: cleanHistory(file.history),
      prefs: isObj(file.prefs) ? file.prefs : {},
    };
  }

  // Two records of the same account as one. The same change noticed on two addresses (minutes or
  // hours apart) counts once, at the earlier time. The newer of the two snapshots is kept.
  function mergeHistory(mine, theirs) {
    const empty = { since: null, snapAt: null, snap: null, events: [] };
    const a = mine || empty;
    const b = theirs || empty;
    const events = a.events.map((e) => ({ ...e }));
    const sig = (e) => `${e.course}|${e.id}|${e.from}|${e.to}`;
    const unmatched = new Map();
    for (const e of events) {
      if (!unmatched.has(sig(e))) unmatched.set(sig(e), []);
      unmatched.get(sig(e)).push(e);
    }
    let added = 0;
    for (const e of b.events) {
      const list = unmatched.get(sig(e)) || [];
      const i = list.findIndex((x) => Math.abs(x.at - e.at) < SAME_CHANGE_MS);
      if (i >= 0) {
        list[i].at = Math.min(list[i].at, e.at);
        list.splice(i, 1);
      } else {
        events.push({ ...e });
        added++;
      }
    }
    events.sort((x, y) => x.at - y.at);
    const starts = [a.since, b.since].filter((t) => t);
    const newer = (b.snapAt || 0) > (a.snapAt || 0) ? b : a;
    return {
      history: { since: starts.length ? Math.min(...starts) : null, snapAt: newer.snapAt, snap: newer.snap, events: events.slice(-HISTORY_LIMIT) },
      added,
    };
  }

  Object.assign(GV, {
    makeBackup, readBackup, mergeHistory, cleanHistory, needed, finalNeeded, margins,
    DEFAULT_CUTOFFS, str, num, avg, fmtPct, fmtNum, fmtDate, parseDate, letterFor, decodeEntities,
    parsePayload, layoutText, hasEdits, effective, compute, gradeInfo, timeline, projection, stats, gpa, LEVELS, levelOf, diffBooks, snapshot, changesSince, upcoming,
    isRange, remaining, expectations, forecast, impacts, recent, buildIndex, search, relTime, clamp, recordedSteps, townIndex, townSearch,
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = GV;
})(typeof window !== 'undefined' ? window : globalThis);
