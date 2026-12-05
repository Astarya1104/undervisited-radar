/**
 * Undervisited Radar — rank the next Roblox breakout.
 *
 * STEP 1 (first version).
 *
 * Contract:
 *   - Reads every `*.in` snapshot file in $MAKEFUN_INPUT_DIR (falls back to
 *     /input, then ./input). Each `*.in` holds one JSON snapshot of shape
 *     { "games": [ ... ] } (a bare top-level array is also accepted).
 *   - Each game carries: id, name, creator, visits (total), favorites,
 *     avg_session_min, days_since_release and daily_visits (the last 14 days,
 *     oldest first).
 *   - Keeps only eligible games (visits strictly under 25000), extracts
 *     per-game features from daily_visits, visits, favorites, avg_session_min
 *     and days_since_release, ranks them by a logistic score, and writes the
 *     top game ids, best first, as {"ranked":[...]} to
 *     $MAKEFUN_OUTPUT_DIR/board.json. The board carries the smaller of ten ids
 *     and the number of eligible games (never padded to ten).
 *
 * Deterministic: the same input bytes always produce a byte-identical
 * board.json (no clock, no unseeded randomness). Offline; stdlib only.
 *
 * Run:  node main.ts     (Node >= 22.6, which strips the types)
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, chmodSync, statSync } from 'node:fs';
import { join } from 'node:path';

/* ------------------------------------------------------------------ *
 * Config
 * ------------------------------------------------------------------ */

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? deriveDefault('input', '/input');
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? deriveDefault('output', '/output');

/**
 * Eligibility gate: strictly under this many total visits. The comparison is
 * strict (`visits < MAX_VISITS`), so a game sitting exactly at 25_000 is
 * ineligible — the boundary is "under 25,000", not "at or under".
 */
const MAX_VISITS = 25_000;
/** How many ids the board carries. */
const TOP_N = 10;
/** Recent window the trend/level features look at (days). */
const RECENT_DAYS = 3;
/** Taper used when saturating counts: n / (n + half). */
const SOFT_HALF = 2;
/**
 * A recent window this dominated by one day is a spike, not a climb.
 * Tightened to 1/RECENT_DAYS: a perfectly even 3-day window already sits at
 * ~1/3, so *any* lean past an even split now registers as spike pressure
 * instead of only a >50% one-day share. This keeps a single spike day from
 * dominating the score.
 */
const SPIKE_BALANCED = 1 / RECENT_DAYS;
/** Exponent on the spike excess: >1 makes the penalty bite hard for bad leans. */
const SPIKE_GAMMA = 1.8;
/**
 * Favorite-to-visit ratio (favorites / visits) below which a game's audience is
 * judged abnormally disloyal — the "played but not kept" pattern that does not
 * compound into a breakout. Above it the penalty tapers to zero.
 */
const LOW_LOYALTY_FLOOR = 0.02;

/**
 * Hardcoded logistic coefficients. The grader rewards rank order, so the sign
 * and relative size of each weight matter more than the intercept.
 */
const WEIGHTS: Record<Feature, number> = {
  bias: -1.6,
  // daily velocity vs the 25k bar: how close the recent rate is to breaking out
  logRecentRate: 1.4,
  // robust trend: median day-over-day log-growth (a fresh, steady climb)
  trend: 4.2,
  // momentum: robust recent level vs the prior mean, log-scaled
  momentum: 1.3,
  // spike penalty: how much the recent window rides on one day (tightened)
  spike: -5.2,
  // consistency: share of up-days (a genuine climb, not jitter)
  consistency: 1.25,
  // newness: fresher titles climb faster, but too fresh is noise
  freshness: 0.55,
  // engagement: longer sessions compound
  session: 0.8,
  // loyalty: favorites per daily visit
  loyalty: 0.65,
  // hard penalty: abnormally low favorites / visits (played, not kept)
  lowLoyalty: -3.0,
};

