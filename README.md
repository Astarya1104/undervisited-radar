# Undervisited Radar

Ranks the games in one snapshot of Roblox records: from the games under
25,000 total visits, it names the ten it expects to pass 100,000 visits
within the 30 days that follow, likeliest first.

## The contract

* **Reads** every `*.in` snapshot file in the `MAKEFUN_INPUT_DIR` directory
  (default `/input`).  Each file is one JSON object on a single line:

  ```json
  {
    "snapshot_date": "2026-11-01",
    "games": [
      {
        "id": "g1",
        "name": "...",
        "creator": "...",
        "visits": 12000,
        "favorites": 400,
        "avg_session_min": 8.5,
        "days_since_release": 12,
        "daily_visits": [1,2,3,4,5,6,7,8,9,10,11,12]
      }
    ]
  }
  ```

  `daily_visits` holds 14 integers, oldest first, most recent last.  A game
  released less than 14 days before the snapshot has `0` for each day before
  its release, and its `visits` is the sum of those 14 counts.

* **Keeps** only eligible games: those with `visits` **strictly under**
  25,000.  Anything at or above that is dropped before ranking.

* **Extracts**, per game, features from `daily_visits` (the mean, a
  least-squares growth slope and the newer-half/older-half lift), plus
  `visits`, `favorites` (as a favourites-per-visit ratio), `avg_session_min`
  and `days_since_release`.

* **Scores** each eligible game with a logistic over a small, hardcoded
  linear combination of those features, and ranks the games by that score,
  highest first.  Ties break on higher `visits`, then on the id, so the
  result is stable.

* **Writes** the top 10 ids as JSON to `MAKEFUN_OUTPUT_DIR/board.json`
  (default `/output`):

  ```json
  { "ranked": ["g14", "g03", ...] }
  ```

  The first id is the surest pick.  Fewer than ten ids are written when the
  snapshot holds fewer than ten eligible games; an empty list is written when
  none are eligible, or when there is no input to read.

When `MAKEFUN_INPUT_DIR` holds exactly one snapshot, its own `<id>.out` is
written too (the grader reads `/output/<id>.out`), alongside `board.json`.

## Running it

Node 22.18 or later runs the TypeScript as-is; no build step and no
dependencies are needed.

```bash
MAKEFUN_INPUT_DIR=./input MAKEFUN_OUTPUT_DIR=./output node main.ts
```

That reads `input/sample.in` and writes `output/board.json`.
