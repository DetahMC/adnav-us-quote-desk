# Rebuilds web/data/pricelist.json from the US Quote Price Calculator workbook.
# Usage: python3 tools/pricelist.py <calculator.xlsx> [out.json]
# Column H (the quotable unit price) is taken from a LibreOffice recalculation of the
# workbook itself, then checked against the cached values Excel saved in the file.
# Rows: [A part, B list, C one-unit list price, D transfer price, I note, J, H unit price on the quote]
import json, os, subprocess, sys, tempfile, shutil, warnings
import openpyxl
warnings.filterwarnings('ignore')
src = sys.argv[1]; out = sys.argv[2] if len(sys.argv) > 2 else 'web/data/pricelist.json'
tmp = tempfile.mkdtemp()
shutil.copy(src, os.path.join(tmp, 'in.xlsx'))
subprocess.run(['soffice', '--headless', '--calc', '--convert-to', 'xlsx', '--outdir', os.path.join(tmp, 'r'), os.path.join(tmp, 'in.xlsx')], check=True, capture_output=True)
P = openpyxl.load_workbook(src)['Price List']
cached = openpyxl.load_workbook(src, data_only=True)['Price List']
recalc = openpyxl.load_workbook(os.path.join(tmp, 'r', 'in.xlsx'), data_only=True)['Price List']
assert P['A4'].value == 'Part number' and P['H4'].value == 'Standard unit price on the quote (USD)', 'Price List layout changed'
rows = []; diff = []
for r in range(5, P.max_row + 1):
    part = P.cell(r, 1).value
    if not part: continue
    h = recalc.cell(r, 8).value; hc = cached.cell(r, 8).value
    h = None if h in ('', None) else h; hc = None if hc in ('', None) else hc
    if h != hc and not (isinstance(h, (int, float)) and isinstance(hc, (int, float)) and abs(h - hc) < 0.001): diff.append((part, h, hc))
    v = lambda c: P.cell(r, c).value
    rows.append([part, v(2), v(3), v(4), v(9) or '', v(10), h])
if diff: print('Recalculated H differs from the cached H:', diff); sys.exit(1)
with open(out, 'w') as f: f.write('[\n' + ',\n'.join(json.dumps(x, ensure_ascii=False) for x in rows) + '\n]\n')
print(len(rows), 'parts written to', out)
