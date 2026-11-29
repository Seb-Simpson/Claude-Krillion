// ANSWER MAP — every valid answer for a prompt as a dot field: the crowd at the centre,
// answers placed outward by rarity in tier rings. One canvas (static layer cached, only the
// "yours" pulse animates), a spatial grid for hit-testing, plus a searchable list view.
import { esc, pct, reducedMotion } from './util.js';
import { openDialog } from './dialogs.js';
import { cssVar } from './fx.js';

const BANDS = { crowd: [0, 0.17], common: [0.17, 0.35], uncommon: [0.35, 0.53], rare: [0.53, 0.71], obscure: [0.71, 0.91], outlier: [0.95, 0.95] };
const ORDER = ['crowd', 'common', 'uncommon', 'rare', 'obscure', 'outlier', 'decoy'];
const GOLD = 2.399963;

/** Build a map without a live game (saved results, archive). Mirrors game.answerMap(). */
export function buildAnswerMap(ctx, prompt, yourName) {
  const norm = (s) => ctx.matcher.normalize(String(s || '')).replace(/ /g, '');
  const yk = yourName ? norm(yourName) : null;
  const gk = prompt.gem ? norm(prompt.gem) : null;
  const dk = new Set((prompt.decoys || []).map(norm));
  const answers = (prompt.answers || []).map((a, i) => {
    const name = Array.isArray(a) ? a[0] : a.name;
    const pop = Number(Array.isArray(a) ? a[1] : a.pop) || 0;
    const t = ctx.scoring.tierForAnswer(name, prompt);
    const k = norm(name);
    return { name, pop, tierId: t.id, points: t.points, isGem: k === gk, isDecoy: dk.has(k) && t.id === 'decoy', isYours: !!yk && k === yk, i };
  }).sort((a, b) => b.pop - a.pop || a.i - b.i);
  return { total: answers.length, yours: yourName || null, answers };
}