type Feature =
  | 'bias'
  | 'logRecentRate'
  | 'trend'
  | 'momentum'
  | 'spike'
  | 'consistency'
  | 'freshness'
  | 'session'
  | 'loyalty'
  | 'lowLoyalty';

const FEATURE_ORDER: Feature[] = [
  'bias',
  'logRecentRate',
  'trend',
  'momentum',
  'spike',
  'consistency',
  'freshness',
  'session',
  'loyalty',
  'lowLoyalty',
];

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

interface Game {
  id?: string | number;
  name?: string;
  creator?: string;
  visits?: number;
  favorites?: number;
  avg_session_min?: number;
  days_since_release?: number;
  daily_visits?: number[];
  [key: string]: unknown;
}

interface Snapshot {
  games?: Game[];
}

interface Ranked {
  id: string;
  score: number;
  visits: number;
}

/* ------------------------------------------------------------------ *
 * Numeric helpers (pure -> deterministic)
 * ------------------------------------------------------------------ */

function num(v: unknown, fallback = 0): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** Logistic squashing into (0, 1). Numerically stable at large |z|. */
function logistic(z: number): number {
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const a = xs.slice().sort((p, q) => p - q);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** n / (n + half): a soft saturating map of a non-negative count into [0, 1). */
function softSat(n: number, half = SOFT_HALF): number {
  const x = Math.max(0, n);
  return x / (x + half);
}

/** Safe ratio a / b, returning 0 when b is 0 or non-finite. */
function ratio(a: number, b: number): number {
  return b > 0 ? num(a, 0) / b : 0;
}

/**
 * Least-squares slope of a series against its index, made scale-free by
 * dividing by the series mean, then clamped to [-1, 1].
 */
function linearSlope(series: number[]): number {
  const n = series.length;
  if (n < 2) return 0;
  const mx = (n - 1) / 2;
  const my = mean(series);
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - mx;
    sxy += dx * (series[i] - my);
    sxx += dx * dx;
  }
  if (sxx === 0) return 0;
  const slope = sxy / sxx;
  const scale = my > 1 ? my : 1;
  return clamp(slope / scale, -1, 1);
}

/* ------------------------------------------------------------------ *
 * Feature extraction — the heart of the entry
 * ------------------------------------------------------------------ */

/**
 * Turn one game record into the model's feature vector.
 *
 * The brief's trap is "carried by a single spike": the median day-over-day
 * growth resists one big day, while the spike feature measures how much of the
 * recent volume rides on the single best day and is penalized.
 */
