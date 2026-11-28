# Outlier

**A daily trivia game where the obvious answer is the wrong strategy.**

Every day everyone gets the same seven prompts — *"Name a pasta shape"*, *"Name a bone in the body"* —
and 25 seconds to answer each. Any valid answer counts, but the rarer it is, the more it scores.
Say *spaghetti* and you join the crowd. Say *strozzapreti* and you're an outlier.

## Play

No build step and no Node.js needed to play — just serve the folder:

- **VS Code:** install the *Live Server* extension, right-click `index.html` → *Open with Live Server*.
- **Python:** `python -m http.server 8080`, then open http://localhost:8080.
- **GitHub Pages:** Settings → Pages → deploy from this branch's root.

(Opening `index.html` directly from disk won't work: browsers block ES modules on `file://`.)
Node.js is only needed to run the tests (`npm test`).

`sound-lab.html` lets you audition every procedural sound effect.

## How scoring works

| Tier | Rule | Points | Share |
|---|---|---|---|
| Crowd Pleaser | named by ≥ 50% of people | 10 | ⬜ |
| Common | 25–49% | 25 | 🟦 |
| Uncommon | 10–24% | 45 | 🟩 |
| Rare | 4–9% | 65 | 🟨 |
| Obscure | ≤ 3% | 85 | 🟪 |
| **Outlier** | the prompt's hand-picked best answer | **100** | 🟧 |
| Decoy | the "famous obscure" answer everyone reaches for (only below 25%) | 5 | 🟫 |
| Miss | no valid answer | 0 | ⬛ |

**Three guesses per prompt.** Any guess that isn't accepted uses one; typing the exact same thing
twice is free.

**Spelling help without giving the answer away:** tiny typos are auto-corrected (*spagetti* → Spaghetti).
A clear slip gets *"Did you mean Spaghetti?"* — press Enter again to confirm, and it costs no guess.
Otherwise a heat gauge tells you how warm you are (*Lukewarm*, *Warm*, *Scorching*) without
revealing a single letter. Prefixes and partial names are never completed for you.

**The Drift:** your score is a journey. Every point carries your dot further from the crowd,
past milestones from *Past the Queue* (100) to *Lone Star* (700), and the summary replays the day.

**Database:** 541 prompts across 20 categories and over 60,000 answers, each with an estimated
popularity, plus a hand-picked Outlier answer and "decoy" traps per prompt. Popularity follows a
realistic pyramid, enforced by the data tests (`node tools/calibrate-pop.mjs` fixes top-heavy lists).

## Project layout

```
index.html, css/, js/ui/, js/main.js   front end
js/engine/                             matcher (autocorrect), scoring, daily seeding, game state, storage, share
js/audio/                              procedural Web Audio sound effects
data/                                  prompt + answer database
tests/                                 node:test suites  →  npm test
tools/                                 data maintenance scripts
docs/research.md                       genre research
docs/SPEC.md                           architecture and interface contract
```

Outlier is an original game in the rarity-trivia genre. It is not affiliated with any other game.
