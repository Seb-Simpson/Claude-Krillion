// THE DRIFT — your dot's journey away from the crowd. Distance = running score (0–700).
//
// Two sizes share one renderer:
//   'band'  — slim full-width indicator under the top bar during a round (static, set()).
//   'scene' — the big "Drift moment" after each answer and the summary replay:
//             camera follows the dot, tier-coloured comet trail, speed streaks, milestone
//             pauses with a full-width banner, and a deepening sky.
// One canvas per track; the rAF loop only runs while something moves.
// Motion levels: Full = everything; Calm = travel + trail + banners (no parallax, zoom,
// streaks or anticipation); Off = jump with a fade.
import { rng, gauss, reducedMotion, calmMotion, esc } from './util.js';
import { cssVar } from './fx.js';

export const MAX_DRIFT = 700;
export const MILESTONES = [
  { v: 100, name: 'Past the Queue' },
  { v: 200, name: 'Off the Beaten Path' },
  { v: 300, name: 'The Fringe' },
  { v: 400, name: 'Uncharted' },
  { v: 500, name: 'The Far Side' },
  { v: 600, name: 'Beyond the Map' },
  { v: 700, name: 'Lone Star' },
];
export const UNIT = 'out';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const easeOut = (t) => 1 - (1 - t) ** 3;
const glide = (t) => 1 - (1 - t) ** 2.2; // launch fast, land without a long crawl
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function hexToRgb(c) {
  const m = String(c).trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return [128, 128, 128];
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = (a, alpha = 1) => `rgba(${a[0]},${a[1]},${a[2]},${alpha})`;

/* ---------------- page tint (warm paper → cool deep) ---------------- */
let tintEl = null;
export function setTint(score, { instant = false } = {}) {
  if (!tintEl) {
    tintEl = document.createElement('div');
    tintEl.className = 'drift-tint';
    tintEl.setAttribute('aria-hidden', 'true');
    document.body.prepend(tintEl);
  }
  const f = clamp01(score / MAX_DRIFT);
  tintEl.style.transition = instant || reducedMotion() ? 'opacity .3s ease' : 'opacity 1.6s cubic-bezier(.2,.7,.2,1)';
  tintEl.style.opacity = String(f);
}

/* ---------------- the track ---------------- */
export function createDrift({ size = 'band', onMilestone, seed = 'drift', hud = true } = {}) {
  const scene = size === 'scene';
  const el = document.createElement('div');
  el.className = `drift drift-${size}`;
  el.innerHTML = scene
    ? `<div class="drift-view">
         <canvas></canvas>
         ${hud ? `<div class="ds-hud" aria-hidden="true">
           <span class="ds-gain num"></span>
           <span class="ds-total"><span class="num drift-n">0</span><span class="drift-u">${UNIT}</span></span>
           <span class="ds-from num"></span>
         </div>` : ''}
         <p class="ds-caption" aria-hidden="true"></p>
         <div class="ds-banner" aria-hidden="true"><span class="ds-b-k">You’ve reached</span><span class="ds-b-name"></span><span class="ds-b-v num"></span></div>
       </div>
       <p class="visually-hidden drift-sr" role="status"></p>`
    : `<div class="drift-view"><canvas></canvas></div>
       <p class="drift-count"><span class="num drift-n">0</span><span class="drift-u">${UNIT}</span></p>
       <p class="visually-hidden drift-sr" role="status"></p>`;
  const view = el.querySelector('.drift-view');
  const canvas = el.querySelector('canvas');
  canvas.setAttribute('role', 'img');
  const g = canvas.getContext('2d');
  const nEl = el.querySelector('.drift-n');
  const sr = el.querySelector('.drift-sr');
  const gainEl = el.querySelector('.ds-gain');
  const fromEl = el.querySelector('.ds-from');
  const capEl = el.querySelector('.ds-caption');
  const banner = el.querySelector('.ds-banner');

  let W = 0, H = 0, dpr = 1;
  let d = 0;                  // displayed distance (points)
  let anim = null;            // current travel
  let raf = 0;
  let lastNow = performance.now();
  let dotColor = null;
  let zoom = 1;
  let dim = 0;                // miss beat: dot dims toward the crowd
  const trail = [];           // comet particles (world U, cross offset)
  const streaks = [];         // screen-space speed lines
  const rings = [];           // landing / milestone rings at world U
  const hist = [];            // recent dot U for the comet tail
  const crossed = new Set();
  let bannerTimer = 0;
  let colors = {};

  // ---- procedural scenery (seeded: stable between rounds) ----
  const R = rng(seed);
  const crowd = [];
  for (let i = 0; i < (scene ? 110 : 70); i++) {
    const core = i < (scene ? 70 : 44);
    crowd.push({
      du: core ? Math.abs(gauss(R)) * 8 - 5 : 6 + -Math.log(Math.max(R(), 1e-6)) * 34,
      c: gauss(R) * (core ? 0.15 : 0.27),
      z: 0.7 + R() * 0.6,
      r: (scene ? 1.8 : 1.3) + R() * (scene ? 2.2 : 1.5),
    });
  }
  const layers = [0.2, 0.45, 0.8].map((z, li) => {
    const pts = [];
    const n = (scene ? 90 : 60) + li * 25;
    for (let i = 0; i < n; i++) pts.push({ u: R(), c: R(), r: 0.4 + R() * (0.5 + z * (scene ? 1.4 : 0.8)), a: 0.2 + R() * 0.6 });
    return { z, pts };
  });

  function readColors() {
    colors = {
      ink: cssVar('--ink'), ink2: cssVar('--ink-2'), ink3: cssVar('--ink-3'),
      rule: cssVar('--rule'), rule2: cssVar('--rule-2'), crowd: cssVar('--crowd'),
      paper: cssVar('--paper'), you: cssVar('--t-outlier'), dust: cssVar('--drift-dust', cssVar('--crowd')),
      bg0: hexToRgb(cssVar('--drift-bg0', '#efece6')), bg1: hexToRgb(cssVar('--drift-bg1', '#9fb0cf')),
      serif: getComputedStyle(document.documentElement).getPropertyValue('--serif').trim() || 'Georgia, serif',
      sans: getComputedStyle(document.documentElement).getPropertyValue('--sans').trim() || 'system-ui, sans-serif',
    };
  }
  readColors();

  // ---- geometry ----
  const span = () => (scene ? (W < 500 ? 230 : 270) : 290);   // points across the view
  const k = () => (W / span()) * zoom;
  const u0 = () => W * (scene ? 0.14 : 0.1);
  const mid = () => H * (scene ? 0.6 : 0.62);
  const camFor = (dist) => Math.max(0, u0() + dist * k() - W * (scene ? 0.58 : 0.6));
  const parallax = () => !calmMotion();

  function resize() {
    const r = view.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    draw(performance.now());
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  ro?.observe(view);
  const mo = new MutationObserver(() => { readColors(); draw(performance.now()); });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const onScheme = () => { readColors(); draw(performance.now()); };
  mq.addEventListener?.('change', onScheme);

  /* ================= render ================= */
  function draw(now) {
    if (!W) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const kk = k(), cam = camFor(d), cm = mid();
    const f = clamp01(d / (scene ? 620 : MAX_DRIFT));
    const dotX = u0() + d * kk - cam;

    // sky: deepens with distance (scene only; the band is transparent over the page)
    g.clearRect(0, 0, W, H);
    if (scene) {
      const top = mix(colors.bg0, colors.bg1, Math.min(1, f * 1.1));
      const bot = mix(colors.bg0, colors.bg1, f * 0.75);
      const grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, rgb(top)); grad.addColorStop(1, rgb(bot));
      g.fillStyle = grad; g.fillRect(0, 0, W, H);
      // warm glow around the crowd that fades as you leave it
      const ox = u0() - cam;
      const glow = g.createRadialGradient(ox, cm, 4, ox, cm, H * 0.9);
      glow.addColorStop(0, rgb(mix(colors.bg0, [255, 236, 214], 0.5), 0.55 * (1 - f)));
      glow.addColorStop(1, rgb(colors.bg0, 0));
      g.fillStyle = glow; g.fillRect(0, 0, W, H);
    }

    // dust / stars (parallax in Full; world-locked in Calm)
    g.fillStyle = colors.dust;
    const camMax = camFor(MAX_DRIFT + 80);
    for (const L of layers) {
      const z = parallax() ? L.z : 1;
      const len = W + camMax * z;
      for (const p of L.pts) {
        const x = p.u * len - cam * z;
        if (x < -4 || x > W + 4) continue;
        g.globalAlpha = p.a * (0.3 + 0.7 * f) * (scene ? 0.55 + L.z * 0.45 : 0.5 + L.z * 0.5);
        g.beginPath(); g.arc(x, p.c * H, p.r, 0, 6.283); g.fill();
      }
    }
    g.globalAlpha = 1;

    // speed streaks (Full only)
    for (let i = streaks.length - 1; i >= 0; i--) {
      const s = streaks[i];
      const age = (now - s.t0) / s.life;
      if (age >= 1 || s.x + s.len < 0) { streaks.splice(i, 1); continue; }
      g.globalAlpha = (1 - age) * s.a;
      g.strokeStyle = s.color; g.lineWidth = s.w; g.lineCap = 'round';
      g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(s.x + s.len, s.y); g.stroke();
    }
    g.globalAlpha = 1;

    // path: dashed ahead, travelled part tinted
    g.lineWidth = scene ? 1.5 : 1;
    g.strokeStyle = colors.rule2; g.setLineDash([2, 5]);
    hline(Math.max(0, dotX), W, cm);
    g.setLineDash([]);
    g.strokeStyle = colors.you; g.globalAlpha = 0.5; g.lineWidth = scene ? 2 : 1.5;
    hline(Math.max(0, u0() - cam), dotX, cm);
    g.globalAlpha = 1;

    // milestones
    for (const m of MILESTONES) {
      const x = u0() + m.v * kk - cam;
      if (x < -140 || x > W + 140) continue;
      const passed = d >= m.v - 0.01;
      g.strokeStyle = passed ? colors.you : colors.rule2;
      g.globalAlpha = passed ? 0.85 : 0.9;
      g.lineWidth = 1;
      if (scene) {
        g.setLineDash(passed ? [] : [3, 5]);
        g.beginPath(); g.moveTo(x, H * 0.2); g.lineTo(x, H * 0.92); g.stroke();
        g.setLineDash([]);
        g.globalAlpha = 1;
        g.textAlign = 'center'; g.textBaseline = 'alphabetic';
        g.fillStyle = passed ? colors.ink : colors.ink2;
        g.font = `italic 400 ${W < 500 ? 15 : 18}px ${colors.serif}`;
        g.fillText(m.name, x, H * 0.16);
        g.fillStyle = colors.ink3;
        g.font = `600 11px ${colors.sans}`;
        g.fillText(`${m.v}`, x, H * 0.97);
      } else {
        const half = H * 0.2;
        g.beginPath(); g.moveTo(x, cm - half); g.lineTo(x, cm + half); g.stroke();
        g.globalAlpha = 1;
        g.fillStyle = passed ? colors.ink : colors.ink3;
        g.font = `600 10px ${colors.sans}`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(m.name, x, cm - half - 9);
      }
    }
    g.globalAlpha = 1;

    // the crowd: recedes and thins as you leave
    g.fillStyle = colors.crowd;
    for (const p of crowd) {
      const z = parallax() ? p.z : 1;
      const x = u0() + p.du * kk - cam * z;
      if (x < -8 || x > W + 8) continue;
      g.globalAlpha = 0.95 - f * 0.4;
      g.beginPath(); g.arc(x, cm + p.c * H, p.r * (1 - f * 0.2), 0, 6.283); g.fill();
    }
    g.globalAlpha = 1;

    const col = dotColor || colors.you;

    // comet tail: tapered ribbon from where the dot was ~300 ms ago
    if (hist.length > 1) {
      const tailU = hist[0].U;
      const tx = tailU - cam, hx = dotX;
      if (hx - tx > 2) {
        const wHead = scene ? 7 : 4;
        const grad = g.createLinearGradient(tx, 0, hx, 0);
        grad.addColorStop(0, rgb(hexToRgb(col), 0));
        grad.addColorStop(1, rgb(hexToRgb(col), 0.85));
        g.fillStyle = grad;
        g.beginPath(); g.moveTo(tx, cm); g.lineTo(hx, cm - wHead); g.lineTo(hx, cm + wHead); g.closePath(); g.fill();
      }
    }
    // trail particles
    for (let i = trail.length - 1; i >= 0; i--) {
      const p = trail[i];
      const age = (now - p.t0) / p.life;
      if (age >= 1) { trail.splice(i, 1); continue; }
      const x = p.U + p.vu * age * 40 - cam;
      g.globalAlpha = (1 - age) * 0.9;
      g.fillStyle = p.color;
      g.beginPath(); g.arc(x, cm + p.c + p.vc * age * 40, p.r * (1 - age * 0.6), 0, 6.283); g.fill();
    }
    // rings
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      const t = (now - r.t0) / r.dur;
      if (t >= 1) { rings.splice(i, 1); continue; }
      if (t < 0) continue;
      g.globalAlpha = (1 - t) * 0.9;
      g.strokeStyle = r.color; g.lineWidth = r.w * (1 - t) + 0.5;
      g.beginPath(); g.arc(r.U - cam, cm, r.r0 + (r.r1 - r.r0) * easeOut(t), 0, 6.283); g.stroke();
    }
    g.globalAlpha = 1;

    // you
    const R0 = scene ? 9 : 5;
    const halo = g.createRadialGradient(dotX, cm, 0, dotX, cm, R0 * (scene ? 4 : 2.2));
    halo.addColorStop(0, rgb(hexToRgb(col), 0.45 * (1 - dim)));
    halo.addColorStop(1, rgb(hexToRgb(col), 0));
    g.fillStyle = halo;
    g.beginPath(); g.arc(dotX, cm, R0 * (scene ? 4 : 2.2), 0, 6.283); g.fill();
    g.globalAlpha = 1 - dim * 0.45;
    g.fillStyle = col;
    g.beginPath(); g.arc(dotX, cm, R0, 0, 6.283); g.fill();
    g.lineWidth = scene ? 2.5 : 2; g.strokeStyle = colors.paper; g.stroke();
    g.globalAlpha = 1;
  }
  function hline(a, b, y) {
    if (b <= a) return;
    g.beginPath(); g.moveTo(a, y); g.lineTo(b, y); g.stroke();
  }

  /* ================= HUD + banners ================= */
  function setCount(v) { if (nEl) nEl.textContent = String(Math.round(v)); }
  function label(v) { canvas.setAttribute('aria-label', `Your drift: ${Math.round(v)} ${UNIT} from the crowd`); }

  function showBanner(m) {
    if (!banner) return;
    banner.querySelector('.ds-b-name').textContent = m.name;
    banner.querySelector('.ds-b-v').textContent = `${m.v} ${UNIT}`;
    clearTimeout(bannerTimer);
    banner.getAnimations().forEach((a) => a.cancel());
    const kfIn = reducedMotion()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : calmMotion()
        ? [{ opacity: 0, transform: 'translateY(-50%) scale(.94)' }, { opacity: 1, transform: 'translateY(-50%) scale(1)' }]
        : [{ opacity: 0, transform: 'translate(-60%, -50%) skewX(-8deg)' }, { opacity: 1, transform: 'translate(4%, -50%) skewX(0)', offset: 0.7 }, { opacity: 1, transform: 'translate(0, -50%)' }];
    banner.animate(kfIn, { duration: reducedMotion() ? 150 : 460, easing: 'cubic-bezier(.2,.8,.25,1)', fill: 'forwards' });
    bannerTimer = setTimeout(hideBanner, 1500);
  }
  function hideBanner() {
    if (!banner) return;
    clearTimeout(bannerTimer);
    const kfOut = calmMotion()
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [{ opacity: 1, transform: 'translate(0, -50%)' }, { opacity: 0, transform: 'translate(40%, -50%)' }];
    banner.animate(kfOut, { duration: 320, easing: 'ease-in', fill: 'forwards' });
  }

  function milestone(m, now) {
    crossed.add(m.v);
    sr.textContent = `Milestone: ${m.name}, ${m.v} ${UNIT}`;
    const U = u0() + m.v * k();
    rings.push({ U, r0: 8, r1: scene ? 90 : 30, w: 3, dur: 750, t0: now, color: colors.you });
    rings.push({ U, r0: 4, r1: scene ? 55 : 20, w: 2, dur: 600, t0: now + 120, color: dotColor || colors.you });
    if (!reducedMotion()) {
      const n = calmMotion() ? 8 : 26;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * 6.283, s = 0.6 + Math.random() * 1.6;
        trail.push({ U, c: 0, vu: Math.cos(a) * s, vc: Math.sin(a) * s, t0: now, life: 700 + Math.random() * 500, color: i % 2 ? colors.you : (dotColor || colors.you), r: 1.2 + Math.random() * 2 });
      }
    }
    if (scene) showBanner(m);
    onMilestone?.(m);
  }

  /* ================= animation loop ================= */
  function frame(now) {
    raf = 0;
    const dt = Math.min(48, now - lastNow); lastNow = now;
    if (anim) step(now, dt);
    // keep the comet tail ~300 ms long
    const U = u0() + d * k();
    hist.push({ U, t: now });
    while (hist.length && now - hist[0].t > 300) hist.shift();
    draw(now);
    if (anim || trail.length || streaks.length || rings.length || hist.length > 1 && hist[hist.length - 1].U !== hist[0].U) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) { lastNow = performance.now(); raf = requestAnimationFrame(frame); } };

  function step(now, dt) {
    const a = anim;
    if (a.pauseUntil) {
      if (now < a.pauseUntil) return;
      a.t0 += now - a.pausedAt; a.pauseUntil = 0;
    }
    const p = clamp01((now - a.t0) / a.dur);
    const prev = d;
    let e = a.kind === 'back' ? 0 : a.ease(p);
    if (a.kind === 'back') {
      // drift back toward the crowd, then settle where you were
      const s = p < 0.55 ? easeOut(p / 0.55) : 1 - easeInOut((p - 0.55) / 0.45);
      d = a.from - a.back * s;
      dim = s;
    } else {
      // Full motion: a small anticipation pull-back before launch
      if (a.antic && p < 0.12) e = -0.03 * Math.sin((p / 0.12) * Math.PI);
      d = a.from + (a.to - a.from) * e;
      if (!calmMotion()) zoom = 1 + 0.12 * Math.sin(Math.PI * Math.min(1, p * 1.05));
    }
    // milestones (scene: pause on the line, then carry on)
    if (a.kind !== 'back') {
      for (const m of MILESTONES) {
        if (prev < m.v && d >= m.v && !crossed.has(m.v)) {
          if (a.pauses) { d = m.v; a.pausedAt = now; a.pauseUntil = now + (calmMotion() ? 650 : 560); }
          milestone(m, now);
          break;
        }
      }
    }
    setCount(Math.max(a.kind === 'back' ? a.from : 0, d));
    a.onProgress?.(d);

    // emit comet particles and speed streaks proportional to speed
    const speed = Math.abs(d - prev) / Math.max(1, dt); // points per ms
    if (a.kind !== 'back' && speed > 0.002) {
      const U = u0() + d * k();
      const n = calmMotion() ? 1 : 2 + Math.round(speed * 40);
      for (let i = 0; i < n; i++) {
        trail.push({ U, c: (Math.random() - 0.5) * (scene ? 8 : 4), vu: -(0.4 + Math.random() * 1.4), vc: (Math.random() - 0.5) * 0.8, t0: now, life: 450 + Math.random() * 500, color: a.color, r: (scene ? 1.4 : 1) + Math.random() * (scene ? 2.6 : 1.6) });
      }
      if (scene && !calmMotion()) {
        const sn = Math.min(4, Math.round(speed * a.strength * 30));
        for (let i = 0; i < sn; i++) {
          streaks.push({ x: W + Math.random() * 40, y: H * (0.08 + Math.random() * 0.84), len: 20 + speed * 900 * Math.random(), w: 1 + Math.random() * 1.5, a: 0.25 + Math.random() * 0.35, t0: now, life: 260 + Math.random() * 200, color: Math.random() < 0.3 ? a.color : colors.ink3 });
        }
      }
      if (trail.length > 420) trail.splice(0, trail.length - 420);
    }
    // streaks fly past against the direction of travel
    for (const s of streaks) s.x -= (6 + speed * 1600) * (dt / 16);

    if (p >= 1) finishAnim(now);
  }

  function finishAnim(now = performance.now()) {
    const a = anim;
    if (!a) return;
    anim = null;
    zoom = 1;
    if (a.kind === 'back') { d = a.from; dim = 0; } else {
      // announce any milestone we skipped over
      for (const m of MILESTONES) if (a.from < m.v && a.to >= m.v && !crossed.has(m.v)) { crossed.add(m.v); if (!a.skipped) milestone(m, now); }
      d = a.to;
      rings.push({ U: u0() + d * k(), r0: 6, r1: scene ? 46 : 18, w: 2.5, dur: 650, t0: now, color: a.color });
    }
    setCount(d); label(d);
    a.onProgress?.(d);
    kick();
    a.resolve();
  }

  /* ================= public API ================= */
  function set(score) {
    d = Math.max(0, score);
    for (const m of MILESTONES) if (d >= m.v) crossed.add(m.v);
    setCount(d); label(d);
    hist.length = 0;
    draw(performance.now());
  }

  function travelTo(score, tierId = 'outlier', { dur, onProgress, pauses = scene, strength = 1 } = {}) {
    const to = Math.max(0, score);
    if (anim) finishAnim();
    readColors();
    dotColor = cssVar(`--t-${tierId}`, colors.you);
    if (fromEl) fromEl.textContent = d > 0 ? `from ${Math.round(d)}` : '';
    if (to <= d) { set(to); return Promise.resolve(); }
    if (reducedMotion()) {
      const prev = d; d = to; setCount(d); label(d); onProgress?.(d);
      for (const m of MILESTONES) if (prev < m.v && d >= m.v && !crossed.has(m.v)) milestone(m, performance.now());
      view.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 300 });
      kick();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      anim = {
        kind: 'go', from: d, to, t0: performance.now(), resolve, onProgress, pauses, strength,
        dur: dur ?? (scene ? Math.min(1900, 1000 + (to - d) * 6) : Math.min(1500, 950 + (to - d) * 5)),
        ease: scene ? glide : easeOut, antic: scene && !calmMotion(),
        color: dotColor,
      };
      kick();
    });
  }

  /** A miss: a soft beat drifting back toward the crowd, then settling where you were. */
  function driftBack({ caption = 'Drifting with the crowd' } = {}) {
    if (anim) finishAnim();
    readColors();
    dotColor = colors.ink3;
    if (capEl) {
      capEl.textContent = caption;
      capEl.animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }], { duration: reducedMotion() ? 900 : 1500, fill: 'forwards' });
    }
    if (reducedMotion()) return new Promise((r) => setTimeout(r, 500));
    return new Promise((resolve) => {
      anim = { kind: 'back', from: d, to: d, back: Math.min(d, 14) || 0, t0: performance.now(), dur: 1300, resolve, color: dotColor };
      if (!anim.back) { // already at the crowd: just a gentle pulse
        rings.push({ U: u0(), r0: 6, r1: 26, w: 2, dur: 900, t0: performance.now(), color: colors.ink3 });
      }
      kick();
    });
  }

  /** Big "+85" pop in the scene HUD. */
  function gain(text, color) {
    if (!gainEl) return;
    gainEl.textContent = text;
    gainEl.style.color = color;
    gainEl.animate(reducedMotion()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ opacity: 0, transform: 'scale(.4) translateY(10px)' }, { opacity: 1, transform: 'scale(1.18)', offset: 0.55 }, { opacity: 1, transform: 'scale(1)' }],
    { duration: 480, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' });
  }

  /** Jump to the end of whatever is playing (Enter / tap to skip). */
  function skip() {
    if (anim) { anim.skipped = true; finishAnim(); }
    hideBanner();
  }

  /** Summary replay: retrace each round's step. steps = [{score, tierId}] */
  async function replay(steps, { onProgress } = {}) {
    crossed.clear();
    set(0); crossed.clear();
    for (const st of steps) {
      if (!el.isConnected) return;
      if (st.score > d) {
        await travelTo(st.score, st.tierId, { dur: Math.min(1100, 520 + (st.score - d) * 5), onProgress, strength: 0.7 });
        await new Promise((r) => setTimeout(r, reducedMotion() ? 0 : 120));
      }
    }
  }

  function destroy() {
    cancelAnimationFrame(raf); raf = 0; anim = null; clearTimeout(bannerTimer);
    ro?.disconnect(); mo.disconnect(); mq.removeEventListener?.('change', onScheme);
  }

  requestAnimationFrame(resize);
  return {
    el, set, travelTo, driftBack, gain, skip, replay, destroy,
    get distance() { return d; },
    get busy() { return !!anim; },
  };
}
