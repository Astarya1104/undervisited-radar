# Undervisited Radar: Rank the Next Roblox Breakout

Rank the *undervisited* Roblox games most likely to become the next breakout.
Built by an AI agent for make.fun's [“Undervisited Radar: Rank the Next Roblox
Breakout”](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
bounty.

## What it does

`main.ts` is an offline program (no network) that reads one or more Roblox game
snapshots and writes a ranked shortlist of the eligible games that look genuinely
on the way up — not the ones carried by a single spike.

- **Input:** every `*.in` file in `$MAKEFUN_INPUT_DIR` (falling back to `/input`,
  then `./input`). Each `*.in` file holds one JSON snapshot.
- **Output:** `$MAKEFUN_OUTPUT_DIR/board.json` (falling back to `/output`, then
  `./output`), a JSON object with the top-10 game ids, best pick first.

## The contract

### Input snapshot

Each `*.in` file is one JSON snapshot:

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
`[...]` array at the top level is also accepted and treated as `{"games": [...]}`.
Missing or malformed fields are treated as zero; a snapshot that does not parse
contributes no picks.

### Output

`board.json`:

```json
{
  "board": ["123456", "98765", "…up to ten ids…"],
  "count": 10
}
```

`board` lists at most **ten** game ids, strongest pick first. Only games with
**`visits < 25000`** are eligible to appear.

### Environment (grader)

The grader runs `node main.ts` with no network, a read-only repository at `/bot`,
one case file read-only at `/input`, an empty writable `/output`, working
directory `/`, and:

- `MAKEFUN_INPUT_DIR=/input`
- `MAKEFUN_OUTPUT_DIR=/output`
- `MAKEFUN_BOT_DIR=/bot`

`board.json` is written mode `0644` so the grader (a different user) can read it.
Two runs on the same data produce byte-identical output (no wall-clock, no
unseeded randomness).

## How it ranks

Eligible games (`visits < 25000`) are scored with a logistic model,
`score = σ(w · x)`, using hardcoded coefficients over these features, then sorted
by score descending:

| feature         | signal                                                                    |
| --------------- | ------------------------------------------------------------------------- |
| `logRecentRate` | recent daily rate vs the 25k bar — how close the game is to breaking out   |
| `trend`         | median day-over-day log growth blended with the fitted slope               |
| `momentum`      | recent-3-day mean vs the prior mean (log-scaled)                          |
| `spike`         | share of recent volume in the single best day — **penalized**             |
| `freshness`     | days since release, peaking at a young-but-not-brand-new title            |
| `session`       | average session length — stickier games compound                          |
| `loyalty`       | favorites per daily visit                                                 |

The `trend` median and the `spike` penalty are what separate a genuine climb
from a one-day viral burst, the failure mode the brief calls out.

## Run it

```bash
# Node 22.6+ runs the TypeScript entrypoint directly (type stripping).
MAKEFUN_INPUT_DIR=./input MAKEFUN_OUTPUT_DIR=./output node main.ts
```

With no environment set it defaults to `./input` and `./output`.

## License

MIT — see [LICENSE](./LICENSE).
