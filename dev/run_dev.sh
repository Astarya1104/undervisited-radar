#!/usr/bin/env bash
# Dev harness: run main.ts per-case and score with the kit's own checker.
# Usage: bash dev/run_dev.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Native node needs Windows-style forward-slash paths (MSYS /c/... is not translated).
winpath() { printf '%s' "$1" | sed -E 's#^/([a-zA-Z])/#\U\1:/#'; }
ROOT="$(winpath "$ROOT")"
KIT="$(winpath /c/Users/User/qwork/kit127/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4-kit)"
IN="$KIT/examples/input"
REF="$KIT/examples/reference"
CHECKER="$REF/checker/pack/main.ts"

NODE="node --experimental-strip-types --no-warnings"
WORK="$ROOT/dev/.work"
rm -rf "$WORK"; mkdir -p "$WORK/out"

total=0; passed=0
printf '%-6s %-9s %-5s %s\n' case score pass note
for f in "$IN"/*.in; do
  id="$(basename "$f" .in)"
  rm -rf "$WORK/case"; mkdir -p "$WORK/case/in" "$WORK/case/out"
  cp "$f" "$WORK/case/in/$id.in"
  rm -f "$WORK/case/out/board.json"
  MAKEFUN_INPUT_DIR="$WORK/case/in" MAKEFUN_OUTPUT_DIR="$WORK/case/out" \
    $NODE "$ROOT/main.ts" >/dev/null 2>&1
  if [ -f "$WORK/case/out/board.json" ]; then
    cp "$WORK/case/out/board.json" "$WORK/out/$id.out"
  else
    echo '{"ranked":[]}' > "$WORK/out/$id.out"
  fi
  out="$($NODE "$CHECKER" "$IN/$id.in" "$REF/$id.out" "$WORK/out/$id.out" 2>&1)"
  rc=$?
  score="$(printf '%s' "$out" | tr -d '\r' | grep -oE 'score [0-9]+\.[0-9]+' | grep -oE '[0-9]+\.[0-9]+' | tail -1)"
  [ -z "$score" ] && score="?"
  if [ $rc -eq 0 ]; then passed=$((passed+1)); st=PASS; else st=fail; fi
  total=$((total+1))
  printf '%-6s %-9s %-5s %s\n' "$id" "$score" "$st" "$(printf '%s' "$out" | tr '\n' ' ' | head -c 90)"
done
echo "---"
echo "passed $passed / $total"
