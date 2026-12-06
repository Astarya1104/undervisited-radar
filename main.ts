// Undervisited Radar — rank the next Roblox breakout.
//
// The snapshot is a week of a platform's games: each game's name, creator, total visits,
// favorites, average session minutes, days since release, and its last fourteen daily
// counts. The house defines a breakout exactly — a game whose visits are under 25,000 now
// and reach 100,000 within the following thirty days — so the job is to name, out of the
// games under 25,000 visits, the ones about to multiply, and to put the best of them first.
//
// Two levels decide the answer, in this order.
//
// 1. The kind of week. A viral week lifts the whole platform, the established games
//    included; a normal week is flat; a quiet week drifts down; and a week where nothing
//    broke out is weaker still. The platform's own drift across the fortnight — each
//    game's last three days against its first three, then the middle of those ratios —
//    reads the week's kind, and the kind sets the length of the list. A week where nothing
//    broke out takes an empty list, and an empty list is the only answer that passes it, so
//    sending anything at all there is a wasted entry. A quiet week takes a short list, a
//    normal week longer, a viral week the checker's full ten.
//
// 2. Which under-25k game is rising. The measure is the slope of a game's own fourteen
//    days, fitted by least squares through its daily counts and then divided by the game's
//    average day. Dividing matters and is the whole point: a game with a thousand visits a
//    day that gains fifty a day is climbing faster, relative to itself, than a game with a
//    hundred thousand visits a day that gains a thousand — and it is the small one that has
//    room to reach 100,000 within a month. The slope is the direction the game has been
//    travelling; the division by its own average makes games of any size comparable, so the
//    smallest riser can outrank the largest crawler. A game whose fortnight is one loud day
//    among quiet ones has a flat slope, whatever the day was worth, so the same measure that
//    lifts the risers puts the single-spike games down without needing a rule of its own.
//
// Picks are cut to ten: the checker scores ten places, and a longer list earns nothing for
// the extra rows while lowering the score through the wrong picks among them.
//
// The score of picks L against the breakouts T: a pick at place i earns 1/log2(i+2) when
// it is a breakout and nothing when it is not; that sum is divided by the same weights over
// i = 1..max(|L|, min(|T|, 10)). Every correct pick helps, an earlier pick helps more, and
// every wrong pick lowers the score, so a list longer than the week's breakouts spends more
// than it earns.

import { readFileSync, writeFileSync } from 'node:fs';

// The harness runs this once per case: the snapshot at /input/<id>.in and the answer to
// write at /output/<id>.out, both handed as arguments, so a case can be run by hand too.
const inputPath = process.argv[2] || '/input/case.in';
const outputPath = process.argv[3] || '/output/case.out';

// The platform's drift across the window: for each game its last three days against its
// first three, then the middle ratio of that list. One is a flat week; under one, a week
// drifting down; over one, a week the platform is growing through. Taking the middle keeps
// a handful of spikes from deciding the week's kind by themselves.
function weekDrift(games) {
  const ratios = [];
  for (const g of games) {
    const dv = g?.daily_visits;
    if (!Array.isArray(dv) || dv.length < 6) continue;
    const head = (dv[0] + dv[1] + dv[2]) / 3;
    const tail = (dv[dv.length - 3] + dv[dv.length - 2] + dv[dv.length - 1]) / 3;
    ratios.push(tail / Math.max(head, 1));
  }
  if (ratios.length === 0) return 1;
  ratios.sort((a, b) => a - b);
  const mid = ratios.length >> 1;
  return ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2;
}

// How many picks the week deserves. A week where nothing broke out takes none. The bands
// are wide on purpose, so a week near a boundary is not sent the wrong length.
function pickCount(drift) {
  if (drift < 0.92) return 0;
  if (drift < 1.05) return 3;
  if (drift < 1.3) return 5;
  return 10;
}

// A game's climb: the least-squares slope of its fourteen days, over its own average day.
// A positive value is a game on the way up, a negative one a game falling away, and the
// size of it says how fast relative to the game itself. A game with a flat or falling
// fortnight scores at or below zero however large its counts are.
function climb(g) {
  const dv = Array.isArray(g?.daily_visits) ? g.daily_visits : [];
  const n = dv.length;
  if (n < 2) return -Infinity;
  let mean = 0;
  for (const v of dv) mean += v;
  mean /= n;
  const centre = (n - 1) / 2;
  let cov = 0;
  let varX = 0;
  for (let i = 0; i < n; i++) {
    cov += (i - centre) * (dv[i] - mean);
    varX += (i - centre) * (i - centre);
  }
  if (varX === 0) return -Infinity;
  return cov / varX / Math.max(mean, 1);
}

// Send the top `count` games under 25,000 visits, the steepest climb first. Ties fall back
// to the id so the same snapshot always yields the same answer.
function pick(games, count) {
  if (count <= 0) return [];
  const eligible = games
    .filter((g) => Number(g?.visits) < 25000)
    .map((g) => ({ id: String(g.id), climb: climb(g) }));
  if (eligible.length === 0) return [];
  eligible.sort((a, b) => b.climb - a.climb || a.id.localeCompare(b.id));
  return eligible.slice(0, Math.min(count, 10)).map((g) => g.id);
}

const snapshot = JSON.parse(readFileSync(inputPath, 'utf8'));
const games = Array.isArray(snapshot?.games) ? snapshot.games : [];
const drift = weekDrift(games);
const ranked = pick(games, pickCount(drift));
writeFileSync(outputPath, JSON.stringify({ ranked }) + '\n');
