/* DOM helpers and hand-drawn SVG charts. No chart library: these draw in well under a millisecond each. */
(function (root) {
  'use strict';
  const GV = root.GV;
  const NS = 'http://www.w3.org/2000/svg';
  const DAY = 86400000;
  let uid = 0;

  // Text only, never innerHTML, so nothing from the gradebook can inject markup.
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') {
        for (const [p, val] of Object.entries(v)) {
          if (p.startsWith('--')) el.style.setProperty(p, val); else el.style[p] = val;
        }
      } else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'for') el.htmlFor = v;
      else if (!k.includes('-') && k in el && k !== 'list') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    append(el, kids);
    return el;
  }
  function s(tag, attrs, ...kids) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    append(el, kids);
    return el;
  }
  function append(el, kids) {
    for (const kid of kids.flat(3)) {
      if (kid === null || kid === undefined || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
  }

  const r1 = (n) => Math.round(n * 10) / 10;
  const letterClass = (letter) => 'L-' + (/^[ABCDF]/i.test(letter || '') ? letter[0].toUpperCase() : 'x');
  const pathOf = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${r1(p[0])} ${r1(p[1])}`).join(' ');

  function niceStep(span, target) {
    const raw = span / target;
    return [0.5, 1, 2, 2.5, 5, 10, 20, 25, 50].find((x) => x >= raw) || 50;
  }

  // ---------- sparkline: the shape of a class grade over time ----------
  function sparkline(values, { width = 140, height = 40 } = {}) {
    const svg = s('svg', { class: 'spark', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    if (values.length < 2) return svg;
    let lo = Math.min(...values);
    let hi = Math.max(...values);
    if (hi - lo < 4) { const mid = (hi + lo) / 2; lo = mid - 2; hi = mid + 2; }
    const pts = values.map((v, i) => [(i / (values.length - 1)) * width, 4 + (1 - (v - lo) / (hi - lo)) * (height - 8)]);
    const gid = `sg${++uid}`;
    svg.append(
      s('defs', null, s('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 },
        s('stop', { offset: '0', 'stop-color': 'currentColor', 'stop-opacity': '.22' }),
        s('stop', { offset: '1', 'stop-color': 'currentColor', 'stop-opacity': '0' }))),
      s('path', { class: 'spark-area', fill: `url(#${gid})`, d: `${pathOf(pts)} L${width} ${height} L0 ${height} Z` }),
      s('path', { class: 'spark-line', d: pathOf(pts), pathLength: 1 }));
    return svg;
  }

  // ---------- main chart: grade over time ----------
  // actual: the real grade after each graded assignment
  // hypo:   the same with hypothetical changes (or null)
  // band:   the likely range for work that has no exact score yet
  // recorded: { start: { at, pct }, steps: [{ at, pct, changes }] } — the grade as Gradeline saw it change,
  // drawn as steps (flat until an update, then straight up or down). Only on a real time axis.
  function lineChart({ actual = [], hypo = null, band = [], recorded = null, cutoffs, width, height = 280, animate, onHover, onLeave, onPick }) {
    const W = Math.max(300, Math.floor(width));
    const H = height;
    const m = { l: 40, r: 34, t: 18, b: 34 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const svg = s('svg', { class: 'chart' + (animate ? ' animate' : ''), width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img',
      'aria-label': 'Class grade over time' + (hypo ? ', with your hypothetical changes' : '') + (band.length ? ' and the likely range ahead' : '') });

    const A = actual.map((p) => ({ ...p, s: 'a', y: p.running }));
    const Hs = (hypo || []).map((p) => ({ ...p, s: 'h', y: p.running }));
    const B = band.map((b) => ({ ...b, s: 'b', y: b.p50 }));
    for (const list of [A, Hs]) list.forEach((p, i) => { p.prevY = i ? list[i - 1].y : null; });
    const lineEnd = (Hs.length ? Hs : A)[(Hs.length ? Hs : A).length - 1] || null;
    let all = [...A, ...Hs, ...B];
    // x: real dates when every point has one, otherwise evenly spaced
    const timeMode = all.every((p) => Number.isFinite(p.ts));
    let R = [];
    if (recorded && recorded.start && Number.isFinite(recorded.start.at) && recorded.start.pct !== null && timeMode) {
      R = [{ ts: recorded.start.at, y: recorded.start.pct, s: 'r', first: true, over: recorded.start.over },
        ...recorded.steps.filter((p) => p.pct !== null).map((p) => ({ ts: p.at, y: p.pct, s: 'r', changes: p.changes, over: p.over }))];
      R.forEach((p, i) => { p.prevY = i ? R[i - 1].y : null; });
      R.push({ ts: Date.now(), y: R[R.length - 1].y, s: 'r', last: true }); // flat until now
      all = [...all, ...R];
    }
    if (!all.length) return svg;
    let ticks = [];
    if (timeMode) {
      let last = lineEnd ? lineEnd.ts : -Infinity;
      for (const b of B) { if (b.ts <= last) b.ts = last + DAY; last = b.ts; }
      let tmin = Math.min(...all.map((p) => p.ts));
      let tmax = Math.max(...all.map((p) => p.ts));
      if (tmax - tmin < 2 * DAY) { tmin -= DAY; tmax += DAY; }
      for (const p of all) p.x = m.l + ((p.ts - tmin) / (tmax - tmin)) * iw;
      const n = Math.max(2, Math.min(8, Math.floor(iw / 96)));
      for (let i = 0; i < n; i++) {
        const t = tmin + ((tmax - tmin) * i) / (n - 1);
        const d = new Date(t);
        ticks.push({ x: m.l + (i / (n - 1)) * iw, label: `${d.getMonth() + 1}/${d.getDate()}` });
      }
    } else {
      const base = Math.max(A.length, Hs.length);
      const n = base + B.length;
      const X = (i) => m.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
      A.forEach((p, i) => { p.x = X(i); });
      Hs.forEach((p, i) => { p.x = X(i); });
      B.forEach((p, k) => { p.x = X(base + k); });
      const dated = A.filter((p) => Number.isFinite(p.ts));
      if (dated.length) ticks = [dated[0], dated[dated.length - 1]].map((p) => ({ x: p.x, label: GV.fmtDate(p.ts) }));
    }

    // y: fit the data, with some air
    const vals = [...all.map((p) => p.y), ...B.flatMap((b) => [b.p10, b.p90])];
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const pad = Math.max(1.5, (hi - lo) * 0.16);
    lo = Math.floor(lo - pad);
    hi = Math.ceil(hi + pad);
    if (hi - lo < 8) { const mid = (hi + lo) / 2; lo = Math.floor(mid - 4); hi = Math.ceil(mid + 4); }
    const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * ih;

    const step = niceStep(hi - lo, 4);
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      svg.append(
        s('line', { class: 'grid', x1: m.l, x2: m.l + iw, y1: r1(y(v)), y2: r1(y(v)) }),
        s('text', { class: 'tick', x: m.l - 12, y: r1(y(v)) + 4, 'text-anchor': 'end' }, v));
    }
    for (const L of ['A', 'B', 'C', 'D']) {
      const c = cutoffs[L];
      if (c <= lo || c >= hi) continue;
      svg.append(
        s('line', { class: `cut ${letterClass(L)}`, x1: m.l, x2: m.l + iw, y1: r1(y(c)), y2: r1(y(c)) }),
        s('text', { class: `cut-label ${letterClass(L)}`, x: m.l + iw + 10, y: r1(y(c)) + 4 }, L));
    }
    ticks.forEach((t, i) => svg.append(s('text', {
      class: 'tick', x: r1(t.x), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle',
    }, t.label)));

    // likely range ahead
    if (B.length && lineEnd) {
      const top = [[lineEnd.x, y(lineEnd.y)], ...B.map((b) => [b.x, y(b.p90)])];
      const bot = [[lineEnd.x, y(lineEnd.y)], ...B.map((b) => [b.x, y(b.p10)])].reverse();
      svg.append(
        s('path', { class: 'band', d: `${pathOf([...top, ...bot])} Z` }),
        s('path', { class: 'median', d: pathOf([[lineEnd.x, y(lineEnd.y)], ...B.map((b) => [b.x, y(b.p50)])]) }));
    }

    // the real grade
    if (A.length) {
      const pts = A.map((p) => [p.x, y(p.y)]);
      const gid = `cg${++uid}`;
      svg.append(
        s('defs', null, s('linearGradient', { id: gid, x1: 0, y1: 0, x2: 0, y2: 1 },
          s('stop', { class: 'area-top', offset: '0' }), s('stop', { class: 'area-bottom', offset: '1' }))),
        s('path', { class: 'area', fill: `url(#${gid})`, d: `${pathOf(pts)} L${r1(pts[pts.length - 1][0])} ${m.t + ih} L${r1(pts[0][0])} ${m.t + ih} Z` }),
        s('path', { class: 'line', d: pathOf(pts), pathLength: 1 }));
    }
    // the grade as recorded: flat, then a step at each update Gradeline saw
    if (R.length) {
      let d = `M${r1(R[0].x)} ${r1(y(R[0].y))}`;
      for (let i = 1; i < R.length; i++) d += ` H${r1(R[i].x)} V${r1(y(R[i].y))}`;
      svg.append(s('path', { class: 'rline', d, pathLength: 1 }));
    }
    // the hypothetical grade
    if (Hs.length) svg.append(s('path', { class: 'hline', d: pathOf(Hs.map((p) => [p.x, y(p.y)])), pathLength: 1 }));

    const dotsG = s('g', { class: 'dots' });
    if (A.length <= 60) for (const p of A) dotsG.append(s('circle', { class: 'dot', cx: r1(p.x), cy: r1(y(p.y)), r: 3.5 }));
    for (const p of Hs) if (p.hypo) dotsG.append(s('circle', { class: 'dot hypo', cx: r1(p.x), cy: r1(y(p.y)), r: 4.5 }));
    for (const b of B) dotsG.append(s('circle', { class: 'dot ahead', cx: r1(b.x), cy: r1(y(b.p50)), r: 4.5 }));
    for (const p of R) if (!p.first && !p.last) dotsG.append(s('rect', { class: 'dot rec', x: r1(p.x - 4.5), y: r1(y(p.y) - 4.5), width: 9, height: 9, rx: 2.5 }));
    svg.append(dotsG);

    // hover: the nearest point
    const guide = s('line', { class: 'guide', y1: m.t, y2: m.t + ih, visibility: 'hidden' });
    const ring = s('circle', { class: 'ring', r: 7, visibility: 'hidden' });
    const hit = s('rect', { class: 'hit', x: 0, y: 0, width: W, height: H, fill: 'transparent' });
    svg.append(guide, ring, hit);
    const pick = (evt) => {
      const box = svg.getBoundingClientRect();
      const px = ((evt.clientX - box.left) / box.width) * W;
      let best = null;
      for (const p of all) {
        if (p.last) continue;
        if (!best || Math.abs(p.x - px) < Math.abs(best.x - px) || (Math.abs(p.x - px) === Math.abs(best.x - px) && p.s !== 'a')) best = p;
      }
      return best;
    };
    hit.addEventListener('pointermove', (evt) => {
      const p = pick(evt);
      if (!p) return;
      for (const el of [guide]) { el.setAttribute('x1', r1(p.x)); el.setAttribute('x2', r1(p.x)); el.setAttribute('visibility', 'visible'); }
      ring.setAttribute('cx', r1(p.x));
      ring.setAttribute('cy', r1(y(p.y)));
      ring.setAttribute('class', `ring ${p.s}`);
      ring.setAttribute('visibility', 'visible');
      if (onHover) onHover(evt, p);
    });
    hit.addEventListener('pointerleave', () => {
      guide.setAttribute('visibility', 'hidden');
      ring.setAttribute('visibility', 'hidden');
      if (onLeave) onLeave();
    });
    hit.addEventListener('click', (evt) => {
      const p = pick(evt);
      if (p && onPick) onPick(p);
    });
    return svg;
  }

  // ---------- small chart: every class on one timeline ----------
  // series: [{ ci, name, points: [{ ts, running, name, ... }] }]
  function multiLine({ series, cutoffs, width, height = 170, animate, focus = null, onHover, onLeave, onPick }) {
    const W = Math.max(280, Math.floor(width));
    const H = height;
    const m = { l: 34, r: 12, t: 10, b: 26 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const svg = s('svg', { class: 'chart mchart' + (animate ? ' animate' : ''), width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Every class grade over time' });
    const all = series.flatMap((sr) => sr.points.map((p) => ({ ...p, y: p.running, sr })));
    if (!all.length) return svg;

    let tmin = Math.min(...all.map((p) => p.ts));
    let tmax = Math.max(...all.map((p) => p.ts));
    if (tmax - tmin < 2 * DAY) { tmin -= DAY; tmax += DAY; }
    const x = (t) => m.l + ((t - tmin) / (tmax - tmin)) * iw;
    let lo = Math.min(...all.map((p) => p.y));
    let hi = Math.max(...all.map((p) => p.y));
    const pad = Math.max(1.5, (hi - lo) * 0.12);
    lo = Math.floor(lo - pad);
    hi = Math.ceil(hi + pad);
    if (hi - lo < 8) { const mid = (hi + lo) / 2; lo = Math.floor(mid - 4); hi = Math.ceil(mid + 4); }
    const y = (v) => m.t + (1 - (v - lo) / (hi - lo)) * ih;

    const step = niceStep(hi - lo, 3);
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      svg.append(
        s('line', { class: 'grid', x1: m.l, x2: m.l + iw, y1: r1(y(v)), y2: r1(y(v)) }),
        s('text', { class: 'tick', x: m.l - 10, y: r1(y(v)) + 4, 'text-anchor': 'end' }, v));
    }
    for (const L of ['A', 'B', 'C', 'D']) {
      const c = cutoffs[L];
      if (c > lo && c < hi) svg.append(s('line', { class: `cut ${letterClass(L)}`, x1: m.l, x2: m.l + iw, y1: r1(y(c)), y2: r1(y(c)) }));
    }
    const n = Math.max(2, Math.min(6, Math.floor(iw / 110)));
    for (let i = 0; i < n; i++) {
      const d = new Date(tmin + ((tmax - tmin) * i) / (n - 1));
      svg.append(s('text', { class: 'tick', x: r1(m.l + (i / (n - 1)) * iw), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle' }, `${d.getMonth() + 1}/${d.getDate()}`));
    }

    for (const sr of series) {
      const k = `k${sr.ci % 8}`;
      const dim = focus !== null && focus !== sr.ci;
      const pts = sr.points.map((p) => [x(p.ts), y(p.running)]);
      if (pts.length > 1) svg.append(s('path', { class: `ml-line ${k}` + (dim ? ' dim' : '') + (focus === sr.ci ? ' focus' : ''), d: pathOf(pts), pathLength: 1 }));
      const last = pts[pts.length - 1];
      svg.append(s('circle', { class: `ml-end ${k}` + (dim ? ' dim' : ''), cx: r1(last[0]), cy: r1(last[1]), r: 3.5 }));
    }

    const ring = s('circle', { class: 'ring', r: 6, visibility: 'hidden' });
    const hit = s('rect', { class: 'hit', x: 0, y: 0, width: W, height: H, fill: 'transparent' });
    svg.append(ring, hit);
    const pick = (evt) => {
      const box = svg.getBoundingClientRect();
      const px = ((evt.clientX - box.left) / box.width) * W;
      const py = ((evt.clientY - box.top) / box.height) * H;
      let best = null;
      let bestD = Infinity;
      for (const p of all) {
        if (focus !== null && p.sr.ci !== focus) continue;
        const d = (x(p.ts) - px) ** 2 + ((y(p.y) - py) * 0.6) ** 2;
        if (d < bestD) { bestD = d; best = p; }
      }
      return best;
    };
    hit.addEventListener('pointermove', (evt) => {
      const p = pick(evt);
      if (!p) return;
      ring.setAttribute('cx', r1(x(p.ts)));
      ring.setAttribute('cy', r1(y(p.y)));
      ring.setAttribute('class', `ring k${p.sr.ci % 8}`);
      ring.setAttribute('visibility', 'visible');
      if (onHover) onHover(evt, p);
    });
    hit.addEventListener('pointerleave', () => {
      ring.setAttribute('visibility', 'hidden');
      if (onLeave) onLeave();
    });
    hit.addEventListener('click', (evt) => {
      const p = pick(evt);
      if (p && onPick) onPick(p.sr.ci);
    });
    return svg;
  }

  // ---------- donut: where the grade comes from ----------
  // Slice size is how much of the grade a category is; the solid part is what you earned.
  function arc(cx, cy, r0, r1_, a0, a1) {
    const p = (r, a) => `${r1(cx + r * Math.sin(a))} ${r1(cy - r * Math.cos(a))}`;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    return `M${p(r1_, a0)} A${r1_} ${r1_} 0 ${big} 1 ${p(r1_, a1)} L${p(r0, a1)} A${r0} ${r0} 0 ${big} 0 ${p(r0, a0)} Z`;
  }
  function donut({ slices, size = 188, selected, onSelect, center }) {
    const c = size / 2;
    const R = size / 2 - 2;
    const r = R - Math.max(9, Math.round(size * 0.14)); // ring thickness scales with the chart
    const svg = s('svg', { class: 'donut', width: size, height: size, viewBox: `0 0 ${size} ${size}` });
    const total = slices.reduce((t, x) => t + x.share, 0) || 1;
    const gap = slices.length > 1 ? 0.035 : 0;
    let a = 0;
    slices.forEach((sl) => {
      const span = (sl.share / total) * Math.PI * 2;
      const a0 = a + gap / 2;
      const end = Math.max(a0 + 0.001, Math.min(a + span - gap / 2, a0 + Math.PI * 2 - 0.001));
      a += span;
      if (sl.share <= 0) return;
      const g = s('g', {
        class: `slice k${sl.color}` + (selected && selected !== sl.name ? ' dim' : '') + (selected === sl.name ? ' sel' : ''),
        role: 'button', tabindex: 0,
        'aria-label': `${sl.name}: ${((100 * sl.share) / total).toFixed(0)}% of the grade` + (sl.pct === null ? ', nothing graded yet' : `, you have ${sl.pct.toFixed(1)}%`),
        'aria-pressed': selected === sl.name ? 'true' : 'false',
        onclick: () => onSelect && onSelect(sl.name),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (onSelect) onSelect(sl.name); } },
      });
      if (sl.pct === null) {
        g.append(s('path', { class: 'slice-empty', d: arc(c, c, r, R, a0, end) }));
      } else {
        const frac = Math.max(0, Math.min(1, sl.pct / 100));
        g.append(s('path', { class: 'slice-lost', d: arc(c, c, r, R, a0, end) }));
        if (frac > 0.002) g.append(s('path', { class: 'slice-got', d: arc(c, c, r, R, a0, a0 + (end - a0) * frac) }));
      }
      svg.append(g);
    });
    if (center) {
      svg.append(
        s('text', { class: 'donut-big', x: c, y: c + 5, 'text-anchor': 'middle' }, center.big),
        s('text', { class: 'donut-small', x: c, y: c + 26, 'text-anchor': 'middle' }, center.small));
    }
    return svg;
  }

  Object.assign(GV, { h, s, sparkline, lineChart, multiLine, donut, letterClass });
})(window);
