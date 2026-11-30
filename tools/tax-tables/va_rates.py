"""Build server/data/va-rates.json from Virginia Tax "Sales and Use Tax Rates by Locality by Date".
Usage: python3 va_rates.py sales-and-use-tax-rates-by-locality-by-date.xlsx out.json   (needs openpyxl)"""
import json, sys, openpyxl

def main(xlsx, out):
    wb = openpyxl.load_workbook(xlsx, read_only=True, data_only=True)
    name = [s for s in wb.sheetnames if s.endswith('Present')]
    if len(name) != 1: sys.exit(f'expected one "... - Present" sheet, got {wb.sheetnames}')
    ws = wb[name[0]]
    rows = list(ws.iter_rows(values_only=True))
    head = next(i for i, r in enumerate(rows) if r and 'Code' in r and 'General Sales' in r)
    ci, ni, gi = rows[head].index('Code'), rows[head].index('Name'), rows[head].index('General Sales')
    out_rows = {}
    for r in rows[head + 1:]:
        if not r or not isinstance(r[ci], (int, float)): continue
        out_rows[str(int(r[ci]))] = {'name': r[ni].strip(), 'rate': round(float(r[gi]), 6)}
    if len(out_rows) != 133: sys.exit(f'expected 133 Virginia counties and cities, got {len(out_rows)}')
    bad = [k for k, v in out_rows.items() if not 0.053 <= v['rate'] <= 0.08]
    if bad: sys.exit(f'rates out of range: {bad}')
    json.dump({'source': f'Virginia Tax, Sales and Use Tax Rates by Locality ({name[0]} sheet)',
               'url': 'https://www.tax.virginia.gov/sites/default/files/inline-files/sales-and-use-tax-rates-by-locality-by-date.xlsx',
               'localities': out_rows}, open(out, 'w'), indent=1, sort_keys=True)
    print(f'{len(out_rows)} localities from sheet {name[0]}')

if __name__ == '__main__': main(*sys.argv[1:3])