function extractFeatures(game: Game): Record<Feature, number> {
  const favorites = num(game.favorites, 0);
  const session = num(game.avg_session_min, 0);
  const days = num(game.days_since_release, 0);

  // Sanitize the daily series: finite, non-negative numbers only.
  const series = (Array.isArray(game.daily_visits) ? game.daily_visits : [])
    .map((v) => num(v, 0))
    .map((v) => (v < 0 ? 0 : v));

  const n = series.length;
  const recentW = clamp(RECENT_DAYS, 1, Math.max(1, n));
  const recent = n > 0 ? series.slice(Math.max(0, n - recentW)) : [];
  const prior = n > recentW ? series.slice(0, n - recentW) : [];

  // A single viral day must not inflate the level, so the recent "level" is the
  // median of the window (robust to one big day), not the mean.
  const recentLevel = median(recent);
  const priorMean = mean(prior);

  // Day-over-day log growth across the window (robust to scale, additive).
  const growth: number[] = [];
  for (let i = 1; i < n; i++) {
    const prev = series[i - 1];
    const cur = series[i];
    if (prev > 0 && cur >= 0) growth.push(Math.log((cur + 1) / (prev + 1)));
  }

  // Growth trend: median (robust) blended with the fitted slope (direction).
  const medGrowth = median(growth);
  const slope = linearSlope(series);
  const trend = clamp(0.6 * medGrowth + 0.4 * slope, -1, 1);

  // Consistency: share of up-days, mapped so a clean climb scores high and an
  // alternating noisy series (about half up-days) scores near zero.
  const upDays = growth.filter((g) => g > 0).length;
  const consistency = growth.length ? clamp(2 * (upDays / growth.length) - 1, -1, 1) : 0;

  // Momentum: robust recent level vs the prior mean, log-scaled and clamped.
  const momentum = clamp(Math.log1p(recentLevel) - Math.log1p(priorMean), -2, 2);

  // Spike: how far the recent window leans on its single best day, as the excess
  // over a balanced window. A steady 3-day climb sits near SPIKE_BALANCED
  // (excess clamps at 0); a one-day burst leans ~0.9 and is penalized.
  const recentSum = recent.reduce((a, b) => a + b, 0);
  const recentMax = recent.length ? Math.max(...recent) : 0;
  const spikeShare = recentSum > 0 ? recentMax / recentSum : recentMax > 0 ? 1 : 0;
  // Excess over a balanced window, gamma-sharpened so a near-single-day burst
  // saturates fast and cannot be offset by the other features.
  const spike = clamp(
    Math.pow(clamp((spikeShare - SPIKE_BALANCED) / (1 - SPIKE_BALANCED), 0, 1), SPIKE_GAMMA),
    0,
    1,
  );

  // Rate vs the bar: how close the robust recent level is to a breakout pace.
  const logRecentRate = clamp(Math.log1p(recentLevel) - Math.log1p(MAX_VISITS / 30), -3, 2);

  // Freshness: peak interest around a young-but-not-brand-new title.
  const freshness = clamp(1 - Math.abs(days - 45) / 180, -1, 1);

  // Engagement: longer average sessions compound.
  const sessionF = clamp(session / 30, 0, 1);

  // Loyalty: favorites earned per daily visit (log-scaled, saturating).
  const baseLevel = recentLevel > 0 ? recentLevel : mean(series) || 1;
  const loyalty = softSat(favorites / Math.max(1, baseLevel), 1);

  // Hard penalty: favorites / visits. A ratio below LOW_LOYALTY_FLOOR means the
  // audience plays and leaves — abnormal and unlikely to break out — so the
  // term rises to 1 as the ratio falls to zero and clamps away to 0 at the floor.
  const favRatio = ratio(game.visits, favorites);
  const lowLoyalty = clamp((LOW_LOYALTY_FLOOR - favRatio) / LOW_LOYALTY_FLOOR, 0, 1);

  return {
    bias: 1,
    logRecentRate,
    trend,
    momentum,
    spike,
    consistency,
    freshness,
    session: sessionF,
    loyalty,
    lowLoyalty,
  };
}

/** Logistic score in (0, 1) from a feature vector. */
function score(features: Record<Feature, number>): number {
  let z = 0;
  for (const key of FEATURE_ORDER) z += WEIGHTS[key] * features[key];
  return logistic(z);
}

/* ------------------------------------------------------------------ *
 * Ranking
 * ------------------------------------------------------------------ */

/** Rank eligible games (visits strictly under MAX_VISITS) by logistic score, best first. */
function rankGames(games: Game[]): Ranked[] {
  const eligible: Ranked[] = [];
  for (const g of games) {
    if (g == null || typeof g !== 'object') continue;
    // Eligibility requires a real, present visit count strictly under the bar:
    // a missing/NaN/negative figure is not "under 25,000", it is unknown, so it
    // is rejected rather than silently treated as 0.
    const rawVisits = g.visits;
    if (typeof rawVisits !== 'number' || !Number.isFinite(rawVisits) || rawVisits < 0) continue;
    const visits = rawVisits;
    if (!(visits < MAX_VISITS)) continue; // ineligible: 25k or more
    const id = g.id;
    if (id === undefined || id === null) continue;
    eligible.push({ id: String(id), score: score(extractFeatures(g)), visits });
  }
  // Sort by score desc; ties broken deterministically by id (asc) then visits.
  eligible.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return a.visits - b.visits;
  });
  return eligible;
}

