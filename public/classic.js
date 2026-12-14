/* Classic mode: the whole of Gradeline dressed as an old school gradebook. It is a skin, not a
   separate screen: the overview and class pages are drawn here in the old layout, the sidebar, top
   bar and Settings are restyled by classic.css, and everything still works (what-if scores and ±
   ranges, added and removed assignments, the grade-needed calculator, reporting periods, search, the
   record of changes). It shares its what-if state with the normal look, so nothing is lost switching.
   Loaded only once someone finds it (tap the logo 7 times, or the old cheat code). */
(function (root) {
  'use strict';
  const GV = root.GV;
  const { h, s, fmtNum } = GV;
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DAY = 86400000;
  const kids = (el, ...k) => { el['replace' + 'Children'](...k.flat(3).filter((x) => x !== null && x !== undefined && x !== false)); return el; };
  const dated = (a) => Number.isFinite(a.ts);
  const mdy = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; };
  const pctText = (p) => (p === null || p === undefined ? '' : `${(Math.round(p * 10) / 10).toFixed(1)}%`);
  const band = (p) => (p >= 90 ? 'g' : p >= 80 ? 'b' : p >= 70 ? 'o' : 'r');
  const shortTerm = (name) => String(name || 'Term').split(/\s+/).map((w) => (/\d/.test(w) ? w : w[0])).join('');
  const weekOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - d.getDay()); return d.getTime(); };
  const plusDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const isoDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const stamp = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const ungradedOf = (c) => c.assignments.filter((a) => a.earned === null && a.possible > 0);
  const lastUpdate = (c) => {
    const ts = c.assignments.filter((a) => a.earned !== null && dated(a)).map((a) => a.ts);
    return ts.length ? Math.max(...ts) : null;
  };
  const KIND = { posted: 'posted', changed: 'changed', cleared: 'score cleared', removed: 'taken down' };
  // What the page remembers between redraws: the search boxes, the filter, and a row to put the cursor in.
  const ui = { q: '', show: 'all', find: '', focusId: null, forKey: null, shrug: false };

  // The little dotted trend line: the class grade after each of the last graded assignments.
  function spark(course) {
    const W = 200;
    const H = 40;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'cl-spark', 'aria-hidden': 'true' });
    for (const y of [8, 16, 24, 32]) svg.append(s('line', { x1: 0, x2: W, y1: y, y2: y, class: 'cl-grid' }));
    const pts = GV.timeline(course, null).slice(-14);
    if (!pts.length) return svg;
    const lo = Math.min(...pts.map((p) => p.pct)) - 3;
    const hi = Math.max(...pts.map((p) => p.pct)) + 3;
    const x = (i) => (pts.length === 1 ? W / 2 : 6 + (i * (W - 12)) / (pts.length - 1));
    const y = (v) => H - 6 - ((v - lo) / (hi - lo)) * (H - 12);
    svg.append(s('polyline', { points: pts.map((p, i) => `${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' '), class: 'cl-line' }));
    pts.forEach((p, i) => svg.append(s('circle', { cx: x(i).toFixed(1), cy: y(p.pct).toFixed(1), r: 2.6, class: `cl-dot ${band(p.pct)}` })));
    return svg;
  }

  const termName = (app) => {
    const per = app.periods();
    const p = per && per.list.find((x) => String(x.index) === String(per.value));
    return p ? p.name : app.book().currentName;
  };
  function periodPicker(app) {
    const per = app.periods();
    if (!per) return h('span', { class: 'cl-period' }, termName(app) || 'This period');
    const sel = h('select', { class: 'cl-period-sel', 'aria-label': 'Reporting period', onchange: () => app.setPeriod(sel.value, sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : '') },
      per.list.map((p) => h('option', { value: p.index }, p.name)));
    sel.value = per.value;
    return sel;
  }
  const pageHead = (app) => {
    const shrug = h('span', { class: 'cl-shrug', hidden: !ui.shrug }, 'There is no course content. There never was.');
    return h('header', { class: 'cl-header' },
      h('h1', null, 'GRADE BOOK'),
      h('span', { class: 'cl-nav' }, shrug, h('button', { type: 'button', class: 'cl-link', onclick: () => { ui.shrug = !ui.shrug; shrug.hidden = !ui.shrug; } }, 'View Course Content')));
  };
  const foot = (app) => h('p', { class: 'cl-foot' }, 'Classic mode is on. ',
    h('button', { type: 'button', class: 'cl-link', onclick: () => app.leave() }, 'Switch back to the normal look'), '.');

  // ---------- what-if, written the same way the normal look writes it ----------
  const editsOf = (app, course) => {
    let e = app.edits.get(course.key);
    if (!e) { e = { over: new Map(), added: [] }; app.edits.set(course.key, e); }
    return e;
  };
  const editNow = (app, course) => (app.hyp.has(course.key) ? app.edits.get(course.key) || null : null);
  function setField(app, course, id, field, value) {
    const e = editsOf(app, course);
    const added = e.added.find((x) => x.id === id);
    if (added) { added[field] = value; return; }
    const a = course.assignments.find((x) => String(x.id) === String(id));
    if (!a) return;
    const cur = { ...(e.over.get(a.id) || {}) };
    const same = field === 'dev' ? !value : value === a[field];
    if (same) delete cur[field]; else cur[field] = value;
    if (Object.keys(cur).length) e.over.set(a.id, cur); else e.over.delete(a.id);
    if (!GV.hasEdits(e)) app.edits.delete(course.key);
  }
  function devOf(app, course, id) {
    const e = app.edits.get(course.key);
    if (!e) return 0;
    const added = e.added.find((x) => x.id === id);
    if (added) return added.dev || 0;
    const o = e.over.get(id);
    return (o && o.dev) || 0;
  }
  function removeItem(app, course, id) {
    const e = editsOf(app, course);
    if (e.added.some((x) => x.id === id)) e.added = e.added.filter((x) => x.id !== id);
    else e.over.set(id, { ...(e.over.get(id) || {}), dropped: true });
    if (!GV.hasEdits(e)) app.edits.delete(course.key);
  }
  function restoreRemoved(app, course) {
    const e = app.edits.get(course.key);
    if (!e) return;
    for (const [id, o] of [...e.over]) {
      if (!('dropped' in o)) continue;
      const rest = { ...o };
      delete rest.dropped;
      if (Object.keys(rest).length) e.over.set(id, rest); else e.over.delete(id);
    }
    if (!GV.hasEdits(e)) app.edits.delete(course.key);
  }
  function addItem(app, course) {
    app.hyp.add(course.key);
    const e = editsOf(app, course);
    const types = [...new Set([...course.categories.map((c) => c.name), ...course.assignments.map((a) => a.type)])].filter(Boolean);
    const type = (GV.remaining(course, e)[0] || {}).type || types[0] || 'Other';
    const taken = new Set(e.added.map((x) => x.name));
    let n = e.added.length + 1;
    while (taken.has(`Assignment ${n}`)) n++;
    const list = GV.effective(course, e);
    const days = list.map((x) => x.ts).filter(Number.isFinite);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const pct = GV.compute(course, list).pct;
    const item = {
      id: `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name: `Assignment ${n}`, type, ts: days.length ? plusDays(Math.max(...days), 1) : today.getTime(), possible: 10,
      earned: pct === null ? 9 : Math.round(pct) / 10, dev: 0, // at your current grade: adding it changes nothing yet
    };
    e.added.push(item);
    ui.q = '';
    ui.show = 'all';
    ui.focusId = item.id;
    app.changed();
  }

  // ---------- the class list ----------
  function home(app) {
    const b = app.book();
    const gpa = app.gpa();
    const body = h('div', { class: 'cl-list' });

    const classRow = (c, ci) => {
      const info = GV.gradeInfo(c, app.cutoffs);
      const open = () => app.go(`#/c/${ci}`);
      const n = ungradedOf(c).length;
      const last = lastUpdate(c);
      const d = app.diffOf(c);
      const fresh = d ? [...d.newIds, ...d.updated].filter((id) => { const a = c.assignments.find((x) => x.id === id); return a && a.earned !== null; }).length : 0;
      const e = editNow(app, c);
      let whatIf = null;
      if (e && GV.hasEdits(e)) {
        const actual = GV.compute(c, GV.effective(c, null)).pct;
        const cur = GV.compute(c, GV.effective(c, e)).pct;
        if (cur !== null) whatIf = cur + (info.pct !== null && actual !== null ? info.pct - actual : 0);
      }
      return h('section', { class: 'cl-class' },
        h('div', { class: 'cl-head' },
          h('button', { type: 'button', class: 'cl-title', onclick: open }, `${c.period || ci + 1}: ${c.title}`, fresh ? h('span', { class: 'cl-new' }, `${fresh} NEW`) : null),
          h('span', { class: 'cl-teacher' }, c.teacher || ''),
          h('span', { class: 'cl-room' }, c.room ? `Room: ${c.room}` : '')),
        h('div', { class: 'cl-body' },
          h('button', { type: 'button', class: 'cl-term', onclick: open, 'aria-label': `Open ${c.title}` }, h('span', null, '›'), shortTerm(termName(app))),
          h('button', { type: 'button', class: 'cl-mark', onclick: open, 'aria-label': `${c.title}: ${info.letter || 'no grade'}` },
            h('b', null, info.letter || 'N/A'), h('span', null, pctText(info.pct))),
          h('span', { class: 'cl-missing' }, `${n} Ungraded Assignment${n === 1 ? '' : 's'}`,
            whatIf !== null ? h('em', { class: 'cl-wi-note' }, `What If: ${pctText(whatIf)}`) : null),
          h('div', { class: 'cl-trend' }, spark(c), h('small', null, `Last Update: ${last ? mdy(last) : 'never'}`))));
    };
    const findResults = (q) => {
      const hits = [];
      b.courses.forEach((c, ci) => { for (const a of c.assignments) if (a.name.toLowerCase().includes(q)) hits.push({ c, ci, a }); });
      if (!hits.length) return h('p', { class: 'cl-empty' }, 'No assignments match.');
      hits.sort((x, y) => (y.a.ts ?? 0) - (x.a.ts ?? 0));
      return h('table', { class: 'cl-table cl-hits' },
        h('thead', null, h('tr', null, ['Class', 'Assignment', 'Date', 'Score'].map((t) => h('th', null, t)))),
        h('tbody', null, hits.slice(0, 80).map(({ c, ci, a }) => h('tr', null,
          h('td', null, c.title),
          h('td', null, h('button', { type: 'button', class: 'cl-link', onclick: () => { ui.q = a.name; ui.forKey = c.key; app.go(`#/c/${ci}`); } }, a.name)),
          h('td', null, dated(a) ? mdy(a.ts) : ''),
          h('td', null, a.earned === null ? '—' : `${fmtNum(a.earned)}${a.possible !== null ? ` / ${fmtNum(a.possible)}` : ''}`)))));
    };
    const paint = () => kids(body, ui.find.trim() ? findResults(ui.find.trim().toLowerCase()) : b.courses.length ? b.courses.map(classRow) : h('p', { class: 'cl-empty' }, 'No classes in this reporting period.'));
    const find = h('input', { type: 'search', class: 'cl-search', placeholder: 'Search all assignments', 'aria-label': 'Search all assignments', oninput: () => { ui.find = find.value; paint(); } });
    find.value = ui.find;
    paint();
    return {
      name: 'home',
      el: h('div', { class: 'cl' },
        pageHead(app),
        h('div', { class: 'cl-bar' }, h('b', null, `Classes for ${app.name || 'You'}`), periodPicker(app)),
        h('div', { class: 'cl-strip' },
          gpa ? h('span', { class: 'cl-gpa' }, 'GPA ', h('b', null, gpa.g), gpa.gw ? [' · Weighted ', h('b', null, gpa.gw)] : null) : h('span'),
          find),
        body,
        foot(app)),
    };
  }

  // ---------- one class ----------
  function course(app, ci, focusName) {
    const b = app.book();
    const c = b.courses[ci];
    if (ui.forKey !== c.key) { ui.q = ''; ui.show = 'all'; }
    ui.forKey = c.key;
    const on = app.hyp.has(c.key);
    const types = [...new Set([...c.categories.map((x) => x.name), ...c.assignments.map((a) => a.type)])].filter(Boolean);
    const gradeBox = h('div', { class: 'cl-big' });
    const sumBox = h('div', { class: 'cl-summary' });
    const listBox = h('div', { class: 'cl-weeks' });
    const outline = h('div', { class: 'cl-outline' });
    const wiTools = h('div', { class: 'cl-wi-tools' });
    const needBox = h('div', { class: 'cl-need' });
    const need = { goal: '', on: '' };
    const d = app.diffOf(c);
    const isNew = (id) => !!d && (d.newIds.has(id) || d.updated.has(id));
    const itemsNow = () => {
      const e = editNow(app, c);
      return e ? GV.effective(c, e).map((x) => ({ ...x, added: !!x.hypo })) : c.assignments.map((a) => ({ ...a, added: false }));
    };

    function paintNeed() {
      const e = editNow(app, c);
      const info = GV.gradeInfo(c, app.cutoffs);
      const actual = GV.compute(c, GV.effective(c, null)).pct;
      const cur = GV.compute(c, GV.effective(c, e)).pct;
      const shift = info.pct !== null && actual !== null ? info.pct - actual : 0;
      if (!need.goal) { const m = GV.margins(cur === null ? info.pct : cur + shift, app.cutoffs); need.goal = m && m.up ? m.up.letter : 'A'; }
      const open = c.assignments.filter((a) => a.earned === null && a.possible > 0 && !a.notForGrading);
      if (!open.some((a) => String(a.id) === need.on)) need.on = open.length ? String(open[0].id) : '';
      const goalSel = h('select', { class: 'cl-select', 'aria-label': 'Target grade', onchange: () => { need.goal = goalSel.value; paintNeed(); } },
        ['A', 'B', 'C', 'D'].map((L) => h('option', { value: L }, `${L} (${fmtNum(app.cutoffs[L])}%)`)));
      goalSel.value = need.goal;
      const onSel = h('select', { class: 'cl-select', 'aria-label': 'Which assignment', onchange: () => { need.on = onSel.value; paintNeed(); } },
        open.map((a) => h('option', { value: String(a.id) }, a.name)));
      onSel.value = need.on;
      const r = need.on ? GV.needed(c, e, need.on, app.cutoffs[need.goal] - shift) : null;
      let text;
      if (!open.length) text = 'Every assignment in this class is graded already.';
      else if (!r || !r.counts) text = 'That assignment does not change this grade.';
      else if (r.already) text = `Any score. Even a zero leaves ${(r.zero + shift).toFixed(1)}%.`;
      else if (!r.reachable) text = `Out of reach. A perfect score gets ${(r.full + shift).toFixed(1)}%.`;
      else text = `${fmtNum(Math.ceil(r.need * 100 - 1e-6) / 100)} / ${fmtNum(r.possible)}  (${r.pct.toFixed(1)}%)`;
      kids(needBox,
        h('div', { class: 'cl-sum-head' }, 'Grade Needed Calculator'),
        h('div', { class: 'cl-need-row' }, h('span', null, 'To finish with'), goalSel, open.length ? [h('span', null, 'I need, on'), onSel, h('span', null, ':')] : null, h('b', null, text)));
    }

    // The table every gradebook had: what each category is worth and how you're doing in it.
    function paintSummary(cur, changed) {
      const cats = cur.cats.filter((x) => (cur.weighted ? x.weight > 0 : x.possible > 0));
      const wSum = cats.filter((x) => x.possible > 0).reduce((t, x) => t + x.weight, 0) || 1;
      kids(sumBox,
        h('div', { class: 'cl-sum-head' }, 'Grade Calculation Summary', changed ? h('i', null, 'WHAT IF') : null),
        cats.length ? h('table', { class: 'cl-table' },
          h('thead', null, h('tr', null, ['Assignment Type', 'Weight', 'Points', 'Points Possible', 'Average', 'Weighted'].map((t) => h('th', null, t)))),
          h('tbody', null, cats.map((x) => {
            const avg = x.possible > 0 ? (100 * x.earned) / x.possible : null;
            const weighted = avg === null || !cur.weighted ? null : (avg * x.weight) / wSum;
            return h('tr', null,
              h('td', null, x.name),
              h('td', null, cur.weighted ? `${(x.weight * 100).toFixed(1)}%` : '—'),
              h('td', null, fmtNum(Math.round(x.earned * 100) / 100)),
              h('td', null, fmtNum(Math.round(x.possible * 100) / 100)),
              h('td', null, avg === null ? '—' : pctText(avg)),
              h('td', null, weighted === null ? '—' : pctText(weighted)));
          }),
          h('tr', { class: 'cl-total' }, h('td', null, 'Total'), h('td', null, cur.weighted ? '100.0%' : '—'),
            h('td', null, ''), h('td', null, ''), h('td', null, ''), h('td', null, pctText(cur.pct)))))
          : h('p', { class: 'cl-empty' }, 'Nothing graded yet.'));
    }

    function paintGrade() {
      const info = GV.gradeInfo(c, app.cutoffs);
      const e = editNow(app, c);
      const changed = !!e && GV.hasEdits(e);
      const actual = GV.compute(c, GV.effective(c, null));
      const cur = GV.compute(c, GV.effective(c, e));
      const shift = info.pct !== null && actual.pct !== null ? info.pct - actual.pct : 0;
      const big = changed && cur.pct !== null ? cur.pct + shift : info.pct;
      const letter = changed && big !== null ? GV.letterFor(big, app.cutoffs) : info.letter;
      const fc = e ? GV.forecast(c, e, GV.expectations(c, e), { cutoffs: app.cutoffs, rangesOnly: true }) : null;
      kids(gradeBox,
        h('b', { class: changed ? 'cl-hyp' : '' }, big === null ? 'N/A' : letter || 'N/A'),
        h('span', { class: changed ? 'cl-hyp' : '' }, pctText(big)),
        changed ? h('small', { class: 'cl-wi-line' }, h('i', null, 'WHAT IF'), `Actual ${pctText(info.pct ?? actual.pct)}`) : null,
        fc ? h('small', { class: 'cl-wi-line' }, `Likely ${(fc.p10 + shift).toFixed(1)}–${(fc.p90 + shift).toFixed(1)}%`) : null);
      paintSummary(cur, changed);
      paintNeed();
      const removed = e ? [...e.over.values()].filter((o) => o.dropped === true).length : 0;
      kids(wiTools, on ? [
        h('button', { type: 'button', class: 'cl-btn', onclick: () => addItem(app, c) }, '+ Add Assignment'),
        changed ? h('button', { type: 'button', class: 'cl-btn', onclick: () => { app.edits.delete(c.key); app.changed(); } }, 'Reset') : null,
        removed ? h('button', { type: 'button', class: 'cl-btn', onclick: () => { restoreRemoved(app, c); app.changed(); } }, `Show Removed (${removed})`) : null,
      ] : null);
    }

    function card(a) {
      const day = dated(a) ? new Date(a.ts) : null;
      const graded = a.earned !== null;
      const pct = graded && a.possible > 0 ? (100 * a.earned) / a.possible : null;
      const dateBlock = h('div', { class: 'cl-date' }, day ? [h('small', null, MONTHS[day.getMonth()]), h('b', null, String(day.getDate()))] : h('small', null, 'NO DATE'));
      if (!on) {
        return h('div', { class: 'cl-item', 'data-id': a.id },
          h('span', { class: 'cl-node', 'aria-hidden': 'true' }),
          h('div', { class: `cl-card${graded ? '' : ' todo'}` },
            dateBlock,
            h('div', { class: 'cl-what' },
              h('b', null, a.name, isNew(a.id) ? h('span', { class: 'cl-new' }, 'NEW') : null),
              h('small', null, `${a.type || 'Assignment'} | ${a.possible !== null ? `${a.possible.toFixed(2)} points` : 'no points'}${a.notForGrading ? ' | not for grading' : ''}`)),
            h('div', { class: 'cl-score' },
              h('b', null, graded ? fmtNum(a.earned) : ''),
              h('small', null, !graded ? 'Not graded' : pct === null ? 'Extra credit' : `${Math.round(pct)}%`))));
      }
      // What If: every field can be changed, real assignments and added ones alike.
      const numOf = (v) => { const n = GV.num(v); return n === null || n < 0 ? null : n; };
      const field = (cls, props) => h('input', { class: `cl-in ${cls}`, ...props });
      const nameIn = field('cl-in-name', { type: 'text', value: a.name, 'aria-label': 'Assignment name',
        oninput: () => setField(app, c, a.id, 'name', nameIn.value),
        onblur: () => { if (!nameIn.value.trim()) { const real = c.assignments.find((x) => x.id === a.id); nameIn.value = real ? real.name : 'Assignment'; setField(app, c, a.id, 'name', nameIn.value); } } });
      const scoreIn = field('cl-in-num', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', placeholder: '—', value: a.earned === null ? '' : String(fmtNum(a.earned)), 'aria-label': `Score for ${a.name}`,
        oninput: () => { setField(app, c, a.id, 'earned', numOf(scoreIn.value)); paintGrade(); } });
      const outIn = field('cl-in-num', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', value: a.possible === null ? '' : String(fmtNum(a.possible)), 'aria-label': `Points possible for ${a.name}`,
        oninput: () => { setField(app, c, a.id, 'possible', numOf(outIn.value)); paintGrade(); } });
      const dev0 = devOf(app, c, a.id);
      const devIn = field('cl-in-num cl-in-dev', { type: 'number', step: 'any', min: '0', inputmode: 'decimal', placeholder: '±', value: dev0 ? String(dev0) : '', 'aria-label': `Plus or minus for ${a.name}`, title: 'Not sure? A range, like 92 ± 5',
        oninput: () => { const v = numOf(devIn.value); setField(app, c, a.id, 'dev', v && v > 0 ? v : 0); paintGrade(); } });
      const typeSel = h('select', { class: 'cl-in cl-in-type', 'aria-label': `Category of ${a.name}`, onchange: () => { setField(app, c, a.id, 'type', typeSel.value); paintGrade(); } },
        [...new Set([...types, a.type || 'Other'])].map((t) => h('option', { value: t }, t)));
      typeSel.value = a.type || 'Other';
      const dateIn = field('cl-in-date', { type: 'date', value: dated(a) ? isoDay(a.ts) : '', 'aria-label': `Date of ${a.name}`,
        onchange: () => { setField(app, c, a.id, 'ts', GV.parseDate(dateIn.value)); paintList(); paintGrade(); } });
      return h('div', { class: 'cl-item', 'data-id': a.id },
        h('span', { class: 'cl-node', 'aria-hidden': 'true' }),
        h('div', { class: `cl-card editing${a.added ? ' added' : ''}` },
          dateBlock,
          h('div', { class: 'cl-what' }, nameIn, h('span', { class: 'cl-in-row' }, typeSel, dateIn, a.added ? h('i', { class: 'cl-added' }, 'ADDED') : null)),
          h('div', { class: 'cl-score cl-edit' },
            h('span', { class: 'cl-in-row' }, scoreIn, h('span', null, '/'), outIn, devIn),
            h('button', { type: 'button', class: 'cl-x', 'aria-label': `Remove ${a.name}`, title: 'Remove (Show Removed brings it back)', onclick: () => { removeItem(app, c, a.id); app.changed(); } }, '×'))));
    }

    // Grouped by week, oldest first, with an outline of the weeks down the side.
    function paintList() {
      const all = itemsNow();
      const q = ui.q.trim().toLowerCase();
      const items = all.filter((a) => (!q || a.name.toLowerCase().includes(q)) && (ui.show === 'all' || (ui.show === 'done') === (a.earned !== null)));
      const days = all.filter(dated).map((a) => a.ts);
      const origin = days.length ? weekOf(Math.min(...days)) : 0;
      const groups = new Map();
      for (const a of items.filter(dated).sort((x, y) => x.ts - y.ts)) {
        const w = weekOf(a.ts);
        if (!groups.has(w)) groups.set(w, []);
        groups.get(w).push(a);
      }
      const links = [];
      const out = [...groups].map(([w, list]) => {
        const label = `Week ${String(Math.round((w - origin) / (7 * DAY)) + 1).padStart(2, '0')}`;
        const bar = h('div', { class: 'cl-week' }, `${label} - ${mdy(w)} through ${mdy(plusDays(w, 6))} (${list.length} item${list.length === 1 ? '' : 's'})`);
        links.push(h('button', { type: 'button', class: 'cl-link', onclick: () => bar.scrollIntoView({ block: 'start', behavior: 'auto' }) }, `${label} - ${mdy(w)}`));
        return [bar, list.map(card)];
      });
      const loose = items.filter((a) => !dated(a));
      if (loose.length) out.push(h('div', { class: 'cl-week' }, `No Date (${loose.length} item${loose.length === 1 ? '' : 's'})`), loose.map(card));
      kids(listBox, h('div', { class: 'cl-total-items' }, `${items.length} total items`), out.length ? out : h('p', { class: 'cl-empty' }, 'No assignments match.'));
      kids(outline, h('b', null, 'Outline'), links.length ? links : h('small', null, 'Nothing to show.'));
    }

    if (focusName) { const hit = c.assignments.find((a) => String(a.id) === String(focusName)); if (hit) ui.q = hit.name; }
    const search = h('input', { type: 'search', class: 'cl-search', placeholder: 'Search Assignment Name', 'aria-label': 'Search assignment name', oninput: () => { ui.q = search.value; paintList(); } });
    search.value = ui.q;
    const radio = (value, label) => h('label', { class: 'cl-radio' },
      h('input', { type: 'radio', name: 'cl-show', value, checked: ui.show === value, onchange: () => { ui.show = value; paintList(); } }), label);
    const pick = h('select', { class: 'cl-select', 'aria-label': 'Class', onchange: () => app.go(`#/c/${pick.value}`) }, b.courses.map((x, i) => h('option', { value: String(i) }, x.title)));
    pick.value = String(ci);
    const wiBox = h('label', { class: 'cl-wi-toggle' },
      h('input', { type: 'checkbox', checked: on, onchange: (ev) => { if (ev.target.checked) app.hyp.add(c.key); else app.hyp.delete(c.key); app.changed(); } }), 'What If Mode');
    const ungraded = ungradedOf(c);
    const upcoming = ungraded.filter((a) => dated(a) && a.ts >= Date.now() - DAY).sort((x, y) => x.ts - y.ts);
    const changes = app.historyOf(c).slice(0, 25);
    paintGrade();
    paintList();
    return {
      name: 'class',
      el: h('div', { class: 'cl' },
        pageHead(app),
        h('div', { class: 'cl-tools' },
          h('button', { type: 'button', class: 'cl-btn', onclick: () => app.go('#/') }, 'All Classes'),
          periodPicker(app), pick, wiBox,
          h('span', { class: 'cl-view' }, 'Assignment View')),
        h('div', { class: 'cl-top' },
          h('div', { class: 'cl-who' },
            h('div', { class: 'cl-photo', 'aria-hidden': 'true' }, h('span', null, 'No Photo'), h('span', null, 'On file')),
            h('small', { class: 'cl-teacher-link' }, c.teacher || ''),
            h('small', null, [c.period && `(${c.period})`, c.title].filter(Boolean).join(' ')),
            h('small', null, c.room ? `Room: ${c.room}` : '')),
          gradeBox,
          h('div', { class: 'cl-tiles' },
            h('div', { class: 'cl-tile' }, h('b', null, String(ungraded.length)), h('span', null, 'Ungraded Assignments')),
            h('div', { class: 'cl-tile' }, h('b', null, String(upcoming.length)), h('span', null, 'Upcoming Assignments'),
              h('small', null, upcoming.length ? `Next: ${upcoming[0].name}` : 'Nothing Due Soon')))),
        sumBox,
        needBox,
        h('div', { class: 'cl-filter' },
          h('label', { class: 'cl-field' }, h('span', null, 'Search'), search),
          h('div', { class: 'cl-field', role: 'radiogroup', 'aria-label': 'Show done' }, h('span', null, 'Show Done'),
            h('div', { class: 'cl-radios' }, radio('done', 'Done'), radio('todo', 'Not Done'), radio('all', 'All'))),
          wiTools),
        on ? h('p', { class: 'cl-wi-help' }, 'What If Mode: change any score, add a ± if you\'re not sure, or add and remove assignments. Your real grades never change.') : null,
        h('div', { class: 'cl-split' }, listBox, outline),
        h('section', { class: 'cl-changes' },
          h('div', { class: 'cl-sum-head' }, 'Recent Changes'),
          changes.length ? h('ul', null, changes.map((ev) => h('li', null,
            h('span', { class: 'cl-when' }, stamp(ev.at)),
            h('b', null, ev.name),
            h('span', null, ` ${KIND[ev.kind] || ev.kind}${ev.to ? ` ${ev.to}` : ''}${ev.from && ev.kind === 'changed' ? ` (was ${ev.from})` : ''}`))))
            : h('p', { class: 'cl-empty' }, app.demo ? 'Not kept for sample grades.' : 'Changes Gradeline notices for this class show up here, with the time.')),
        foot(app)),
      mounted() {
        if (!ui.focusId) return;
        const box = listBox.querySelector(`[data-id="${CSS.escape(ui.focusId)}"] .cl-in-name`);
        ui.focusId = null;
        if (box) { box.focus(); box.select(); box.scrollIntoView({ block: 'center' }); }
      },
    };
  }

  root.GVClassic = { home, course };
})(window);
