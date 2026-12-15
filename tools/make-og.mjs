// Draws public/og.png: the preview picture that Discord, iMessage, X and others show when the site's
// link is shared. Needs Chrome. Run again after changing the look:
//
//   node tools/make-og.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = (f) => pathToFileURL(path.join(root, 'public', f)).href;
const chrome = [process.env.CHROME,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
if (!chrome) { console.error('Chrome was not found. Set CHROME to its path.'); process.exit(1); }

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; }
html, body { width: 1200px; height: 630px; overflow: hidden; }
body { position: relative; color: #edeef0; font-family: "Segoe UI Variable Display", "Segoe UI", -apple-system, "SF Pro Display", system-ui, sans-serif;
  background:
    radial-gradient(620px 420px at 8% 0%, rgba(255, 74, 54, .34), transparent 70%),
    radial-gradient(560px 420px at 100% 0%, rgba(139, 92, 246, .28), transparent 70%),
    radial-gradient(600px 420px at 82% 100%, rgba(75, 184, 242, .2), transparent 72%),
    linear-gradient(rgba(255, 255, 255, .045) 1px, transparent 1px) 0 0 / 44px 44px,
    linear-gradient(90deg, rgba(255, 255, 255, .045) 1px, transparent 1px) 0 0 / 44px 44px,
    #0b0c0e; }
.copy { position: absolute; left: 72px; top: 70px; width: 560px; }
.brand { display: flex; align-items: center; gap: 16px; font-size: 32px; font-weight: 700; letter-spacing: -.01em; }
.brand img { width: 56px; height: 56px; filter: drop-shadow(0 8px 20px rgba(255, 74, 54, .45)); }
h1 { margin-top: 56px; font-size: 76px; line-height: 1; font-weight: 700; letter-spacing: -.045em; }
h1 span { background: linear-gradient(100deg, #ff4a36, #ffb199); -webkit-background-clip: text; background-clip: text; color: transparent; }
p { margin-top: 28px; font-size: 25px; line-height: 1.4; color: #a3a6ad; }
.chip { display: inline-block; margin-top: 30px; padding: 10px 18px; border-radius: 999px; font: 600 18px "Cascadia Mono", Consolas, monospace; color: #c9ccd3;
  background: rgba(255, 255, 255, .06); box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .1); }
.shot { position: absolute; left: 690px; top: 84px; width: 760px; padding: 9px; border-radius: 26px; background: rgba(24, 26, 31, .55);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .1), inset 0 1px 0 rgba(255, 255, 255, .18), 0 40px 90px -30px rgba(0, 0, 0, .9); transform: rotate(-4deg); transform-origin: 0 0; }
.shot img { display: block; width: 100%; border-radius: 18px; }
</style></head><body>
<div class="copy">
  <div class="brand"><img src="${pub('icon.svg')}" alt="">Gradeline</div>
  <h1>See your grade <span>before</span> it happens.</h1>
  <p>What-if scores, the exact score you need for an A, and every grade change, dated.</p>
  <div class="chip">For StudentVUE · Free · Private</div>
</div>
<div class="shot"><img src="${pub('media/overview.jpg')}" alt=""></div>
</body></html>`;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gradeline-og-'));
const page = path.join(dir, 'og.html');
fs.writeFileSync(page, html);
const out = path.join(root, 'public', 'og.png');
execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--allow-file-access-from-files',
  `--user-data-dir=${path.join(dir, 'profile')}`, '--window-size=1200,630', `--screenshot=${out}`, pathToFileURL(page).href], { stdio: 'ignore' });
fs.rmSync(dir, { recursive: true, force: true });
console.log(`Wrote ${path.relative(root, out)} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
