# Undervisited Radar: Rank the Next Roblox Breakout

Rank the *undervisited* Roblox games most likely to become the next breakout.
Built for make.fun's "Undervisited Radar" bounty.

## What it does

`main.ts` is an offline program (no network, stdlib only) that reads one or more
Roblox game snapshots, keeps the games that are eligible (`visits < 25000`),
extracts a feature vector per game, ranks them by a logistic score and writes the
top-10 game ids to `board.json`.

- **Input:** every `*.in` file in `$MAKEFUN_INPUT_DIR` (falling back to `/input`,
  then `./input`). Each `*.in` holds one JSON snapshot.
- **Output:** `$MAKEFUN_OUTPUT_DIR/board.json` (falling back to `/output`, then
  `./output`), a JSON object with the top-10 ranked game ids, best pick first.

## The contract

### Input snapshot

Each `*.in` file is one JSON snapshot with a `games` array:

```json
{
  "games": [
    {
      "id": "123456",
      "name": "Obby Tower",
      "creator": "someone",
      "visits": 18400,
      "favorites": 910,
      "avg_session_min": 11.4,
      "days_since_release": 26,
      "daily_visits": [512, 566, 610, 655, 700, 748, 1290, 1420, 1600, 1710, 1805, 1890, 2010, 2260]
    }
  ]
}
```

`daily_visits` is the last two weeks of daily visits (oldest first). A bare
top-level `[...]` array is also accepted and treated as `{"games": [...]}`.
Missing or malformed fields are treated as zero; a snapshot that does not parse
contributes no picks.

### Output

`board.json`:

```json
{
  "ranked": ["123456", "98765", "…up to ten ids…"]
}
```

`ranked` lists at most **ten** game ids, strongest pick first. Only games with
**`visits < 25000`** are eligible to appear.

### Environment (grader)

The grader runs `node main.ts` with no network, a read-only repository, one case
file read-only under `$MAKEFUN_INPUT_DIR` and an empty writable
`$MAKEFUN_OUTPUT_DIR`. `board.json` is written mode `0644` so the grader can read
it. Two runs on the same data produce byte-identical output (no wall-clock, no
unseeded randomness).

## How it ranks

Eligible games (`visits < 25000`) are scored with a logistic model,
`score = σ(w · x)`, using hardcoded coefficients over features extracted from
`daily_visits`, `visits`, `favorites`, `avg_session_min` and
`days_since_release`, then sorted by score descending:

| feature         | signal                                                                   |
| --------------- | ------------------------------------------------------------------------ |
| `logRecentRate` | recent daily rate vs the 25k bar — how close the game is to breaking out  |
| `trend`         | median day-over-day log growth blended with the fitted slope              |
| `momentum`      | robust recent-3-day level vs the prior mean (log-scaled)                  |
| `spike`         | share of recent volume in the single best day — **penalized**             |
| `consistency`   | share of up-days — a genuine climb, not jitter                            |
| `freshness`     | days since release, peaking at a young-but-not-brand-new title            |
| `session`       | average session length — stickier games compound                          |
| `loyalty`       | favorites per daily visit                                                 |

The `trend` median and the `spike` penalty are what separate a genuine climb from
a one-day viral burst, the failure mode the brief calls out.

## Run it

```bash
# Node 22.6+ runs the TypeScript entrypoint directly (type stripping).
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
