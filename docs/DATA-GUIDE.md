# Outlier data guide (for anyone editing `data/categories/*.js`)

Each file is `export default [ ...prompts ]`. A prompt:

```js
{
  id: 'food-cheeses',                 // kebab-case, unique forever, category prefix
  prompt: 'Name a cheese',            // starts "Name a/an/something/someone "
  category: 'Food & Drink',           // must be in CATEGORIES (data/prompts.js)
  gem: 'Stinking Bishop',             // one satisfying deep cut, pop <= 3, must be in answers
  decoys: ['Halloumi'],               // 0-2 "famous obscure" traps (pop 4-24), must be in answers
  answers: [ ['Cheddar', 80, 'cheddar cheese'], ... ],  // [canonicalName, pop, ...aliases]
}
```

## pop is the scoring — get the shape right

`pop` = estimated % of ordinary English-speaking adults who would name that answer (1-100).
Every list must be a **pyramid**:

| band | pop | how many |
|---|---|---|
| Crowd Pleaser | >= 50 | 4-7 |
| Common | 25-49 | 6-10 |
| Uncommon | 10-24 | 8-15 |
| Rare | 4-9 | 8-20 |
| Obscure | 1-3 | **everything else — the bulk of the list** |

Never give long runs of answers the same pop above 10. More than max(20, 15% of the list) answers
at pop >= 25 fails the test. Most real answers to any prompt are known to only a few percent of
people — rate them 1-3.

## Coverage — the more valid answers, the better

The worst feeling in this game is typing a correct answer and being told it isn't on the list.
Lists should be as exhaustive as the set allows:
- Closed sets (countries, elements, US states, Greek letters, bones, planets & moons, NFL teams):
  include **every** member.
- Big open sets (dog breeds, cheeses, bands, films, cities): aim for 150-400 answers.
- Fuzzy sets ("something in a junk drawer"): 120+ answers, including the long tail.
- Minimum 50, but treat 120+ as normal.

## Aliases

Real alternate names only: UK/US spellings, abbreviations, nicknames, common short forms, other
languages' names in common English use. No typos (the matcher handles typos). The matcher already
ignores case, accents, punctuation, a leading "the/a/an" and a trailing plural "s".
No two names/aliases in a prompt may normalize to the same text.

## Checks

```bash
node --test tests/data.test.mjs          # all data rules, incl. pyramid shape and duplicates
node tools/calibrate-pop.mjs --dry       # how many prompts are top-heavy (should be 0)
```
