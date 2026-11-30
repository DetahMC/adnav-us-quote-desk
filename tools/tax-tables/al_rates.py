"""Build server/data/al-rates.json from the Alabama Department of Revenue's monthly local rate file.

Source: https://www.revenue.alabama.gov/sales-use/local-cities-and-counties-tax-rates-text-file/
(taxrates_current.csv, "current, active information only"; legend at /sales-use/taxrates-file-help/).
Usage: python3 -I al_rates.py taxrates_current.csv "November 2026" out.json
Only the general rate (Rate Type GENER) for sales tax (ST) and sellers use tax (SU) is kept.
UNABATED codes are the same tax reported under another code for abatements, so they are left out.
"""
import csv, json, re, sys

src, month, out = sys.argv[1], sys.argv[2], sys.argv[3]
rows = [r for r in csv.DictReader(open(src, encoding='utf-8-sig')) if r['Rate Type'] == 'GENER' and r['TaxType'] in ('ST', 'SU') and not r['Inactive Date'].strip()]
loc = {}
for r in rows:
    c = r['Locality Code']
    if r['Locality Name'].startswith('UNABA'):
        continue
    e = loc.setdefault(c, {'name': r['Locality Name'], 'countyNo': int(r['County Number']), 'st': None, 'su': None, 'pj': '', 'pjSt': None, 'pjSu': None, 'countyCodes': []})
    e[r['TaxType'].lower()] = float(r['Rate'])
    if r['PJ']: e['pj'] = r['PJ']
    if r['PJ_Rate'].strip(): e['pj' + r['TaxType'].capitalize()] = float(r['PJ_Rate'])
    if r['County Code'] and r['County Code'] not in e['countyCodes']: e['countyCodes'].append(r['County Code'])

# County taxes whose names list the cities they apply in (read from the file, Nov 2026).
CITY_ONLY = {'LAUDERDALE COUNTY FLORENCE', 'MORGAN CO DEC & HAR & FAL & TR', 'JEFFERSON COUNTY EDUCATION'}

def area(name):
    """Where a county tax applies, from its name. None = cannot tell (the address blocks)."""
    n = name
    if name in CITY_ONLY: return 'cl'
    if re.search(r'UNINC', n): return 'uninc'
    if re.search(r'\bPJ\b', n): return 'pj'
    if re.search(r'\bCL\b', n) and not re.search(r'\bEXC\b', n): return 'cl'
    if re.search(r'UNINC|\bEXC\b|COUNTY-WIDE|CO-WIDE', n): return 'uninc'
    if re.fullmatch(r'[A-Z .]+ (COUNTY|CO)', n): return 'uninc'
    return None

counties, cities, unknown = {}, {}, []
for c, e in loc.items():
    if c.startswith('7'):
        counties.setdefault(str(e['countyNo']), []).append({'code': c, 'name': e['name'], 'st': e['st'], 'su': e['su'], 'area': area(e['name'])})
    elif c.startswith('9'):
        cities[c] = e
for e in cities.values():
    for cc in e['countyCodes']:
        if cc not in loc: unknown.append(cc)
json.dump({'source': f'Alabama Department of Revenue, local tax rates file (taxrates_current.csv, {month})', 'month': month,
           'counties': counties, 'cities': cities, 'unknownCountyCodes': sorted(set(unknown))}, open(out, 'w'), separators=(',', ':'))
print(len(counties), 'counties,', len(cities), 'cities; unknown county codes:', sorted(set(unknown)))