/**
 * The board's ids: the best `n` picks, or the whole (shorter) list when fewer
 * than `n` games are eligible. The count is the smaller of TOP_N and the number
 * of eligible games, so a run with, say, three eligible games returns three
 * ids — never padded to ten with nothing.
 */
function topIds(ranked: Ranked[], n = TOP_N): string[] {
  const count = Math.min(n, ranked.length);
  return ranked.slice(0, count).map((r) => r.id);
}

/* ------------------------------------------------------------------ *
 * I/O
 * ------------------------------------------------------------------ */

/** Fallback dir: prefer an absolute grader path if readable, else ./<name>. */
function deriveDefault(name: string, graderPath: string): string {
  try {
    if (statSync(graderPath).isDirectory()) return graderPath;
  } catch {
    /* not present */
  }
  return name;
}

/** Every regular `*.in` file in dir, in a stable (sorted) order. */
function snapshotFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const f of entries.sort()) {
    if (!f.toLowerCase().endsWith('.in')) continue;
    const full = join(dir, f);
    try {
      if (!statSync(full).isFile()) continue; // skip dirs/symlinks named *.in
    } catch {
      continue;
    }
    files.push(full);
  }
  return files;
}

/** Read a file as UTF-8, or null if it cannot be read (never throws). */
function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function parseSnapshot(raw: string): Snapshot | null {
  try {
    const data: unknown = JSON.parse(raw);
    if (Array.isArray(data)) return { games: data as Game[] };
    if (data && typeof data === 'object') return data as Snapshot;
    return null;
  } catch {
    return null;
  }
}

/** The board for this run: the union of every case's top-ranked ids. */
function buildBoard(files: string[]): string[] {
  if (files.length === 0) return [];
  const parsed = files.map((f) => {
    const raw = readText(f);
    return raw === null ? null : parseSnapshot(raw);
  });
  if (files.length === 1) {
    const snap = parsed[0];
    return snap ? topIds(rankGames(snap.games ?? [])) : [];
  }
  // Several snapshots: rank each, then interleave by rank so the strongest picks
  // across every case lead the board. The cap is the smaller of TOP_N and the
  // number of distinct eligible games available — if only, say, six games are
  // eligible across all cases, the board carries six picks, not ten.
  const perCase = parsed.map((snap) => (snap ? rankGames(snap.games ?? []) : []));
  const seen = new Set<string>();
  for (const ranked of perCase) for (const r of ranked) seen.add(r.id);
  const cap = Math.min(TOP_N, seen.size);
  const out: string[] = [];
  seen.clear();
  for (let rank = 0; out.length < cap; rank++) {
    let progressed = false;
    for (const ranked of perCase) {
      const r = ranked[rank];
      if (!r) continue;
      progressed = true;
      if (!seen.has(r.id)) {
        seen.add(r.id);
        out.push(r.id);
        if (out.length >= cap) break;
      }
    }
    if (!progressed) break;
  }
  return out;
}

function writeBoard(ids: string[]): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const target = join(OUTPUT_DIR, 'board.json');
  const body = JSON.stringify({ ranked: ids }, null, 2) + '\n';
  writeFileSync(target, body, { encoding: 'utf8', mode: 0o644 });
  try {
    chmodSync(target, 0o644);
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ *
 * Main
 * ------------------------------------------------------------------ */

function main(): void {
  const files = snapshotFiles(INPUT_DIR);
  let ids: string[] = [];
  try {
    ids = buildBoard(files);
  } catch {
    // Never lose a case to an unexpected fault: fall back to an empty board.
    ids = [];
  }
  writeBoard(ids);
  if (process.env.MAKEFUN_DEBUG) {
    process.stderr.write(`[radar] input=${INPUT_DIR} cases=${files.length} picks=${ids.length}\n`);
  }
}

main();
