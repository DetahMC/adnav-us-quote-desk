#!/bin/sh
# Text of the source documents, for the drift check in tests/sources.test.mjs.
# Usage: sh tests/verify/extract-sources.sh <folder with the source files> <output folder>
# The source documents are internal and are never committed to this repository.
set -e
SRC="${1:-/mnt/project-files}"; OUT="${2:-out/sources}"; mkdir -p "$OUT"
pdftotext -layout "$SRC/AdNav_US_Pricing_and_Bid_Policy_v1_2026-11-24.pdf" "$OUT/policy.txt"
pdftotext -layout "$SRC/AdNav_US_Quote_Filing_Guide_v1_2026-11-24.pdf" "$OUT/filing.txt"
python3 -I -c "import sys, docx; d = docx.Document(sys.argv[1]); print('\n'.join(p.text for p in d.paragraphs)); print('\n'.join(c.text for t in d.tables for r in t.rows for c in r.cells))" "$SRC/AdNav_US_Bid_Template_v1_2026-11-24.docx" > "$OUT/bid.txt"
echo "Source text written to $OUT"
