"""Build server/data/ak-rates.json from the Alaska Remote Seller Sales Tax Commission rate sheet
(https://arsstc.org/business-sellers/tax-rates/, "ARSSTC Sales Tax Rate Sheet", monthly): the
"General Remote Sales Tax" sheet (borough and city rates) and the "Tax Caps" sheet.
Usage: python3 -I ak_rates.py ARSSTC-Sales-Tax-Rate-Sheet-11-1-26.xlsx "1 November 2026" out.json
"""
import json, re, sys
import openpyxl

src, label, out = sys.argv[1:4]
wb = openpyxl.load_workbook(src, read_only=True)
def key(s):
    s = str(s or '').upper().replace(',', ' ').strip()
    s = re.sub(r'\s*(CITY AND BOROUGH( OF)?|MUNICIPALITY OF|CITY OF)\s*$', '', s)
    s = re.sub(r'^(MUNICIPALITY OF|CITY OF)\s+', '', s)
    s = re.sub(r'\s+(CITY|BOROUGH)$', '', s)
    return re.sub(r'\s+', ' ', s).strip()

rows = list(wb['General Remote Sales Tax'].iter_rows(values_only=True))
boroughs, cities, seasonal = {}, {}, []
section = 'rates'
for r in rows[4:]:
    a = r[0]
    if a is None: continue
    if isinstance(a, str) and a.startswith('Member cities with seasonal rates'): section = 'seasonal'; continue
    if isinstance(a, str) and a.startswith('Member cities with seasonal grocery'): section = 'grocery'; continue
    if isinstance(a, str) and a.startswith('Items highlighted'): continue
    if section == 'seasonal': seasonal.append(key(a.replace('Townsite', '').replace('Rural', ''))); continue
    if section != 'rates': continue
    if isinstance(r[1], (int, float)):
        boroughs.setdefault(a.strip(), {'rate': float(r[1]), 'code': r[2]})
    if r[6] and isinstance(r[7], (int, float)):
        cities[key(r[6])] = {'name': r[6].strip(), 'rate': float(r[7]), 'code': r[8], 'borough': a.strip()}

caps = {}
for r in list(wb['Tax Caps'].iter_rows(values_only=True))[1:]:
    if not r[0] or not r[2]: continue
    k = key(r[0]); q = str(r[2]).lower(); c = caps.setdefault(k, {'name': r[0].strip(), 'cite': r[5] or ''})
    base = r[3] if isinstance(r[3], (int, float)) else None
    if 'single item' in q: c['item'] = base
    elif 'transaction' in q: c['txn'] = base
json.dump({'source': f'Alaska Remote Seller Sales Tax Commission rate sheet ({label})', 'boroughs': boroughs, 'cities': cities, 'caps': caps, 'seasonal': sorted(set(seasonal))}, open(out, 'w'), indent=0)
print(len(boroughs), 'boroughs', len(cities), 'cities', len(caps), 'cap entries; seasonal', sorted(set(seasonal)))
