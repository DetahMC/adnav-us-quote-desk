"""Build server/data/co-rates.json from the Colorado Department of Revenue jurisdiction code and
rate list (tax.colorado.gov, "Colorado_Jurisdiction_Codes_Rates_<half-year>.xlsx", published twice a
year; July-Dec 2026: https://tax.colorado.gov/sites/default/files/2026-10/Colorado_Jurisdiction_Codes_Rates_July-Dec2026.xlsx).
Each row is one tax location (a city in one county, a county's unincorporated area, or a special
district area) with its total rate and the taxes that make it up. No login is needed.
Usage: python3 -I co_rates.py Colorado_Jurisdiction_Codes_Rates_July-Dec2026.xlsx "July-December 2026" 2026-07-01 2026-12-31 out.json
"""
import json, sys
import openpyxl

src, label, valid_from, valid_through, out = sys.argv[1:6]
wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
rows = []
for r in list(wb['By Name'].iter_rows(values_only=True))[1:]:
    if not r or not r[0] or not r[1]: continue
    parts = []
    for i in range(8, len(r) - 1, 3):
        if r[i] and isinstance(r[i + 1], (int, float)) and r[i + 1]:
            parts.append({'type': {'Cnty': 'County'}.get(str(r[i]).strip(), str(r[i]).strip()), 'rate': round(float(r[i + 1]) / 100, 6)})
    total = round(float(r[7]) / 100, 6)
    # A row whose parts do not add up to its total is kept but marked, so the quote blocks there.
    bad = abs(sum(p['rate'] for p in parts) - total) > 1e-6
    rows.append({'name': ' '.join(str(r[0]).split()), 'code': str(r[1]).strip(), 'county': ' '.join(str(r[2] or '').split()),
                 'homeRule': bool(r[3]), 'rate': total, 'parts': parts, **({'partsDisagree': True} if bad else {})})
assert len(rows) > 400, len(rows)
json.dump({'source': f'Colorado Department of Revenue jurisdiction codes and rates ({label})', 'validFrom': valid_from,
           'validThrough': valid_through, 'rows': rows}, open(out, 'w'), indent=0)
print(len(rows), 'rows')
