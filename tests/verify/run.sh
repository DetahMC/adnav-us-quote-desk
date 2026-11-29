#!/bin/sh
# Backtest the website's prices against the company's own Excel price calculator.
# Builds a calculator workbook for every price-list part under five scenarios,
# lets LibreOffice recalculate the real formulas, and compares every line and total.
# Usage: npm run backtest   (needs LibreOffice: soffice on the PATH)
set -e
OUT="${1:-out/backtest}"
rm -rf "$OUT/recalc"; mkdir -p "$OUT/recalc"
node tests/verify/make-workbooks.mjs "$OUT"
soffice --headless --calc --convert-to xlsx --outdir "$OUT/recalc" "$OUT"/*.xlsx >/dev/null 2>&1
python3 tests/verify/compare.py "$OUT"
