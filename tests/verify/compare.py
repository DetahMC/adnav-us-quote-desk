# Compare LibreOffice-recalculated workbooks against the website engine.
import json, sys, openpyxl, os, warnings
warnings.filterwarnings('ignore')
d = sys.argv[1]; rd = os.path.join(d, 'recalc')
exp = json.load(open(os.path.join(d, 'expected.json')))
bad = 0; n = 0
rows = [['Workbook', 'Row', 'Part', 'Quantity', 'Calculator unit (Excel formula)', 'Site unit', 'Calculator line total', 'Site line total', 'Calculator check (L)', 'Site check', 'Match']]
tot = [['Workbook', 'Cell', 'What', 'Calculator (Excel formula)', 'Site', 'Match']]
WHAT = {'K37': 'Equipment subtotal', 'K38': 'Duties and tariffs', 'K39': 'Sales tax', 'K41': 'Shipping quoted', 'K42': 'Cost of money', 'K43': 'Total', 'K44': 'Total if duty-free'}
for name, e in exp.items():
    ws = openpyxl.load_workbook(os.path.join(rd, name), data_only=True)['Quote Calculator']
    for i, l in enumerate(e['lines']):
        r = 21 + i; n += 1
        J, K, L = ws[f'J{r}'].value, ws[f'K{r}'].value, ws[f'L{r}'].value
        ok = not (abs((J or 0) - (l['unit'] or 0)) > 0.005 or abs((K or 0) - (l['ext'] or 0)) > 0.005 or (str(L).startswith('OK') != l['ok']))
        rows.append([name, r, l['part'], ws[f'C{r}'].value, J, l['unit'], K, l['ext'], L, l['check'], 'yes' if ok else 'NO'])
        if abs((J or 0) - (l['unit'] or 0)) > 0.005 or abs((K or 0) - (l['ext'] or 0)) > 0.005 or (str(L).startswith('OK') != l['ok']):
            bad += 1; print('LINE MISMATCH', name, l['part'], 'xl', J, K, L, 'site', l['unit'], l['ext'], l['check'])
    for k in ['K37', 'K38', 'K39', 'K41', 'K42', 'K43', 'K44']:
        v = ws[k].value or 0
        tot.append([name, k, WHAT[k], v, e[k], 'yes' if abs(v - e[k]) <= 0.005 else 'NO'])
        if abs(v - e[k]) > 0.005: bad += 1; print('TOTAL MISMATCH', name, k, 'xl', v, 'site', e[k])
import csv
with open(os.path.join(d, 'backtest-lines.csv'), 'w', newline='') as f: csv.writer(f).writerows(rows)
with open(os.path.join(d, 'backtest-totals.csv'), 'w', newline='') as f: csv.writer(f).writerows(tot)
print(f'{len(exp)} workbooks, {n} lines checked, {bad} mismatches')
sys.exit(1 if bad else 0)
