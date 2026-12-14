/* Liquid glass, with real refraction.
 *
 * In the Glass style every surface (the bars, the sidebar, each panel) is one material. It bends what
 * is behind it the way a slab of glass does: straight through the middle, pulled inward
 * around the rim. That bending is a displacement map, drawn here for each surface's exact size and
 * corner radius, fed to an SVG filter, and applied to the backdrop.
 *
 * Only Chromium browsers can run an SVG filter on a backdrop. Everywhere else, and whenever the Glass
 * style is off, the stylesheet's plain frosted blur is used and this file does nothing.
 */
(function (root) {
  'use strict';
  const doc = document;
  const html = doc.documentElement;
  const NS = 'http://www.w3.org/2000/svg';
  const brands = (navigator.userAgentData && navigator.userAgentData.brands) || [];
  const chromium = brands.some((b) => /Chromium/i.test(b.brand)) || (/Chrome\/\d+/.test(navigator.userAgent) && !/Edg\/|OPR\//.test(navigator.userAgent));
  const calmer = matchMedia('(prefers-reduced-transparency: reduce)');
  const lenses = new Map(); // element -> { key, filter, id }
  let defs = null;
  let seq = 0;
  let queued = false;
  let observer = null;

  const active = () => chromium && html.dataset.look === 'glass' && !calmer.matches;

  // The map: for every pixel, how far and which way to look for its color. Red is sideways, green is
  // up-down, mid-gray is "right here". Inside the rim (the bezel), pixels look toward the middle, more
  // strongly the closer they are to the edge, along a rounded profile like the lip of a lens.
  const made = new Map(); // lens maps by shape, so equal panels share one and a redraw costs nothing
  function mapFor(w, h, radius, bezel) {
    const key = `${w}x${h}r${Math.round(radius)}b${bezel}`;
    if (made.has(key)) return made.get(key);
    if (made.size > 60) made.delete(made.keys().next().value);
    // A big panel's map is drawn smaller and stretched by the filter: the bend is smooth, so nothing is lost.
    const area = w * h;
    const url = drawMap(w, h, radius, bezel, area > 2400000 ? 0.25 : area > 500000 ? 0.5 : 1);
    made.set(key, url);
    return url;
  }
  function drawMap(w, h, radius, bezel, q) {
    const canvas = doc.createElement('canvas');
    const cw = Math.max(1, Math.round(w * q));
    const ch = Math.max(1, Math.round(h * q));
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    const img = ctx.createImageData(cw, ch);
    const d = img.data;
    const hw = w / 2;
    const hh = h / 2;
    const r = Math.min(radius, hw, hh);
    const b = Math.max(1, Math.min(bezel, hw, hh));
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const px = ((x + 0.5) / cw) * w - hw;
        const py = ((y + 0.5) / ch) * h - hh;
        const qx = Math.abs(px) - (hw - r);
        const qy = Math.abs(py) - (hh - r);
        let inside; // distance in from the edge
        let nx = 0; // outward direction
        let ny = 0;
        if (qx > 0 && qy > 0) {
          const len = Math.hypot(qx, qy) || 1;
          inside = r - len;
          nx = (qx / len) * Math.sign(px);
          ny = (qy / len) * Math.sign(py);
        } else if (qx > qy) {
          inside = r - qx;
          nx = Math.sign(px);
        } else {
          inside = r - qy;
          ny = Math.sign(py);
        }
        const i = (y * cw + x) * 4;
        let ox = 0;
        let oy = 0;
        if (inside < b && inside >= 0) {
          const t = 1 - inside / b;               // 0 where the bezel starts, 1 at the very edge
          const bend = 1 - Math.sqrt(1 - t * t);  // a quarter-circle lip: gentle, then steep
          ox = -nx * bend;
          oy = -ny * bend;
        }
        d[i] = Math.round(128 + 127 * ox);
        d[i + 1] = Math.round(128 + 127 * oy);
        d[i + 2] = 128;
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function el(name, attrs) {
    const node = doc.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  }

  function ensureDefs() {
    if (defs && defs.isConnected) return defs;
    const svg = el('svg', { class: 'svg-defs', 'aria-hidden': 'true', focusable: 'false' });
    defs = el('defs', {});
    svg.append(defs);
    doc.body.append(svg);
    return defs;
  }

  function clear(node) {
    const lens = lenses.get(node);
    if (!lens) return;
    lens.filter.remove();
    node.style.removeProperty('backdrop-filter');
    node.style.removeProperty('-webkit-backdrop-filter');
    node.classList.remove('lens');
    lenses.delete(node);
  }

  function fit(node) {
    const box = node.getBoundingClientRect();
    const w = Math.round(box.width);
    const h = Math.round(box.height);
    if (w < 24 || h < 24 || w * h > 6000000) { clear(node); return; } // hidden, or too big to be worth it
    const style = getComputedStyle(node);
    const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, w / 2, h / 2);
    const bezel = Math.min(Number(node.dataset.glass) || 12, h / 2, w / 2);
    const key = `${w}x${h}r${Math.round(radius)}b${bezel}`;
    let lens = lenses.get(node);
    if (lens && lens.key === key) return;
    const reach = Math.round(bezel * 1.9); // how far, in pixels, the rim looks inward
    const id = lens ? lens.id : `lens-${++seq}`;
    const filter = el('filter', { id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
    const image = el('feImage', { x: 0, y: 0, width: w, height: h, result: 'map', preserveAspectRatio: 'none' });
    image.setAttribute('href', mapFor(w, h, radius, bezel));
    filter.append(
      image,
      el('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: reach * 2, xChannelSelector: 'R', yChannelSelector: 'G', result: 'bent' }),
      el('feGaussianBlur', { in: 'bent', stdDeviation: Number(node.dataset.glassBlur) || 4, result: 'soft' }),
      el('feColorMatrix', { in: 'soft', type: 'saturate', values: 1.5 }));
    if (lens) lens.filter.replaceWith(filter); else ensureDefs().append(filter);
    lenses.set(node, { key, filter, id });
    node.style.setProperty('backdrop-filter', `url(#${id})`);
    node.style.setProperty('-webkit-backdrop-filter', `url(#${id})`);
    node.classList.add('lens');
  }

  function sync() {
    queued = false;
    const on = active();
    html.classList.toggle('lensing', on);
    // The floating bars, then every panel that is showing (up to a sensible total).
    const nodes = on ? [...doc.querySelectorAll('[data-glass]')] : [];
    if (on) {
      let area = 0;
      for (const node of doc.querySelectorAll('#view .card, #view .kpis, #signin .land-form, #signin .wi, #signin .sp-win, #signin .bx, #signin .pv-map')) {
        const box = node.getBoundingClientRect();
        if (box.width < 24 || box.height < 24) continue; // not on this page
        area += box.width * box.height;
        if (area > 9000000 || nodes.length > 22) break;
        nodes.push(node);
      }
    }
    for (const node of [...lenses.keys()]) if (!on || !node.isConnected || !nodes.includes(node)) clear(node);
    if (!on) return;
    if (!observer && 'ResizeObserver' in root) observer = new ResizeObserver(schedule);
    for (const node of nodes) {
      fit(node);
      if (observer) observer.observe(node);
    }
  }
  function schedule() {
    if (queued) return;
    queued = true;
    setTimeout(sync, 60); // a timer, not a frame: it must also run while the page is not being drawn
  }

  new MutationObserver(schedule).observe(html, { attributes: true, attributeFilter: ['data-look', 'data-wall'] });
  calmer.addEventListener('change', schedule);
  addEventListener('resize', schedule);
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', schedule); else schedule();

  root.GVGlass = { sync: schedule, supported: chromium };
})(window);
