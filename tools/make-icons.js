'use strict';
/*
 * The Gradeline mark: a "G" drawn as an open ring, with a grade line rising out through the
 * opening. Grade + line. Drawn as glass: a gradient tile with a soft highlight, a bright rim,
 * and the mark in white with a faint shadow under it.
 *
 * This file is the single source for it. It writes public/icon.svg (the favicon) and the PNGs
 * phones and older browsers want. No libraries: the shapes are simple enough to rasterize here.
 *
 *   node tools/make-icons.js
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT = path.join(__dirname, '..', 'public');

// Geometry on a 64-unit grid.
const RADIUS = 16; // tile corner
const RING = { cx: 30, cy: 33, r: 15, from: -12, to: 282 }; // degrees, clockwise on screen; the gap is top right
const LINE = [[22.5, 37], [29, 30.5], [34, 34.5], [48, 18.5]];
const STROKE = 6;
const SHADE_DY = 1.4;
// Colors.
const TOP = [255, 138, 107];
const MID = [255, 74, 54];
const BOTTOM = [224, 48, 29];
const SHADE = [120, 18, 6];

const pt = (deg) => [RING.cx + RING.r * Math.cos((deg * Math.PI) / 180), RING.cy + RING.r * Math.sin((deg * Math.PI) / 180)];
const f = (n) => String(+n.toFixed(2));
function markPaths() {
  const [x0, y0] = pt(RING.from);
  const [x1, y1] = pt(RING.to);
  const sweep = (RING.to - RING.from + 360) % 360;
  return `<path d="M${f(x0)} ${f(y0)}A${RING.r} ${RING.r} 0 ${sweep > 180 ? 1 : 0} 1 ${f(x1)} ${f(y1)}"/>` +
    `<path d="M${LINE.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}"/>`;
}
const strokeAttrs = `fill="none" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"`;
const DEFS = '<linearGradient id="gl-tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff8a6b"/><stop offset=".55" stop-color="#ff4a36"/><stop offset="1" stop-color="#e0301d"/></linearGradient>' +
  '<radialGradient id="gl-sheen" cx=".3" cy=".12" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".45" stop-color="#fff" stop-opacity=".1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>' +
  '<linearGradient id="gl-rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".75"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".3"/></linearGradient>';
// The tile and mark without <defs>, for the page (which defines the gradients once).
const MARK_BODY = `<rect width="64" height="64" rx="${RADIUS}" fill="url(#gl-tile)"/><rect width="64" height="64" rx="${RADIUS}" fill="url(#gl-sheen)"/>` +
  `<rect x=".75" y=".75" width="62.5" height="62.5" rx="${RADIUS - 0.75}" fill="none" stroke="url(#gl-rim)" stroke-width="1.5"/>` +
  `<g class="mark-shade" stroke="rgba(120,18,6,.28)" ${strokeAttrs} transform="translate(0 ${SHADE_DY})">${markPaths()}</g>` +
  `<g class="mark-g" stroke="#fff" ${strokeAttrs}>${markPaths()}</g>`;

// ---------- rasterizing ----------
function nearLine(x, y, pts, half) {
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    if ((x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= half * half) return true;
  }
  return false;
}
function nearRing(x, y, ring, half) {
  const ang = (Math.atan2(y - ring.cy, x - ring.cx) * 180) / Math.PI;
  const span = (ring.to - ring.from + 360) % 360;
  if ((ang - ring.from + 720) % 360 <= span) return Math.abs(Math.hypot(x - ring.cx, y - ring.cy) - ring.r) <= half;
  const [ax, ay] = pt(ring.from);
  const [bx, by] = pt(ring.to);
  return Math.hypot(x - ax, y - ay) <= half || Math.hypot(x - bx, y - by) <= half; // round caps
}
// Signed distance to the rounded tile's edge: negative inside.
function tileDist(x, y) {
  const qx = Math.abs(x - 32) - (32 - RADIUS);
  const qy = Math.abs(y - 32) - (32 - RADIUS);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - RADIUS;
}
const onMark = (x, y, scale = 1) => {
  const sx = (x - 32) / scale + 32;
  const sy = (y - 32) / scale + 32;
  return nearLine(sx, sy, LINE, STROKE / 2) || nearRing(sx, sy, RING, STROKE / 2);
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function glass(x, y, { rim = true, scale = 1 } = {}) {
  const t = y / 64;
  let c = t < 0.55 ? mix(TOP, MID, t / 0.55) : mix(MID, BOTTOM, (t - 0.55) / 0.45);
  // sheen: a soft white glow from the top left
  const d = Math.hypot(x / 64 - 0.3, y / 64 - 0.12) / 0.75;
  const sheen = d < 0.45 ? 0.55 - (0.45 * d) / 0.45 : d < 1 ? 0.1 * (1 - (d - 0.45) / 0.55) : 0;
  c = mix(c, [255, 255, 255], sheen);
  if (rim) {
    const e = tileDist(x, y);
    if (e > -1.5) {
      const a = t < 0.5 ? 0.75 * (1 - t / 0.5) : 0.3 * ((t - 0.5) / 0.5);
      c = mix(c, [255, 255, 255], a);
    }
  }
  if (onMark(x, y - SHADE_DY, scale)) c = mix(c, SHADE, 0.28);
  if (onMark(x, y, scale)) c = [255, 255, 255];
  return c;
}

function render(size, shade) {
  const px = Buffer.alloc(size * size * 4);
  const S = 4;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const c = shade(((i + (sx + 0.5) / S) * 64) / size, ((j + (sy + 0.5) / S) * 64) / size);
          if (!c) continue;
          r += c[0]; g += c[1]; b += c[2]; a += 1;
        }
      }
      const o = (j * size + i) * 4;
      if (a > 0) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a); }
      px[o + 3] = Math.round((a / (S * S)) * 255);
    }
  }
  return px;
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// Rounded glass tile (browser tab, home screen on Android).
const tile = (x, y) => (tileDist(x, y) <= 0 ? glass(x, y) : null);
// Full-bleed square: the phone cuts its own shape, so keep the mark inside the safe circle.
const square = (x, y) => glass(x, y, { rim: false, scale: 0.8 });
// Notification badge: one color, read from the alpha only.
const badge = (x, y) => (onMark(x, y, 1.25) ? [255, 255, 255] : null);

const files = [
  ['favicon-32.png', 32, tile],
  ['icon-192.png', 192, tile],
  ['icon-512.png', 512, tile],
  ['icon-maskable-512.png', 512, square],
  ['apple-touch-icon.png', 180, square],
  ['badge-96.png', 96, badge],
];
for (const [name, size, shade] of files) {
  fs.writeFileSync(path.join(OUT, name), png(size, render(size, shade)));
  console.log(`${name}  ${size}x${size}`);
}
fs.writeFileSync(path.join(OUT, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs>${DEFS}</defs>${MARK_BODY}</svg>\n`);
console.log('icon.svg');
// For index.html: the gradients once, and the mark that uses them.
fs.writeFileSync(path.join(__dirname, 'mark.json'), JSON.stringify({ defs: DEFS, body: MARK_BODY }));
console.log('tools/mark.json (the markup index.html uses)');
