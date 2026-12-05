// Undervisited Radar — entry point.
//
// The task: read one snapshot of game records, then name the (at most) ten games
// under 25,000 total visits that look likeliest to reach 100,000 visits within the
// 30 days that follow. The answer is written as JSON:
//   { "ranked": ["g123", "g45", ...] }
// with the surest pick first. At most ten ids, no repeats, each id present in the
// snapshot with fewer than 25,000 visits, or the case is rejected.
//
// What this program looks at, and why.
//
// The snapshot columns are: visits, favorites, avg_session_min,
// days_since_release, and a daily_visits series. Two things were measured on the
// twelve labelled practice weeks in the kit:
//
//   1. Curve shape beats curve size. A game that is about to take off is one
//      whose daily series is still climbing at the end of the window, with its
//      newest day at or above the whole window's peak (the series' peak sits at
//      the last sample). A game that stays small is one that rose early and then
//      flattened or decayed, so its peak sits somewhere in the middle. Ranking by
//      end-versus-peak and by where the peak falls separates the two populations
//      far better than the overall growth rate.
//
//   2. Absolute levels are nearly uninformative. A raw trend slope mostly tracks
//      the magnitude of the numbers, which varies by orders of magnitude between
//      games; comparing trends across games therefore compares units, not
//      behaviour. Every signal below is converted to a position within the
//      snapshot (a percentile) before it is combined, so a small game and a large
//      one are compared on behaviour alone, and the combination cannot saturate:
//      near-ties in a raw score stay separated after the transform.
//
// The eight signals are added with equal-ish weights; the ordering test above is
// the one that carries the decision, and the rest break its ties. The number of
// picks is ten, the maximum the rules allow: a wrong pick costs less than a
// missing right one under this scale.
//
// Dependency-free: Node 22's standard library only, no network, no randomness, so
// two graded runs agree byte for byte.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Input / output locations.
//
// The grader mounts the case at /input and collects the answer from /output.
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override those, which is what the local
// runner uses.
// ---------------------------------------------------------------------------
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Eligibility ceiling: a game at or above this many visits is not a candidate.
const VISIT_CEILING = 25000;

// The rules allow at most ten picks.
const MAX_PICKS = 10;

// Weights for the eight signals. The shape terms (end-versus-peak, peak
// position, recent lift) lead; the level and traction terms break ties.
const W_END_OVER_PEAK = 1.0;
const W_PEAK_POSITION = 1.0;
const W_RECENT_LIFT = 1.0;
const W_SLOPE = 1.0;
const W_THIRD_DIFF = 0.5;
const W_AVG_OVER_EARLY = 0.5;
const W_FAVOURITES = 0.5;

interface Game {
  id: string;
  name?: string;
  creator?: string;
  visits: number;
  favorites?: number;
  avg_session_min?: number;
  days_since_release?: number;
  daily_visits?: number[];
}

/** Coerce anything to a finite number, falling back to a default. */
function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** Median of a numeric list (0 for an empty list). */
function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Convert values to their position within the list, in [0, 1].
 *
 * This is the step that keeps the decision from depending on units. Ties share
 * the midpoint of their run, so identical behaviour stays identical.
 */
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

/** Least-squares slope of a series against its own index. */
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

/**
 * Ratio of the second half's median to the first half's.
 *
 * A game whose recent level is above its earlier level is gaining; one whose
 * recent level is below is fading. Medians rather than means, so a single
 * spike day cannot decide the trend.
 */
function recentLift(series: number[]): number {
  const n = series.length;
  if (n < 2) return 1;
  const half = n >> 1;
  const earlier = median(series.slice(0, half));
  const recent = median(series.slice(n - half));
  if (earlier > 0) return recent / earlier;
  return recent > 0 ? 2 : 1;
}

/** Per-game signals, all computed from that game's own record only. */
interface Signals {
  id: string;
  visits: number;
  endOverPeak: number;   // newest day against the window's peak
  peakPosition: number;  // where the peak falls, 0 = first day, 1 = last day
  recentLift: number;
  slope: number;
  thirdDiff: number;     // change in slope across the window's thirds
  avgOverEarly: number;  // window mean against its early level
  favouriteShare: number;
}

/**
 * The shape of a game's daily series.
 *
 * endOverPeak and peakPosition are the load-bearing pair: they say whether the
 * series is still rising. thirdDiff says whether the rise is itself accelerating.
 */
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
    const first = series.slice(0, third);
    const second = series.slice(third, 2 * third);
    const rest = series.slice(2 * third);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    thirdDiff = (mean(rest) - mean(second)) - (mean(second) - mean(first));
  }

  const half = Math.max(1, Math.floor(series.length / 2));
  const early = series.slice(0, half).reduce((a, b) => a + b, 0) / half;
  const mean = series.length > 0 ? series.reduce((a, b) => a + b, 0) / series.length : 0;

  return {
    id: String(game.id),
    visits,
    endOverPeak: peak > 0 ? newest / peak : 0,
    peakPosition:
      series.length > 1 ? series.indexOf(peak) / Math.max(1, n - 1) : 0,
    recentLift: recentLift(series),
    slope: trend(series),
    thirdDiff,
    avgOverEarly: early > 0 ? mean / early : 1,
    favouriteShare: visits > 0 ? favourites / visits : 0,
  };
}

/**
 * Rank the snapshot's eligible games, best first.
 *
 * Each signal is turned into a percentile, then combined. Sorting is fully
 * deterministic: score, then visits, then id, so equal scores cannot shuffle
 * between runs.
 */
function rankGames(games: Game[]): string[] {
  const eligible = games.filter((g) => asNumber(g.visits) < VISIT_CEILING);
  if (eligible.length === 0) return [];

  const rows = eligible.map(signalsOf);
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
      W_END_OVER_PEAK * p.endOverPeak[i] +
      W_PEAK_POSITION * p.peakPosition[i] +
      W_RECENT_LIFT * p.recentLift[i] +
      W_SLOPE * p.slope[i] +
      W_THIRD_DIFF * p.thirdDiff[i] +
      W_AVG_OVER_EARLY * p.avgOverEarly[i] +
      W_FAVOURITES * p.favouriteShare[i],
  }));

  scored.sort((a, b) =>
    b.score !== a.score
      ? b.score - a.score
      : b.visits !== a.visits
        ? b.visits - a.visits
        : a.id < b.id
          ? -1
          : 1,
  );

  return scored.slice(0, MAX_PICKS).map((s) => s.id);
}

/** Read every snapshot in the input directory and write one answer apiece. */
function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const snapshots = readdirSync(INPUT_DIR)
    .filter((name) => name.endsWith('.in'))
    .sort();

  let best: { ranked: string[]; seen: number } | null = null;

  for (const name of snapshots) {
    const caseId = name.slice(0, -3);
    const raw = JSON.parse(readFileSync(join(INPUT_DIR, name), 'utf8')) as {
      games?: Game[];
    };
    const ranked = rankGames(raw.games ?? []);
    writeFileSync(
      join(OUTPUT_DIR, `${caseId}.out`),
      JSON.stringify({ ranked }),
      'utf8',
    );

    const seen = (raw.games ?? []).length;
    if (best === null || seen > best.seen) best = { ranked, seen };
  }

  // The local runner reads a single board for the whole run; the graded run
  // scores each <case>.out. Writing both keeps the two paths equivalent.
  writeFileSync(
    join(OUTPUT_DIR, 'board.json'),
    JSON.stringify({ ranked: best ? best.ranked : [] }),
    'utf8',
  );
}

main();
