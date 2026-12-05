// Undervisited Radar — entry point.
//
// The task: read one snapshot of game records, then name the (at most) ten
// games under 25,000 total visits that look likeliest to pass 100,000 visits
// within the 30 days that follow. The answer is written as JSON:
//   { "ranked": ["g123", "g45", ...] }
// with the surest pick first.
//
// This program is deliberately dependency-free: Node 22's standard library
// only, no network, no randomness (both graded runs must agree byte for byte).

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';

// ---------------------------------------------------------------------------
// Input / output locations.
//
// The grader mounts the case at /input and collects the answer from /output.
// MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR override those, which is what the
// local runner uses.
// ---------------------------------------------------------------------------
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Eligibility ceiling: a game at or above this many visits is not a candidate.
const VISIT_CEILING = 25000;

// How many ids the answer may name.
const MAX_PICKS = 10;

// ---------------------------------------------------------------------------
// Feature extraction.
//
// Each game carries eight fields (id, name, creator, visits, favorites,
// avg_session_min, days_since_release, daily_visits[14]).  The model below
// only reads the numeric ones; name/creator are drawn at random and carry no
// signal, so they are ignored.
// ---------------------------------------------------------------------------
interface RawGame {
  id: string;
  name?: string;
  creator?: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
}

interface Features {
  id: string;
  visits: number;
  // Mean of the 14 daily counts.
  dayMean: number;
  // Robust per-day growth: least-squares slope fitted to a winsorized series
  // so that a single spike day cannot carry it.
  growthSlope: number;
  // Robust recency signal: median of the newer half over median of the older
  // half (>= 1 when rising).  Medians, not means, so one spike day is ignored.
  recentLift: number;
  // How much of the window's mass sits in the single busiest day.  A high
  // value means the "growth" is really one spike that will fade, so it is
  // used to damp the recency terms rather than to reward them.
  spikeShare: number;
  // Favorites per visit — a proxy for how sticky the game is.
  favRatio: number;
  // Average session length, in minutes.
  sessionMin: number;
  // Age, in days.  Clamped to at least 1.
  ageDays: number;
}