export function openAnswerMap(ctx, { prompt, map, round }) {
  if (!map || !map.answers?.length) return null;
  const answers = map.answers;
  const counts = {};
  for (const a of answers) counts[a.tierId] = (counts[a.tierId] || 0) + 1;
  const yours = answers.find((a) => a.isYours);
  const deep = answers.filter((a) => (a.tierId === 'obscure' || a.tierId === 'outlier') && !a.isYours).length;
  const found = yours ? 1 : 0;
  const tierLabel = (id) => ctx.tier(id)?.label || id;
  const legend = ORDER.filter((id) => counts[id]).map((id) => `
      <button class="am-leg" data-tier="${id}" aria-pressed="false"><span class="lad-dot" style="background:var(--t-${id})"></span>${esc(tierLabel(id))} <span class="num">${counts[id]}</span></button>`).join('');

  const body = `
    <p class="am-sub">${esc(prompt.prompt)}</p>
    <p class="am-found">You found <b class="num">${found}</b> of <b class="num">${map.total}</b>${deep ? ` — <b class="num">${deep}</b> obscure answers you could have said` : ''}.</p>
    <div class="seg am-tabs" role="tablist">
      <label><input type="radio" name="am-view" value="map" checked><span>Map</span></label>
      <label><input type="radio" name="am-view" value="list"><span>List</span></label>
    </div>
    <div class="am-legend" aria-label="Filter by tier">${legend}</div>
    <div class="am-map" data-view="map">
      <canvas class="am-canvas" role="img" aria-label="Map of all ${map.total} answers. Use the list view to browse them."></canvas>
      <div class="am-tip" hidden></div>
    </div>
    <div class="am-listview" data-view="list" hidden>
      <input class="am-search" type="search" placeholder="Search ${map.total} answers" aria-label="Search answers" autocomplete="off" spellcheck="false">
      <ol class="am-list"></ol>
    </div>`;
  const dlg = openDialog('dlg-map', `All ${map.total} answers`, body, { wide: true });
  dlg.classList.add('dialog-map');

  const canvas = dlg.querySelector('.am-canvas');
  const wrap = dlg.querySelector('.am-map');
  const tip = dlg.querySelector('.am-tip');
  const g = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1, cx = 0, cy = 0, R = 0;
  let pts = [];
  let grid = new Map();
  const CELL = 22;
  let focusTier = null;
  let hover = null;
  let raf = 0;
  const staticLayer = document.createElement('canvas');
  const sg = staticLayer.getContext('2d');

  function layout() {
    const r = wrap.getBoundingClientRect();
    if (!r.width) return false;
    dpr = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = Math.min(r.width, Math.max(300, innerHeight * 0.58));
    canvas.style.height = `${H}px`;
    canvas.width = staticLayer.width = Math.round(W * dpr);
    canvas.height = staticLayer.height = Math.round(H * dpr);
    cx = W / 2; cy = H / 2; R = Math.min(W, H) / 2 - 16;
    // positions: per tier, most popular nearest the inner edge, golden-angle spread
    pts = [];
    const groups = {};
    for (const a of answers) {
      const band = a.tierId === 'decoy' ? 'decoy' : (BANDS[a.tierId] ? a.tierId : 'obscure');
      (groups[band] ||= []).push(a);
    }
    let seed = 0;
    for (const [band, list] of Object.entries(groups)) {
      const [r0, r1] = band === 'decoy' ? [0.12, 0.22] : BANDS[band];
      list.forEach((a, j) => {
        const n = list.length;
        const ang = j * GOLD + seed * 0.7 + (band === 'outlier' ? -Math.PI / 4 : 0);
        const rr = (r0 + (r1 - r0) * Math.sqrt((j + 0.5) / n)) * R;
        const size = Math.max(1.6, Math.min(9, 1.4 + Math.sqrt(Math.max(0.3, a.pop)) * 0.85));
        pts.push({ a, x: cx + Math.cos(ang) * rr, y: cy + Math.sin(ang) * rr, r: a.isYours ? Math.max(size, 5) : a.isGem ? Math.max(size, 4.5) : size });
      });
      seed++;
    }
    grid = new Map();
    pts.forEach((p, i) => {
      const key = `${Math.floor(p.x / CELL)},${Math.floor(p.y / CELL)}`;
      (grid.get(key) || grid.set(key, []).get(key)).push(i);
    });
    return true;
  }

  function drawStatic() {
    sg.setTransform(dpr, 0, 0, dpr, 0, 0);
    sg.clearRect(0, 0, W, H);
    const rule = cssVar('--rule'), ink3 = cssVar('--ink-3'), ink = cssVar('--ink'), paper = cssVar('--paper');
    const sans = getComputedStyle(document.documentElement).getPropertyValue('--sans').trim();
    // rings + labels
    sg.lineWidth = 1;
    sg.font = `600 10px ${sans}`; sg.textAlign = 'center';
    for (const id of ['crowd', 'common', 'uncommon', 'rare', 'obscure']) {
      const rr = BANDS[id][1] * R;
      sg.strokeStyle = rule; sg.setLineDash(id === 'obscure' ? [2, 4] : []);
      sg.beginPath(); sg.arc(cx, cy, rr, 0, 6.283); sg.stroke();
      sg.fillStyle = ink3;
      sg.fillText(tierLabel(id), cx, cy - rr + 12);
    }
    sg.setLineDash([3, 5]); sg.strokeStyle = cssVar('--t-outlier');
    sg.beginPath(); sg.arc(cx, cy, BANDS.outlier[0] * R, 0, 6.283); sg.stroke();
    sg.setLineDash([]);
    // dots
    for (const p of pts) {
      const dimmed = focusTier && p.a.tierId !== focusTier;
      sg.globalAlpha = dimmed ? 0.12 : 0.92;
      sg.fillStyle = cssVar(`--t-${p.a.tierId}`, ink3);
      sg.beginPath(); sg.arc(p.x, p.y, p.r, 0, 6.283); sg.fill();
      if (p.a.tierId === 'crowd') { sg.lineWidth = 0.75; sg.strokeStyle = ink3; sg.stroke(); }
      if (p.a.isDecoy && !dimmed) { // decoy: a small ring with a slash
        sg.globalAlpha = 1; sg.strokeStyle = cssVar('--t-decoy'); sg.lineWidth = 1.4;
        sg.beginPath(); sg.arc(p.x, p.y, p.r + 3.5, 0, 6.283); sg.stroke();
        sg.beginPath(); sg.moveTo(p.x - p.r - 2, p.y + p.r + 2); sg.lineTo(p.x + p.r + 2, p.y - p.r - 2); sg.stroke();
      }
      if (p.a.isGem && !dimmed) star(sg, p.x, p.y, p.r + 5, cssVar('--t-outlier'), paper);
    }
    sg.globalAlpha = 1;
    void ink;
  }

  function star(c, x, y, r, fill, stroke) {
    c.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * 0.45 : r;
      const a = -Math.PI / 2 + i * Math.PI / 5;
      c[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.closePath(); c.fillStyle = fill; c.fill(); c.lineWidth = 1.5; c.strokeStyle = stroke; c.stroke();
  }

  function frame(now) {
    raf = 0;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.drawImage(staticLayer, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const yp = pts.find((p) => p.a.isYours);
    if (yp) {
      const t = reducedMotion() ? 0.5 : (now % 1400) / 1400;
      g.strokeStyle = cssVar('--ink'); g.lineWidth = 2;
      g.globalAlpha = 1;
      g.beginPath(); g.arc(yp.x, yp.y, yp.r + 3, 0, 6.283); g.stroke();
      g.globalAlpha = 1 - t; g.strokeStyle = cssVar(`--t-${yp.a.tierId}`);
      g.beginPath(); g.arc(yp.x, yp.y, yp.r + 4 + t * 16, 0, 6.283); g.stroke();
      g.globalAlpha = 1;
    }
    if (hover) {
      g.strokeStyle = cssVar('--ink'); g.lineWidth = 2;
      g.beginPath(); g.arc(hover.x, hover.y, hover.r + 3, 0, 6.283); g.stroke();
    }
    if (yp && !reducedMotion() && dlg.open) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };

  function hitTest(x, y) {
    const gx = Math.floor(x / CELL), gy = Math.floor(y / CELL);
    let best = null, bd = 1e9;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const idx of grid.get(`${gx + i},${gy + j}`) || []) {
        const p = pts[idx];
        if (focusTier && p.a.tierId !== focusTier) continue;
        const dd = (p.x - x) ** 2 + (p.y - y) ** 2;
        if (dd < bd && dd <= (p.r + 9) ** 2) { bd = dd; best = p; }
      }
    }
    return best;
  }

  function showTip(p) {
    hover = p;
    if (!p) { tip.hidden = true; kick(); return; }
    const a = p.a;
    tip.innerHTML = `<b>${esc(a.name)}</b><span><span class="lad-dot" style="background:var(--t-${a.tierId})"></span>${esc(tierLabel(a.tierId))} · ${a.points} pts</span><span class="am-tip-pop">${pct(a.pop)} of people${a.isGem ? ' · our favourite' : ''}${a.isDecoy ? ' · the trap' : ''}${a.isYours ? ' · yours' : ''}</span>`;
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const left = Math.min(W - tw - 4, Math.max(4, p.x - tw / 2));
    const top = p.y - th - 14 < 4 ? p.y + 14 : p.y - th - 14;
    tip.style.transform = `translate(${left}px, ${top}px)`;
    kick();
  }

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const r = canvas.getBoundingClientRect();
    const p = hitTest(e.clientX - r.left, e.clientY - r.top);
    canvas.style.cursor = p ? 'pointer' : 'default';
    if (p !== hover) showTip(p);
  });
  canvas.addEventListener('pointerleave', () => showTip(null));
  canvas.addEventListener('pointerdown', (e) => {
    const r = canvas.getBoundingClientRect();
    showTip(hitTest(e.clientX - r.left, e.clientY - r.top));
  });

  // legend filter
  dlg.querySelector('.am-legend').addEventListener('click', (e) => {
    const b = e.target.closest('.am-leg');
    if (!b) return;
    focusTier = focusTier === b.dataset.tier ? null : b.dataset.tier;
    dlg.querySelectorAll('.am-leg').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.tier === focusTier)));
    drawStatic(); showTip(null); renderList();
  });

  // list view
  const listEl = dlg.querySelector('.am-list');
  const search = dlg.querySelector('.am-search');
  function renderList() {
    const q = ctx.matcher.normalize(search.value || '');
    const rows = answers.filter((a) => (!focusTier || a.tierId === focusTier) && (!q || ctx.matcher.normalize(a.name).includes(q)));
    listEl.innerHTML = rows.slice(0, 1200).map((a) => `
      <li class="${a.isYours ? 'is-yours' : ''}"><span class="lad-dot" style="background:var(--t-${a.tierId})"></span>
        <span class="am-n">${esc(a.name)}${a.isGem ? ' <span class="am-badge am-gem">★ Outlier pick</span>' : ''}${a.isDecoy ? ' <span class="am-badge">trap</span>' : ''}${a.isYours ? ' <span class="am-badge am-you">yours</span>' : ''}</span>
        <span class="am-t">${esc(tierLabel(a.tierId))}</span><span class="am-p num">${pct(a.pop)}</span></li>`).join('') || '<li class="am-empty">No answers match.</li>';
  }
  search.addEventListener('input', renderList);
  dlg.querySelector('.am-tabs').addEventListener('change', (e) => {
    const v = e.target.value;
    dlg.querySelector('.am-map').hidden = v !== 'map';
    dlg.querySelector('.am-listview').hidden = v !== 'list';
    if (v === 'list') { renderList(); search.focus(); } else if (layout()) { drawStatic(); kick(); }
  });

  const ro = new ResizeObserver(() => { if (!wrap.hidden && layout()) { drawStatic(); kick(); } });
  ro.observe(wrap);
  dlg.addEventListener('close', () => {
    ro.disconnect(); cancelAnimationFrame(raf);
    // Back on a reveal, Enter should mean "next", not "open the map again".
    document.querySelector('[data-act="next"].is-ready')?.focus({ preventScroll: true });
  });
  requestAnimationFrame(() => { if (layout()) { drawStatic(); kick(); } });
  void round;
  return dlg;
}
