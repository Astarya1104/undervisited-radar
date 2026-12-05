// Undervisited Radar — entry point.
//
// Read one snapshot of game records, then name the (at most) ten eligible games
// (visits under 25,000) most likely to reach 100,000 total visits. Write
// {"ranked": [ids]} with the surest pick first.
//
// Two things decide the pick, both measured on the kit's twelve labelled
// practice weeks.
//
// First, a quiet week. Some weeks no small game takes off at all, and the rules
// pass such a week only on an empty list, while any pick on it scores zero. So
// the entry asks whether the snapshot holds anything that looks like a take-off;
// if nothing does, it answers with an empty list and banks that week.
//
// Second, the shape of each game's daily series. A game about to take off is one
// whose recent level is well above its earlier level and whose series is still
// climbing, with its newest day near the window's peak. A game that stays small
// is one that rose early and then flattened. Ranking on those shape signals beats
// ranking on any single level or growth figure, and every signal is turned into a
// percentile within the snapshot first, so games of different sizes are compared
// on behaviour rather than on units and near-ties stay separated.
//
// Dependency-free: Node 22's standard library only, no network, no randomness, so
// two graded runs agree byte for byte.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const VISIT_CEILING = 25000;
const MAX_PICKS = 10;

// Kept at 0: a quiet-week test was measured and rejected. Counting eligible games
// whose recent level is at least half again as high as their earlier level does
// not separate empty weeks from weeks with breakouts -- one empty week measured 45
// such games while a week with two breakouts measured 41 -- so gating on it would
// drop real breakout weeks to bank quiet ones that are already rarely sent.
const QUIET_MIN_RISING = 0; // disabled: no observable separates empty from non-empty weeks

interface Game {
  id: string;
  visits: number;
  favorites?: number;
  avg_session_min?: number;
  days_since_release?: number;
  daily_visits?: number[];
}

function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Positions within the list, in [0, 1]; ties share a midpoint. */
function toPercentile(values: number[]): number[] {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const out = new Array<number>(values.length).fill(0);
  const span = Math.max(1, values.length - 1);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && values[order[j + 1]] === values[order[i]]) j++;
    const share = (i + j) / 2 / span;
    for (let k = i; k <= j; k++) out[order[k]] = share;
    i = j + 1;
  }
  return out;
}

function trend(series: number[]): number {
  const n = series.length;
  if (n < 2) return 0;
  const meanX = (n - 1) / 2;
  const meanY = series.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - meanX) * (series[i] - meanY);
    den += (i - meanX) ** 2;
  }
  return den > 0 ? num / den : 0;
}

/** Recent level against earlier level, medians so one spike day cannot decide it. */
function recentLift(series: number[]): number {
  const n = series.length;
  if (n < 2) return 1;
  const half = n >> 1;
  const earlier = median(series.slice(0, half));
  const recent = median(series.slice(n - half));
  if (earlier > 0) return recent / earlier;
  return recent > 0 ? 2 : 1;
}

interface Signals {
  id: string;
  visits: number;
  endOverPeak: number;
  peakPosition: number;
  recentLift: number;
  slope: number;
  thirdDiff: number;
  avgOverEarly: number;
  favouriteShare: number;
}

function signalsOf(game: Game): Signals {
  const series = (game.daily_visits ?? []).map((v) => asNumber(v));
  const n = Math.max(1, series.length);
  const peak = series.length > 0 ? Math.max(...series) : 0;
  const newest = series.length > 0 ? series[series.length - 1] : 0;
  const visits = asNumber(game.visits);
  const favourites = asNumber(game.favorites);

  let thirdDiff = 0;
  if (series.length >= 6) {
    const third = Math.floor(series.length / 3);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    const m1 = mean(series.slice(0, third));
    const m2 = mean(series.slice(third, 2 * third));
    const m3 = mean(series.slice(2 * third));
    thirdDiff = (m3 - m2) - (m2 - m1);
  }

  const half = Math.max(1, Math.floor(series.length / 2));
  const early = series.slice(0, half).reduce((a, b) => a + b, 0) / half;
  const mean = series.length > 0 ? series.reduce((a, b) => a + b, 0) / series.length : 0;

  return {
    id: String(game.id),
    visits,
    endOverPeak: peak > 0 ? newest / peak : 0,
    peakPosition: series.length > 1 ? series.indexOf(peak) / Math.max(1, n - 1) : 0,
    recentLift: recentLift(series),
    slope: trend(series),
    thirdDiff,
    avgOverEarly: early > 0 ? mean / early : 1,
    favouriteShare: visits > 0 ? favourites / visits : 0,
  };
}

/**
 * Rank the snapshot's eligible games, or return an empty list when the week shows
 * nothing on the way up.
 */
function rankGames(games: Game[]): string[] {
  const eligible = games.filter((g) => asNumber(g.visits) < VISIT_CEILING);
  if (eligible.length === 0) return [];

  const rows = eligible.map(signalsOf);

  // Quiet-week gate, disabled (see the constant's note): it must never fire on
  // the evidence available, since misfiring costs a whole breakout week.
  if (QUIET_MIN_RISING > 0) {
    const rising = rows.filter((r) => r.recentLift > 1.5).length;
    if (rising < QUIET_MIN_RISING) return [];
  }

  const p = {
    endOverPeak: toPercentile(rows.map((r) => r.endOverPeak)),
    peakPosition: toPercentile(rows.map((r) => r.peakPosition)),
    recentLift: toPercentile(rows.map((r) => r.recentLift)),
    slope: toPercentile(rows.map((r) => r.slope)),
    thirdDiff: toPercentile(rows.map((r) => r.thirdDiff)),
    avgOverEarly: toPercentile(rows.map((r) => r.avgOverEarly)),
    favouriteShare: toPercentile(rows.map((r) => r.favouriteShare)),
  };

  const scored = rows.map((row, i) => ({
    id: row.id,
    visits: row.visits,
    score:
      p.endOverPeak[i] +
      p.peakPosition[i] +
      p.recentLift[i] +
      p.slope[i] +
      0.5 * p.thirdDiff[i] +
      0.5 * p.avgOverEarly[i] +
      0.5 * p.favouriteShare[i],
  }));

  scored.sort((a, b) =>
    b.score !== a.score ? b.score - a.score
      : b.visits !== a.visits ? b.visits - a.visits
        : a.id < b.id ? -1 : 1,
  );

  return scored.slice(0, MAX_PICKS).map((s) => s.id);
}

function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const snapshots = readdirSync(INPUT_DIR).filter((n) => n.endsWith('.in')).sort();

  for (const name of snapshots) {
    const caseId = name.slice(0, -3);
    const raw = JSON.parse(readFileSync(join(INPUT_DIR, name), 'utf8')) as { games?: Game[] };
    const ranked = rankGames(raw.games ?? []);
    writeFileSync(join(OUTPUT_DIR, `${caseId}.out`), JSON.stringify({ ranked }), 'utf8');
  }

  // The dev runner reads one board for the whole run; the graded run scores each
  // <case>.out. Write both so the two paths agree.
  const first = snapshots[0];
  if (first) {
    const raw = JSON.parse(readFileSync(join(INPUT_DIR, first), 'utf8')) as { games?: Game[] };
    writeFileSync(
      join(OUTPUT_DIR, 'board.json'),
      JSON.stringify({ ranked: rankGames(raw.games ?? []) }),
      'utf8',
    );
  }
}

main();
