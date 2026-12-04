# Recalculate the calculator workbooks saved by tests/e2e/price-everywhere.cjs (LibreOffice, the real v12
# formulas) and compare every unit price (K), extended price (L) and the grand total (L46) with the Desk.
# Usage: python3 -I tests/verify/recalc-check.py <folder>   (run soffice --convert-to xlsx into <folder>/recalc first)
import json, os, sys, warnings, openpyxl
warnings.filterwarnings('ignore')
d = sys.argv[1]; exp = json.load(open(os.path.join(d, 'expected.json')))
bad = n = 0
for name, e in sorted(exp.items()):
    ws = openpyxl.load_workbook(os.path.join(d, 'recalc', name), data_only=True)['Quote Calculator']
    for i, l in enumerate(e['lines']):
        r = 25 + i; n += 1; C, K, L = ws[f'B{r}'].value, ws[f'K{r}'].value, ws[f'L{r}'].value
        if str(C).strip() != l['part'] or abs((K or 0) - l['unit']) > 0.005 or abs((L or 0) - l['ext']) > 0.005:
            bad += 1; print('LINE', name, r, C, K, L, l)
    for cell, key in (('L41', 'subtotal'), ('L43', 'ship'), ('L44', 'tax'), ('L46', 'total')):
        v = ws[cell].value or 0
        if abs(v - (e[key] or 0)) > 0.005: bad += 1; print('TOTAL', name, cell, v, e[key])
print(f'{len(exp)} workbooks, {n} lines, {bad} differences')
sys.exit(1 if bad else 0)
