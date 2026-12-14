/* The silly drawer. None of this loads until someone finds it (search for "games", "wobbly" or "chaos").
 *
 *  - Arcade: three small games of proudly questionable quality.
 *  - Wobbly mode: the whole page sways as if it has had a few.
 *  - Chaos mode: wobbly, plus loud colors that keep changing.
 *
 * Chaos mode is built to be obnoxious, not dangerous. Colors change about twice a second, which is
 * under the three-flashes-a-second line that accessibility guidance draws for seizure risk. It still
 * asks before starting, never starts by itself, is never remembered, will not run when the device asks
 * for reduced motion, and stops the moment Esc is pressed.
 */
(function (root) {
  'use strict';
  const GV = root.GV;
  const { h } = GV;
  const html = document.documentElement;
  const kids = (el, ...k) => { el['replace' + 'Children'](...k.flat(3).filter((x) => x !== null && x !== undefined && x !== false)); return el; };
  const rand = (a, b) => a + Math.random() * (b - a);
  const W = 320;
  const H = 320;

  // ---------- high scores (this browser only) ----------
  const KEY = 'gradeline.arcade';
  const best = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; } })();
  const saveBest = (id, score) => { if (score > (best[id] || 0)) { best[id] = score; try { localStorage.setItem(KEY, JSON.stringify(best)); } catch { /* fine */ } } };

  const text = (ctx, str, x, y, size, color, align = 'center') => { ctx.font = `700 ${size}px Arial, sans-serif`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(str, x, y); };

  // ---------- the games: each returns { score, over, step(dt, input), draw(ctx) } ----------
  const GAMES = [
    {
      id: 'snake', name: 'Grade Snake', tag: 'Eat the A\'s. Avoid yourself.', hint: 'Arrow keys or WASD. On a phone, swipe or use the pad.',
      create() {
        const N = 16;
        const C = W / N;
        const g = { score: 0, over: false, snake: [[8, 8], [7, 8], [6, 8]], dir: [1, 0], turn: null, food: [12, 8], acc: 0 };
        const place = () => { do { g.food = [Math.floor(rand(0, N)), Math.floor(rand(0, N))]; } while (g.snake.some(([x, y]) => x === g.food[0] && y === g.food[1])); };
        g.step = (dt, input) => {
          const want = input.dir;
          if (want && !(want[0] === -g.dir[0] && want[1] === -g.dir[1])) g.turn = want;
          g.acc += dt;
          const every = Math.max(70, 150 - g.score * 2);
          while (g.acc >= every && !g.over) {
            g.acc -= every;
            if (g.turn) { g.dir = g.turn; g.turn = null; }
            const head = [g.snake[0][0] + g.dir[0], g.snake[0][1] + g.dir[1]];
            if (head[0] < 0 || head[1] < 0 || head[0] >= N || head[1] >= N || g.snake.some(([x, y]) => x === head[0] && y === head[1])) { g.over = true; return; }
            g.snake.unshift(head);
            if (head[0] === g.food[0] && head[1] === g.food[1]) { g.score += 1; place(); } else g.snake.pop();
          }
        };
        g.draw = (ctx) => {
          ctx.fillStyle = '#0d1016'; ctx.fillRect(0, 0, W, H);
          ctx.fillStyle = '#161b25';
          for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if ((i + j) % 2) ctx.fillRect(i * C, j * C, C, C);
          text(ctx, 'A', g.food[0] * C + C / 2, g.food[1] * C + C / 2 + 1, 17, '#3ec47e');
          g.snake.forEach(([x, y], i) => { ctx.fillStyle = i ? '#4bb8f2' : '#bfe6ff'; ctx.fillRect(x * C + 2, y * C + 2, C - 4, C - 4); });
        };
        return g;
      },
    },
    {
      id: 'catch', name: 'Backpack', tag: 'Catch good grades. Dodge the F\'s.', hint: 'Left and right arrows, or drag. Three F\'s and it\'s over.',
      create() {
        const KINDS = [['A', 10, '#3ec47e', 5], ['B', 5, '#619ff7', 3], ['C', 2, '#e2b33e', 2], ['F', 0, '#ef5d5d', 3]];
        const bag = KINDS.flatMap((k) => Array(k[3]).fill(k));
        const g = { score: 0, over: false, lives: 3, x: W / 2, items: [], next: 400, t: 0 };
        g.step = (dt, input) => {
          g.t += dt;
          if (input.pointerX !== null) g.x = input.pointerX;
          g.x = Math.max(28, Math.min(W - 28, g.x + ((input.right ? 1 : 0) - (input.left ? 1 : 0)) * dt * 0.32));
          g.next -= dt;
          if (g.next <= 0) {
            const k = bag[Math.floor(rand(0, bag.length))];
            g.items.push({ x: rand(16, W - 16), y: -12, vy: rand(0.09, 0.14) + g.t / 400000, k });
            g.next = Math.max(260, 760 - g.t / 90);
          }
          for (const it of g.items) {
            it.y += it.vy * dt;
            if (!it.done && it.y > H - 40 && it.y < H - 14 && Math.abs(it.x - g.x) < 34) {
              it.done = true;
              if (it.k[0] === 'F') { g.lives -= 1; if (g.lives <= 0) g.over = true; } else g.score += it.k[1];
            }
          }
          g.items = g.items.filter((it) => !it.done && it.y < H + 20);
        };
        g.draw = (ctx) => {
          ctx.fillStyle = '#10121a'; ctx.fillRect(0, 0, W, H);
          for (const it of g.items) text(ctx, it.k[0], it.x, it.y, 22, it.k[2]);
          ctx.fillStyle = '#ff4a36'; ctx.fillRect(g.x - 28, H - 34, 56, 22);
          ctx.fillStyle = '#c0301f'; ctx.fillRect(g.x - 12, H - 40, 24, 8);
          text(ctx, '♥'.repeat(Math.max(0, g.lives)), 8, 14, 14, '#ef5d5d', 'left');
        };
        return g;
      },
    },
    {
      id: 'hoops', name: 'Free Throw', tag: 'Hold to charge. Let go to shoot.', hint: 'Hold Space (or press and hold the game), then let go. Three misses and it\'s over.',
      create() {
        const g = { score: 0, over: false, misses: 0, power: 0, charging: false, up: true, ball: null, hoop: null, flash: 0 };
        const newHoop = () => { g.hoop = { x: rand(190, 270), y: rand(110, 200) }; };
        newHoop();
        g.step = (dt, input) => {
          g.flash = Math.max(0, g.flash - dt);
          if (!g.ball) {
            if (input.action) {
              g.charging = true;
              g.power += (g.up ? 1 : -1) * dt / 700;
              if (g.power >= 1) { g.power = 1; g.up = false; } else if (g.power <= 0) { g.power = 0; g.up = true; }
            } else if (g.charging) {
              g.charging = false;
              g.ball = { x: 40, y: 250, vx: 0.11 + g.power * 0.22, vy: -(0.28 + g.power * 0.3), scored: false };
              g.power = 0; g.up = true;
            }
            return;
          }
          const b = g.ball;
          const y0 = b.y;
          b.vy += 0.00085 * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          if (!b.scored && b.vy > 0 && y0 <= g.hoop.y && b.y > g.hoop.y && Math.abs(b.x - g.hoop.x) < 20) { b.scored = true; g.score += 1; g.flash = 350; }
          if (b.y > H + 20 || b.x > W + 20) {
            if (!b.scored) { g.misses += 1; if (g.misses >= 3) g.over = true; } else newHoop();
            g.ball = null;
          }
        };
        g.draw = (ctx) => {
          ctx.fillStyle = g.flash ? '#14301f' : '#11131b'; ctx.fillRect(0, 0, W, H);
          ctx.fillStyle = '#1c2030'; ctx.fillRect(0, 262, W, 58);
          const { x, y } = g.hoop;
          ctx.fillStyle = '#d8dbe3'; ctx.fillRect(x + 22, y - 44, 5, 56);
          ctx.strokeStyle = '#ff4a36'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x - 22, y); ctx.lineTo(x + 22, y); ctx.stroke();
          ctx.strokeStyle = '#8f95a3'; ctx.lineWidth = 1; ctx.beginPath();
          for (let i = -18; i <= 18; i += 9) { ctx.moveTo(x + i, y + 2); ctx.lineTo(x + i * 0.6, y + 24); }
          ctx.stroke();
          const b = g.ball || { x: 40, y: 250 };
          ctx.fillStyle = '#ee8b42'; ctx.beginPath(); ctx.arc(b.x, b.y, 9, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#23283a'; ctx.fillRect(14, 290, 120, 10);
          ctx.fillStyle = '#4bb8f2'; ctx.fillRect(14, 290, 120 * g.power, 10);
          text(ctx, '✕'.repeat(g.misses), 8, 14, 13, '#ef5d5d', 'left');
        };
        return g;
      },
    },
  ];

  // ---------- the arcade page ----------
  function arcade(app) {
    let game = GAMES[0];
    let state = null;
    let raf = 0;
    let timer = 0;
    let last = 0;
    const input = { dir: null, left: false, right: false, action: false, pointerX: null };
    const canvas = h('canvas', { class: 'ar-canvas', width: String(W), height: String(H), 'aria-label': 'Game screen', tabindex: '0' });
    const ctx = canvas.getContext('2d');
    const scoreEl = h('b', null, '0');
    const bestEl = h('b', null, '0');
    const hintEl = h('p', { class: 'ar-hint' });
    const picks = h('div', { class: 'ar-picks' });

    const start = () => { state = game.create(); input.dir = null; input.pointerX = null; };
    const drawPicks = () => kids(picks, GAMES.map((g) => h('button', { type: 'button', class: 'ar-pick', 'aria-pressed': String(g === game), onclick: () => { game = g; start(); paint(); canvas.focus({ preventScroll: true }); } },
      h('b', null, g.name), h('small', null, g.tag), h('span', null, `Best ${best[g.id] || 0}`))));
    const paint = () => { drawPicks(); hintEl.textContent = game.hint; bestEl.textContent = String(best[game.id] || 0); };
    const frame = (t) => {
      const dt = Math.min(48, t - (last || t));
      last = t;
      if (!state.over) state.step(dt, input);
      state.draw(ctx);
      if (state.over) {
        if (!state.saved) { state.saved = true; saveBest(game.id, state.score); paint(); }
        ctx.fillStyle = 'rgba(8, 9, 12, .78)'; ctx.fillRect(0, 0, W, H);
        text(ctx, 'GAME OVER', W / 2, H / 2 - 24, 30, '#fff');
        text(ctx, `Score ${state.score}`, W / 2, H / 2 + 10, 16, '#a3a6ad');
        text(ctx, 'Space or tap to go again', W / 2, H / 2 + 38, 13, '#6d7078');
      }
      scoreEl.textContent = String(state.score);
    };
    // Frames when the page is being drawn, and a slow timer underneath so it never freezes outright.
    const loop = (t) => { frame(t); raf = requestAnimationFrame(loop); };
    const again = () => { if (state.over) start(); };

    const DIRS = { ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1], ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0] };
    const onKey = (ev) => {
      if (/^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '')) return;
      const key = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
      const down = ev.type === 'keydown';
      if (DIRS[key]) { if (down) input.dir = DIRS[key]; if (key === 'ArrowLeft' || key === 'a') input.left = down; if (key === 'ArrowRight' || key === 'd') input.right = down; ev.preventDefault(); }
      if (key === ' ') { if (down && state.over) again(); input.action = down; ev.preventDefault(); }
    };
    let swipe = null;
    const where = (ev) => ((ev.clientX - canvas.getBoundingClientRect().left) / canvas.getBoundingClientRect().width) * W;
    canvas.addEventListener('pointerdown', (ev) => { canvas.setPointerCapture(ev.pointerId); swipe = [ev.clientX, ev.clientY]; input.action = true; input.pointerX = where(ev); if (state.over) again(); });
    canvas.addEventListener('pointermove', (ev) => {
      if (!swipe) return;
      input.pointerX = where(ev);
      const dx = ev.clientX - swipe[0];
      const dy = ev.clientY - swipe[1];
      if (Math.max(Math.abs(dx), Math.abs(dy)) > 22) { input.dir = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)]; swipe = [ev.clientX, ev.clientY]; }
    });
    const lift = () => { swipe = null; input.action = false; input.pointerX = null; };
    canvas.addEventListener('pointerup', lift);
    canvas.addEventListener('pointercancel', lift);
    const pad = (label, dir, cls) => h('button', { type: 'button', class: `ar-key ${cls}`, 'aria-label': label,
      onpointerdown: (ev) => { ev.preventDefault(); input.dir = dir; input.left = dir[0] < 0; input.right = dir[0] > 0; },
      onpointerup: () => { input.left = false; input.right = false; }, onpointerleave: () => { input.left = false; input.right = false; } }, label);

    start();
    paint();
    const el = h('div', { class: 'arcade' },
      h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Arcade'), h('p', { class: 'sub' }, 'Three games of questionable quality. Your grades are safe from all of them.'))),
      picks,
      h('div', { class: 'ar-stage card' },
        h('div', { class: 'ar-hud' }, h('span', null, 'Score ', scoreEl), h('span', null, 'Best ', bestEl)),
        canvas,
        h('div', { class: 'ar-pad', 'aria-label': 'Touch controls' }, pad('▲', [0, -1], 'up'), pad('◀', [-1, 0], 'left'), pad('▼', [0, 1], 'down'), pad('▶', [1, 0], 'right')),
        hintEl),
      h('p', { class: 'ar-back' }, h('a', { href: '#/' }, '← Back to your grades')));
    return {
      name: 'arcade',
      el,
      mounted() {
        addEventListener('keydown', onKey);
        addEventListener('keyup', onKey);
        raf = requestAnimationFrame(loop);
        timer = setInterval(() => { if (performance.now() - last > 400) frame(performance.now()); }, 250);
      },
      dispose() {
        cancelAnimationFrame(raf);
        clearInterval(timer);
        removeEventListener('keydown', onKey);
        removeEventListener('keyup', onKey);
      },
    };
  }

  // ---------- wobbly and chaos ----------
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let mode = null;
  let ticker = 0;
  let stopBtn = null;
  const recolor = () => {
    const hue = Math.floor(rand(0, 360));
    html.style.setProperty('--fx-h', String(hue));
    html.style.setProperty('--fx-h2', String((hue + 110 + Math.floor(rand(0, 140))) % 360));
  };
  const onEsc = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); stop(); } };
  function stop() {
    clearInterval(ticker);
    html.classList.remove('fun-wobble', 'fun-chaos');
    html.style.removeProperty('--fx-h');
    html.style.removeProperty('--fx-h2');
    if (stopBtn) stopBtn.remove();
    stopBtn = null;
    removeEventListener('keydown', onEsc, true);
    mode = null;
  }
  // Returns 'reduced' when the device asks for less motion (and does nothing), otherwise the mode started.
  function start(which) {
    stop();
    if (calm.matches || html.dataset.motion === 'off') return 'reduced';
    mode = which === 'chaos' ? 'chaos' : 'wobble';
    html.classList.add('fun-wobble');
    if (mode === 'chaos') {
      html.classList.add('fun-chaos');
      recolor();
      ticker = setInterval(recolor, 450); // about two changes a second: loud, but under the flash-rate line
    }
    stopBtn = h('button', { type: 'button', class: 'fx-stop', onclick: stop }, mode === 'chaos' ? 'Make it stop (Esc)' : 'Sober up (Esc)');
    document.body.append(stopBtn);
    addEventListener('keydown', onEsc, true);
    return mode;
  }
  // Chaos asks first, every time.
  function ask(onRefused) {
    if (calm.matches || html.dataset.motion === 'off') { if (onRefused) onRefused(); return; }
    const box = h('dialog', { class: 'fx-ask' },
      h('h2', null, 'Chaos mode'),
      h('p', null, 'The whole page wobbles and changes to loud colors about twice a second.'),
      h('p', null, h('b', null, 'Don\'t turn this on if you, or anyone who can see this screen, is sensitive to flashing lights or motion.'), ' Esc stops it at once, and it is never remembered.'),
      h('div', { class: 'row-end' },
        h('button', { type: 'button', class: 'btn ghost', onclick: () => box.close() }, 'Never mind'),
        h('button', { type: 'button', class: 'btn primary', onclick: () => { box.close(); start('chaos'); } }, 'Start')));
    box.addEventListener('close', () => box.remove());
    document.body.append(box);
    box.showModal();
  }
  calm.addEventListener('change', () => { if (calm.matches) stop(); });

  root.GVFun = { arcade, chaos: { start, stop, ask, get mode() { return mode; } } };
})(window);
