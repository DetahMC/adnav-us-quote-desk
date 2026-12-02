#!/bin/sh
# Text of the source documents, for the drift check in tests/sources.test.mjs.
# Usage: sh tests/verify/extract-sources.sh <folder with the source files> <output folder>
# The source documents are internal and are never committed to this repository.
set -e
SRC="${1:-/mnt/project-files}"; OUT="${2:-out/sources}"; mkdir -p "$OUT"
pdftotext -layout "$SRC/AdNav_US_Pricing_and_Bid_Policy_v2_2026-12-02.pdf" "$OUT/policy.txt"
pdftotext -layout "$SRC/AdNav_US_Quote_Filing_Guide_v2_2026-12-02.pdf" "$OUT/filing.txt"
python3 -I -c "import sys, docx; d = docx.Document(sys.argv[1]); print('\n'.join(p.text for p in d.paragraphs)); print('\n'.join(c.text for t in d.tables for r in t.rows for c in r.cells))" "$SRC/AdNav_US_Bid_Template_v2_2026-12-02.docx" > "$OUT/bid.txt"
python3 -I -c "import sys, docx; d = docx.Document(sys.argv[1]); print('\n'.join(p.text for p in d.paragraphs)); print('\n'.join(c.text for t in d.tables for r in t.rows for c in r.cells))" "$SRC/AdNav_US_Budgetary_Estimate_Template_v1_2026-12-02.docx" > "$OUT/estimate.txt"

# The Shipping and Packaging Guide, as data: every sheet row.
python3 -I -c "
import sys, json, openpyxl
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
print(json.dumps({ws.title: [[c for c in r] for r in ws.iter_rows(values_only=True) if any(c is not None for c in r)] for ws in wb}, default=str))" "$SRC/Shipping_Packaging_Guide.xlsx" > "$OUT/packaging-guide.json"
echo "Source text written to $OUT"
