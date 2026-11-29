#!/bin/sh
# Checks the finished documents the way a person sees them: renders every
# scenario's Word quote to pages and looks for any red, and recalculates every
# price calculator to confirm it reads Ready. Usage: npm run outputs (needs LibreOffice).
set -e
OUT="${1:-out/outputs}"
rm -rf "$OUT"; mkdir -p "$OUT/pdf" "$OUT/img" "$OUT/recalc"
node tests/verify/make-outputs.mjs "$OUT"
soffice --headless --convert-to pdf --outdir "$OUT/pdf" "$OUT"/*.docx >/dev/null 2>&1
soffice --headless --calc --convert-to xlsx --outdir "$OUT/recalc" "$OUT"/*.xlsx >/dev/null 2>&1
for p in "$OUT"/pdf/*.pdf; do b=$(basename "$p" .pdf); pdftoppm -r 60 -png "$p" "$OUT/img/$b"; done
python3 tests/verify/check_outputs.py "$OUT"
