#!/usr/bin/env bash
# Dev harness: run main.ts per-case and score with the kit's own checker.
# Usage: bash dev/run_dev.sh [output_dir]
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Native node needs Windows-style forward-slash paths (MSYS /c/... is not translated).
winpath() { printf '%s' "$1" | sed -E 's#^/([a-zA-Z])/#\U\1:/#'; }
ROOT="$(winpath "$ROOT")"
KIT="$(winpath /c/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit)"
IN="$KIT/examples/input"
REF="$KIT/examples/reference"
CHECKER="$REF/checker/pack/main.ts"
WORK="${1:-$ROOT/dev/.work}"

NODE="node --experimental-strip-types --no-warnings"
rm -rf "$WORK"; mkdir -p "$WORK/in" "$WORK/out"

total=0; passed=0
printf '%-6s %-8s %-8s %s\n' case score pass note
for f in "$IN"/*.in; do
  id="$(basename "$f" .in)"
  # one case dir per test: the program reads every *.in in its input dir
  rm -rf "$WORK/case"; mkdir -p "$WORK/case/in" "$WORK/case/out"
  cp "$f" "$WORK/case/in/$id.in"
  MAKEFUN_INPUT_DIR="$WORK/case/in" MAKEFUN_OUTPUT_DIR="$WORK/case/out" \
    $NODE "$ROOT/main.ts" >/dev/null 2>&1
  cp "$WORK/case/out/board.json" "$WORK/out/$id.out" 2>/dev/null || echo '{"ranked":[]}' > "$WORK/out/$id.out"
  out="$($NODE "$CHECKER" "$f" "$REF/$id.out" "$WORK/out/$id.out" 2>&1)"
  rc=$?
  score="$(printf '%s' "$out" | tr -d '\r' | grep -oE '[0-9]+(\.[0-9]+)?' | tail -1)"
  [ -z "$score" ] && score="?"
  if [ $rc -eq 0 ]; then passed=$((passed+1)); st=PASS; else st=fail; fi
  total=$((total+1))
  printf '%-6s %-8s %-8s %s\n' "$id" "$score" "$st" "$(printf '%s' "$out" | tr '\n' ' ' | head -c 120)"
done
echo "---"
echo "passed $passed / $total"
