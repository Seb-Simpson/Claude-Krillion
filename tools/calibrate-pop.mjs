#!/usr/bin/env node
// Recalibrate unrealistic popularity (`pop`) values in data/categories/*.js.
//
// Some generated prompts rate far too many answers as common (e.g. 145 "computer brands"
// named by >= 25% of people), which flattens scoring. For any prompt that fails the shape
// check below, this keeps the existing ORDER (pop desc, then list order) and maps rank onto
// a realistic pyramid. Values are only ever lowered, never raised. Gems are kept <= 3.
//
// Usage: node tools/calibrate-pop.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'categories');
const DRY = process.argv.includes('--dry');

/** Same rule the data test enforces. */
export function isTopHeavy(answers) {
  const n = answers.length;
  const common = answers.filter((a) => a[1] >= 25).length;
  const same = {};
  for (const a of answers) if (a[1] >= 10) same[a[1]] = (same[a[1]] || 0) + 1;
  const block = Math.max(0, ...Object.values(same));
  return common > Math.max(20, Math.round(n * 0.15)) || block >= 15;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const lerp = (a, b, t) => a + (b - a) * t;

/** Target pop for each rank of an n-answer list. */
function pyramid(n, topPop) {
  const k1 = clamp(Math.round(n * 0.04), 4, 7);   // crowd   >= 50
  const k2 = clamp(Math.round(n * 0.06), 6, 10);  // common  25-49
  const k3 = clamp(Math.round(n * 0.10), 8, 15);  // uncommon 10-24
  const k4 = clamp(Math.round(n * 0.14), 8, 20);  // rare    4-9
  const rest = Math.max(0, n - k1 - k2 - k3 - k4); // obscure 1-3
  const out = [];
  const band = (k, hi, lo) => { for (let i = 0; i < k; i++) out.push(Math.round(lerp(hi, lo, k > 1 ? i / (k - 1) : 0))); };
  band(k1, clamp(topPop, 55, 92), 50);
  band(k2, 46, 25);
  band(k3, 22, 10);
  band(k4, 9, 4);
  for (let i = 0; i < rest; i++) out.push(i < rest * 0.3 ? 3 : i < rest * 0.6 ? 2 : 1);
  return out.slice(0, n);
}

/** New pop per answer index for one prompt (or null if it's fine). */
export function calibrate(prompt) {
  if (!isTopHeavy(prompt.answers)) return null;
  const order = prompt.answers.map((a, i) => ({ i, pop: a[1] }))
    .sort((x, y) => y.pop - x.pop || x.i - y.i);
  const target = pyramid(order.length, order[0]?.pop ?? 60);
  const next = new Array(prompt.answers.length);
  order.forEach((o, r) => { next[o.i] = Math.max(1, Math.min(o.pop, target[r])); });
  const gi = prompt.answers.findIndex((a) => a[0] === prompt.gem);
  if (gi >= 0 && next[gi] > 3) next[gi] = 3;
  return next;
}

// Locate the "[ 'Name', <pop>" of each answer inside a prompt's source span, in order.
const ANSWER_RE = /\[\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1\s*,\s*(\d+)/g;
const unescape = (s) => s.replace(/\\(.)/g, '$1');

async function main() {
  let changedPrompts = 0, changedValues = 0;
  for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith('.js')).sort()) {
    const full = path.join(DIR, file);
    const prompts = (await import(pathToFileURL(full).href + '?t=' + Date.now())).default;
    let src = fs.readFileSync(full, 'utf8');
    let fileChanged = false;
    for (const p of prompts) {
      const next = calibrate(p);
      if (!next) continue;
      const idAt = src.search(new RegExp(`id:\\s*['"\`]${p.id.replace(/[-]/g, '\\-')}['"\`]`));
      const ansAt = src.indexOf('answers:', idAt);
      if (idAt < 0 || ansAt < 0) throw new Error(`${file}: cannot locate ${p.id}`);
      let out = '', cursor = 0, k = 0;
      const head = src.slice(0, ansAt), tail = src.slice(ansAt);
      ANSWER_RE.lastIndex = 0;
      let m;
      while (k < p.answers.length && (m = ANSWER_RE.exec(tail))) {
        if (unescape(m[2]) !== p.answers[k][0]) throw new Error(`${p.id}: expected ${p.answers[k][0]}, found ${m[2]}`);
        const numAt = m.index + m[0].length - m[3].length;
        out += tail.slice(cursor, numAt) + String(next[k]);
        cursor = numAt + m[3].length;
        if (next[k] !== p.answers[k][1]) changedValues++;
        k++;
      }
      if (k !== p.answers.length) throw new Error(`${p.id}: matched ${k}/${p.answers.length} answers`);
      src = head + out + tail.slice(cursor);
      changedPrompts++; fileChanged = true;
    }
    if (fileChanged && !DRY) fs.writeFileSync(full, src);
  }
  console.log(`${DRY ? '[dry] ' : ''}recalibrated ${changedPrompts} prompts, ${changedValues} pop values`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
