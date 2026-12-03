# Compare LibreOffice-recalculated US Quote Price Calculator v12 workbooks against the Desk.
# Every line (list price, duty and tariff, unit price before fee, fee, unit price on the
# quote, extended, check) and every total must match to the cent.
import json, sys, openpyxl, os, warnings, csv
warnings.filterwarnings('ignore')
d = sys.argv[1]; rd = os.path.join(d, 'recalc')
exp = json.load(open(os.path.join(d, 'expected.json')))
bad = 0; n = 0
rows = [['Workbook', 'Row', 'Part', 'Calculator unit (K)', 'Desk unit', 'Calculator extended (L)', 'Desk extended', 'Calculator check (M)', 'Desk check', 'Match']]
tot = [['Workbook', 'Cell', 'Calculator', 'Desk', 'Match']]
near = lambda a, b: (a == b or (a in ('', None) and b in ('', None))) if isinstance(a, str) or isinstance(b, str) else abs((a or 0) - (b or 0)) <= 0.005
for name, e in exp.items():
    ws = openpyxl.load_workbook(os.path.join(rd, name), data_only=True)['Quote Calculator']
    for i, l in enumerate(e['lines']):
        r = 25 + i; n += 1
        D, E, F, J, K, L, M = (ws[f'{c}{r}'].value for c in 'DEFJKLM')
        ok = near(D, l['list']) and near(E, l['duty']) and near(F, l['before']) and near((J or 0) * 100, l['fee']) and near(K, l['unit']) and near(L, l['ext']) and str(M).startswith('OK') == l['ok']
        rows.append([name, r, l['part'], K, l['unit'], L, l['ext'], M, l['check'], 'yes' if ok else 'NO'])
        if not ok: bad += 1; print('LINE MISMATCH', name, l['part'], (D, E, F, J, K, L, M), l)
    for k in ['L41', 'L43', 'L44', 'L45', 'L46', 'L47']:
        v = ws[k].value or 0
        tot.append([name, k, v, e[k], 'yes' if near(v, e[k]) else 'NO'])
        if not near(v, e[k]): bad += 1; print('TOTAL MISMATCH', name, k, 'calculator', v, 'desk', e[k])
    ready = str(ws['C49'].value or '')
    if ready.startswith('Ready') != e['linesOk']: bad += 1; print('READY MISMATCH', name, ready[:200], 'desk lines ok:', e['linesOk'])
with open(os.path.join(d, 'backtest-lines.csv'), 'w', newline='') as f: csv.writer(f).writerows(rows)
with open(os.path.join(d, 'backtest-totals.csv'), 'w', newline='') as f: csv.writer(f).writerows(tot)
print(f'{len(exp)} workbooks, {n} lines checked, {bad} mismatches')
sys.exit(1 if bad else 0)
