"""Build server/data/mo-address.json.gz from the Missouri Department of Revenue rate and boundary
databases (section 144.637 RSMo), published each quarter at
https://dor.mo.gov/taxation/business/tax-types/sales-use/ ("Using the Rate and Boundary Files").

Usage: python3 -I mo_address.py dor-boundary-database-qN-YYYY.csv dor-jurisdiction-total-rate-qN-YYYY.xlsx "Q4 2026" YYYYMMDD out.json.gz

Keeps the address records ("A") in effect on YYYYMMDD: per ZIP code and street side, the house-number
ranges with their jurisdiction code. The jurisdiction file gives each code's total sales and use rate.
Column 69 holds the jurisdiction code (the file's header row is shifted for the district columns).
"""
import csv, gzip, json, re, sys
import openpyxl

bnd, total, label, day, out = sys.argv[1:6]
rates = {}
def rate(v):  # a fraction (0.05975) or text such as '4.2250%'
    if isinstance(v, str): v = v.strip(); return round(float(v.rstrip('%')) / 100, 6) if v.endswith('%') else round(float(v), 6)
    return round(float(v), 6)
wb = openpyxl.load_workbook(total, read_only=True)
for i, row in enumerate(wb.worksheets[0].iter_rows(values_only=True)):
    if i == 0: continue
    code, sales, use = row[8], row[9], row[10]
    if code: rates[str(code)] = [rate(sales), rate(use)]

def key(*parts):
    return re.sub(r'\s+', ' ', ' '.join(p for p in parts if p and p.strip()).upper().replace('.', ' ')).strip()

codes, cix, zips, skipped, kept = [], {}, {}, 0, 0
f = csv.reader(open(bnd, encoding='utf-8-sig', errors='replace')); next(f)
for r in f:
    if r[0] != 'A': continue
    if not (r[1] <= day <= r[2]): skipped += 1; continue
    code = r[69]
    if code not in rates: skipped += 1; continue
    try: lo, hi = int(r[3]), int(r[4])
    except ValueError: skipped += 1; continue
    z = r[15][:5]; st = key(r[6], r[7], r[8], r[9])
    if not re.fullmatch(r'\d{5}', z) or not st: skipped += 1; continue
    ix = cix.get(code)
    if ix is None: ix = cix[code] = len(codes); codes.append(code)
    sides = {'O': 'O', 'E': 'E'}.get(r[5].strip().upper(), 'B')
    zs = zips.setdefault(z, {})
    zs.setdefault(f'{st}|{sides}', []).append([min(lo, hi), max(lo, hi), ix]); kept += 1
# A ZIP where every address record and the state's ZIP-level record agree is one tax area.
zlevel = {}
f = csv.reader(open(bnd, encoding='utf-8-sig', errors='replace')); next(f)
for r in f:
    if r[0] == 'Z' and r[1] <= day <= r[2] and r[17][:5] == r[19][:5]: zlevel.setdefault(r[17][:5], set()).add(r[69])
uniform = {}
for z, zs in zips.items():
    allc = {codes[x[2]] for rs in zs.values() for x in rs}
    if len(allc) == 1 and zlevel.get(z) == allc: uniform[z] = cix[next(iter(allc))]
for zs in zips.values():
    for k in zs: zs[k] = sorted({tuple(x) for x in zs[k]})
with gzip.open(out, 'wt') as g:
    json.dump({'source': f'Missouri Department of Revenue rate and boundary databases, {label}', 'effective': day, 'codes': codes, 'uniform': uniform, 'rates': {c: rates[c] for c in codes}, 'zips': zips}, g, separators=(',', ':'))
print('uniform zips', len(uniform), 'kept', kept, 'skipped', skipped, 'zips', len(zips), 'codes', len(codes))
