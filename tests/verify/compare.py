# Compare LibreOffice-recalculated Calculator v1 workbooks against the website engine.
# Interim pricing (Policy v2, until Calculator v7): the quote's unit price is the v1
# one-unit price with the v1 duty rate (14.3%) inside it, then any fee; no volume
# price. Calculator v1 still shows that 14.3% as its own "Duties and tariffs" row,
# so its total can differ from the quote's by rounding cents. The site predicts that
# figure exactly (calc.v1Total) and states the difference in the review email.
import json, sys, openpyxl, os, warnings, csv
warnings.filterwarnings('ignore')
d = sys.argv[1]; rd = os.path.join(d, 'recalc')
exp = json.load(open(os.path.join(d, 'expected.json')))
r2 = lambda x: float(__import__('decimal').Decimal(format(x, '.15g')).quantize(__import__('decimal').Decimal('0.01'), rounding='ROUND_HALF_UP'))
bad = 0; n = 0; diffs = []
rows = [['Workbook', 'Row', 'Part', 'Quantity', 'Calculator one-unit price (D)', 'Volume price (E, must be blank)', 'Calculator unit before import cost (J)', 'Site unit (import cost inside)', 'Expected site unit', 'Calculator check (L)', 'Site check', 'Match']]
tot = [['Workbook', 'What', 'Calculator (Excel formula)', 'Site', 'Difference']]
for name, e in exp.items():
    ws = openpyxl.load_workbook(os.path.join(rd, name), data_only=True)['Quote Calculator']
    dr = e['dutyRate']
    for i, l in enumerate(e['lines']):
        r = 21 + i; n += 1
        D, E, J, L = ws[f'D{r}'].value, ws[f'E{r}'].value, ws[f'J{r}'].value, ws[f'L{r}'].value
        want = l['special'] if l['special'] is not None else r2(r2(D * (1 + dr)) * (1 + l['feePct'] / 100))
        ok = E in (None, '') and abs(want - l['unit']) < 0.005 and str(L).startswith('OK') == l['ok']
        rows.append([name, r, l['part'], l['qty'], D, E, J, l['unit'], want, L, l['check'], 'yes' if ok else 'NO'])
        if not ok: bad += 1; print('LINE MISMATCH', name, l['part'], 'D', D, 'E', E, 'L', L, 'site', l['unit'], 'want', want, l['check'])
    K = lambda c: ws[c].value or 0
    pairs = [('Subtotal with import cost (K37+K38)', K('K37') + K('K38'), e['subtotal']), ('Sales or use tax (K39)', K('K39'), e['tax']), ('Shipping (K41)', K('K41'), e['shipping']), ('Cost of money (K42)', K('K42'), e['costOfMoney']), ('Total (K43)', K('K43'), e['total'])]
    for what, xv, sv in pairs:
        dv = round(sv - xv, 2); tot.append([name, what, xv, sv, dv])
        if what.startswith(('Sales', 'Shipping')) and abs(dv) > 0.005: bad += 1; print('TOTAL MISMATCH', name, what, xv, sv)
        if what.startswith('Total'):
            diffs.append(abs(dv))
            # The site works out what Calculator v1 will show, and says so in the review email when it differs.
            if abs(xv - e['v1Total']) > 0.005: bad += 1; print('V1 TOTAL NOT PREDICTED', name, xv, e['v1Total'])
    if str(ws['C46'].value or '').strip() not in ('Ready', 'Ready for BD Operations review'):
        if not str(ws['C46'].value).startswith('Ready'): print('NOT READY', name, ws['C46'].value)
with open(os.path.join(d, 'backtest-lines.csv'), 'w', newline='') as f: csv.writer(f).writerows(rows)
with open(os.path.join(d, 'backtest-totals.csv'), 'w', newline='') as f: csv.writer(f).writerows(tot)
print(f'{len(exp)} workbooks, {n} lines checked, {bad} mismatches; total differs from Calculator v1 by rounding in {sum(1 for x in diffs if x)} of {len(diffs)} workbooks, at most ${max(diffs):.2f}')
sys.exit(1 if bad else 0)