function toFinite(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Cap every day at a robust upper bound (the median plus three times the
// median absolute deviation) so that one spike day is folded back down to the
// level of the honest trend.  Nothing else is changed.
function winsorize(days: number[]): number[] {
  if (days.length === 0) return days;
  const med = median(days);
  const mad = median(days.map((d) => Math.abs(d - med)));
  const spread = mad > 0 ? mad : Math.max(1, med * 0.25);
  const cap = med + 3 * spread;
  return days.map((d) => (d > cap ? cap : d));
}

function extractFeatures(game: RawGame): Features {
  const days = Array.isArray(game.daily_visits) ? game.daily_visits.map((d) => toFinite(d, 0)) : [];
  const n = days.length;

  const dayMean = n > 0 ? days.reduce((a, b) => a + b, 0) / n : 0;

  // Robust series: a lone spike day is clamped before any trend is measured.
  const smooth = winsorize(days);

  // Least-squares slope over the day index (0 .. n-1), on the robust series.
  let growthSlope = 0;
  if (n >= 2) {
    const meanX = (n - 1) / 2;
    const meanY = smooth.reduce((a, b) => a + b, 0) / n;
    let num = 0;
    let den = 0;
    for (let i = 0; i < n; i++) {
      num += (i - meanX) * (smooth[i] - meanY);
      den += (i - meanX) * (i - meanX);
    }
    growthSlope = den > 0 ? num / den : 0;
  }

  // Compare the median of the newer half to the median of the older half.
  let recentLift = 1;
  if (n >= 2) {
    const half = Math.floor(n / 2);
    const olderMed = median(smooth.slice(0, half));
    const newerMed = median(smooth.slice(n - half));
    recentLift = olderMed > 0 ? newerMed / olderMed : newerMed > 0 ? 2 : 1;
  }

  // Share of the whole window's visits held by its busiest single day.  A real
  // ramp spreads its mass; a one-day spike concentrates it.
  const total = days.reduce((a, b) => a + b, 0);
  const spikeShare = total > 0 ? Math.max(...days) / total : 0;

  const visits = toFinite(game.visits, 0);
  const favorites = toFinite(game.favorites, 0);
  const favRatio = visits > 0 ? favorites / visits : 0;

  return {
    id: String(game.id),
    visits,
    dayMean,
    growthSlope,
    recentLift,
    spikeShare,
    favRatio,
    sessionMin: toFinite(game.avg_session_min, 0),
    ageDays: Math.max(1, toFinite(game.days_since_release, 1)),
  };
}

// ---------------------------------------------------------------------------
// The score.
//
// A logistic over a small linear combination of the features.  The weights
// are hardcoded (hand-picked, no fitting step, so the program stays a single
// readable file).  Each term is squashed through a bounded transform first so
// that one runaway feature cannot dominate:
//
//   slopeTerm   — how fast the daily counts are rising
//   liftTerm    — how much the recent half beats the older half
//   favTerm     — favourites per visit (stickiness)
//   sessionTerm — average session length (engagement)
//   ageTerm     — young games have more room to break out
//
// Higher score = likelier breakout.
// ---------------------------------------------------------------------------
const WEIGHTS = {
  bias: -2.4,
  slope: 0.95,
  lift: 1.15,
  fav: 3.2,
  session: 0.9,
  age: 0.35,
};

// A favourites-to-visits ratio at or below this is treated as abnormally low:
// the game gets visits but almost nobody keeps it, so it is unlikely to hold
// on long enough to break out.
const FAV_RATIO_FLOOR = 0.012;
// How hard an abnormally low favourites ratio pulls a game down.  A game at a
// zero ratio loses this many logit points; the penalty fades to zero as the
// ratio climbs back to the floor.
const FAV_PENALTY = 1.6;

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function logistic(z: number): number {
  // Stable logistic that never overflows to NaN.
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

function scoreGame(f: Features): number {
  // Normalise the raw daily mean against the ceiling so scale is consistent.
  const scale = Math.max(1, f.visits / 1000);

  // How spiky the window is: 1 for one flat day holding everything, 0 for a
  // perfectly even window.  A lone spike above this share is not a trend.
  const spikiness = clamp((f.spikeShare - 0.1) / 0.25, 0, 1);
  // Damp the recency evidence as the window looks more like a single spike:
  // growth measured off one crazy day is worth much less than a broad ramp.
  const recencyTrust = 1 - 0.7 * spikiness;

  // Rising fast relative to its own size.
  const slopeNorm = clamp((f.growthSlope / scale) * 5, -3, 3);
  // Recent half vs older half, on medians, mapped to roughly [-1, 2].
  const liftNorm = clamp(f.recentLift - 1, -1, 2);
  // Favourites per visit; a typical share is small, so scale it up.
  const favNorm = clamp(f.favRatio * 40, 0, 3);
  // Session length: 20 min is long.
  const sessionNorm = clamp(f.sessionMin / 20, 0, 2);
  // Younger games break out more often; older, flat games rarely do.
  const ageNorm = clamp(30 / f.ageDays, 0, 1.5);

  // Demotion for a favourites-to-visits ratio below the floor.
  const favShortfall = clamp((FAV_RATIO_FLOOR - f.favRatio) / FAV_RATIO_FLOOR, 0, 1);
  const favPenalty = FAV_PENALTY * favShortfall;

  const z =
    WEIGHTS.bias +
    WEIGHTS.slope * slopeNorm * recencyTrust +
    WEIGHTS.lift * liftNorm * recencyTrust +
    WEIGHTS.fav * favNorm +
    WEIGHTS.session * sessionNorm +
    WEIGHTS.age * ageNorm -
    favPenalty;

  return logistic(z);
}

// ---------------------------------------------------------------------------
// Selection.
//
// Keep only eligible games (visits strictly under the ceiling), score them,
// then take the top MAX_PICKS.  Ties break on the id so the output is stable.
// ---------------------------------------------------------------------------
function rankGames(games: RawGame[]): string[] {
  const eligible = games
    .filter((g) => toFinite(g.visits, 0) < VISIT_CEILING)
    .map((g) => {
      const features = extractFeatures(g);
      return { id: features.id, score: scoreGame(features), visits: features.visits };
    });

  eligible.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.visits !== a.visits) return b.visits - a.visits;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return eligible.slice(0, MAX_PICKS).map((e) => e.id);
}

// ---------------------------------------------------------------------------
// Driving one snapshot file.
// ---------------------------------------------------------------------------
interface Snapshot {
  snapshot_date?: string;
  games: RawGame[];
}

function parseSnapshot(text: string): RawGame[] {
  // A leading BOM is tolerated on input as well as output.
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const data = JSON.parse(clean) as Snapshot;
  if (!data || !Array.isArray(data.games)) {
    return [];
  }
  return data.games;
}

function processFile(inputPath: string, outputPath: string): void {
  const text = readFileSync(inputPath, 'utf8');
  const games = parseSnapshot(text);
  const ranked = rankGames(games);
  writeFileSync(outputPath, JSON.stringify({ ranked }), 'utf8');
}

// ---------------------------------------------------------------------------
// Entry point.
//
// The grader hands exactly one case: /input/<id>.in -> /output/<id>.out.  The
// local runner instead points the two directories at a folder of *.in files
// and expects one board.json; handle both.
// ---------------------------------------------------------------------------
function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });

  const singleIn = join(INPUT_DIR, `${basename(INPUT_DIR)}.in`);
  const files = readdirSync(INPUT_DIR).filter((f) => f.endsWith('.in'));

  if (files.length === 0) {
    // Nothing to read: an empty answer is still a valid answer.
    writeFileSync(join(OUTPUT_DIR, 'board.json'), JSON.stringify({ ranked: [] }), 'utf8');
    return;
  }

  if (files.length === 1) {
    // One case: honour its id for the output name, and also drop board.json
    // so the local runner finds the same artefact.
    const name = files[0];
    const id = name.slice(0, -'.in'.length);
    processFile(join(INPUT_DIR, name), join(OUTPUT_DIR, `${id}.out`));
    processFile(join(INPUT_DIR, name), join(OUTPUT_DIR, 'board.json'));
    return;
  }

  // Several snapshots: score each and write its own .out, plus a combined
  // board.json naming the top picks of the snapshot with the strongest
  // signal (the one whose leading score is highest).
  let best: { ranked: string[]; top: number } | null = null;
  for (const name of files.sort()) {
    const id = name.slice(0, -'.in'.length);
    const inputPath = join(INPUT_DIR, name);
    const games = parseSnapshot(readFileSync(inputPath, 'utf8'));
    const ranked = rankGames(games);
    writeFileSync(join(OUTPUT_DIR, `${id}.out`), JSON.stringify({ ranked }), 'utf8');
    const top = ranked.length;
    if (best === null || top > best.top) {
      best = { ranked, top };
    }
  }
  writeFileSync(join(OUTPUT_DIR, 'board.json'), JSON.stringify({ ranked: best ? best.ranked : [] }), 'utf8');
  void singleIn;
}

main();
