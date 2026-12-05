# Undervisited Radar: Rank the Next Roblox Breakout

A small offline program that reads game snapshots, keeps the *undervisited*
titles (`visits < 25000`) and ranks the ones most likely to blow up within the
following 30 days.

## What it does

`main.ts` is a deterministic, dependency-free Node.js program (stdlib only, no
network). It reads every `*.in` snapshot file from `$MAKEFUN_INPUT_DIR`,
extracts a feature vector per game from `daily_visits`, `visits`, `favorites`,
`avg_session_min` and `days_since_release`, keeps only the eligible games
(`visits < 25000`), ranks them by a logistic score and writes the top-10 game
ids — best pick first — to `$MAKEFUN_OUTPUT_DIR/board.json`.

## Input

Each `*.in` file holds one JSON snapshot:

```json
{
  "snapshot_date": "2025-07-25",
  "games": [
    {
      "id": "1001",
      "name": "Steady Climber",
      "creator": "studio_a",
      "visits": 18400,
      "favorites": 1200,
      "avg_session_min": 14.0,
      "days_since_release": 30,
      "daily_visits": [520, 566, 610, 655, 700, 748, 820, 900, 1010, 1140, 1300, 1500, 1720, 1980]
    }
  ]
}
```

`daily_visits` is the last two weeks of daily counts, oldest first. A bare
top-level `[...]` array is also accepted and treated as `{"games": [...]}`.
Missing or malformed fields are treated as zero; a snapshot that does not parse
contributes no picks. `MAKEFUN_INPUT_DIR` falls back to `/input`, then `./input`.

## Output

`board.json` under `$MAKEFUN_OUTPUT_DIR` (falling back to `/output`, then
`./output`), mode `0644`:

```json
{
  "ranked": ["1005", "1001", "…up to ten ids…"]
}
```

`ranked` lists the strongest pick first; it carries the smaller of **ten** ids
and the number of eligible games (so fewer than ten when few games qualify), and
only games with `visits < 25000` — strictly under — may appear. A game sitting
exactly at 25,000 visits is ineligible.

## How it ranks

Eligible games are scored with a logistic model, `score = σ(w · x)`, over
handcoded coefficients on these features, then sorted descending:

| feature         | signal                                                          |
| --------------- | --------------------------------------------------------------- |
| `logRecentRate` | recent daily rate vs the 25k bar — how close to breaking out     |
| `trend`         | median day-over-day log growth blended with the fitted slope     |
| `momentum`      | robust recent-3-day level vs the prior mean, log-scaled          |
| `spike`         | share of recent volume in the single best day — **penalized**    |
| `consistency`   | share of up-days — a genuine climb, not jitter                   |
| `freshness`     | days since release, peaking at a young-but-not-brand-new title   |
| `session`       | average session length — stickier games compound                 |
| `loyalty`       | favorites per daily visit                                        |
| `lowLoyalty`    | **hard penalty** when `favorites / visits` is abnormally low     |

The robust `trend` and the tightened `spike` penalty separate a genuine climb
from a one-day viral burst — the failure mode the brief calls out. The `spike`
term treats an even recent window as the baseline, so *any* lean toward one day
is penalized and a single spike day cannot dominate the score. A game whose
`favorites / visits` sits below the floor (played but not kept) takes a hard
`lowLoyalty` penalty on top. With several `*.in` files present, each is ranked
then interleaved by rank so the strongest picks across every case lead the
board.

The board carries the smaller of ten ids and the number of eligible games:
a snapshot with three eligible games yields three picks, never ten with the
extra slots padded by nothing.

## Run it

```bash
# Node >= 22.6 runs the TypeScript entrypoint directly (type stripping).
MAKEFUN_INPUT_DIR=./input MAKEFUN_OUTPUT_DIR=./output node main.ts
cat ./output/board.json
```

With no environment set it defaults to `./input` and `./output`.

## Layout

```
main.ts            the entry (reads *.in, ranks, writes board.json)
package.json       type: module, no runtime dependencies
input/sample.in    a small sample snapshot for local runs
```

## License

MIT.
