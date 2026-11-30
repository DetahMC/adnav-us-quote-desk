"""Build server/data/az-rsmp.json from Arizona DOR "Remote Seller & Marketplace Facilitator
Transaction Privilege Tax Rate Tables" (TPT_RATETABLE_RSMP_MMDDYYYY.pdf).
Usage: python3 az_rsmp.py TPT_RATETABLE_RSMP.pdf out.json   (needs pdftotext)"""
import json, re, subprocess, sys

COUNTIES = {  # Table 1 column order, business code 605; Apache and Greenlee share the last column.
    'COH': 'Cochise', 'COC': 'Coconino', 'GLA': 'Gila', 'GRA': 'Graham', 'LAP': 'La Paz', 'MAR': 'Maricopa', 'MOH': 'Mohave',
    'NAV': 'Navajo', 'PMA': 'Pima', 'PNL': 'Pinal', 'STC': 'Santa Cruz', 'YAV': 'Yavapai', 'YMA': 'Yuma', 'APA+GRN': 'Apache, Greenlee'}

OVERLAID = ['Eagar', 'Florence']

def main(pdf, out):
    t = subprocess.run(['pdftotext', '-layout', pdf, '-'], capture_output=True, text=True, check=True).stdout.replace('▲', ' ')
    eff = re.search(r'Effective (\w+ \d+, \d{4})', t).group(1)
    row = re.search(r'^\s*605\s+Retail\s+((?:[\d.]+%\s+){14})', t, re.M)
    vals = [float(v.rstrip('%')) / 100 for v in row.group(1).split()]
    county = {}
    for (k, _), v in zip(COUNTIES.items(), vals):
        for c in k.split('+'): county[c] = round(v, 6)
    lines = t.split('\n')
    cols = []
    for i, ln in enumerate(lines):
        pos = [m.start() for m in re.finditer(r'Region/City Code:', ln)]
        if not pos: continue
        bounds = pos + [10**6]
        name_line = next(lines[j] for j in range(i - 1, i - 6, -1) if lines[j].strip() and 'Region/City Code' not in lines[j])
        for a, b in zip(bounds, bounds[1:]):
            names = [(m.start(), m.group(0)) for m in re.finditer(r'\S+(?: \S+)*', name_line)]
            cols.append((i, a, b, min(names, key=lambda n: abs(n[0] - a))[1]))
    cities = {}
    for i, a, b, name in cols:
        seg = [ln[max(0, a - 2):b - 2 if b < 10**6 else None] for ln in lines[i:i + 40]]
        code = re.search(r'Region/City Code:\s*(\S+)', seg[0]).group(1)
        cty = re.search(r'County Code:\s*(\S+)', '\n'.join(seg[:3])).group(1)
        body = '\n'.join(seg)
        rs = body.split('Marketplace Facilitator with')[0]
        m = re.search(r'Retail Sales\s+(\d{3})\s+([\d.]+)%', rs)
        s = re.search(r'Retail Sales-Single Item (?:Portion )?Over \$([\d,]+)\s+(\d{3})\s+([\d.]+)%', rs)
        cities[name] = {'code': code, 'counties': cty.split('/'), 'rate': round(float(m.group(2)) / 100, 6) if m else None,
                        **({'singleOver': int(s.group(1).replace(',', '')), 'singleRate': round(float(s.group(3)) / 100, 6)} if s else {})}
    # The December 2026 PDF prints Eagar and Florence on top of each other (page 8), so neither can be read.
    for n in OVERLAID: cities[n] = {'code': '', 'counties': [], 'rate': None, 'unreadable': True}
    bad = [n for n, c in cities.items() if not c.get('unreadable') if c['rate'] is None and c['code'] != 'PZ']
    if bad or len(cities) < 90: sys.exit(f'parse check failed: {len(cities)} cities, no rate for {bad}')
    json.dump({'source': f'Arizona DOR Remote Seller & Marketplace Facilitator TPT Rate Tables, effective {eff}',
               'url': 'https://azdor.gov/business/transaction-privilege-tax/tax-rate-table', 'county': county, 'cities': cities},
              open(out, 'w'), indent=1, sort_keys=True)
    print(f'{len(cities)} cities, {len(county)} counties, effective {eff}')

if __name__ == '__main__': main(*sys.argv[1:3])
